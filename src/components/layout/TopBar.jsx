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
  '/sales': 'Sales & Distribution',
  '/inventory': 'Cold-Chain Inventory',
  '/import-procurement': 'Imports & Procurement',
  '/logistics': 'Fleet & Logistics',
  '/finance': 'Finance & Treasury',
  '/hr-workforce': 'HR & Workforce',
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
    <header className="relative z-30 flex h-17 shrink-0 items-center justify-between gap-3 border-b border-[#E9B949]/35 bg-[#FFF9ED]/92 px-4 shadow-[0_4px_20px_-14px_rgba(84,29,39,0.16)] backdrop-blur-md sm:px-6">
      {/* Left: Mobile hamburger + Page context */}
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => setIsMobileMenuOpen(true)}
          aria-label="Open navigation menu"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E9B949]/45 bg-white text-[#541D27] transition-colors hover:border-[#E9B949] hover:bg-[#fff4d4] lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="min-w-0">
          <div className="hidden items-center gap-2 sm:flex">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-[#8F2635] uppercase">
              <span className="h-2 w-2 rounded-full bg-[#E9B949] ring-2 ring-[#F7D982]/60" />
              IG International
            </span>
          </div>
          <h2 className="ig-heading truncate text-base font-extrabold tracking-tight text-[#541D27] sm:text-lg">
            {currentTitle}
          </h2>
        </div>
      </div>

      {/* Right: Date selector, Profile menu */}
      <div
        ref={menuContainerRef}
        className="relative flex shrink-0 items-center gap-2 sm:gap-3"
      >
        <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#E9B949]/45 bg-white px-2.5 py-1.5 text-xs text-[#541D27] shadow-2xs transition-colors hover:border-[#E9B949] hover:bg-[#fff9eb] sm:px-3.5">
          <Calendar className="h-4 w-4 shrink-0 text-[#8F2635]" />
          <span className="sr-only">Global date range selector</span>
          <select
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value)}
            className="max-w-[115px] cursor-pointer truncate bg-transparent text-xs font-bold text-[#541D27] focus:outline-none sm:max-w-none"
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
            className="flex min-h-10 items-center gap-2.5 rounded-xl border border-[#E9B949]/45 bg-white px-2.5 py-1.5 text-left shadow-2xs transition-all hover:border-[#E9B949] hover:bg-[#fff9eb]"
          >
            <div className="flex h-7.5 w-7.5 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-xs ring-1 ring-[#E9B949]/50">
              <UserCircle2 className="h-4.5 w-4.5" />
            </div>
            <div className="hidden md:block">
              <p className="text-xs font-bold leading-tight text-[#541D27]">
                {user?.name || user?.email || 'Authenticated User'}
              </p>
              <p className="text-[10px] leading-tight font-semibold text-[#75645F]">
                {roleLabel}
              </p>
            </div>
            <ChevronDown className="hidden h-3.5 w-3.5 text-[#75645F] sm:block" />
          </button>

          {openMenu === 'profile' && (
            <div className="absolute top-12 right-0 z-40 w-64 rounded-2xl border border-[#E9B949]/45 bg-white p-2 shadow-xl shadow-[#541D27]/12">
              <div className="rounded-xl bg-[#FFF9ED] px-3 py-2.5">
                <p className="text-xs font-bold text-[#541D27]">
                  {user?.name}
                </p>
                <p className="mt-0.5 text-[11px] text-[#75645F]">
                  {user?.email}
                </p>
                <p className="mt-1.5 inline-block rounded-full border border-[#E9B949]/50 bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#8F2635]">
                  {roleLabel}
                </p>
              </div>
              <div className="mt-1.5 space-y-1">
                {(user?.role === 'super_admin' ||
                  user?.role === 'department_staff') && (
                  <Link
                    to="/data-upload"
                    onClick={() => setOpenMenu(null)}
                    className="flex min-h-9 items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#541D27] transition-colors hover:bg-[#FFF9ED] hover:text-[#8F2635]"
                  >
                    <Upload className="h-4 w-4 text-[#8F2635]" />
                    Data Upload
                  </Link>
                )}
                {user?.role === 'super_admin' && (
                  <Link
                    to="/administration"
                    onClick={() => setOpenMenu(null)}
                    className="flex min-h-9 items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-[#541D27] transition-colors hover:bg-[#FFF9ED] hover:text-[#8F2635]"
                  >
                    <ShieldCheck className="h-4 w-4 text-[#c79526]" />
                    Administration Settings
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    logout();
                  }}
                  className="flex min-h-9 w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-[#8F2635] transition-colors hover:bg-[#fcf4f5]"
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
