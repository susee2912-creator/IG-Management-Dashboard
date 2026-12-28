import { Outlet } from 'react-router-dom';
import Sidebar from '../components/layout/Sidebar';
import TopBar from '../components/layout/TopBar';

export default function DashboardLayout() {
  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#FFF9ED] text-[#541D27]">
      <Sidebar />

      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[radial-gradient(ellipse_at_top_right,_rgba(233,185,73,0.09),_transparent_55%),radial-gradient(ellipse_at_bottom_left,_rgba(143,38,53,0.04),_transparent_55%)]">
        <TopBar />

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
          <div className="flex min-h-full flex-col">
            <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-6 px-4 py-5 sm:px-6 sm:py-6">
              <Outlet />
            </main>

            <footer className="shrink-0 border-t border-[#E9B949]/30 bg-white/85 px-4 py-3 text-xs text-[#75645F] backdrop-blur-xs sm:px-6">
              <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold text-[#541D27]">
                  <span className="h-2 w-2 rounded-full bg-[#E9B949]" />
                  IG International – Fresh Global Trade &amp; Management Suite
                </span>
              </div>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
}
