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

const SIDEBAR_GROUPS = [
  {
    groupLabel: 'Command',
    items: [
      {
        label: 'Overview',
        to: '/',
        icon: LayoutDashboard,
        deptId: null,
        iconColor: 'text-[#F7D982]',
        iconBg: 'bg-[#E9B949]/18 ring-1 ring-[#E9B949]/35',
        accentDot: 'bg-[#8F2635]',
      },
      {
        label: 'AI Assistant',
        to: '/ai-assistant',
        icon: Bot,
        deptId: null,
        iconColor: 'text-[#F7D982]',
        iconBg: 'bg-white/10 ring-1 ring-[#F7D982]/25',
        accentDot: 'bg-[#541D27]',
      },
    ],
  },
  {
    groupLabel: 'Departments',
    items: [
      {
        label: 'Sales',
        to: '/sales',
        icon: TrendingUp,
        deptId: 'sales',
        iconColor: 'text-[#F7D982]',
        iconBg: 'bg-[#E9B949]/16 ring-1 ring-[#E9B949]/30',
        accentDot: 'bg-[#8F2635]',
      },
      {
        label: 'Inventory',
        to: '/inventory',
        icon: ThermometerSnowflake,
        deptId: 'inventory',
        iconColor: 'text-[#f3c4cb]',
        iconBg: 'bg-[#8F2635]/45 ring-1 ring-[#f3c4cb]/25',
        accentDot: 'bg-[#541D27]',
      },
      {
        label: 'Imports',
        to: '/import-procurement',
        icon: Ship,
        deptId: 'import-procurement',
        iconColor: 'text-[#F7D982]',
        iconBg: 'bg-[#E9B949]/16 ring-1 ring-[#E9B949]/30',
        accentDot: 'bg-[#8F2635]',
      },
      {
        label: 'Logistics',
        to: '/logistics',
        icon: Truck,
        deptId: 'logistics',
        iconColor: 'text-[#f3c4cb]',
        iconBg: 'bg-[#8F2635]/45 ring-1 ring-[#f3c4cb]/25',
        accentDot: 'bg-[#541D27]',
      },
      {
        label: 'Finance',
        to: '/finance',
        icon: Landmark,
        deptId: 'finance',
        iconColor: 'text-[#F7D982]',
        iconBg: 'bg-[#E9B949]/16 ring-1 ring-[#E9B949]/30',
        accentDot: 'bg-[#8F2635]',
      },
      {
        label: 'HR',
        to: '/hr-workforce',
        icon: Users,
        deptId: 'hr-workforce',
        iconColor: 'text-[#f3c4cb]',
        iconBg: 'bg-[#8F2635]/45 ring-1 ring-[#f3c4cb]/25',
        accentDot: 'bg-[#541D27]',
      },
    ],
  },
  {
    groupLabel: 'Workspace',
    items: [
      {
        label: 'Data Upload',
        to: '/data-upload',
        icon: Upload,
        deptId: null,
        roles: ['super_admin', 'department_staff'],
        iconColor: 'text-[#F7D982]',
        iconBg: 'bg-[#E9B949]/16 ring-1 ring-[#E9B949]/30',
        accentDot: 'bg-[#8F2635]',
      },
      {
        label: 'Administration',
        to: '/administration',
        icon: Settings,
        deptId: null,
        roles: ['super_admin'],
        iconColor: 'text-[#f3c4cb]',
        iconBg: 'bg-[#8F2635]/45 ring-1 ring-[#f3c4cb]/25',
        accentDot: 'bg-[#541D27]',
      },
    ],
  },
];

