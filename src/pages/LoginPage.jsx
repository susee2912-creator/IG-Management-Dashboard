import { AlertCircle, Lock, Mail, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { useState } from 'react';
import { useDashboard } from '../context/useDashboard';

export default function LoginPage() {
  const {
    login,
    setupAdmin,
    authInitialized,
    systemEnv,
    backendError,
    bootstrapAuth,
  } = useDashboard();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const isSetupMode = !authInitialized;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (isSetupMode) {
        await setupAdmin(name, email, password);
      } else {
        await login(email, password);
      }
    } catch (err) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-8">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-6 flex items-center justify-between gap-3 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-navy-900 text-white shadow-xs">
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
            </div>
            <div>
              <p className="text-sm font-bold tracking-wider text-navy-900">
                IG INTERNATIONAL
              </p>
              <p className="text-[11px] font-medium text-slate-500 uppercase">
                Management Dashboard
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase ${
              systemEnv === 'production'
                ? 'border-orchard-700/25 bg-orchard-50 text-orchard-700'
                : 'border-amber-300 bg-amber-50 text-amber-800'
            }`}
          >
            {systemEnv === 'production' ? 'Production' : 'Test Env'}
          </span>
        </div>

        <h1 className="text-lg font-bold text-navy-900 sm:text-xl">
          {isSetupMode ? 'Initialize Super Admin Account' : 'Sign In to Dashboard'}
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          {isSetupMode
            ? 'No accounts exist in this database yet. Create the primary Super Admin account to initialize access control.'
            : 'Enter your assigned credentials to access permitted departments and reports.'}
        </p>

        {backendError && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="flex-1">
                <p className="font-semibold">Backend Connection Unavailable</p>
                <p className="mt-0.5 text-rose-700">{backendError}</p>
                <button
                  type="button"
                  onClick={bootstrapAuth}
                  className="mt-2 inline-flex items-center gap-1 rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                >
                  <RefreshCw className="h-3 w-3" />
                  Retry Connection
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-700">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {isSetupMode && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-navy-900">
                Full Name
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., System Administrator"
                  className="min-h-10 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-9 text-sm text-slate-900 focus:border-navy-800 focus:outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-navy-900">
              Email Address
            </label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@iginternational.net"
                className="min-h-10 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-9 text-sm text-slate-900 focus:border-navy-800 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-navy-900">
              Password {isSetupMode && <span className="font-normal text-slate-500">(min 8 chars)</span>}
            </label>
            <div className="relative">
              <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="password"
                required
                minLength={isSetupMode ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="min-h-10 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-9 text-sm text-slate-900 focus:border-navy-800 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting || Boolean(backendError)}
            className="flex min-h-10 w-full items-center justify-center rounded-lg bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? isSetupMode
                ? 'Creating Super Admin...'
                : 'Signing In...'
              : isSetupMode
                ? 'Create Super Admin & Continue'
                : 'Sign In'}
          </button>
        </form>
      </div>
    </div>
  );
}
