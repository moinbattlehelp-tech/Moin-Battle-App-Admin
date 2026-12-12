import React, { useState } from 'react';
import { 
  BarChart3, 
  Download, 
  Calendar, 
  TrendingUp, 
  TrendingDown, 
  DollarSign, 
  FileSpreadsheet, 
  ShieldCheck,
  Award
} from 'lucide-react';
import { Transaction, UserProfile, Tournament, WithdrawalRequest, PaymentOrder } from '../../types';

interface ReportsViewProps {
  transactions: Transaction[];
  users: UserProfile[];
  tournaments: Tournament[];
  withdrawals: WithdrawalRequest[];
  payments: PaymentOrder[];
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  transactions,
  users,
  tournaments,
  withdrawals,
  payments
}) => {
  const [period, setPeriod] = useState<'today' | '7days' | '30days' | 'all'>('30days');

  const now = new Date();
  const getFilterThreshold = () => {
    if (period === 'today') {
      const s = new Date();
      s.setHours(0, 0, 0, 0);
      return s.getTime();
    }
    if (period === '7days') return now.getTime() - 7 * 24 * 60 * 60 * 1000;
    if (period === '30days') return now.getTime() - 30 * 24 * 60 * 60 * 1000;
    return 0;
  };

  const threshold = getFilterThreshold();
  const filteredTxns = transactions.filter(t => new Date(t.timestamp).getTime() >= threshold);

  // Accounting Breakdowns
  const entryFeeCollections = filteredTxns
    .filter(t => t.transactionType === 'Entry Fee' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  const verifiedDeposits = filteredTxns
    .filter(t => t.transactionType === 'Deposit' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  const prizesPaid = filteredTxns
    .filter(t => (t.transactionType === 'Prize Reward' || t.transactionType === 'Kill Reward') && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  const refundsIssued = filteredTxns
    .filter(t => (t.transactionType === 'Deposit Refund' || t.transactionType === 'Withdrawal Refund') && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  const referralBonuses = filteredTxns
    .filter(t => t.transactionType === 'Referral Bonus' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  const totalWithdrawalsDisbursed = withdrawals
    .filter(w => w.status === 'paid' && new Date(w.createdAt).getTime() >= threshold)
    .reduce((sum, w) => sum + w.amount, 0);

  // Net Platform Commission
  const netPlatformRevenue = Math.max(0, entryFeeCollections - prizesPaid - refundsIssued);

  const handleExportAccountingReport = () => {
    const summaryData = [
      ['MOIN BATTLE - FINANCIAL ACCOUNTING REPORT'],
      ['Generated At', new Date().toISOString()],
      ['Period Filter', period],
      [''],
      ['METRIC', 'AMOUNT (INR)', 'DESCRIPTION'],
      ['Gross Entry Fee Collections', entryFeeCollections, 'Match registrations collected from players'],
      ['Verified User Deposits', verifiedDeposits, 'Verified Manual UPI user deposits'],
      ['Total Prize & Kill Bounties', prizesPaid, 'Credited to tournament winners'],
      ['Total Withdrawals Disbursed', totalWithdrawalsDisbursed, 'Real bank/UPI money paid out to users'],
      ['Refunds Issued', refundsIssued, 'Cancelled tournament & withdrawal refunds'],
      ['Referral Bonuses Credited', referralBonuses, 'Promotional bonus expenses'],
      ['NET PLATFORM COMMISSION REVENUE', netPlatformRevenue, 'Gross Collections minus Prizes and Refunds']
    ];

    const csvContent = 'data:text/csv;charset=utf-8,' + summaryData.map(e => e.join(',')).join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `moin_battle_accounting_${period}_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-emerald-400" />
            <span>Financial Reconciliation & Performance Reports</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Strict accounting standards separating Gross Collections, User Deposits, and Net Commission
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-[#090c13] rounded-xl border border-slate-800">
            {(['today', '7days', '30days', 'all'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  period === p ? 'bg-emerald-500 text-black font-bold' : 'text-slate-400 hover:text-white'
                }`}
              >
                {p === 'today' ? 'Today' : p === '7days' ? 'Last 7 Days' : p === '30days' ? 'Last 30 Days' : 'All Time'}
              </button>
            ))}
          </div>

          <button
            onClick={handleExportAccountingReport}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>Download CSV Statement</span>
          </button>
        </div>
      </div>

      {/* Accounting Summary Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-[#0f1422] border border-emerald-500/30">
          <div className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
            Net Platform Revenue
          </div>
          <div className="text-2xl font-extrabold text-white font-mono tabular-nums mt-1">
            ₹{netPlatformRevenue.toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            Collections − Prize Payouts − Refunds
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800">
          <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">
            Match Entry Fees Collected
          </div>
          <div className="text-2xl font-extrabold text-white font-mono tabular-nums mt-1">
            ₹{entryFeeCollections.toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            Gross player tournament buy-ins
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800">
          <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">
            Total Prize Money Paid
          </div>
          <div className="text-2xl font-extrabold text-amber-300 font-mono tabular-nums mt-1">
            ₹{prizesPaid.toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            Rank rewards and kill bounties credited
          </p>
        </div>

        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800">
          <div className="text-xs font-bold text-slate-400 uppercase tracking-wider">
            Real Cash Withdrawals Paid
          </div>
          <div className="text-2xl font-extrabold text-purple-300 font-mono tabular-nums mt-1">
            ₹{totalWithdrawalsDisbursed.toLocaleString('en-IN')}
          </div>
          <p className="text-[11px] text-slate-400 mt-2">
            Disbursed to user bank / UPI accounts
          </p>
        </div>
      </div>

      {/* Accounting Ledger Statement Sheet */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 p-6 space-y-4">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div>
            <h3 className="text-sm font-bold text-white">Platform Profit & Loss Statement</h3>
            <p className="text-xs text-slate-400">Ledger-verified reconciliation for this reporting period</p>
          </div>
          <span className="text-xs font-mono text-emerald-400 font-bold uppercase">Active Ledger</span>
        </div>

        <div className="space-y-3 font-mono text-xs">
          <div className="flex justify-between py-2 border-b border-slate-800/60">
            <span className="text-slate-300 font-sans font-semibold">1. Gross Match Entry Collections (+)</span>
            <span className="font-bold text-white">₹{entryFeeCollections.toLocaleString('en-IN')}</span>
          </div>

          <div className="flex justify-between py-2 border-b border-slate-800/60">
            <span className="text-slate-300 font-sans font-semibold">2. Tournament Prize Payouts (−)</span>
            <span className="font-bold text-amber-300">− ₹{prizesPaid.toLocaleString('en-IN')}</span>
          </div>

          <div className="flex justify-between py-2 border-b border-slate-800/60">
            <span className="text-slate-300 font-sans font-semibold">3. Cancelled Tournament Refunds (−)</span>
            <span className="font-bold text-slate-400">− ₹{refundsIssued.toLocaleString('en-IN')}</span>
          </div>

          <div className="flex justify-between py-2.5 bg-emerald-950/20 border border-emerald-500/30 px-3 rounded-xl font-bold">
            <span className="text-emerald-400 font-sans">NET PLATFORM REVENUE MARGIN</span>
            <span className="text-emerald-400 text-sm">₹{netPlatformRevenue.toLocaleString('en-IN')}</span>
          </div>
        </div>

        <div className="pt-3 text-[11px] text-slate-500 font-sans">
          <strong>Accounting Notice:</strong> User deposit volume (₹{verifiedDeposits.toLocaleString('en-IN')}) is held as user wallet liability and is not recorded as operational platform profit until spent on entry fees.
        </div>
      </div>
    </div>
  );
};