function BrandLogo({ collapsed }) {
  return (
    <div className="flex items-center gap-3 overflow-hidden">
      <div
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#541D27] text-[#F7D982] shadow-md ring-2 ring-[#FFF9ED]/60"
        aria-label="IG International Logo"
      >
        <svg
          viewBox="0 0 32 32"
          className="h-6 w-6"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <circle cx="15" cy="17" r="9.5" stroke="#E9B949" strokeWidth="1.9" />
          <path
            d="M15 7.5C17.6 10.7 19 13.8 19 17C19 20.2 17.6 23.3 15 26.5C12.4 23.3 11 20.2 11 17C11 13.8 12.4 10.7 15 7.5Z"
            stroke="#FFF9ED"
            strokeWidth="1.4"
          />
          <path
            d="M6.5 17H23.5"
            stroke="#FFF9ED"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
          <path
            d="M16.5 9.5C18.5 6 22.8 4.8 26.5 5.6C25.6 9.3 23 11.8 19 12.2"
            fill="#F7D982"
          />
          <circle cx="23.5" cy="22.5" r="3" fill="#8F2635" stroke="#F7D982" strokeWidth="1" />
        </svg>
      </div>

      {!collapsed && (
        <div className="min-w-0">
          <p className="ig-heading truncate text-[15px] font-black tracking-wide text-[#541D27]">
            IG INTERNATIONAL
          </p>
          <p className="truncate text-[10px] font-extrabold tracking-[0.18em] text-[#541D27]/80 uppercase">
            Fresh Global Trade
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

  const renderNavLinks = (collapsed, onNavigate) => (
    <nav
      aria-label="Primary Sidebar Navigation"
      className="ig-sidebar-scroll min-h-0 flex-1 space-y-5 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-4"
    >
      {SIDEBAR_GROUPS.map((group) => {
        const visibleInGroup = group.items.filter(canSeeNavItem);
        if (visibleInGroup.length === 0) return null;

        return (
          <div key={group.groupLabel} className="space-y-1.5">
            {!collapsed && (
              <div className="flex items-center gap-2 px-2.5">
                <span className="h-1 w-3 rounded-full bg-[#E9B949]/85" aria-hidden="true" />
                <p className="text-[10px] font-extrabold tracking-[0.16em] text-[#F7D982]/80 uppercase">
                  {group.groupLabel}
                </p>
              </div>
            )}
            {visibleInGroup.map((item) => {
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
                      'group relative flex min-h-11 items-center gap-3 rounded-xl px-2.5 py-2 text-xs transition-all duration-150 sm:text-sm',
                      isActive
                        ? 'bg-gradient-to-r from-[#F7D982] to-[#E9B949] font-bold text-[#541D27] shadow-[0_10px_22px_-10px_rgba(233,185,73,0.7)] ring-1 ring-[#FFF9ED]/60'
                        : 'font-medium text-[#f3e6e4] hover:translate-x-0.5 hover:bg-white/8 hover:text-[#FFF9ED]',
                      collapsed ? 'justify-center px-2 hover:translate-x-0' : '',
                      !enabled ? 'opacity-55' : '',
                    ].join(' ')
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && !collapsed && (
                        <span
                          className="absolute top-2 bottom-2 -left-1.5 w-1.5 rounded-full bg-[#F7D982] shadow-[0_0_8px_rgba(247,217,130,0.9)]"
                          aria-hidden="true"
                        />
                      )}
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-all ${
                          isActive
                            ? 'bg-[#541D27] text-[#F7D982] shadow-sm'
                            : `${item.iconBg} ${item.iconColor} group-hover:scale-105 group-hover:bg-white/15`
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                      </span>
                      {!collapsed && (
                        <span className="flex flex-1 items-center justify-between gap-2 truncate">
                          <span className="truncate">{item.label}</span>
                          <span className="flex items-center gap-1.5">
                            {!enabled && (
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                                  isActive
                                    ? 'bg-[#541D27]/15 text-[#541D27]'
                                    : 'bg-white/15 text-[#F7D982]'
                                }`}
                              >
                                Off
                              </span>
                            )}
                            {isActive && (
                              <span
                                className={`h-2 w-2 rounded-full ${item.accentDot} ring-2 ring-[#541D27]/20`}
                                aria-hidden="true"
                              />
                            )}
                          </span>
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  return (
    <>
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`relative hidden h-full overflow-hidden border-r border-[#3a1119] bg-gradient-to-b from-[#541D27] via-[#47161f] to-[#3a1119] text-[#FFF9ED] shadow-2xl shadow-[#3a1119]/25 transition-[width] duration-200 lg:flex lg:shrink-0 lg:flex-col ${
          isSidebarCollapsed ? 'w-20' : 'w-68'
        }`}
      >
        <div
          className="pointer-events-none absolute -top-16 -right-14 h-52 w-52 rounded-full bg-[#E9B949]/10 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute bottom-16 -left-16 h-48 w-48 rounded-full bg-[#8F2635]/25 blur-3xl"
          aria-hidden="true"
        />

        {/* Golden-Yellow Brand Header */}
        <div
          className={`relative flex h-17 shrink-0 items-center border-b border-[#c79526]/45 bg-gradient-to-r from-[#F7D982] to-[#E9B949] px-4 shadow-md ${
            isSidebarCollapsed ? 'justify-center' : 'justify-between'
          }`}
        >
          <BrandLogo collapsed={isSidebarCollapsed} />
        </div>

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {renderNavLinks(isSidebarCollapsed, undefined)}
        </div>

        <div className="relative shrink-0 border-t border-white/10 p-3">
          <button
            type="button"
            onClick={() => setIsSidebarCollapsed((prev) => !prev)}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#E9B949]/30 bg-white/6 px-3 py-2 text-xs font-semibold text-[#F7D982] transition-all hover:border-[#F7D982]/70 hover:bg-[#E9B949]/15 hover:text-[#FFF9ED]"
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
        <div className="fixed inset-0 z-50 flex overflow-hidden lg:hidden">
          <div
            className="fixed inset-0 bg-[#3a1119]/65 backdrop-blur-[2px]"
            onClick={() => setIsMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-hidden bg-gradient-to-b from-[#541D27] via-[#47161f] to-[#3a1119] text-[#FFF9ED] shadow-2xl">
            <div className="flex h-17 shrink-0 items-center justify-between border-b border-[#c79526]/45 bg-gradient-to-r from-[#F7D982] to-[#E9B949] px-4">
              <BrandLogo collapsed={false} />
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#541D27]/15 text-[#541D27] transition-colors hover:bg-[#541D27]/25"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {renderNavLinks(false, () => setIsMobileMenuOpen(false))}
          </aside>
        </div>
      )}
    </>
  );
}
