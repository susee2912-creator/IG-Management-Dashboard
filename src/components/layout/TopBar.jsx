import {
  Calendar,
  ChevronDown,
  LogOut,
  Menu,
  ShieldCheck,
  Upload,
  UserCircle2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useDashboard } from '../../context/useDashboard';
import { DATE_FILTER_OPTIONS } from '../../data/navigationData';

const ROUTE_TITLES = {
  '/': 'Executive Overview',
  '/sales': 'Sales',
  '/inventory': 'Inventory',
  '/import-procurement': 'Imports',
  '/logistics': 'Logistics',
  '/finance': 'Finance',
  '/hr-workforce': 'HR',
  '/ai-assistant': 'AI Assistant',
  '/data-upload': 'Data Upload',
  '/administration': 'Administration',
};

const ROLE_LABELS = {
  super_admin: 'Super Admin',
  department_staff: 'Department Staff / Manager',
  senior_management: 'Senior Management (Read-Only)',
};

export default function TopBar() {
  const location = useLocation();
  const {
    dateRange,
    setDateRange,
    user,
    logout,
    systemEnv,
    setIsMobileMenuOpen,
  } = useDashboard();

  const [openMenu, setOpenMenu] = useState(null);
  const menuContainerRef = useRef(null);

  const currentTitle =
    ROUTE_TITLES[location.pathname] || 'IG International Dashboard';

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target)
      ) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const roleLabel = ROLE_LABELS[user?.role] || user?.role || 'Account';

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6">
      {/* Left: Mobile hamburger + Page context */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => setIsMobileMenuOpen(true)}
          aria-label="Open navigation menu"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-navy-900 hover:bg-slate-50 lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="min-w-0">
          <div className="hidden items-center gap-2 sm:flex">
            <p className="text-[11px] font-medium tracking-wide text-slate-400 uppercase">
              IG International • Management Dashboard
            </p>
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase ${
                systemEnv === 'production'
                  ? 'border-orchard-700/25 bg-orchard-50 text-orchard-700'
                  : 'border-amber-300 bg-amber-50 text-amber-800'
              }`}
            >
              {systemEnv === 'production' ? 'Production' : 'Test Env'}
            </span>
          </div>
          <h2 className="truncate text-sm font-semibold text-navy-900 sm:text-base">
            {currentTitle}
          </h2>
        </div>
      </div>

      {/* Right: Date selector, Profile menu */}
      <div
        ref={menuContainerRef}
        className="relative flex shrink-0 items-center gap-2 sm:gap-3"
      >
        <label className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700 sm:px-3">
          <Calendar className="h-4 w-4 shrink-0 text-navy-800" />
          <span className="sr-only">Global date range selector</span>
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="max-w-[115px] truncate bg-transparent text-xs font-semibold text-navy-900 focus:outline-none sm:max-w-none"
          >
            {DATE_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        {/* User Profile Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() =>
              setOpenMenu((prev) => (prev === 'profile' ? null : 'profile'))
            }
            aria-label="Open user profile menu"
            aria-expanded={openMenu === 'profile'}
            className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-left transition-colors hover:bg-slate-50"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-navy-900 text-white">
              <UserCircle2 className="h-4.5 w-4.5" />
            </div>
            <div className="hidden md:block">
              <p className="text-xs font-semibold leading-tight text-navy-900">
                {user?.name || user?.email || 'Authenticated User'}
              </p>
              <p className="text-[10px] leading-tight text-slate-500">
                {roleLabel}
              </p>
            </div>
            <ChevronDown className="hidden h-3.5 w-3.5 text-slate-400 sm:block" />
          </button>

          {openMenu === 'profile' && (
            <div className="absolute top-12 right-0 z-40 w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
              <div className="border-b border-slate-100 px-3 py-2.5">
                <p className="text-xs font-semibold text-navy-900">
                  {user?.name}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {user?.email}
                </p>
                <p className="mt-1 inline-block rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-navy-800">
                  {roleLabel}
                </p>
              </div>
              <div className="mt-1 space-y-1">
                {(user?.role === 'super_admin' ||
                  user?.role === 'department_staff') && (
                  <Link
                    to="/data-upload"
                    onClick={() => setOpenMenu(null)}
                    className="flex min-h-9 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-navy-900"
                  >
                    <Upload className="h-4 w-4 text-orchard-700" />
                    Data Upload
                  </Link>
                )}
                {user?.role === 'super_admin' && (
                  <Link
                    to="/administration"
                    onClick={() => setOpenMenu(null)}
                    className="flex min-h-9 items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-navy-900"
                  >
                    <ShieldCheck className="h-4 w-4 text-orchard-700" />
                    Administration Settings
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    logout();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-rose-700 hover:bg-rose-50"
                >
                  <LogOut className="h-4 w-4" />
                  Sign Out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
