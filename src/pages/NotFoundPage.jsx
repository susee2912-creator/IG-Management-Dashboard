import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div className="ig-card flex flex-col items-center justify-center rounded-3xl px-6 py-16 text-center">
      <p className="rounded-full border border-[#E9B949]/60 bg-[#FFF9ED] px-3 py-1 text-xs font-bold tracking-wider text-[#8F2635] uppercase">
        404 • Route Not Found
      </p>
      <h1 className="ig-heading mt-3 text-2xl font-extrabold text-[#541D27]">
        Dashboard Page Unavailable
      </h1>
      <p className="mt-2 max-w-md text-sm text-[#75645F]">
        The requested section could not be found. Return to the Executive
        Overview to navigate across IG International departments.
      </p>
      <Link
        to="/"
        className="ig-btn-primary mt-6 inline-flex min-h-10 items-center gap-2 rounded-xl px-5 py-2 text-xs font-bold"
      >
        <ArrowLeft className="h-4 w-4 text-[#F7D982]" />
        Back to Overview
      </Link>
    </div>
  );
}
