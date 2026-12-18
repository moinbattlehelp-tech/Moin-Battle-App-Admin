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
    <div className="min-h-screen bg-[#080a0f] flex flex-col justify-center items-center p-4 relative overflow-hidden">
      {/* Ambient background glows */}
      <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[550px] h-[350px] bg-gradient-to-tr from-emerald-500/10 via-purple-600/10 to-transparent blur-[120px] pointer-events-none rounded-full" />
      <div className="absolute bottom-10 right-10 w-80 h-80 bg-blue-600/5 blur-[100px] pointer-events-none rounded-full" />

      {/* Main Login Card */}
      <div className="w-full max-w-md relative z-10">
        <div className="bg-[#0f131c] border border-slate-800/90 rounded-3xl p-8 sm:p-10 shadow-2xl backdrop-blur-xl text-center space-y-6">
          
          {/* Logo / Brand Header */}
          <div className="space-y-3">
            <div className="inline-flex items-center justify-center">
              <MoinBattleLogo size="xl" />
            </div>

            <div>
              <div className="flex items-center justify-center gap-2 mb-1">
                <h1 className="text-2xl font-black tracking-tight text-white uppercase font-sans">
                  MOIN BATTLE
                </h1>
                <span className="px-2 py-0.5 text-[10px] font-extrabold tracking-wider uppercase bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 rounded-md">
                  ADMIN
                </span>
              </div>
              <p className="text-xs font-medium text-slate-400">
                Authorized administrators only • Server-Verified 2-Step Login
              </p>
            </div>
          </div>

          {/* Authenticated Google Account Badge (when in Step 2) */}
          {isGoogleAuthenticatedStep && currentUser && (
            <div className="p-3.5 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl flex items-center justify-between gap-3 text-left">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                    Step 1 Verified • Google Account
                  </div>
                  <div className="text-xs font-semibold text-white truncate">
                    {currentUser.email}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-slate-800/80 rounded-lg transition-colors cursor-pointer shrink-0"
                title="Switch Google Account"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Live Lockout Countdown Timer Card */}
          {isLockedOut && (
            <div className="p-4 bg-amber-950/60 border border-amber-500/50 rounded-2xl text-left flex items-start gap-3 animate-in fade-in zoom-in-95 duration-200">
              <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5 animate-pulse" />
              <div className="flex-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-extrabold text-amber-300 uppercase tracking-wider">
                    Temporarily Locked ({twoStepFailedAttempts} Failed Tries)
                  </h3>
                  <span className="px-2 py-0.5 text-xs font-mono font-black bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded-lg">
                    {formatLockoutDuration(twoStepRemainingSeconds)}
                  </span>
                </div>
                <p className="text-xs text-amber-200/90 mt-1 leading-relaxed font-medium">
                  Too many incorrect 2-Step Verification Code attempts. Please wait{' '}
                  <span className="font-bold text-white">{formatLockoutDuration(twoStepRemainingSeconds)}</span>{' '}
                  before trying again.
                </p>
              </div>
            </div>
          )}

          {/* Access Denied / Security Error Notice */}
          {authError && !isLockedOut && (
            <div className="p-4 bg-red-950/50 border border-red-500/40 rounded-2xl text-left flex items-start gap-3 animate-in fade-in zoom-in-95 duration-200">
              <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-xs font-bold text-red-300">Authentication Failed</h3>
                <p className="text-xs text-red-200/90 mt-0.5 leading-relaxed font-medium">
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
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200 leading-relaxed">
                <strong>First-Time Security Setup:</strong> No server 2-Step Verification secret is configured yet. Create a strong secret (min 6 characters); it will be stored securely as a salted server hash.
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                  {showInitialSetupFlow ? 'Create 2-Step Verification Secret' : '2-Step Verification Code'}
                </label>
                {isLockedOut && (
                  <span className="text-[11px] font-semibold text-amber-400 font-bold">
                    Wait {formatLockoutDuration(twoStepRemainingSeconds)}
                  </span>
                )}
              </div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-emerald-400">
                  <KeyRound className="w-4 h-4" />
                </div>
                <input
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
                      ? 'Enter new 2-step secret (min 6 chars)'
                      : 'Enter 2-step verification code'
                  }
                  autoComplete="off"
                  autoFocus
                  className="w-full pl-10 pr-11 py-3 bg-[#141926] border border-slate-700/80 focus:border-emerald-500 rounded-xl text-sm font-bold text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <button
                  type="button"
                  disabled={isLockedOut}
                  onClick={() => setShowCodeText((prev) => !prev)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-white cursor-pointer disabled:opacity-40"
                  title={showCodeText ? 'Hide text' : 'Show text'}
                >
                  {showCodeText ? <Eye className="w-4 h-4 text-emerald-400" /> : <EyeOff className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {showInitialSetupFlow && (
              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-2">
                  Confirm 2-Step Verification Secret
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-emerald-400">
                    <KeyRound className="w-4 h-4" />
                  </div>
                  <input
                    type={showCodeText ? 'text' : 'password'}
                    value={confirmSetupCode}
                    disabled={isLoading || isVerifyingCode}
                    onChange={(e) => {
                      setConfirmSetupCode(e.target.value);
                      if (authError) setAuthError(null);
                    }}
                    placeholder="Re-enter 2-step secret to confirm"
                    autoComplete="off"
                    className="w-full pl-10 pr-4 py-3 bg-[#141926] border border-slate-700/80 focus:border-emerald-500 rounded-xl text-sm font-bold text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 transition-all disabled:opacity-50"
                  />
                </div>
              </div>
            )}

            {isGoogleAuthenticatedStep ? (
              <button
                type="submit"
                disabled={isLoading || isVerifyingCode || isLockedOut || !verificationCode.trim()}
                className="w-full py-3.5 px-5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-sm rounded-2xl transition-all shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98]"
              >
                {isLockedOut ? (
                  <>
                    <Clock className="w-5 h-5" />
                    <span>Wait {formatLockoutDuration(twoStepRemainingSeconds)} to Retry</span>
                  </>
                ) : isVerifyingCode ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>Verifying on Server...</span>
                  </>
                ) : showInitialSetupFlow ? (
                  <>
                    <ShieldCheck className="w-5 h-5" />
                    <span>Save Secret &amp; Enter Admin Panel</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-5 h-5" />
                    <span>Verify 2-Step Code &amp; Enter Admin Panel</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="submit"
                disabled={isLoading || isLockedOut}
                className="w-full py-3.5 px-5 bg-white hover:bg-slate-100 text-slate-900 font-bold text-sm rounded-2xl transition-all shadow-lg hover:shadow-[0_0_25px_rgba(255,255,255,0.2)] flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.98]"
              >
                {isLockedOut ? (
                  <>
                    <Clock className="w-5 h-5 text-amber-600" />
                    <span>Locked • Wait {formatLockoutDuration(twoStepRemainingSeconds)}</span>
                  </>
                ) : isLoading ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin text-slate-700" />
                    <span>Authenticating...</span>
                  </>
                ) : (
                  <>
                    {/* Google SVG Icon */}
                    <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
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
                    <span>Verify & Continue with Google</span>
                  </>
                )}
              </button>
            )}
          </form>

          {/* Footer Security Badge */}
          <div className="pt-4 border-t border-slate-800/80 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            <span>Secured via 2-Step Verification & Firebase UID RBAC</span>
          </div>
        </div>
      </div>
    </div>
  );
};

