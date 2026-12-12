import React, { useState, useMemo, useEffect } from 'react';
import {
  Wallet as WalletIcon,
  Search,
  Plus,
  History,
  Download,
  CheckCircle2,
  X,
  ChevronLeft,
  ChevronRight,
  Coins,
  Trophy,
  Gift,
  Minus
} from 'lucide-react';
import { Transaction, TransactionType, UserProfile, Wallet, isCreditTransaction } from '../../types';
import { BalanceAdjustmentModal } from './BalanceAdjustmentModal';
import { isTestOrDummyRecord } from '../../utils/leaderboardUtils';
import { formatISTDateTime } from '../../utils/dateUtils';

interface WalletLedgerProps {
  transactions: Transaction[];
  users?: UserProfile[];
  walletsMap?: Record<string, Wallet>;
  onRefreshTransactions: () => void;
  adjustmentModalOpen: boolean;
  setAdjustmentModalOpen: (open: boolean) => void;
  prefilledUserId?: string;
  prefilledUserEmail?: string;
  onClearPrefilledUser?: () => void;
}

const PAGE_SIZE = 25;

export const WalletLedger: React.FC<WalletLedgerProps> = ({
  transactions,
  users = [],
  walletsMap = {},
  onRefreshTransactions,
  adjustmentModalOpen,
  setAdjustmentModalOpen,
  prefilledUserId = '',
  prefilledUserEmail = '',
  onClearPrefilledUser
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [walletFilter, setWalletFilter] = useState<'all' | 'main' | 'bonus' | 'winning'>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const realUsers = useMemo(
    () => users.filter((u) => !isTestOrDummyRecord(u as unknown as Record<string, unknown>)),
    [users]
  );

  const userById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    users.forEach((u) => {
      const uid = String(u.uid || u.id || '').trim();
      if (uid) map.set(uid, u);
    });
    return map;
  }, [users]);

  // Platform-wide wallet totals across real players (Main, Winning, Bonus)
  const walletSummary = useMemo(() => {
    let main = 0;
    let winning = 0;
    let bonus = 0;
    let activeWalletCount = 0;

    Object.entries(walletsMap || {}).forEach(([uid, w]) => {
      if (!w) return;
      const linked = userById.get(uid);
      if (linked && isTestOrDummyRecord(linked as unknown as Record<string, unknown>)) return;
      if (isTestOrDummyRecord({ uid } as Record<string, unknown>)) return;
      const m = Number(w.mainBalance || 0) || 0;
      const win = Number(w.winningBalance || 0) || 0;
      const b = Number(w.bonusBalance || 0) || 0;
      main += m;
      winning += win;
      bonus += b;
      activeWalletCount++;
    });

    return { main, winning, bonus, total: main + winning + bonus, activeWalletCount };
  }, [walletsMap, userById]);

  // Filter transactions (excluding test user transactions)
  const filteredTxns = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return (transactions || []).filter((t) => {
      const linked = t.userId ? userById.get(t.userId) : undefined;
      if (linked && isTestOrDummyRecord(linked as unknown as Record<string, unknown>)) return false;
      if (isTestOrDummyRecord(t as unknown as Record<string, unknown>)) return false;

      const matchesSearch =
        !q ||
        String(t.transactionId || t.id || '').toLowerCase().includes(q) ||
        String(t.userId || '').toLowerCase().includes(q) ||
        String(t.userEmail || '').toLowerCase().includes(q) ||
        String(linked?.fullName || '').toLowerCase().includes(q) ||
        String(linked?.freeFireName || '').toLowerCase().includes(q) ||
        String(t.reference || '').toLowerCase().includes(q);

      const matchesType = typeFilter === 'all' || t.transactionType === typeFilter;
      const matchesWallet = walletFilter === 'all' || (t.walletType || 'main') === walletFilter;

      return matchesSearch && matchesType && matchesWallet;
    });
  }, [transactions, searchQuery, typeFilter, walletFilter, userById]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, typeFilter, walletFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredTxns.length / PAGE_SIZE));
  const paginatedTxns = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredTxns.slice(start, start + PAGE_SIZE);
  }, [filteredTxns, currentPage]);

  const handleExportCSV = () => {
    if (filteredTxns.length === 0) return;
    const headers = [
      'TransactionID',
      'UserID',
      'UserEmail',
      'WalletType',
      'TransactionType',
      'Amount',
      'PreviousBalance',
      'NewBalance',
      'Reference',
      'Timestamp'
    ];
    const rows = filteredTxns.map((t) => [
      t.transactionId || t.id,
      t.userId || '',
      t.userEmail || '',
      t.walletType || 'main',
      t.transactionType || '',
      t.amount ?? 0,
      t.previousBalance ?? 0,
      t.newBalance ?? 0,
      `"${String(t.reference || '').replace(/"/g, '""')}"`,
      t.timestamp || ''
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `ledger_transactions_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Adjustment Trigger */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <History className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>Wallet Management &amp; Immutable Ledger</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Real-time player Main, Winning, and Bonus balances with authorized atomic balance adjustments and full transaction history
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={filteredTxns.length === 0}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (onClearPrefilledUser) onClearPrefilledUser();
              setAdjustmentModalOpen(true);
            }}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] flex items-center gap-2 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Adjust User Balance</span>
          </button>
        </div>
      </div>

      {/* Main, Winning, Bonus & Total Wallet Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div
          onClick={() => setWalletFilter(walletFilter === 'main' ? 'all' : 'main')}
          className={`p-4 rounded-2xl bg-[#0f131c] border transition-all cursor-pointer ${
            walletFilter === 'main' ? 'border-blue-500 bg-blue-500/10' : 'border-slate-800 hover:border-blue-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-blue-400">
            <span>Main Wallet</span>
            <Coins className="w-4 h-4" />
          </div>
          <div className="text-xl sm:text-2xl font-black text-white font-mono tabular-nums mt-1.5">
            ₹{walletSummary.main.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Deposit &amp; match entry funds</div>
        </div>

        <div
          onClick={() => setWalletFilter(walletFilter === 'winning' ? 'all' : 'winning')}
          className={`p-4 rounded-2xl bg-[#0f131c] border transition-all cursor-pointer ${
            walletFilter === 'winning'
              ? 'border-emerald-500 bg-emerald-500/10'
              : 'border-slate-800 hover:border-emerald-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-emerald-400">
            <span>Winning Wallet</span>
            <Trophy className="w-4 h-4" />
          </div>
          <div className="text-xl sm:text-2xl font-black text-emerald-300 font-mono tabular-nums mt-1.5">
            ₹{walletSummary.winning.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Withdrawable tournament winnings</div>
        </div>

        <div
          onClick={() => setWalletFilter(walletFilter === 'bonus' ? 'all' : 'bonus')}
          className={`p-4 rounded-2xl bg-[#0f131c] border transition-all cursor-pointer ${
            walletFilter === 'bonus'
              ? 'border-purple-500 bg-purple-500/10'
              : 'border-slate-800 hover:border-purple-500/40'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-purple-400">
            <span>Bonus Wallet</span>
            <Gift className="w-4 h-4" />
          </div>
          <div className="text-xl sm:text-2xl font-black text-purple-300 font-mono tabular-nums mt-1.5">
            ₹{walletSummary.bonus.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Promo &amp; referral bonus credits</div>
        </div>

        <div
          onClick={() => setWalletFilter('all')}
          className={`p-4 rounded-2xl bg-[#0f131c] border transition-all cursor-pointer ${
            walletFilter === 'all' ? 'border-amber-500/60 bg-amber-500/5' : 'border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-amber-400">
            <span>Total Wallet Pool</span>
            <WalletIcon className="w-4 h-4" />
          </div>
          <div className="text-xl sm:text-2xl font-black text-amber-300 font-mono tabular-nums mt-1.5">
            ₹{walletSummary.total.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Across {walletSummary.activeWalletCount} player wallet{walletSummary.activeWalletCount === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {successBanner && (
        <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{successBanner}</span>
          </div>
          <button type="button" onClick={() => setSuccessBanner(null)} className="hover:text-white cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filters and Search */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by transaction ID, user name, email, user ID, or reference..."
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as any)}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Transaction Types</option>
            <option value="Deposit">Deposit</option>
            <option value="Entry Fee">Entry Fee</option>
            <option value="Prize Reward">Prize Reward</option>
            <option value="Kill Reward">Kill Reward</option>
            <option value="Referral Bonus">Referral Bonus</option>
            <option value="Promo Code Reward">Promo Code Reward</option>
            <option value="Spin & Win Reward">Spin &amp; Win Reward</option>
            <option value="Withdrawal Payment">Withdrawal Payment</option>
            <option value="Withdrawal Refund">Withdrawal Refund</option>
            <option value="Admin Adjustment">Admin Adjustment</option>
          </select>

          <select
            value={walletFilter}
            onChange={(e) => setWalletFilter(e.target.value as any)}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Wallets</option>
            <option value="main">Main Balance</option>
            <option value="winning">Winning Balance</option>
            <option value="bonus">Bonus Balance</option>
          </select>
        </div>
      </div>

      {/* Ledger Table */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">Txn ID / Time</th>
                <th className="py-3.5 px-4">User</th>
                <th className="py-3.5 px-4">Type</th>
                <th className="py-3.5 px-4">Wallet</th>
                <th className="py-3.5 px-4 text-right">Amount</th>
                <th className="py-3.5 px-4 text-right">Prev / New</th>
                <th className="py-3.5 px-4">Reference &amp; Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {paginatedTxns.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500 font-sans">
                    No transactions recorded matching the filter criteria.
                  </td>
                </tr>
              ) : (
                paginatedTxns.map((txn) => {
                  const linked = txn.userId ? userById.get(txn.userId) : undefined;
                  const isCredit = isCreditTransaction(txn);

                  return (
                    <tr key={txn.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-bold text-white text-[11px] truncate max-w-[160px]" title={txn.transactionId || txn.id}>
                          {txn.transactionId || txn.id}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {formatISTDateTime(txn.timestamp)}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-sans">
                        <div className="font-semibold text-slate-200 text-xs truncate max-w-[150px]">
                          {linked?.fullName || linked?.freeFireName || txn.userEmail || txn.userId}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono truncate max-w-[150px]" title={txn.userId}>
                          {txn.userId}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-sans">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-slate-800 text-slate-300">
                          {txn.transactionType}
                        </span>
                      </td>

                      <td className="py-3 px-4 font-sans text-xs">
                        <span
                          className={`capitalize font-semibold ${
                            txn.walletType === 'winning'
                              ? 'text-emerald-400'
                              : txn.walletType === 'bonus'
                              ? 'text-purple-400'
                              : 'text-blue-300'
                          }`}
                        >
                          {txn.walletType || 'main'}
                        </span>
                      </td>

                      <td
                        className={`py-3 px-4 text-right font-bold text-xs tabular-nums ${
                          isCredit ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        <span className="inline-flex items-center justify-end gap-0.5">
                          {isCredit ? (
                            <Plus className="w-3 h-3 stroke-[3]" />
                          ) : (
                            <Minus className="w-3 h-3 stroke-[3]" />
                          )}
                          <span>₹{Math.abs(Number(txn.amount || 0)).toLocaleString('en-IN')}</span>
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right text-[11px] text-slate-400 tabular-nums">
                        <span>₹{Number(txn.previousBalance || 0).toLocaleString('en-IN')}</span>
                        <span className="mx-1 text-slate-600">→</span>
                        <span className="text-white font-bold">
                          ₹{Number(txn.newBalance || 0).toLocaleString('en-IN')}
                        </span>
                      </td>

                      <td className="py-3 px-4 font-sans text-[11px] text-slate-300 max-w-[240px] truncate" title={txn.reference}>
                        {txn.reference || '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {filteredTxns.length > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-slate-800 bg-[#090c13]/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–
              {Math.min(currentPage * PAGE_SIZE, filteredTxns.length)} of {filteredTxns.length} transactions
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

      {/* Admin Wallet Adjustment Modal */}
      <BalanceAdjustmentModal
        isOpen={adjustmentModalOpen}
        onClose={() => setAdjustmentModalOpen(false)}
        targetUser={prefilledUserId ? { id: prefilledUserId, email: prefilledUserEmail } : undefined}
        usersList={realUsers}
        onAdjustmentComplete={(summary) => {
          if (summary) {
            setSuccessBanner(summary);
            setTimeout(() => setSuccessBanner(null), 5000);
          }
          onRefreshTransactions();
        }}
      />
    </div>
  );
};
