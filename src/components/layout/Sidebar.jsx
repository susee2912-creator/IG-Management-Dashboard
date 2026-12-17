import {
  Bot,
  ChevronLeft,
  ChevronRight,
  Landmark,
  LayoutDashboard,
  Settings,
  Ship,
  ThermometerSnowflake,
  TrendingUp,
  Truck,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useDashboard } from '../../context/useDashboard';

const SIDEBAR_ITEMS = [
  { label: 'Overview', to: '/', icon: LayoutDashboard, deptId: null },
  {
    label: 'Sales',
    to: '/sales',
    icon: TrendingUp,
    deptId: 'sales',
  },
  {
    label: 'Inventory',
    to: '/inventory',
    icon: ThermometerSnowflake,
    deptId: 'inventory',
  },
  {
    label: 'Imports',
    to: '/import-procurement',
    icon: Ship,
    deptId: 'import-procurement',
  },
  {
    label: 'Logistics',
    to: '/logistics',
    icon: Truck,
    deptId: 'logistics',
  },
  { label: 'Finance', to: '/finance', icon: Landmark, deptId: 'finance' },
  {
    label: 'HR',
    to: '/hr-workforce',
    icon: Users,
    deptId: 'hr-workforce',
  },
  {
    label: 'AI Assistant',
    to: '/ai-assistant',
    icon: Bot,
    deptId: null,
  },
  {
    label: 'Data Upload',
    to: '/data-upload',
    icon: Upload,
    deptId: null,
    roles: ['super_admin', 'department_staff'],
  },
  {
    label: 'Administration',
    to: '/administration',
    icon: Settings,
    deptId: null,
    roles: ['super_admin'],
  },
];

function BrandLogo({ collapsed }) {
  return (
    <div className="flex items-center gap-3 overflow-hidden">
      <div
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-navy-800 shadow-xs"
        aria-label="IG International Logo"
      >
        <svg
          viewBox="0 0 32 32"
          className="h-5 w-5"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <circle cx="16" cy="16" r="11" stroke="#cbd5e1" strokeWidth="1.8" />
          <path
            d="M16 5C19 9 20.5 12.5 20.5 16C20.5 19.5 19 23 16 27C13 23 11.5 19.5 11.5 16C11.5 12.5 13 9 16 5Z"
            stroke="#cbd5e1"
            strokeWidth="1.5"
          />
          <path
            d="M6.5 16H25.5"
            stroke="#cbd5e1"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M16 12C17.8 9.5 21 8.5 24 9.2C23.4 12.2 21.4 14.4 18.2 14.8"
            fill="#22c55e"
          />
        </svg>
      </div>

      {!collapsed && (
        <div className="min-w-0">
          <p className="truncate text-sm font-bold tracking-wider text-white">
            IG INTERNATIONAL
          </p>
          <p className="truncate text-[10px] font-medium tracking-wide text-slate-300 uppercase">
            Management Portal
          </p>
        </div>
      )}
    </div>
  );
}

export default function Sidebar() {
  const {
    departments,
    user,
    systemEnv,
    isSidebarCollapsed,
    setIsSidebarCollapsed,
    isMobileMenuOpen,
    setIsMobileMenuOpen,
  } = useDashboard();

  const isDepartmentEnabled = (deptId) => {
    if (!deptId) return true;
    const match = departments.find((d) => d.id === deptId);
    return match ? match.enabled !== false : true;
  };

  const canSeeNavItem = (item) => {
    if (!user) return false;
    if (item.roles && !item.roles.includes(user.role)) {
      return false;
    }
    if (item.deptId) {
      if (user.role === 'super_admin') return true;
      const allowed = user.assignedDepartments || [];
      return allowed.includes('*') || allowed.includes(item.deptId);
    }
    return true;
  };

  const visibleItems = SIDEBAR_ITEMS.filter(canSeeNavItem);

  const renderNavLinks = (collapsed, onNavigate) => (
    <nav
      aria-label="Primary Sidebar Navigation"
      className="flex-1 space-y-1 overflow-y-auto px-2.5 py-4"
    >
      {visibleItems.map((item) => {
        const Icon = item.icon;
        const enabled = isDepartmentEnabled(item.deptId);

        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            onClick={onNavigate}
            title={collapsed ? item.label : undefined}
            className={({ isActive }) =>
              [
                'group flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 text-xs font-medium transition-colors sm:text-sm',
                isActive
                  ? 'bg-white/12 text-white shadow-xs ring-1 ring-white/15'
                  : 'text-slate-300 hover:bg-white/8 hover:text-white',
                collapsed ? 'justify-center px-2' : '',
                !enabled ? 'opacity-55' : '',
              ].join(' ')
            }
          >
            {({ isActive }) => (
              <>
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive
                      ? 'text-emerald-400'
                      : 'text-slate-400 group-hover:text-emerald-300'
                  }`}
                />
                {!collapsed && (
                  <span className="flex flex-1 items-center justify-between gap-2 truncate">
                    <span className="truncate">{item.label}</span>
                    {!enabled && (
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-normal text-slate-300">
                        Off
                      </span>
                    )}
                  </span>
                )}
              </>
            )}
          </NavLink>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden border-r border-navy-950 bg-navy-900 text-white transition-[width] duration-200 lg:flex lg:shrink-0 lg:flex-col ${
          isSidebarCollapsed ? 'w-20' : 'w-64'
        }`}
      >
        <div
          className={`flex h-16 items-center border-b border-white/10 px-4 ${
            isSidebarCollapsed ? 'justify-center' : 'justify-between'
          }`}
        >
          <BrandLogo collapsed={isSidebarCollapsed} />
        </div>

        {renderNavLinks(isSidebarCollapsed, undefined)}

        <div className="border-t border-white/10 p-3">
          <button
            type="button"
            onClick={() => setIsSidebarCollapsed((prev) => !prev)}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10"
            aria-label={
              isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'
            }
          >
            {isSidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <>
                <ChevronLeft className="h-4 w-4" />
                <span>Collapse Sidebar</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {isMobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-navy-950/50 backdrop-blur-[1px]"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-navy-900 text-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
              <BrandLogo collapsed={false} />
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {renderNavLinks(false, () => setIsMobileMenuOpen(false))}

            <div className="border-t border-white/10 px-4 py-3 text-[11px] text-slate-300 uppercase">
              {systemEnv === 'production'
                ? 'Production Environment'
                : 'Test Environment'}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
