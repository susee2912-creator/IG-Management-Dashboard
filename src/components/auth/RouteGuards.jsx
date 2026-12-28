import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useDashboard } from '../../context/useDashboard';
import LoginPage from '../../pages/LoginPage';

export function AuthGate({ children }) {
  const { user, authLoading } = useDashboard();

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FFF9ED] text-sm font-semibold text-[#541D27]">
        <div className="flex items-center gap-3 rounded-2xl border border-[#E9B949]/45 bg-white px-5 py-3.5 shadow-sm">
          <span className="h-3 w-3 animate-pulse rounded-full bg-[#E9B949]" />
          Loading IG International Dashboard...
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  return children;
}

export function RequireRole({ allowedRoles, children }) {
  const { user } = useDashboard();

  if (!user || !allowedRoles.includes(user.role)) {
    return (
      <div className="ig-card flex flex-col items-center justify-center rounded-3xl px-6 py-16 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fcf4f5] text-[#8F2635]">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <h2 className="ig-heading mt-3 text-lg font-extrabold text-[#541D27]">
          Access Restricted
        </h2>
        <p className="mt-1 max-w-md text-xs text-[#75645F]">
          Your account role does not have permission to view or perform actions on this page.
        </p>
        <Link
          to="/"
          className="ig-btn-primary mt-5 inline-flex min-h-10 items-center rounded-xl px-4 py-2 text-xs font-bold"
        >
          Return to Overview
        </Link>
      </div>
    );
  }

  return children;
}

export function RequireDepartmentAccess({ departmentId, children }) {
  const { user } = useDashboard();

  const hasAccess =
    user?.role === 'super_admin' ||
    user?.assignedDepartments?.includes('*') ||
    user?.assignedDepartments?.includes(departmentId);

  if (!hasAccess) {
    return (
      <div className="ig-card flex flex-col items-center justify-center rounded-3xl px-6 py-16 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fcf4f5] text-[#8F2635]">
          <ShieldAlert className="h-7 w-7" />
        </div>
        <h2 className="ig-heading mt-3 text-lg font-extrabold text-[#541D27]">
          Department Access Denied
        </h2>
        <p className="mt-1 max-w-md text-xs text-[#75645F]">
          You have not been assigned permission for this department. Contact a Super Admin if you require access.
        </p>
        <Link
          to="/"
          className="ig-btn-primary mt-5 inline-flex min-h-10 items-center rounded-xl px-4 py-2 text-xs font-bold"
        >
          Return to Overview
        </Link>
      </div>
    );
  }

  return children;
}
