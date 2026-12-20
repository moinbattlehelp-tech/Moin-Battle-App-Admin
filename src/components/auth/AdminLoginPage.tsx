import React, { useState, useEffect, useRef } from 'react';
import { 
  useAdminAuth, 
  formatLockoutDuration
} from '../../context/AdminAuthContext';
import { 
  ShieldCheck, 
  ShieldAlert, 
  Loader2,
  KeyRound,
  Eye,
  EyeOff,
  LogOut,
  CheckCircle2,
  Clock
} from 'lucide-react';
import { MoinBattleLogo } from '../common/MoinBattleLogo';

export const AdminLoginPage: React.FC = () => {
  const { 
    currentUser, 
    isAdmin, 
    isSuperAdmin,
    loginWithGoogle, 
    verifyTwoStepCode, 
    setupInitialTwoStepCode,
    twoStepSetupRequired,
    twoStepFailedAttempts,
    twoStepRemainingSeconds,
    logout, 
    authError, 
    setAuthError, 
    isLoading 
  } = useAdminAuth();

  const [verificationCode, setVerificationCode] = useState('');
  const [confirmSetupCode, setConfirmSetupCode] = useState('');
  const [isVerifyingCode, setIsVerifyingCode] = useState(false);
  // Mask typed 2-step verification code by default to prevent shoulder-surfing
  const [showCodeText, setShowCodeText] = useState(false);
  const codeInputRef = useRef<HTMLInputElement>(null);
  const prevFailedAttemptsRef = useRef<number>(twoStepFailedAttempts);

  const isLockedOut = twoStepRemainingSeconds > 0;
  const isGoogleAuthenticatedStep = Boolean(currentUser && isAdmin);
  const showInitialSetupFlow = isGoogleAuthenticatedStep && twoStepSetupRequired && isSuperAdmin;

  // Clear typed code and refocus input whenever a wrong 2-Step attempt is recorded
  useEffect(() => {
    if (twoStepFailedAttempts > prevFailedAttemptsRef.current) {
      setVerificationCode('');
      setTimeout(() => {
        codeInputRef.current?.focus();
      }, 0);
    }
    prevFailedAttemptsRef.current = twoStepFailedAttempts;
  }, [twoStepFailedAttempts]);

  // Clear stale lockout error once countdown finishes
  useEffect(() => {
    if (!isLockedOut && authError && authError.includes('wrong attempts')) {
      setAuthError(null);
    }
  }, [isLockedOut, authError, setAuthError]);

  const handleTwoStepSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut || isVerifyingCode) return;

    if (showInitialSetupFlow) {
      const cleaned = verificationCode.trim();
      if (cleaned.length < 6) {
        setAuthError('2-Step Verification secret must be at least 6 characters.');
        return;
      }
      if (cleaned !== confirmSetupCode.trim()) {
        setAuthError('Both 2-Step Verification secret fields must match exactly.');
        return;
      }
      setIsVerifyingCode(true);
      try {
        const ok = await setupInitialTwoStepCode(cleaned);
        if (ok) {
          setVerificationCode('');
          setConfirmSetupCode('');
        }
      } finally {
        setIsVerifyingCode(false);
      }
      return;
    }

    setIsVerifyingCode(true);
    try {
      const ok = await verifyTwoStepCode(verificationCode);
      if (!ok) {
        setVerificationCode('');
        setTimeout(() => {
          codeInputRef.current?.focus();
        }, 0);
      }
    } finally {
      setIsVerifyingCode(false);
    }
  };

  const handleGoogleLoginWithCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLockedOut || isVerifyingCode) return;
    const attemptsBefore = twoStepFailedAttempts;
    await loginWithGoogle(verificationCode.trim() || undefined);
    if (twoStepFailedAttempts > attemptsBefore) {
      setVerificationCode('');
    }
  };

  return (
    <div className="min-h-screen bg-[#07090d] text-slate-100 relative overflow-hidden flex flex-col justify-between">
      {/* Subtle tactical gaming grid and restrained ambient lighting */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.6) 1px, transparent 1px)',
          backgroundSize: '48px 48px'
        }}
      />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_60%_50%_at_20%_35%,rgba(245,158,11,0.08),transparent_65%),radial-gradient(ellipse_55%_45%_at_80%_70%,rgba(16,185,129,0.07),transparent_65%)]" />
      <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/40 to-transparent" />

      {/* Main Content Area */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-5 py-10 sm:px-8 lg:px-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Desktop Brand Showcase Column */}
          <section className="hidden lg:flex lg:col-span-6 flex-col justify-center space-y-8 pr-4">
            <div className="flex items-center gap-4">
              <MoinBattleLogo size="xl" className="ring-1 ring-amber-400/20 shadow-xl shadow-amber-500/10" />
              <div className="space-y-1">
                <p className="text-[11px] font-bold tracking-[0.22em] uppercase text-amber-400">
                  ADMIN &amp; STAFF ACCESS ONLY
                </p>
                <p className="text-sm font-medium text-slate-400">
                  Official Tournament Management Portal
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <h1 className="text-5xl xl:text-[54px] font-extrabold tracking-tight leading-[1.02] text-white [text-wrap:balance]">
                MOIN BATTLE
                <span className="block text-xl xl:text-2xl font-bold tracking-[0.16em] text-amber-400 mt-2.5">
                  TOURNAMENT MANAGEMENT
                </span>
              </h1>
              <p className="text-base text-slate-300 leading-relaxed max-w-md pt-1">
                Official Admin &amp; Staff Management Portal for coordinating matches, reviewing player rosters, and overseeing daily tournament operations.
              </p>
            </div>

            <div className="border-t border-slate-800/80 pt-6 grid grid-cols-2 gap-6 max-w-md">
              <div className="space-y-1">
                <h2 className="text-xs font-semibold text-white">Authorized Access Only</h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Exclusively reserved for verified Moin Battle Admin and Staff accounts.
                </p>
              </div>
              <div className="space-y-1">
                <h2 className="text-xs font-semibold text-white">Two-Step Verification</h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Every sign-in requires both Google identity and server-verified 2-step approval.
                </p>
              </div>
            </div>
          </section>

          {/* Login Form Card Column */}
          <section className="lg:col-span-6 w-full max-w-md mx-auto lg:ml-auto lg:mr-0">
            <div className="relative bg-[#0d1118]/95 border border-slate-800 rounded-2xl p-7 sm:p-9 shadow-2xl shadow-black/60 backdrop-blur-md space-y-6">
              {/* Crisp hairline accent along top edge */}
              <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-amber-400/60 to-transparent" />

              {/* Mobile Brand Header */}
              <div className="lg:hidden text-center space-y-3">
                <div className="inline-flex items-center justify-center">
                  <MoinBattleLogo size="xl" className="ring-1 ring-amber-400/20" />
                </div>
                <div className="space-y-1">
                  <p className="text-[10px] font-bold tracking-[0.22em] uppercase text-amber-400">
                    ADMIN &amp; STAFF ACCESS ONLY
                  </p>
                  <h1 className="text-2xl font-extrabold tracking-tight text-white">
                    MOIN BATTLE
                  </h1>
                  <p className="text-xs font-bold tracking-[0.16em] uppercase text-amber-400">
                    TOURNAMENT MANAGEMENT
                  </p>
                  <p className="text-xs text-slate-400 pt-0.5">
                    Official Tournament Management Portal
                  </p>
                </div>
              </div>

              {/* Card Header */}
              <div className="text-center lg:text-left space-y-1.5 border-b border-slate-800/80 pb-5">
                <p className="hidden lg:block text-[11px] font-bold tracking-[0.2em] uppercase text-emerald-400">
                  Moin Battle Tournament Management
                </p>
                <h2 className="text-lg font-bold tracking-tight text-white">
                  Official Admin &amp; Staff Management Portal
                </h2>
                <p className="text-xs font-medium text-slate-400">
                  Authorized Admin &amp; Staff Members Only
                </p>
              </div>

              {/* Authenticated Google Account Indicator (when in Step 2) */}
              {isGoogleAuthenticatedStep && currentUser && (
                <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-xl flex items-center justify-between gap-3 text-left">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-emerald-400">
                        Step 1 Verified · Google Account
                      </div>
                      <div className="text-xs font-semibold text-white truncate">
                        {currentUser.email}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={logout}
                    className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800/80 rounded-lg transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                    title="Switch Google Account"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              )}

              {/* Live Lockout Countdown Timer Notice */}
              {isLockedOut && (
                <div className="p-4 bg-amber-950/50 border border-amber-500/40 rounded-xl text-left flex items-start gap-3">
                  <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-bold text-amber-300">
                        Temporarily Locked ({twoStepFailedAttempts} Failed Tries)
                      </h3>
                      <span className="text-xs font-mono font-bold tabular-nums text-amber-300 shrink-0">
                        {formatLockoutDuration(twoStepRemainingSeconds)}
                      </span>
                    </div>
                    <p className="text-xs text-amber-200/90 mt-1 leading-relaxed">
                      Too many incorrect 2-Step Verification Code attempts. Please wait{' '}
                      <span className="font-bold text-white font-mono tabular-nums">
                        {formatLockoutDuration(twoStepRemainingSeconds)}
                      </span>{' '}
                      before trying again.
                    </p>
                  </div>
                </div>
              )}

              {/* Access Denied / Security Error Notice */}
              {authError && !isLockedOut && (
                <div className="p-4 bg-red-950/45 border border-red-500/40 rounded-xl text-left flex items-start gap-3">
                  <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-red-300">Authentication Failed</h3>
                    <p className="text-xs text-red-200/90 mt-0.5 leading-relaxed">
                      {authError}
                    </p>
                  </div>
                </div>
              )}

              {/* 2-Step Verification Form */}
              <form
                onSubmit={isGoogleAuthenticatedStep ? handleTwoStepSubmit : handleGoogleLoginWithCode}
                className="space-y-4 text-left"
              >
                {showInitialSetupFlow && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 leading-relaxed">
                    <strong>First-Time Security Setup:</strong> Create a strong 2-Step Verification code (minimum 6 characters) to finish securing your portal account.
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="admin-two-step-code"
                      className="block text-xs font-semibold text-slate-200"
                    >
                      {showInitialSetupFlow ? 'Create 2-Step Verification Code' : '2-Step Verification Code'}
                    </label>
                    {isLockedOut && (
                      <span className="text-[11px] font-semibold font-mono tabular-nums text-amber-400">
                        Wait {formatLockoutDuration(twoStepRemainingSeconds)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mb-2.5">
                    {showInitialSetupFlow
                      ? 'Set a secure 2-step verification code for your account.'
                      : 'Enter your secure 2-step verification code.'}
                  </p>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-amber-400/90">
                      <KeyRound className="w-4 h-4" />
                    </div>
                    <input
                      id="admin-two-step-code"
                      ref={codeInputRef}
                      type={showCodeText ? 'text' : 'password'}
                      value={verificationCode}
                      disabled={isLockedOut || isLoading || isVerifyingCode}
                      onChange={(e) => {
                        setVerificationCode(e.target.value);
                        if (authError) setAuthError(null);
                      }}
                      placeholder={
                        isLockedOut
                          ? `Locked for ${formatLockoutDuration(twoStepRemainingSeconds)}...`
                          : showInitialSetupFlow
                          ? 'Enter new 2-step code (min 6 chars)'
                          : 'Enter your 2-step verification code'
                      }
                      autoComplete="off"
                      autoFocus
                      className="w-full pl-10 pr-11 py-3 bg-[#121824] border border-slate-700/80 focus:border-emerald-500 rounded-xl text-sm font-medium text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                    <button
                      type="button"
                      disabled={isLockedOut}
                      onClick={() => setShowCodeText((prev) => !prev)}
                      className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-white cursor-pointer disabled:opacity-40 focus-visible:outline-none"
                      aria-label={showCodeText ? 'Hide verification code' : 'Show verification code'}
                      title={showCodeText ? 'Hide text' : 'Show text'}
                    >
                      {showCodeText ? <Eye className="w-4 h-4 text-emerald-400" /> : <EyeOff className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {showInitialSetupFlow && (
                  <div>
                    <label
                      htmlFor="admin-confirm-two-step-code"
                      className="block text-xs font-semibold text-slate-200 mb-2"
                    >
                      Confirm 2-Step Verification Code
                    </label>
                    <div className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-amber-400/90">
                        <KeyRound className="w-4 h-4" />
                      </div>
                      <input
                        id="admin-confirm-two-step-code"
                        type={showCodeText ? 'text' : 'password'}
                        value={confirmSetupCode}
                        disabled={isLoading || isVerifyingCode}
                        onChange={(e) => {
                          setConfirmSetupCode(e.target.value);
                          if (authError) setAuthError(null);
                        }}
                        placeholder="Re-enter 2-step code to confirm"
                        autoComplete="off"
                        className="w-full pl-10 pr-4 py-3 bg-[#121824] border border-slate-700/80 focus:border-emerald-500 rounded-xl text-sm font-medium text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 transition-colors disabled:opacity-50"
                      />
                    </div>
                  </div>
                )}

                {isGoogleAuthenticatedStep ? (
                  <button
                    type="submit"
                    disabled={isLoading || isVerifyingCode || isLockedOut || !verificationCode.trim()}
                    className="w-full min-h-[46px] py-3 px-5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm rounded-xl transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d1118] whitespace-nowrap"
                  >
                    {isLockedOut ? (
                      <>
                        <Clock className="w-4 h-4 shrink-0" />
                        <span>Wait {formatLockoutDuration(twoStepRemainingSeconds)} to Retry</span>
                      </>
                    ) : isVerifyingCode ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Verifying on Server...</span>
                      </>
                    ) : showInitialSetupFlow ? (
                      <>
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span>Save Code &amp; Enter Portal</span>
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span>Verify 2-Step Code &amp; Enter Portal</span>
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={isLoading || isLockedOut}
                    className="w-full min-h-[46px] py-3 px-5 bg-white hover:bg-slate-100 text-slate-950 font-bold text-sm rounded-xl transition-all duration-150 shadow-sm flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0d1118] whitespace-nowrap"
                  >
                    {isLockedOut ? (
                      <>
                        <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>Locked · Wait {formatLockoutDuration(twoStepRemainingSeconds)}</span>
                      </>
                    ) : isLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-slate-700 shrink-0" />
                        <span>Authenticating...</span>
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                          <path
                            fill="#4285F4"
                            d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                          />
                          <path
                            fill="#34A853"
                            d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                          />
                          <path
                            fill="#EA4335"
                            d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                          />
                        </svg>
                        <span>Verify &amp; Continue with Google</span>
                      </>
                    )}
                  </button>
                )}
              </form>

              {/* Card Security Footer */}
              <div className="pt-4 border-t border-slate-800/80 flex items-start gap-2.5 text-left">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <p className="text-[11px] leading-relaxed text-slate-400">
                  Protected by Firebase Authentication, Server-Verified 2-Step Verification &amp; Role-Based Access Control (RBAC).
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      {/* Quiet Official Portal Footer */}
      <footer className="relative z-10 py-5 px-6 text-center border-t border-slate-800/50">
        <p className="text-xs text-slate-400">
          Moin Battle Tournament Management
          <span className="mx-2 text-slate-600" aria-hidden="true">·</span>
          Official Tournament Management Portal
          <span className="mx-2 text-slate-600" aria-hidden="true">·</span>
          Authorized Admin &amp; Staff Members Only
        </p>
      </footer>
    </div>
  );
};

