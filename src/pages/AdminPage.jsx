import {
  Activity,
  AlertTriangle,
  Building2,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { apiRequest, downloadAuthorizedFile } from '../api/client';
import DeleteUploadModal from '../components/common/DeleteUploadModal';
import EmptyState from '../components/common/EmptyState';
import SectionHeader from '../components/common/SectionHeader';
import StatusBadge from '../components/common/StatusBadge';
import { useDashboard } from '../context/useDashboard';

const ROLE_OPTIONS = [
  { value: 'super_admin', label: 'Super Admin (Full Access)' },
  { value: 'department_staff', label: 'Department Staff / Manager' },
  { value: 'senior_management', label: 'Senior Management (Read-Only)' },
];

const ROLE_DISPLAY = {
  super_admin: 'Super Admin',
  department_staff: 'Department Staff',
  senior_management: 'Senior Management',
};

const MAPPING_FIELDS = [
  { key: 'dateColumn', label: 'Record Date Column' },
  { key: 'primaryKeyColumn', label: 'Primary ID / Reference Column' },
  { key: 'categoryColumn', label: 'Category / Commodity Column' },
  { key: 'statusColumn', label: 'Status Column' },
  { key: 'locationColumn', label: 'Location / Facility Column' },
  { key: 'quantityColumn', label: 'Quantity / Volume Column' },
  { key: 'amountColumn', label: 'Amount / Value Column' },
  { key: 'secondaryMetricColumn', label: 'Secondary Metric Column' },
  { key: 'secondaryMetricLabel', label: 'Secondary Metric Label' },
];

const EMPTY_MAPPING = {
  dateColumn: '',
  primaryKeyColumn: '',
  categoryColumn: '',
  statusColumn: '',
  locationColumn: '',
  quantityColumn: '',
  amountColumn: '',
  secondaryMetricColumn: '',
  secondaryMetricLabel: 'Secondary Metric',
  duplicateKeyColumns: [],
};

const TABS = [
  { id: 'users', label: 'Users & Roles', icon: Users },
  { id: 'departments', label: 'Departments', icon: Building2 },
  { id: 'mapping', label: 'CSV Mapping', icon: SlidersHorizontal },
  { id: 'uploads', label: 'Upload History', icon: FileSpreadsheet },
  { id: 'audit', label: 'Audit Logs', icon: Activity },
  { id: 'system', label: 'System & Cleanup', icon: ShieldAlert },
];

const STAT_ACCENTS = [
  'from-[#F7D982] to-[#E9B949]',
  'from-[#8F2635] to-[#541D27]',
  'from-[#F7D982] to-[#E9B949]',
  'from-[#8F2635] to-[#541D27]',
  'from-[#F7D982] to-[#E9B949]',
];

export default function AdminPage() {
  const { user: currentUser, departments, loadDepartments } = useDashboard();
  const [activeTab, setActiveTab] = useState('users');

  const [systemInfo, setSystemInfo] = useState(null);
  const [users, setUsers] = useState([]);
  const [uploads, setUploads] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [bannerError, setBannerError] = useState('');
  const [bannerSuccess, setBannerSuccess] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

  // User modal state
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState(null);
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'department_staff',
    assignedDepartments: [],
    isActive: true,
  });
  const [savingUser, setSavingUser] = useState(false);
  const [userFormError, setUserFormError] = useState('');

  // Department modal state
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState(null);
  const [deptForm, setDeptForm] = useState({
    name: '',
    shortName: '',
    code: '',
    csvFormatName: '',
    description: '',
    enabled: true,
  });
  const [savingDept, setSavingDept] = useState(false);
  const [deptFormError, setDeptFormError] = useState('');

  // CSV Mapping state
  const [mappingDeptId, setMappingDeptId] = useState(() => departments[0]?.id || '');
  const [mappingForm, setMappingForm] = useState(() => ({
    ...EMPTY_MAPPING,
    ...(departments[0]?.csvMapping || {}),
  }));
  const [dupKeyInput, setDupKeyInput] = useState(() =>
    (departments[0]?.csvMapping?.duplicateKeyColumns || []).join(', '),
  );
  const [savingMapping, setSavingMapping] = useState(false);

  // Upload & Audit filters
  const [uploadDeptFilter, setUploadDeptFilter] = useState('all');
  const [auditFilters, setAuditFilters] = useState({
    action: 'all',
    departmentId: 'all',
    search: '',
  });
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Clear test data state
  const [clearPhrase, setClearPhrase] = useState('');
  const [clearingTest, setClearingTest] = useState(false);

  // Upload batch deletion state
  const [deleteUploadTarget, setDeleteUploadTarget] = useState(null);
  const [deletingUpload, setDeletingUpload] = useState(false);
  const [deleteUploadError, setDeleteUploadError] = useState('');

  const triggerRefresh = useCallback(() => {
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadInitialData() {
      try {
        const [sysRes, usersRes, uploadsRes, logsRes] = await Promise.all([
          apiRequest('/api/admin/system'),
          apiRequest('/api/admin/users'),
          apiRequest('/api/uploads/history?limit=100'),
          apiRequest('/api/admin/audit-logs?limit=100'),
        ]);
        if (!cancelled) {
          setSystemInfo(sysRes);
          setUsers(usersRes.users || []);
          setUploads(uploadsRes.uploads || []);
          setAuditLogs(logsRes.logs || []);
          setBannerError('');
        }
      } catch (err) {
        if (!cancelled) {
          setBannerError(err.message || 'Failed to load administration data.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadInitialData();
    return () => {
      cancelled = true;
    };
  }, [refreshTick]);

  // Sync mapping form when selected department changes
  const activeMappingDeptId = mappingDeptId || departments[0]?.id || '';
  const selectMappingDepartment = (deptId) => {
    setMappingDeptId(deptId);
    const dept = departments.find((d) => d.id === deptId);
    const current = dept?.csvMapping || {};
    setMappingForm({ ...EMPTY_MAPPING, ...current });
    setDupKeyInput((current.duplicateKeyColumns || []).join(', '));
  };

  const fetchAuditLogs = async (filtersOverride = auditFilters) => {
    setLoadingAudit(true);
    try {
      const params = new URLSearchParams();
      if (filtersOverride.action !== 'all') params.set('action', filtersOverride.action);
      if (filtersOverride.departmentId !== 'all') {
        params.set('departmentId', filtersOverride.departmentId);
      }
      if (filtersOverride.search.trim()) {
        params.set('search', filtersOverride.search.trim());
      }
      params.set('limit', '100');
      const res = await apiRequest(`/api/admin/audit-logs?${params.toString()}`);
      setAuditLogs(res.logs || []);
    } catch (err) {
      setBannerError(err.message || 'Failed to load audit logs.');
    } finally {
      setLoadingAudit(false);
    }
  };

  const handleConfirmDeleteUpload = async () => {
    if (!deleteUploadTarget?._id) return;
    setDeleteUploadError('');
    setDeletingUpload(true);
    try {
      const res = await apiRequest(`/api/uploads/${deleteUploadTarget._id}`, {
        method: 'DELETE',
      });
      setBannerSuccess(
        res.message || `Deleted upload batch "${deleteUploadTarget.originalFilename}".`,
      );
      setDeleteUploadTarget(null);
      triggerRefresh();
      await loadDepartments().catch(() => {});
    } catch (err) {
      setDeleteUploadError(err.message || 'Failed to delete upload batch.');
    } finally {
      setDeletingUpload(false);
    }
  };

  // --- User Management Handlers ---
  const openCreateUser = () => {
    setEditingUser(null);
    setUserForm({
      name: '',
      email: '',
      password: '',
      role: 'department_staff',
      assignedDepartments: departments[0]?.id ? [departments[0].id] : [],
      isActive: true,
    });
    setUserFormError('');
    setUserModalOpen(true);
  };

  const openEditUser = (u) => {
    setEditingUser(u);
    setUserForm({
      name: u.name || '',
      email: u.email || '',
      password: '',
      role: u.role || 'department_staff',
      assignedDepartments: Array.isArray(u.assignedDepartments)
        ? u.assignedDepartments
        : [],
      isActive: u.isActive !== false,
    });
    setUserFormError('');
    setUserModalOpen(true);
  };

  const toggleUserDepartment = (deptId) => {
    setUserForm((prev) => {
      if (deptId === '*') {
        return {
          ...prev,
          assignedDepartments: prev.assignedDepartments.includes('*') ? [] : ['*'],
        };
      }
      const withoutWildcard = prev.assignedDepartments.filter((d) => d !== '*');
      const exists = withoutWildcard.includes(deptId);
      return {
        ...prev,
        assignedDepartments: exists
          ? withoutWildcard.filter((d) => d !== deptId)
          : [...withoutWildcard, deptId],
      };
    });
  };

  const handleSaveUser = async (e) => {
    e.preventDefault();
    setUserFormError('');
    setSavingUser(true);
    try {
      const payload = {
        name: userForm.name.trim(),
        role: userForm.role,
        assignedDepartments:
          userForm.role === 'super_admin' ? ['*'] : userForm.assignedDepartments,
      };

      if (editingUser) {
        payload.isActive = userForm.isActive;
        if (userForm.password.trim()) {
          payload.password = userForm.password;
        }
        await apiRequest(`/api/admin/users/${editingUser._id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        setBannerSuccess(`Updated user ${editingUser.email}.`);
      } else {
        payload.email = userForm.email.trim();
        payload.password = userForm.password;
        await apiRequest('/api/admin/users', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setBannerSuccess(`Created user ${payload.email}.`);
      }

      setUserModalOpen(false);
      triggerRefresh();
    } catch (err) {
      setUserFormError(err.message || 'Failed to save user.');
    } finally {
      setSavingUser(false);
    }
  };

  // --- Department Handlers ---
  const openCreateDept = () => {
    setEditingDept(null);
    setDeptForm({
      name: '',
      shortName: '',
      code: '',
      csvFormatName: '',
      description: '',
      enabled: true,
    });
    setDeptFormError('');
    setDeptModalOpen(true);
  };

  const openEditDept = (dept) => {
    setEditingDept(dept);
    setDeptForm({
      name: dept.name || '',
      shortName: dept.shortName || '',
      code: dept.code || '',
      csvFormatName: dept.csvFormatName || '',
      description: dept.description || '',
      enabled: dept.enabled !== false,
    });
    setDeptFormError('');
    setDeptModalOpen(true);
  };

  const handleSaveDept = async (e) => {
    e.preventDefault();
    setDeptFormError('');
    setSavingDept(true);
    try {
      if (editingDept) {
        await apiRequest(`/api/departments/${editingDept.id}`, {
          method: 'PATCH',
          body: JSON.stringify(deptForm),
        });
        setBannerSuccess(`Updated department ${deptForm.name}.`);
      } else {
        await apiRequest('/api/departments', {
          method: 'POST',
          body: JSON.stringify(deptForm),
        });
        setBannerSuccess(`Created department ${deptForm.name}.`);
      }
      setDeptModalOpen(false);
      await loadDepartments();
      triggerRefresh();
    } catch (err) {
      setDeptFormError(err.message || 'Failed to save department.');
    } finally {
      setSavingDept(false);
    }
  };

  const handleToggleDeptEnabled = async (dept) => {
    setBannerError('');
    setBannerSuccess('');
    try {
      await apiRequest(`/api/departments/${dept.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: dept.enabled === false }),
      });
      await loadDepartments();
      triggerRefresh();
      setBannerSuccess(
        `${dept.name} ${dept.enabled === false ? 'enabled' : 'disabled'}.`,
      );
    } catch (err) {
      setBannerError(err.message || 'Failed to update department status.');
    }
  };

  // --- CSV Mapping Handler ---
  const handleSaveMapping = async (e) => {
    e.preventDefault();
    if (!activeMappingDeptId) return;
    setSavingMapping(true);
    setBannerError('');
    setBannerSuccess('');
    try {
      const duplicateKeyColumns = dupKeyInput
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);

      await apiRequest(`/api/departments/${activeMappingDeptId}/mapping`, {
        method: 'PUT',
        body: JSON.stringify({
          csvMapping: {
            ...mappingForm,
            duplicateKeyColumns,
          },
        }),
      });
      await loadDepartments();
      triggerRefresh();
      setBannerSuccess('CSV column mapping saved.');
    } catch (err) {
      setBannerError(err.message || 'Failed to save CSV mapping.');
    } finally {
      setSavingMapping(false);
    }
  };

  // --- Clear Test Data Handler ---
  const handleClearTestData = async (e) => {
    e.preventDefault();
    setBannerError('');
    setBannerSuccess('');
    setClearingTest(true);
    try {
      const res = await apiRequest('/api/admin/clear-test-data', {
        method: 'POST',
        body: JSON.stringify({ confirmPhrase: clearPhrase }),
      });
      setClearPhrase('');
      setBannerSuccess(
        `${res.message} (${res.deletedRecords} records, ${res.deletedUploads} uploads removed)`,
      );
      triggerRefresh();
    } catch (err) {
      setBannerError(err.message || 'Failed to clear test data.');
    } finally {
      setClearingTest(false);
    }
  };

  const filteredUploads =
    uploadDeptFilter === 'all'
      ? uploads
      : uploads.filter((u) => u.departmentId === uploadDeptFilter);

  const canShowTestCleanup =
    currentUser?.role === 'super_admin' &&
    systemInfo?.appEnv === 'test' &&
    systemInfo?.canClearTestData === true;

  return (
    <div className="ig-fade-up flex flex-col gap-6">
      <SectionHeader
        eyebrow="Super Admin Control Center"
        title="Administration"
        description="Manage user accounts, department settings, CSV mappings, upload history, audit logs, and environment controls."
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={triggerRefresh}
              disabled={loading}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#E9B949]/45 bg-white px-3.5 py-2 text-xs font-bold text-[#541D27] shadow-2xs hover:bg-[#FFF9ED]"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-[#8F2635] ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      />

      {bannerError && (
        <div className="rounded-2xl border border-[#8F2635]/25 bg-[#fcf4f5] px-4 py-3 text-xs font-semibold text-[#8F2635]">
          {bannerError}
        </div>
      )}

      {bannerSuccess && (
        <div className="rounded-2xl border border-[#2e6b4e]/25 bg-[#f2f8f4] px-4 py-3 text-xs font-semibold text-[#2e6b4e]">
          {bannerSuccess}
        </div>
      )}

      {/* System Counts Summary */}
      {systemInfo?.counts && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            { label: 'Users', value: systemInfo.counts.users },
            { label: 'Departments', value: systemInfo.counts.departments },
            { label: 'Records', value: systemInfo.counts.records },
            { label: 'CSV Uploads', value: systemInfo.counts.uploads },
            { label: 'Audit Logs', value: systemInfo.counts.auditLogs },
          ].map((stat, idx) => (
            <div
              key={stat.label}
              className="ig-card relative overflow-hidden rounded-2xl px-4 py-3.5"
            >
              <div
                className={`absolute inset-x-0 top-0 h-1 bg-gradient-to-r ${STAT_ACCENTS[idx % STAT_ACCENTS.length]}`}
                aria-hidden="true"
              />
              <p className="pt-0.5 text-[11px] font-bold tracking-wider text-[#75645F] uppercase">
                {stat.label}
              </p>
              <p className="ig-heading mt-1 text-xl font-black text-[#541D27] tabular-nums">
                {Number(stat.value || 0).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[#E9B949]/35 pb-3">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex min-h-9.5 items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold transition-all ${
                active
                  ? 'bg-gradient-to-r from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-sm ring-1 ring-[#E9B949]'
                  : 'border border-[#E9B949]/40 bg-white text-[#541D27] hover:bg-[#FFF9ED]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Users & Roles */}
      {activeTab === 'users' && (
        <section className="ig-card overflow-hidden rounded-3xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9B949]/30 bg-gradient-to-r from-white to-[#FFF9ED] p-4 sm:p-5">
            <div>
              <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                User Accounts & Role Permissions
              </h2>
              <p className="text-xs text-[#75645F]">
                Manage Super Admin, Department Staff / Manager, and Senior Management (Read-Only) accounts.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateUser}
              className="ig-btn-primary inline-flex min-h-9.5 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold"
            >
              <Plus className="h-3.5 w-3.5 text-[#F7D982]" />
              Add User
            </button>
          </div>

          {users.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No users found"
                description="Create user accounts to assign department permissions."
              />
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED]">
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      Name
                    </th>
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      Email
                    </th>
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      Role
                    </th>
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      Departments
                    </th>
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      Status
                    </th>
                    <th className="px-4 py-3 text-right text-[11px] font-extrabold text-[#541D27] uppercase">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2e8d4] bg-white">
                  {users.map((u) => (
                    <tr key={u._id} className="transition-colors hover:bg-[#FFF9ED]/75">
                      <td className="px-4 py-3 font-bold text-[#541D27]">{u.name}</td>
                      <td className="px-4 py-3 text-[#75645F]">{u.email}</td>
                      <td className="px-4 py-3 font-medium text-[#541D27]">
                        {ROLE_DISPLAY[u.role] || u.role}
                      </td>
                      <td className="px-4 py-3 text-xs text-[#75645F]">
                        {u.role === 'super_admin' ||
                        (u.assignedDepartments || []).includes('*')
                          ? 'All Departments (*)'
                          : (u.assignedDepartments || []).join(', ') || 'None'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={u.isActive ? 'Active' : 'Inactive'} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => openEditUser(u)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#E9B949]/45 bg-white px-2.5 py-1 text-xs font-bold text-[#541D27] hover:bg-[#FFF9ED]"
                        >
                          <Pencil className="h-3 w-3 text-[#8F2635]" />
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Departments */}
      {activeTab === 'departments' && (
        <section className="ig-card overflow-hidden rounded-3xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9B949]/30 bg-gradient-to-r from-white to-[#FFF9ED] p-4 sm:p-5">
            <div>
              <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                Department Settings
              </h2>
              <p className="text-xs text-[#75645F]">
                Create departments, edit display metadata, or enable/disable modules.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateDept}
              className="ig-btn-primary inline-flex min-h-9.5 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold"
            >
              <Plus className="h-3.5 w-3.5 text-[#F7D982]" />
              Add Department
            </button>
          </div>

          {departments.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No departments configured"
                description="Add a department to begin storing operational records."
              />
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED]">
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      Department
                    </th>
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      Code
                    </th>
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      CSV Format
                    </th>
                    <th className="px-4 py-3 text-[11px] font-extrabold text-[#541D27] uppercase">
                      Status
                    </th>
                    <th className="px-4 py-3 text-right text-[11px] font-extrabold text-[#541D27] uppercase">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2e8d4] bg-white">
                  {departments.map((dept) => (
                    <tr key={dept.id} className="transition-colors hover:bg-[#FFF9ED]/75">
                      <td className="px-4 py-3">
                        <p className="font-bold text-[#541D27]">{dept.name}</p>
                        {dept.description && (
                          <p className="mt-0.5 max-w-md truncate text-xs text-[#75645F]">
                            {dept.description}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#75645F]">{dept.code}</td>
                      <td className="px-4 py-3 text-[#75645F]">
                        {dept.csvFormatName || 'Department CSV'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          status={dept.enabled === false ? 'Disabled' : 'Enabled'}
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleDeptEnabled(dept)}
                            className="inline-flex min-h-8 items-center rounded-lg border border-[#E9B949]/45 bg-white px-2.5 py-1 text-xs font-bold text-[#541D27] hover:bg-[#FFF9ED]"
                          >
                            {dept.enabled === false ? 'Enable' : 'Disable'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditDept(dept)}
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#E9B949]/45 bg-white px-2.5 py-1 text-xs font-bold text-[#541D27] hover:bg-[#FFF9ED]"
                          >
                            <Pencil className="h-3 w-3 text-[#8F2635]" />
                            Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 3: CSV Mapping Settings */}
      {activeTab === 'mapping' && (
        <section className="ig-card overflow-hidden rounded-3xl p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[#E9B949]/30 pb-4">
            <div>
              <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                CSV Column Mapping Settings
              </h2>
              <p className="text-xs text-[#75645F]">
                Configure default CSV column roles and duplicate key columns per department.
              </p>
            </div>
            <select
              value={activeMappingDeptId}
              onChange={(e) => selectMappingDepartment(e.target.value)}
              className="min-h-9.5 rounded-xl border border-[#E9B949]/45 bg-white px-3 text-xs font-bold text-[#541D27]"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          </div>

          {departments.length === 0 ? (
            <EmptyState
              title="No departments available"
              description="Create a department first to configure CSV mappings."
            />
          ) : (
            <form onSubmit={handleSaveMapping} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {MAPPING_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="mb-1 block text-xs font-bold text-[#541D27]">
                      {field.label}
                    </label>
                    <input
                      type="text"
                      value={mappingForm[field.key] || ''}
                      onChange={(e) =>
                        setMappingForm((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }))
                      }
                      placeholder="Exact CSV header name"
                      className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27] focus:border-[#E9B949] focus:bg-white focus:outline-none"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#541D27]">
                  Duplicate Key Columns (comma-separated)
                </label>
                <input
                  type="text"
                  value={dupKeyInput}
                  onChange={(e) => setDupKeyInput(e.target.value)}
                  placeholder="e.g., Invoice No, Container ID"
                  className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27] focus:border-[#E9B949] focus:bg-white focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#75645F]">
                  Leave blank to detect duplicates using the entire row hash.
                </p>
              </div>

              <div className="flex justify-end border-t border-[#E9B949]/25 pt-4">
                <button
                  type="submit"
                  disabled={savingMapping}
                  className="ig-btn-primary min-h-10 rounded-xl px-5 py-2 text-xs font-bold disabled:opacity-60"
                >
                  {savingMapping ? 'Saving...' : 'Save CSV Mapping'}
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* Tab 4: Upload History */}
      {activeTab === 'uploads' && (
        <section className="ig-card overflow-hidden rounded-3xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9B949]/30 bg-gradient-to-r from-white to-[#FFF9ED] p-4 sm:p-5">
            <div>
              <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                CSV Upload History
              </h2>
              <p className="text-xs text-[#75645F]">
                All preserved CSV uploads.
              </p>
            </div>
            <select
              value={uploadDeptFilter}
              onChange={(e) => setUploadDeptFilter(e.target.value)}
              className="min-h-9.5 rounded-xl border border-[#E9B949]/45 bg-white px-3 text-xs font-bold text-[#541D27]"
            >
              <option value="all">All Departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          {filteredUploads.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No upload history"
                description="No CSV uploads recorded for the selected filter."
              />
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED]">
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      File
                    </th>
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Department
                    </th>
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Rows (Inserted / Skipped)
                    </th>
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Uploaded By
                    </th>
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Timestamp
                    </th>
                    <th className="px-4 py-3 text-right font-extrabold text-[#541D27] uppercase">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2e8d4] bg-white">
                  {filteredUploads.map((item) => (
                    <tr key={item._id} className="transition-colors hover:bg-[#FFF9ED]/75">
                      <td className="px-4 py-3 font-bold text-[#541D27]">
                        {item.originalFilename}
                      </td>
                      <td className="px-4 py-3 text-[#75645F]">
                        {departments.find((d) => d.id === item.departmentId)?.name ||
                          item.departmentId}
                      </td>
                      <td className="px-4 py-3 text-[#75645F]">
                        <span className="font-bold text-[#2e6b4e]">
                          {item.insertedRows}
                        </span>{' '}
                        / {item.skippedDuplicates} skipped (total {item.totalRows})
                      </td>
                      <td className="px-4 py-3 text-[#75645F]">
                        {item.uploadedByName}
                      </td>
                      <td className="px-4 py-3 text-[#75645F]">
                        {new Date(item.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              downloadAuthorizedFile(
                                `/api/uploads/${item._id}/download`,
                                item.originalFilename,
                              ).catch((err) =>
                                setBannerError(err.message || 'Download failed.'),
                              )
                            }
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#E9B949]/45 bg-white px-2.5 py-1 text-xs font-bold text-[#541D27] hover:bg-[#FFF9ED]"
                          >
                            <Download className="h-3.5 w-3.5 text-[#8F2635]" />
                            Download
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteUploadError('');
                              setDeleteUploadTarget(item);
                            }}
                            aria-label={`Delete upload ${item.originalFilename}`}
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#8F2635]/25 bg-[#fcf4f5] px-2.5 py-1 text-xs font-bold text-[#8F2635] hover:bg-[#f4e2e5]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 5: Audit Logs */}
      {activeTab === 'audit' && (
        <section className="ig-card overflow-hidden rounded-3xl">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#E9B949]/30 bg-gradient-to-r from-white to-[#FFF9ED] p-4 sm:p-5">
            <div>
              <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                Audit Logs
              </h2>
              <p className="text-xs text-[#75645F]">
                Track authentication, user changes, CSV imports, and record edits.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={auditFilters.search}
                onChange={(e) =>
                  setAuditFilters((prev) => ({ ...prev, search: e.target.value }))
                }
                placeholder="Search summary or user..."
                className="min-h-9.5 rounded-xl border border-[#E9B949]/45 bg-white px-3 text-xs text-[#541D27]"
              />
              <select
                value={auditFilters.departmentId}
                onChange={(e) =>
                  setAuditFilters((prev) => ({
                    ...prev,
                    departmentId: e.target.value,
                  }))
                }
                className="min-h-9.5 rounded-xl border border-[#E9B949]/45 bg-white px-2.5 text-xs font-bold text-[#541D27]"
              >
                <option value="all">All Departments</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => fetchAuditLogs(auditFilters)}
                disabled={loadingAudit}
                className="ig-btn-primary min-h-9.5 rounded-xl px-4 text-xs font-bold"
              >
                {loadingAudit ? 'Filtering...' : 'Apply'}
              </button>
            </div>
          </div>

          {auditLogs.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No audit logs found"
                description="No audit entries match the current filter."
              />
            </div>
          ) : (
            <div className="w-full overflow-x-auto">
              <table className="w-full min-w-[700px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED]">
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Action
                    </th>
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Summary
                    </th>
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Department
                    </th>
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Performed By
                    </th>
                    <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                      Timestamp
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2e8d4] bg-white">
                  {auditLogs.map((log) => (
                    <tr key={log._id} className="transition-colors hover:bg-[#FFF9ED]/75">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="rounded-md border border-[#E9B949]/55 bg-[#FFF9ED] px-2 py-0.5 text-[10px] font-bold text-[#541D27] uppercase">
                          {log.action}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-[#541D27]">
                        {log.summary}
                      </td>
                      <td className="px-4 py-3 text-[#75645F]">
                        {log.departmentId || 'System'}
                      </td>
                      <td className="px-4 py-3 text-[#75645F]">
                        {log.performedByName}
                        {log.performedByEmail ? ` (${log.performedByEmail})` : ''}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-[#75645F]">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 6: System & Super Admin-only TEST Data Clearing */}
      {activeTab === 'system' && (
        <div className="space-y-5">
          <section className="ig-card rounded-3xl p-5">
            <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
              System Information
            </h2>
            <div className="mt-3 grid grid-cols-1 gap-3 text-xs">
              <div className="rounded-2xl border border-[#E9B949]/35 bg-[#FFF9ED] p-3.5">
                <p className="text-[11px] font-bold text-[#8F2635] uppercase">
                  Connected Database
                </p>
                <p className="ig-heading mt-1 text-sm font-extrabold text-[#541D27]">
                  {systemInfo?.dbName || '—'}
                </p>
              </div>
            </div>
          </section>

          {canShowTestCleanup ? (
            <section className="rounded-3xl border border-[#8F2635]/25 bg-[#fcf4f5] p-5 shadow-xs">
              <div className="flex items-start gap-3">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#8F2635]" />
                <div className="flex-1">
                  <h3 className="ig-heading text-sm font-extrabold text-[#541D27]">
                    Clear TEST Environment Data (Super Admin Only)
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#75645F]">
                    Permanently deletes all records, CSV upload history, audit logs, and preserved CSV files in the <strong>TEST</strong> environment only. User accounts and department configurations are kept. Production data is strictly isolated and never affected.
                  </p>

                  <form
                    onSubmit={handleClearTestData}
                    className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center"
                  >
                    <input
                      type="text"
                      value={clearPhrase}
                      onChange={(e) => setClearPhrase(e.target.value)}
                      placeholder="Type: CLEAR TEST DATA"
                      className="min-h-10 flex-1 rounded-xl border border-[#8F2635]/30 bg-white px-3 text-xs font-medium text-[#541D27] focus:border-[#8F2635] focus:outline-none sm:max-w-xs"
                    />
                    <button
                      type="submit"
                      disabled={clearingTest || clearPhrase !== 'CLEAR TEST DATA'}
                      className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl bg-[#8F2635] px-4 py-2 text-xs font-bold text-white hover:bg-[#541D27] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {clearingTest ? 'Clearing TEST Data...' : 'Clear TEST Data'}
                    </button>
                  </form>
                </div>
              </div>
            </section>
          ) : (
            <section className="ig-card rounded-3xl p-5 text-xs text-[#75645F]">
              <p className="font-bold text-[#541D27]">
                Test Data Cleanup Unavailable
              </p>
              <p className="mt-1">
                Test data cleanup is strictly disabled in the production environment and restricted to Super Admins in TEST mode.
              </p>
            </section>
          )}
        </div>
      )}

      {/* User Create / Edit Modal */}
      {userModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3a1119]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E9B949]/45 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E9B949]/30 bg-gradient-to-r from-white to-[#FFF9ED] px-5 py-4">
              <h3 className="ig-heading text-base font-extrabold text-[#541D27]">
                {editingUser ? 'Edit User Account' : 'Create User Account'}
              </h3>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl text-[#75645F] hover:bg-white hover:text-[#541D27]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="space-y-4 p-5">
              {userFormError && (
                <p className="rounded-xl border border-[#8F2635]/25 bg-[#fcf4f5] px-3 py-2 text-xs font-semibold text-[#8F2635]">
                  {userFormError}
                </p>
              )}

              <div>
                <label className="mb-1 block text-xs font-bold text-[#541D27]">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={userForm.name}
                  onChange={(e) =>
                    setUserForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27] focus:border-[#E9B949] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#541D27]">
                  Email Address *
                </label>
                <input
                  type="email"
                  required
                  disabled={Boolean(editingUser)}
                  value={userForm.email}
                  onChange={(e) =>
                    setUserForm((prev) => ({ ...prev, email: e.target.value }))
                  }
                  className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27] disabled:bg-[#f6f1eb]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#541D27]">
                  {editingUser
                    ? 'New Password (leave blank to keep existing)'
                    : 'Password (min 8 chars) *'}
                </label>
                <input
                  type="password"
                  required={!editingUser}
                  minLength={editingUser ? 0 : 8}
                  value={userForm.password}
                  onChange={(e) =>
                    setUserForm((prev) => ({ ...prev, password: e.target.value }))
                  }
                  className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27] focus:border-[#E9B949] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#541D27]">
                  Role *
                </label>
                <select
                  value={userForm.role}
                  onChange={(e) =>
                    setUserForm((prev) => ({ ...prev, role: e.target.value }))
                  }
                  className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs font-semibold text-[#541D27]"
                >
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              {userForm.role !== 'super_admin' && (
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-[#541D27]">
                    Assigned Departments
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => toggleUserDepartment('*')}
                      className={`rounded-full border px-3 py-1 text-xs font-bold ${
                        userForm.assignedDepartments.includes('*')
                          ? 'border-[#541D27] bg-[#541D27] text-[#F7D982]'
                          : 'border-[#E9B949]/45 bg-[#FFF9ED] text-[#541D27]'
                      }`}
                    >
                      All Departments (*)
                    </button>
                    {departments.map((d) => {
                      const active = userForm.assignedDepartments.includes(d.id);
                      return (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => toggleUserDepartment(d.id)}
                          className={`rounded-full border px-3 py-1 text-xs font-bold ${
                            active
                              ? 'border-[#541D27] bg-[#541D27] text-[#F7D982]'
                              : 'border-[#E9B949]/45 bg-[#FFF9ED] text-[#541D27]'
                          }`}
                        >
                          {d.shortName || d.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {editingUser && (
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#541D27]">
                  <input
                    type="checkbox"
                    checked={userForm.isActive}
                    onChange={(e) =>
                      setUserForm((prev) => ({
                        ...prev,
                        isActive: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 rounded border-[#E9B949]"
                  />
                  Account Active
                </label>
              )}

              <div className="flex justify-end gap-2.5 border-t border-[#E9B949]/25 pt-4">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="min-h-9.5 rounded-xl border border-[#d9c6a5] bg-white px-4 text-xs font-semibold text-[#541D27]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="ig-btn-primary min-h-9.5 rounded-xl px-4 text-xs font-bold disabled:opacity-60"
                >
                  {savingUser ? 'Saving...' : 'Save User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Department Create / Edit Modal */}
      {deptModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3a1119]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#E9B949]/45 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#E9B949]/30 bg-gradient-to-r from-white to-[#FFF9ED] px-5 py-4">
              <h3 className="ig-heading text-base font-extrabold text-[#541D27]">
                {editingDept ? 'Edit Department' : 'Create Department'}
              </h3>
              <button
                type="button"
                onClick={() => setDeptModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-xl text-[#75645F] hover:bg-white hover:text-[#541D27]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDept} className="space-y-4 p-5">
              {deptFormError && (
                <p className="rounded-xl border border-[#8F2635]/25 bg-[#fcf4f5] px-3 py-2 text-xs font-semibold text-[#8F2635]">
                  {deptFormError}
                </p>
              )}

              <div>
                <label className="mb-1 block text-xs font-bold text-[#541D27]">
                  Department Name *
                </label>
                <input
                  type="text"
                  required
                  value={deptForm.name}
                  onChange={(e) =>
                    setDeptForm((prev) => ({ ...prev, name: e.target.value }))
                  }
                  className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27] focus:border-[#E9B949] focus:bg-white focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#541D27]">
                    Short Name
                  </label>
                  <input
                    type="text"
                    value={deptForm.shortName}
                    onChange={(e) =>
                      setDeptForm((prev) => ({ ...prev, shortName: e.target.value }))
                    }
                    className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-bold text-[#541D27]">
                    Code
                  </label>
                  <input
                    type="text"
                    value={deptForm.code}
                    onChange={(e) =>
                      setDeptForm((prev) => ({ ...prev, code: e.target.value }))
                    }
                    placeholder="e.g., DEPT-07"
                    className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#541D27]">
                  CSV Format Name
                </label>
                <input
                  type="text"
                  value={deptForm.csvFormatName}
                  onChange={(e) =>
                    setDeptForm((prev) => ({
                      ...prev,
                      csvFormatName: e.target.value,
                    }))
                  }
                  placeholder="e.g., Total Summary CSV"
                  className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 px-3 text-xs text-[#541D27]"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#541D27]">
                  Description
                </label>
                <textarea
                  rows={3}
                  value={deptForm.description}
                  onChange={(e) =>
                    setDeptForm((prev) => ({ ...prev, description: e.target.value }))
                  }
                  className="w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 p-3 text-xs text-[#541D27]"
                />
              </div>

              <div className="flex justify-end gap-2.5 border-t border-[#E9B949]/25 pt-4">
                <button
                  type="button"
                  onClick={() => setDeptModalOpen(false)}
                  className="min-h-9.5 rounded-xl border border-[#d9c6a5] bg-white px-4 text-xs font-semibold text-[#541D27]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingDept}
                  className="ig-btn-primary min-h-9.5 rounded-xl px-4 text-xs font-bold disabled:opacity-60"
                >
                  {savingDept ? 'Saving...' : 'Save Department'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <DeleteUploadModal
        uploadItem={deleteUploadTarget}
        departmentName={
          departments.find((d) => d.id === deleteUploadTarget?.departmentId)?.name ||
          deleteUploadTarget?.departmentId ||
          ''
        }
        deleting={deletingUpload}
        errorMsg={deleteUploadError}
        onCancel={() => {
          if (!deletingUpload) {
            setDeleteUploadTarget(null);
            setDeleteUploadError('');
          }
        }}
        onConfirm={handleConfirmDeleteUpload}
      />
    </div>
  );
}
