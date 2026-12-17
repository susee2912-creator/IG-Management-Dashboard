import { Outlet } from 'react-router-dom';
import Sidebar from '../components/layout/Sidebar';
import TopBar from '../components/layout/TopBar';
import { useDashboard } from '../context/useDashboard';

export default function DashboardLayout() {
  const { systemEnv } = useDashboard();

  return (
    <div className="flex min-h-screen w-full overflow-x-hidden bg-slate-50 text-slate-900">
      <Sidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />

        <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-4 py-5 sm:px-6 sm:py-6">
          <Outlet />
        </main>

        <footer className="border-t border-slate-200 bg-white px-4 py-3 text-xs text-slate-500 sm:px-6">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
            <span>IG International – Management Dashboard</span>
            <span className="font-medium text-slate-400">
              Environment:{' '}
              {systemEnv === 'production' ? 'PRODUCTION' : 'TEST'}
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
