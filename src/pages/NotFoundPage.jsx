import { ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function NotFoundPage() {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-white px-6 py-16 text-center shadow-xs">
      <p className="text-xs font-semibold tracking-wider text-orchard-700 uppercase">
        404 • Route Not Found
      </p>
      <h1 className="mt-2 text-2xl font-bold text-navy-900">
        Dashboard Page Unavailable
      </h1>
      <p className="mt-2 max-w-md text-sm text-slate-600">
        The requested section could not be found. Return to the Executive
        Overview to navigate across IG International departments.
      </p>
      <Link
        to="/"
        className="mt-6 inline-flex min-h-10 items-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Overview
      </Link>
    </div>
  );
}
