import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
  Search,
  RefreshCw
} from 'lucide-react';
import { UserProfile, Wallet as WalletType } from '../../types';
import { fetchUserWallet, adjustUserWallet, formatUserFacingError } from '../../services/adminService';
import { isTestOrDummyRecord } from '../../utils/leaderboardUtils';

interface BalanceAdjustmentModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetUser?: { id: string; email: string; name?: string; ffName?: string };
  usersList?: UserProfile[];
  onAdjustmentComplete: (summary?: string) => void;
}

export const BalanceAdjustmentModal: React.FC<BalanceAdjustmentModalProps> = ({
  isOpen,
  onClose,
  targetUser,
  usersList = [],
  onAdjustmentComplete
}) => {
  const [selectedUserId, setSelectedUserId] = useState(targetUser?.id || '');
  const [userSearchQuery, setUserSearchQuery] = useState('');
  const [userWallet, setUserWallet] = useState<WalletType | null>(null);
  const [isLoadingWallet, setIsLoadingWallet] = useState(false);

  // Form
  const [walletType, setWalletType] = useState<'main' | 'bonus' | 'winning'>('main');
  const [adjustmentType, setAdjustmentType] = useState<'credit' | 'debit'>('credit');
  const [amountInput, setAmountInput] = useState<string>('100');
  const [reason, setReason] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [step, setStep] = useState<'form' | 'preview'>('form');

  const cleanUsers = useMemo(
    () => (usersList || []).filter((u) => !isTestOrDummyRecord(u as unknown as Record<string, unknown>)),
    [usersList]
  );

  const filteredUsers = useMemo(() => {
    const q = userSearchQuery.toLowerCase().trim();
    if (!q) return cleanUsers;
    return cleanUsers.filter(
      (u) =>
        String(u.fullName || '').toLowerCase().includes(q) ||
        String(u.freeFireName || u.ffName || '').toLowerCase().includes(q) ||
        String(u.freeFireUid || u.ffUid || '').toLowerCase().includes(q) ||
        String(u.email || '').toLowerCase().includes(q) ||
        String(u.uid || u.id || '').toLowerCase().includes(q)
    );
  }, [cleanUsers, userSearchQuery]);

  // Reset modal state cleanly when opened
  useEffect(() => {
    if (isOpen) {
      setStep('form');
      setErrorMsg(null);
      setReason('');
      setAmountInput('100');
      setUserSearchQuery('');
      setSelectedUserId(targetUser?.id || '');
    }
  }, [isOpen, targetUser?.id]);

  // Load wallet for selected user
  useEffect(() => {
    if (!isOpen || !selectedUserId) {
      setUserWallet(null);
      return;
    }
    let isMounted = true;
    setIsLoadingWallet(true);
    fetchUserWallet(selectedUserId)
      .then((w) => {
        if (isMounted) {
          setUserWallet(
            w || {
              userId: selectedUserId,
              mainBalance: 0,
              bonusBalance: 0,
              winningBalance: 0,
              totalDeposits: 0,
              totalWithdrawals: 0,
              updatedAt: new Date().toISOString()
            }
          );
        }
      })
      .catch((e) => {
        if (isMounted) {
          setErrorMsg(`Could not load user wallet: ${formatUserFacingError(e)}`);
        }
      })
      .finally(() => {
        if (isMounted) setIsLoadingWallet(false);
      });

    return () => {
      isMounted = false;
    };
  }, [isOpen, selectedUserId]);

  if (!isOpen) return null;

  const resolvedUser =
    cleanUsers.find((u) => (u.uid || u.id) === selectedUserId) ||
    (targetUser?.id === selectedUserId ? targetUser : null);
  const userDisplayName =
    (resolvedUser as any)?.fullName || (resolvedUser as any)?.name || targetUser?.name || 'Player';
  const userEmail = (resolvedUser as any)?.email || targetUser?.email || '';
  const userFFName =
    (resolvedUser as any)?.freeFireName || (resolvedUser as any)?.ffName || targetUser?.ffName || '—';

  const currentMain = Number(userWallet?.mainBalance || 0);
  const currentBonus = Number(userWallet?.bonusBalance || 0);
  const currentWinning = Number(userWallet?.winningBalance || 0);

  const amount = Number(amountInput) || 0;
  const currentTargetBalance =
    walletType === 'main' ? currentMain : walletType === 'bonus' ? currentBonus : currentWinning;
  const calculatedDelta = adjustmentType === 'credit' ? Math.abs(amount) : -Math.abs(amount);
  const projectedBalance = currentTargetBalance + calculatedDelta;

  const handleProceedToPreview = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!selectedUserId.trim()) {
      setErrorMsg('Please select a registered player.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setErrorMsg('Amount must be a positive number greater than ₹0.');
      return;
    }
    if (reason.trim().length < 3) {
      setErrorMsg('A clear audit justification reason (at least 3 characters) is strictly mandatory.');
      return;
    }
    if (adjustmentType === 'debit' && projectedBalance < 0) {
      setErrorMsg(
        `Insufficient ${walletType} balance! Current balance is ₹${currentTargetBalance}. Cannot debit ₹${amount}.`
      );
      return;
    }

    setStep('preview');
  };

  const handleExecuteAdjustment = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      await adjustUserWallet(
        selectedUserId.trim(),
        userEmail || `${selectedUserId.trim()}@moinbattle.com`,
        walletType,
        calculatedDelta,
        reason.trim()
      );
      const actionLabel = adjustmentType === 'credit' ? 'Credited +' : 'Debited −';
      onAdjustmentComplete(
        `${actionLabel}₹${amount} (${walletType.toUpperCase()} wallet) for ${userDisplayName}. Ledger updated.`
      );
      onClose();
    } catch (err) {
      setErrorMsg(formatUserFacingError(err));
      setStep('form');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-5 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Authorized Wallet Adjustment</h3>
              <p className="text-xs text-slate-400">Atomic ledger credit or debit with mandatory audit trail</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-950/40 border border-red-500/30 rounded-xl text-xs text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span className="break-words">{errorMsg}</span>
          </div>
        )}

        {step === 'form' ? (
          <form onSubmit={handleProceedToPreview} className="space-y-4">
            {/* User Selection */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                Target Player *
              </label>
              {targetUser?.id ? (
                <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 flex items-center justify-between">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {userDisplayName} ({userFFName})
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono truncate">
                      {userEmail || '—'} · UID: {selectedUserId}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute inset-y-0 left-3 my-auto pointer-events-none" />
                    <input
                      type="text"
                      value={userSearchQuery}
                      onChange={(e) => setUserSearchQuery(e.target.value)}
                      placeholder="Filter players by Name, FF IGN, FF UID, or Email..."
                      className="w-full pl-9 pr-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
                    />
                  </div>
                  <select
                    value={selectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-500"
                    required
                  >
                    <option value="">
                      {filteredUsers.length === 0
                        ? 'No matching players found'
                        : `Select a player (${filteredUsers.length} available)...`}
                    </option>
                    {filteredUsers.map((u) => {
                      const uid = u.uid || u.id || '';
                      return (
                        <option key={uid} value={uid}>
                          {u.fullName || 'Player'} ({u.freeFireName || u.ffName || 'IGN'}) ·{' '}
                          {u.freeFireUid || u.email || uid}
                        </option>
                      );
                    })}
                  </select>
                </div>
              )}
            </div>

            {/* Current Balances Strip */}
            {selectedUserId && (
              <div className="grid grid-cols-3 gap-2 p-3 rounded-xl bg-[#090c13] border border-slate-800 text-center">
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-500">Main Wallet</div>
                  <div className="text-sm font-bold text-white font-mono mt-0.5">
                    {isLoadingWallet ? '...' : `₹${currentMain.toLocaleString('en-IN')}`}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-500">Winning Wallet</div>
                  <div className="text-sm font-bold text-emerald-400 font-mono mt-0.5">
                    {isLoadingWallet ? '...' : `₹${currentWinning.toLocaleString('en-IN')}`}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase font-bold text-slate-500">Bonus Wallet</div>
                  <div className="text-sm font-bold text-purple-400 font-mono mt-0.5">
                    {isLoadingWallet ? '...' : `₹${currentBonus.toLocaleString('en-IN')}`}
                  </div>
                </div>
              </div>
            )}

            {/* Wallet Target Choice */}
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setWalletType('main')}
                className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  walletType === 'main'
                    ? 'bg-blue-500/20 text-blue-300 border-blue-500/50 shadow-[0_0_12px_rgba(59,130,246,0.2)]'
                    : 'bg-[#090c13] text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                Main Wallet
              </button>
              <button
                type="button"
                onClick={() => setWalletType('winning')}
                className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  walletType === 'winning'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                    : 'bg-[#090c13] text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                Winning
              </button>
              <button
                type="button"
                onClick={() => setWalletType('bonus')}
                className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                  walletType === 'bonus'
                    ? 'bg-purple-500/20 text-purple-300 border-purple-500/50 shadow-[0_0_12px_rgba(168,85,247,0.2)]'
                    : 'bg-[#090c13] text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                Bonus
              </button>
            </div>

            {/* Credit or Debit */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAdjustmentType('credit')}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  adjustmentType === 'credit'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                    : 'bg-[#090c13] text-slate-400 border-slate-800'
                }`}
              >
                <ArrowDownLeft className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Credit (+) Add</span>
              </button>

              <button
                type="button"
                onClick={() => setAdjustmentType('debit')}
                className={`py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  adjustmentType === 'debit'
                    ? 'bg-red-500/20 text-red-300 border-red-500/50'
                    : 'bg-[#090c13] text-slate-400 border-slate-800'
                }`}
              >
                <ArrowUpRight className="w-4 h-4 text-red-400 shrink-0" />
                <span>Debit (−) Deduct</span>
              </button>
            </div>

            {/* Amount */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Adjustment Amount (₹) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                required
                value={amountInput}
                onChange={(e) => {
                  const clean = e.target.value.replace(/[^\d]/g, '').replace(/^0+/, '');
                  setAmountInput(clean);
                }}
                placeholder="Enter amount (e.g. 50, 100)"
                className="w-full px-3.5 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-sm font-mono font-bold text-white focus:outline-none focus:border-purple-500"
              />
            </div>

            {/* Reason */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Mandatory Reason / Audit Justification *
              </label>
              <input
                type="text"
                required
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Refund for cancelled tournament match #104"
                className="w-full px-3.5 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-600 focus:outline-none focus:border-purple-500"
              />
            </div>

            {/* Proceed to Confirmation Dialog */}
            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isLoadingWallet}
                className="px-5 py-2.5 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl shadow-[0_0_15px_rgba(147,51,234,0.3)] cursor-pointer disabled:opacity-50"
              >
                Review Confirmation →
              </button>
            </div>
          </form>
        ) : (
          /* Confirmation Dialog Step */
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between text-slate-300 gap-2">
                <span>Player:</span>
                <span className="font-bold text-white text-right">
                  {userDisplayName} ({userFFName})
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-300">
                <span>Target Wallet:</span>
                <span className="font-mono font-bold uppercase text-purple-400">{walletType} wallet</span>
              </div>
              <div className="flex items-center justify-between text-slate-300">
                <span>Operation:</span>
                <span
                  className={`font-mono font-bold uppercase ${
                    adjustmentType === 'credit' ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {adjustmentType === 'credit' ? '+ CREDIT' : '− DEBIT'}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-300">
                <span>Current Balance:</span>
                <span className="font-mono text-white">₹{currentTargetBalance.toLocaleString('en-IN')}</span>
              </div>
              <div className="flex items-center justify-between text-slate-300">
                <span>Adjustment:</span>
                <span
                  className={`font-mono font-bold ${
                    adjustmentType === 'credit' ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {adjustmentType === 'credit' ? '+' : '−'}₹{amount.toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-200 pt-2 border-t border-slate-800 text-sm font-bold">
                <span>Projected New Balance:</span>
                <span className="font-mono text-emerald-400">₹{projectedBalance.toLocaleString('en-IN')}</span>
              </div>
              <div className="text-[11px] text-slate-400 pt-1 break-words">
                <strong>Reason:</strong> {reason}
              </div>
            </div>

            <div className="p-3 bg-amber-950/20 border border-amber-500/30 rounded-xl text-amber-300 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Confirming will execute the authorized balance adjustment workflow, write an immutable transaction record, and log this action in the Security Audit Trail.
              </span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setStep('form')}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleExecuteAdjustment}
                className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl shadow-[0_0_20px_rgba(16,185,129,0.3)] flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isSubmitting ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin text-black" />
                    <span>Processing Transaction...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-black" />
                    <span>Confirm &amp; Execute Adjustment</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
