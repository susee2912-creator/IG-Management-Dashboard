import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useDashboard } from '../../context/useDashboard';
import LoginPage from '../../pages/LoginPage';

export function AuthGate({ children }) {
  const { user, authLoading } = useDashboard();

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm font-medium text-slate-600">
        Loading IG International Dashboard...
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
      <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-16 text-center shadow-xs">
        <ShieldAlert className="h-8 w-8 text-rose-600" />
        <h2 className="mt-3 text-lg font-bold text-navy-900">Access Restricted</h2>
        <p className="mt-1 max-w-md text-xs text-slate-600">
          Your account role does not have permission to view or perform actions on this page.
        </p>
        <Link
          to="/"
          className="mt-5 inline-flex min-h-9 items-center rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800"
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
      <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-16 text-center shadow-xs">
        <ShieldAlert className="h-8 w-8 text-rose-600" />
        <h2 className="mt-3 text-lg font-bold text-navy-900">
          Department Access Denied
        </h2>
        <p className="mt-1 max-w-md text-xs text-slate-600">
          You have not been assigned permission for this department. Contact a Super Admin if you require access.
        </p>
        <Link
          to="/"
          className="mt-5 inline-flex min-h-9 items-center rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800"
        >
          Return to Overview
        </Link>
      </div>
    );
  }

  return children;
}
