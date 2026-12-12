import React, { useState, useMemo, useEffect } from 'react';
import {
  ArrowUpRight,
  Search,
  CheckCircle2,
  XCircle,
  AlertCircle,
  X,
  Check,
  FileCheck,
  Copy,
  Landmark,
  Smartphone,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { UserProfile, WithdrawalRequest } from '../../types';
import {
  updateWithdrawalStatus,
  subscribeToWithdrawals,
  formatUserFacingError
} from '../../services/adminService';
import { isTestFinancialRequest } from '../../utils/leaderboardUtils';
import { auditFinancialRequest } from '../../utils/accountAuditUtils';
import { formatISTDateTime } from '../../utils/dateUtils';

const PRESET_REJECTION_REASONS = [
  {
    id: 'invalid_upi',
    title: 'Invalid UPI ID / VPA',
    subtitle: 'गलत या अमान्य UPI ID',
    reason: 'Invalid UPI ID or VPA format. Bank/PSP rejected the handle. Please verify and update your UPI ID.'
  },
  {
    id: 'bank_failure',
    title: 'Bank / NPCI Network Failure',
    subtitle: 'बैंक / NPCI सर्वर एरर',
    reason: 'Bank / NPCI payment gateway timeout. Transaction could not be completed. Winning balance refunded.'
  },
  {
    id: 'fair_play',
    title: 'Fair-Play & Match Review',
    subtitle: 'फेयर प्ले व स्कोर समीक्षा',
    reason: 'Account under fair-play gameplay review. Winnings temporarily withheld pending match verification.'
  },
  {
    id: 'gameplay_req',
    title: 'Gameplay Rule Requirement',
    subtitle: 'न्यूनतम मैच प्ले शर्त अधूरी',
    reason: 'Minimum tournament gameplay wager requirement not satisfied. Balance safely refunded to winning wallet.'
  }
];

interface WithdrawalManagementProps {
  withdrawals: WithdrawalRequest[];
  users?: UserProfile[];
  onRefreshWithdrawals: () => void;
  minWithdrawalLimit?: number;
}

const PAGE_SIZE = 20;

export const WithdrawalManagement: React.FC<WithdrawalManagementProps> = ({
  withdrawals: parentWithdrawals,
  users = [],
  onRefreshWithdrawals,
  minWithdrawalLimit = 100
}) => {
  const [liveWithdrawals, setLiveWithdrawals] = useState<WithdrawalRequest[]>(parentWithdrawals || []);
  const [isLoadingLive, setIsLoadingLive] = useState<boolean>((parentWithdrawals || []).length === 0);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'processing' | 'paid' | 'rejected'>('pending');
  const [queueFilter, setQueueFilter] = useState<'genuine' | 'flagged'>('genuine');
  const [currentPage, setCurrentPage] = useState(1);

  // Mark as Paid Modal
  const [payingWithdrawal, setPayingWithdrawal] = useState<WithdrawalRequest | null>(null);
  const [paymentRefInput, setPaymentRefInput] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);

  // Reject Modal
  const [rejectingWithdrawal, setRejectingWithdrawal] = useState<WithdrawalRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    if (parentWithdrawals && parentWithdrawals.length > 0 && liveWithdrawals.length === 0) {
      setLiveWithdrawals(parentWithdrawals);
      setIsLoadingLive(false);
    }
  }, [parentWithdrawals]);

  useEffect(() => {
    const unsub = subscribeToWithdrawals(
      (data) => {
        setLiveWithdrawals(data);
        setIsLoadingLive(false);
        setSyncError(null);
      },
      (err) => {
        setIsLoadingLive(false);
        setSyncError(`Firestore withdrawals listener error: ${formatUserFacingError(err)}`);
      }
    );
    return () => unsub();
  }, []);

  const userById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    users.forEach((u) => {
      const uid = String(u.uid || u.id || '').trim();
      if (uid) map.set(uid, u);
    });
    return map;
  }, [users]);

  // Separate Genuine vs Flagged/Test withdrawal requests (never deletes records)
  const { genuineWithdrawals, flaggedWithdrawals, auditReasonsByWdId } = useMemo(() => {
    const source = (liveWithdrawals.length > 0 ? liveWithdrawals : parentWithdrawals) || [];
    const genuine: WithdrawalRequest[] = [];
    const flagged: WithdrawalRequest[] = [];
    const reasonsMap = new Map<string, string[]>();
    for (const w of source) {
      const audit = auditFinancialRequest(w, userById);
      if (audit.isTestOrProbe || isTestFinancialRequest(w, userById)) {
        flagged.push(w);
        reasonsMap.set(w.id, audit.reasons.length ? audit.reasons : ['Test / probe signature']);
      } else {
        genuine.push(w);
      }
    }
    return { genuineWithdrawals: genuine, flaggedWithdrawals: flagged, auditReasonsByWdId: reasonsMap };
  }, [liveWithdrawals, parentWithdrawals, userById]);

  const realWithdrawals = queueFilter === 'flagged' ? flaggedWithdrawals : genuineWithdrawals;

  const filteredWithdrawals = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return realWithdrawals.filter((w) => {
      const matchesSearch =
        !q ||
        String(w.requestId || w.id || '').toLowerCase().includes(q) ||
        String(w.upiId || '').toLowerCase().includes(q) ||
        String(w.bankAccountNumber || '').toLowerCase().includes(q) ||
        String(w.bankIfsc || '').toLowerCase().includes(q) ||
        String(w.bankName || '').toLowerCase().includes(q) ||
        String(w.userName || '').toLowerCase().includes(q) ||
        String(w.userId || '').toLowerCase().includes(q) ||
        String(w.userEmail || '').toLowerCase().includes(q) ||
        String(w.accountHolderName || '').toLowerCase().includes(q) ||
        String(w.freeFireName || '').toLowerCase().includes(q) ||
        String(w.freeFireUid || '').toLowerCase().includes(q);

      const matchesStatus = statusFilter === 'all' || w.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [realWithdrawals, searchQuery, statusFilter]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredWithdrawals.length / PAGE_SIZE));
  const paginatedWithdrawals = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredWithdrawals.slice(start, start + PAGE_SIZE);
  }, [filteredWithdrawals, currentPage]);

  const statusCounts = useMemo(() => {
    return {
      pending: realWithdrawals.filter((w) => w.status === 'pending').length,
      processing: realWithdrawals.filter((w) => w.status === 'processing').length,
      paid: realWithdrawals.filter((w) => w.status === 'paid').length,
      rejected: realWithdrawals.filter((w) => w.status === 'rejected').length,
      all: realWithdrawals.length
    };
  }, [realWithdrawals]);

  const handleCopy = (text: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedValue(text);
    setTimeout(() => setCopiedValue(null), 2000);
  };

  const handleSetProcessing = async (w: WithdrawalRequest) => {
    if (isProcessing || w.status !== 'pending') return;
    setIsProcessing(true);
    setActionFeedback(null);
    try {
      await updateWithdrawalStatus(w.id, 'processing', 'Accepted by admin for payout processing');
      setActionFeedback({ type: 'success', text: 'Withdrawal marked as In Processing.' });
      setTimeout(() => setActionFeedback(null), 3500);
      onRefreshWithdrawals();
    } catch (err) {
      setActionFeedback({ type: 'error', text: `Error: ${formatUserFacingError(err)}` });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmPaid = async () => {
    if (!payingWithdrawal || isProcessing) return;
    if (payingWithdrawal.status === 'paid' || payingWithdrawal.status === 'rejected') {
      setActionFeedback({ type: 'error', text: 'This withdrawal has already been finalized.' });
      setPayingWithdrawal(null);
      return;
    }
    if (!paymentRefInput.trim()) {
      setActionFeedback({
        type: 'error',
        text: 'Mandatory: Bank Transfer UTR or Payment Reference number is required to confirm payout.'
      });
      return;
    }

    setIsProcessing(true);
    setActionFeedback(null);
    try {
      await updateWithdrawalStatus(payingWithdrawal.id, 'paid', paymentRefInput.trim());
      setPayingWithdrawal(null);
      setPaymentRefInput('');
      setActionFeedback({ type: 'success', text: 'Payout confirmed and marked as PAID.' });
      setTimeout(() => setActionFeedback(null), 4000);
      onRefreshWithdrawals();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: `Error finalizing payout: ${formatUserFacingError(err)}`
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectingWithdrawal || isProcessing) return;
    if (rejectingWithdrawal.status === 'paid' || rejectingWithdrawal.status === 'rejected') {
      setActionFeedback({ type: 'error', text: 'This withdrawal has already been finalized.' });
      setRejectingWithdrawal(null);
      return;
    }
    if (!rejectionReason.trim()) {
      setActionFeedback({
        type: 'error',
        text: 'Mandatory: Reason required to reject and safely refund winning balance.'
      });
      return;
    }

    setIsProcessing(true);
    setActionFeedback(null);
    try {
      await updateWithdrawalStatus(rejectingWithdrawal.id, 'rejected', rejectionReason.trim());
      setRejectingWithdrawal(null);
      setRejectionReason('');
      setActionFeedback({ type: 'success', text: 'Withdrawal rejected and balance safely refunded to player.' });
      setTimeout(() => setActionFeedback(null), 4000);
      onRefreshWithdrawals();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: `Error rejecting payout: ${formatUserFacingError(err)}`
      });
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex flex-wrap items-center gap-2">
            <ArrowUpRight className="w-5 h-5 text-purple-400 shrink-0" />
            <span>Winning Balance Withdrawal Desk</span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Real-time Sync
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Configured Minimum Withdrawal: <strong className="text-emerald-400">₹{minWithdrawalLimit}</strong>. Supports Bank Account Transfer &amp; UPI ID payouts with reference proof. Test user requests excluded.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-[#090c13] border border-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setQueueFilter('genuine')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${
                queueFilter === 'genuine'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Genuine ({genuineWithdrawals.length})
            </button>
            <button
              type="button"
              onClick={() => setQueueFilter('flagged')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${
                queueFilter === 'flagged'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Flagged / Test ({flaggedWithdrawals.length})
            </button>
          </div>
          <span className="px-3 py-1 bg-purple-500/10 border border-purple-500/30 text-purple-300 text-xs font-bold rounded-xl font-mono">
            {statusCounts.pending + statusCounts.processing} Active Requests
          </span>
        </div>
      </div>

      {syncError && (
        <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span className="break-words">{syncError}</span>
          </div>
          <button
            type="button"
            onClick={onRefreshWithdrawals}
            className="px-2.5 py-1 bg-red-500/20 hover:bg-red-500/30 rounded-lg font-bold shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {actionFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            actionFeedback.type === 'error'
              ? 'bg-red-950/40 border-red-500/40 text-red-300'
              : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {actionFeedback.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="break-words">{actionFeedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="text-slate-400 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filters and Search */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by Bank A/C, IFSC, UPI ID, player name, UID, email, or request ID..."
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#090c13] border border-slate-800 rounded-xl overflow-x-auto max-w-full">
          {(
            [
              { id: 'pending', label: 'Pending', count: statusCounts.pending },
              { id: 'processing', label: 'Processing', count: statusCounts.processing },
              { id: 'paid', label: 'Paid', count: statusCounts.paid },
              { id: 'rejected', label: 'Rejected', count: statusCounts.rejected },
              { id: 'all', label: 'All', count: statusCounts.all }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap flex items-center gap-1.5 transition-colors cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-purple-500/25 text-purple-200 border border-purple-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                {tab.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Withdrawals Table */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">Request / Player</th>
                <th className="py-3.5 px-4">Amount</th>
                <th className="py-3.5 px-4">Payout Destination (Bank / UPI)</th>
                <th className="py-3.5 px-4">Request Date</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4">Ref Evidence</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {isLoadingLive ? (
                [1, 2, 3].map((i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={7} className="py-5 px-4 bg-slate-900/20" />
                  </tr>
                ))
              ) : paginatedWithdrawals.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500 font-sans">
                    No genuine withdrawal requests matching the filters.
                  </td>
                </tr>
              ) : (
                paginatedWithdrawals.map((w) => {
                  const isPending = w.status === 'pending';
                  const isProcessingState = w.status === 'processing';
                  const isPaid = w.status === 'paid';
                  const hasBank = Boolean(w.bankAccountNumber || w.bankIfsc || w.bankName);
                  const hasUpi = Boolean(w.upiId);
                  const linked = w.userId ? userById.get(w.userId) : undefined;
                  const displayName =
                    w.accountHolderName ||
                    w.userName ||
                    linked?.fullName ||
                    w.freeFireName ||
                    w.userEmail ||
                    w.userId;

                  return (
                    <tr key={w.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4 font-sans">
                        <div className="font-semibold text-white text-xs truncate max-w-[175px]" title={displayName}>
                          {displayName}
                        </div>
                        {(w.freeFireName || w.freeFireUid || linked?.freeFireName) && (
                          <div className="text-[10px] text-amber-300 font-mono truncate max-w-[175px]">
                            FF: {w.freeFireName || linked?.freeFireName || '—'}{' '}
                            {w.freeFireUid || linked?.freeFireUid
                              ? `(${w.freeFireUid || linked?.freeFireUid})`
                              : ''}
                          </div>
                        )}
                        <div className="text-[10px] text-slate-500 font-mono truncate max-w-[175px]" title={w.userId}>
                          UID: {w.userId}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono truncate max-w-[175px]">
                          Req: {w.requestId || w.id}
                        </div>
                        {queueFilter === 'flagged' && auditReasonsByWdId.get(w.id)?.length ? (
                          <div
                            className="text-[9px] text-amber-300 font-mono truncate max-w-[175px] mt-0.5"
                            title={auditReasonsByWdId.get(w.id)!.join('; ')}
                          >
                            ⚑ {auditReasonsByWdId.get(w.id)![0]}
                          </div>
                        ) : null}
                      </td>

                      <td className="py-3 px-4 font-bold text-rose-400 text-sm tabular-nums">
                        -₹{Math.abs(Number(w.amount || 0)).toLocaleString('en-IN')}
                      </td>

                      <td className="py-3 px-4 text-xs space-y-1 min-w-[210px]">
                        <div className="flex items-center gap-1.5 font-sans">
                          {hasBank ? (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-bold uppercase">
                              <Landmark className="w-3 h-3" />
                              <span>{w.paymentMethod || 'Bank Transfer'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 text-[10px] font-bold uppercase">
                              <Smartphone className="w-3 h-3" />
                              <span>{w.paymentMethod || 'UPI'}</span>
                            </span>
                          )}
                        </div>

                        {hasBank && (
                          <div className="space-y-0.5 text-[11px] text-sky-200">
                            {w.bankAccountNumber && (
                              <div className="flex items-center gap-1.5 font-bold">
                                <span className="text-slate-400 font-normal">A/C:</span>
                                <span>{w.bankAccountNumber}</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(w.bankAccountNumber!)}
                                  title="Copy Bank Account Number"
                                  className="text-slate-500 hover:text-white cursor-pointer"
                                >
                                  {copiedValue === w.bankAccountNumber ? (
                                    <Check className="w-3 h-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                            )}
                            {w.bankIfsc && (
                              <div className="flex items-center gap-1.5 text-[10px] text-slate-300">
                                <span className="text-slate-400">IFSC:</span>
                                <span>{w.bankIfsc}</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(w.bankIfsc!)}
                                  title="Copy IFSC Code"
                                  className="text-slate-500 hover:text-white cursor-pointer"
                                >
                                  {copiedValue === w.bankIfsc ? (
                                    <Check className="w-3 h-3 text-emerald-400" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                            )}
                            {w.bankName && (
                              <div className="text-[10px] text-slate-400 font-sans">
                                Bank: <span className="text-slate-200">{w.bankName}</span>
                              </div>
                            )}
                            {w.accountHolderName && (
                              <div className="text-[10px] text-slate-400 font-sans">
                                Holder: <span className="text-slate-200">{w.accountHolderName}</span>
                              </div>
                            )}
                          </div>
                        )}

                        {hasUpi && (
                          <div className="flex items-center gap-1.5 text-purple-300 font-bold text-[11px]">
                            <span className="text-slate-400 font-normal">UPI:</span>
                            <span>{w.upiId}</span>
                            <button
                              type="button"
                              onClick={() => handleCopy(w.upiId)}
                              title="Copy UPI ID"
                              className="text-slate-500 hover:text-white cursor-pointer"
                            >
                              {copiedValue === w.upiId ? (
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        )}

                        {!hasBank && !hasUpi && (
                          <span className="text-slate-500 text-[11px]">No destination provided</span>
                        )}
                      </td>

                      <td className="py-3 px-4 font-sans text-[11px] text-slate-300 whitespace-nowrap">
                        <div>{formatISTDateTime(w.createdAt)}</div>
                        {w.reviewedAt && (
                          <div className="text-[10px] text-slate-500">
                            Updated: {formatISTDateTime(w.reviewedAt)}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 font-sans">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                            isPaid
                              ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                              : isProcessingState
                              ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20'
                              : w.status === 'rejected'
                              ? 'bg-red-500/10 text-red-400 border border-red-500/20'
                              : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                          }`}
                        >
                          {w.status}
                        </span>
                      </td>

                      <td className="py-3 px-4 font-sans text-[11px] max-w-[200px]">
                        {w.paymentReference ? (
                          <div className="text-slate-300 font-mono text-[10px] truncate" title={w.paymentReference}>
                            UTR: {w.paymentReference}
                          </div>
                        ) : w.rejectionReason ? (
                          <div className="text-rose-400/90 text-[10px] line-clamp-2" title={w.rejectionReason}>
                            <span className="font-bold text-rose-300">Reason:</span> {w.rejectionReason}
                          </div>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right font-sans">
                        {isPending && (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleSetProcessing(w)}
                              disabled={isProcessing}
                              className="px-2.5 py-1 bg-blue-500/10 hover:bg-blue-500/20 text-blue-300 border border-blue-500/30 font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                            >
                              Process
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setPaymentRefInput('');
                                setPayingWithdrawal(w);
                              }}
                              disabled={isProcessing}
                              className="px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                            >
                              Pay Now
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingWithdrawal(w);
                                setRejectionReason('');
                                setSelectedPresetId(null);
                              }}
                              disabled={isProcessing}
                              className="px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        )}

                        {isProcessingState && (
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPaymentRefInput('');
                                setPayingWithdrawal(w);
                              }}
                              disabled={isProcessing}
                              className="px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                            >
                              Mark Paid
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectingWithdrawal(w);
                                setRejectionReason('');
                                setSelectedPresetId(null);
                              }}
                              disabled={isProcessing}
                              className="px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        )}

                        {isPaid && (
                          <span className="text-[11px] text-emerald-400 font-semibold flex items-center justify-end gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Paid</span>
                          </span>
                        )}

                        {w.status === 'rejected' && (
                          <span className="text-[11px] text-red-400 font-semibold">Refunded</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {filteredWithdrawals.length > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-slate-800 bg-[#090c13]/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–
              {Math.min(currentPage * PAGE_SIZE, filteredWithdrawals.length)} of {filteredWithdrawals.length} requests
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <span className="font-mono text-white">
                Page {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-40 flex items-center gap-1 cursor-pointer"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Mark As Paid Evidence Modal */}
      {payingWithdrawal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <FileCheck className="w-5 h-5 text-emerald-400" />
                <span>Confirm Payout Transfer</span>
              </h3>
              <button
                type="button"
                onClick={() => setPayingWithdrawal(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 text-xs space-y-1.5">
              <div className="flex justify-between text-slate-400">
                <span>Amount:</span>
                <span className="text-emerald-400 font-bold font-mono text-sm">
                  ₹{Number(payingWithdrawal.amount || 0).toLocaleString('en-IN')}
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Method:</span>
                <span className="text-sky-300 font-bold">
                  {payingWithdrawal.paymentMethod || (payingWithdrawal.bankAccountNumber ? 'Bank Transfer' : 'UPI')}
                </span>
              </div>
              {payingWithdrawal.bankAccountNumber && (
                <div className="flex justify-between text-slate-400 items-center">
                  <span>Bank Account No:</span>
                  <span className="text-white font-mono font-bold">{payingWithdrawal.bankAccountNumber}</span>
                </div>
              )}
              {payingWithdrawal.bankIfsc && (
                <div className="flex justify-between text-slate-400 items-center">
                  <span>IFSC Code:</span>
                  <span className="text-white font-mono font-bold">{payingWithdrawal.bankIfsc}</span>
                </div>
              )}
              {payingWithdrawal.bankName && (
                <div className="flex justify-between text-slate-400 items-center">
                  <span>Bank Name:</span>
                  <span className="text-white">{payingWithdrawal.bankName}</span>
                </div>
              )}
              {payingWithdrawal.upiId && (
                <div className="flex justify-between text-slate-400">
                  <span>Destination UPI:</span>
                  <span className="text-purple-300 font-mono font-bold">{payingWithdrawal.upiId}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-400">
                <span>Account Holder:</span>
                <span className="text-white">
                  {payingWithdrawal.accountHolderName || payingWithdrawal.userName || '—'}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Bank UTR / Transaction Reference Number *
              </label>
              <input
                type="text"
                value={paymentRefInput}
                onChange={(e) => setPaymentRefInput(e.target.value)}
                placeholder="e.g. UPI-UTR-430928174561 or IMPS reference"
                className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                required
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Entering this reference permanently records proof of payment in the financial ledger.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setPayingWithdrawal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPaid}
                disabled={isProcessing}
                className="px-5 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] disabled:opacity-50 cursor-pointer"
              >
                {isProcessing ? 'Finalizing...' : 'Confirm Paid'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal with 4 Mandatory Preset Reasons */}
      {rejectingWithdrawal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-red-500/10 text-red-400 border border-red-500/20">
                  <XCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Reject &amp; Refund Payout</h3>
                  <p className="text-[11px] text-slate-400">
                    User wallet will be automatically credited with winning balance
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRejectingWithdrawal(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 flex items-center justify-between gap-2 text-xs">
              <div className="min-w-0">
                <span className="text-slate-400">Player: </span>
                <span className="text-white font-semibold">
                  {rejectingWithdrawal.accountHolderName ||
                    rejectingWithdrawal.userName ||
                    rejectingWithdrawal.userId}
                </span>
                <div className="text-[10px] text-purple-300 font-mono mt-0.5 space-y-0.5">
                  {rejectingWithdrawal.bankAccountNumber && (
                    <div className="text-sky-300">
                      Bank A/C: {rejectingWithdrawal.bankAccountNumber}{' '}
                      {rejectingWithdrawal.bankIfsc ? `(${rejectingWithdrawal.bankIfsc})` : ''}
                    </div>
                  )}
                  {rejectingWithdrawal.upiId && <div>UPI: {rejectingWithdrawal.upiId}</div>}
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="text-slate-400 text-[10px]">Refund Amount</span>
                <div className="text-emerald-400 font-bold text-base font-mono">
                  ₹{Number(rejectingWithdrawal.amount || 0).toLocaleString('en-IN')}
                </div>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 uppercase tracking-wider mb-2 flex items-center justify-between">
                <span>Select Mandatory Preset Reason *</span>
                <span className="text-[10px] text-amber-400 font-normal">Click to auto-fill</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mb-3">
                {PRESET_REJECTION_REASONS.map((preset) => {
                  const isSelected = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setSelectedPresetId(preset.id);
                        setRejectionReason(preset.reason);
                      }}
                      className={`p-2.5 rounded-xl text-left border transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-red-500/15 border-red-500/50 text-white shadow-[0_0_12px_rgba(239,68,68,0.2)]'
                          : 'bg-[#090c13] border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-white flex items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-full ${isSelected ? 'bg-red-400' : 'bg-slate-600'}`}
                          />
                          {preset.title}
                        </span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-red-400 shrink-0" />}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-1 line-clamp-1">{preset.subtitle}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Rejection Message Sent to User *
              </label>
              <textarea
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Select a preset above or type custom reason..."
                className="w-full p-3 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-red-500"
                required
              />
              <p className="text-[10px] text-slate-500 mt-1">
                This exact note will be logged in the user&apos;s ledger and shown in the User App.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setRejectingWithdrawal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={isProcessing || !rejectionReason.trim()}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(239,68,68,0.3)] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
              >
                {isProcessing
                  ? 'Refunding...'
                  : `Confirm Reject & Refund ₹${Number(rejectingWithdrawal.amount || 0).toLocaleString('en-IN')}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
