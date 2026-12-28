import { AlertCircle, Leaf, Lock, Mail, RefreshCw, ShieldCheck, User } from 'lucide-react';
import { useState } from 'react';
import { useDashboard } from '../context/useDashboard';

export default function LoginPage() {
  const {
    login,
    setupAdmin,
    authInitialized,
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
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#FFF9ED] px-4 py-8">
      {/* Subtle warm golden & muted berry background glows */}
      <div
        className="pointer-events-none absolute -top-28 -left-24 h-96 w-96 rounded-full bg-[#F7D982]/35 blur-3xl"
        aria-hidden="true"
      />
      <div
        className="pointer-events-none absolute -right-24 -bottom-28 h-96 w-96 rounded-full bg-[#8F2635]/10 blur-3xl"
        aria-hidden="true"
      />

      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-[#E9B949]/45 bg-white shadow-[0_24px_60px_-20px_rgba(84,29,39,0.22)]">
        {/* Golden-Yellow Brand Banner Header */}
        <div className="ig-hero-gold relative border-b border-[#c79526]/40 px-6 py-5 sm:px-8">
          <Leaf
            className="pointer-events-none absolute -right-3 -bottom-3 h-20 w-20 text-[#541D27]/10"
            aria-hidden="true"
          />
          <div className="relative flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#541D27] text-[#F7D982] shadow-md ring-2 ring-[#FFF9ED]/60">
                <ShieldCheck className="h-5.5 w-5.5" />
              </div>
              <div>
                <p className="ig-heading text-base font-black tracking-wider text-[#541D27]">
                  IG INTERNATIONAL
                </p>
                <p className="text-[10px] font-extrabold tracking-[0.16em] text-[#541D27]/80 uppercase">
                  Management Dashboard
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="p-6 sm:p-8">
          <h1 className="ig-heading text-xl font-extrabold text-[#541D27] sm:text-2xl">
            {isSetupMode ? 'Initialize Super Admin Account' : 'Sign In to Dashboard'}
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-[#75645F]">
            {isSetupMode
              ? 'No accounts exist in this database yet. Create the primary Super Admin account to initialize access control.'
              : 'Enter your assigned credentials to access permitted departments and reports.'}
          </p>

          {backendError && (
            <div className="mt-4 rounded-2xl border border-[#8F2635]/25 bg-[#fcf4f5] p-3 text-xs text-[#8F2635]">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="flex-1">
                  <p className="font-bold">Backend Connection Unavailable</p>
                  <p className="mt-0.5 text-[#541D27]">{backendError}</p>
                  <button
                    type="button"
                    onClick={bootstrapAuth}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg border border-[#8F2635]/30 bg-white px-2.5 py-1 text-[11px] font-bold text-[#8F2635] hover:bg-[#fcf4f5]"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry Connection
                  </button>
                </div>
              </div>
            </div>
          )}

          {error && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#8F2635]/25 bg-[#fcf4f5] px-3 py-2.5 text-xs font-semibold text-[#8F2635]">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {isSetupMode && (
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#541D27]">
                  Full Name
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8F2635]" />
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g., System Administrator"
                    className="min-h-10.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 pr-3 pl-9 text-sm text-[#541D27] focus:border-[#E9B949] focus:bg-white focus:ring-2 focus:ring-[#F7D982]/50 focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-xs font-bold text-[#541D27]">
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8F2635]" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@iginternational.net"
                  className="min-h-10.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 pr-3 pl-9 text-sm text-[#541D27] focus:border-[#E9B949] focus:bg-white focus:ring-2 focus:ring-[#F7D982]/50 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-bold text-[#541D27]">
                Password {isSetupMode && <span className="font-normal text-[#75645F]">(min 8 chars)</span>}
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8F2635]" />
                <input
                  type="password"
                  required
                  minLength={isSetupMode ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="min-h-10.5 w-full rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED]/50 pr-3 pl-9 text-sm text-[#541D27] focus:border-[#E9B949] focus:bg-white focus:ring-2 focus:ring-[#F7D982]/50 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || Boolean(backendError)}
              className="ig-btn-primary flex min-h-11 w-full items-center justify-center rounded-xl px-4 py-2.5 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60"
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
    </div>
  );
}
