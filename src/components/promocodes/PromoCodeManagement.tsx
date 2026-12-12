import React, { useState, useEffect, useMemo } from 'react';
import { 
  Ticket, 
  Plus, 
  Sparkles, 
  Search, 
  Filter, 
  RotateCw, 
  CheckCircle2, 
  XCircle, 
  Clock, 
  AlertTriangle, 
  Trash2, 
  Edit3, 
  Eye, 
  Power, 
  Layers, 
  Users, 
  Coins, 
  ArrowRight, 
  Check, 
  Copy, 
  Calendar, 
  Info, 
  History, 
  ShieldCheck, 
  TrendingUp, 
  Download, 
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  ArrowUp,
  ArrowDown,
  Send,
  Megaphone,
  Save,
  Smartphone,
  X,
  Play
} from 'lucide-react';
import { 
  PromoCode, 
  PromoRedemption, 
  PromoBalanceType, 
  PromoEligibility, 
  PromoAutoStatus, 
  UserProfile, 
  TelegramPromoAnnouncement,
  TelegramPromoSettings,
  getPromoAutoStatus 
} from '../../types';
import { 
  subscribeToPromoCodes, 
  createPromoCode, 
  updatePromoCode, 
  togglePromoCodeStatus, 
  deletePromoCode, 
  bulkGeneratePromoCodes, 
  fetchPromoRedemptions, 
  subscribeToPromoRedemptions, 
  redeemPromoCode, 
  validatePromoCodeForUser,
  mapToCanonicalPromoErrorMessage,
  fetchUserWallet,
  normalizePromoCodeString,
  formatUserFacingError,
  subscribeToTelegramPromoSettings,
  saveTelegramPromoSettings,
  toggleTelegramPromotionMasterStatus,
  addTelegramPromoAnnouncement,
  updateTelegramPromoAnnouncement,
  toggleTelegramPromoAnnouncementStatus,
  deleteTelegramPromoAnnouncement
} from '../../services/adminService';

interface PromoCodeManagementProps {
  users?: UserProfile[];
  onRefreshAll?: () => void;
}

export const PromoCodeManagement: React.FC<PromoCodeManagementProps> = ({
  users = [],
  onRefreshAll
}) => {
  const [promoCodes, setPromoCodes] = useState<PromoCode[]>([]);
  const [redemptions, setRedemptions] = useState<PromoRedemption[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Tab: 'codes' | 'redemptions' | 'telegram'
  const [activeView, setActiveView] = useState<'codes' | 'redemptions' | 'telegram'>('codes');

  // Telegram Channel Settings & Multiple Announcements state (synced via Firestore real-time listener)
  const [telegramSettings, setTelegramSettings] = useState<TelegramPromoSettings>({
    promotionEnabled: false,
    isActive: false,
    active: false,
    enabled: false,
    channelName: '',
    telegramChannelName: '',
    channelLink: '',
    telegramChannelLink: '',
    telegramUrl: '',
    announcements: [],
    activeAnnouncements: [],
    updatedAt: '',
    updatedBy: ''
  });

  // Search & Filters for Codes
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PromoAutoStatus>('all');
  const [balanceFilter, setBalanceFilter] = useState<'all' | PromoBalanceType>('all');

  // Search & Filters for Redemptions
  const [redemptionSearch, setRedemptionSearch] = useState('');
  const [redemptionCodeFilter, setRedemptionCodeFilter] = useState<string>('all');
  const [redemptionDateFilter, setRedemptionDateFilter] = useState<'all' | 'today' | '7days' | '30days'>('all');

  // Modals
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
  const [isTestModalOpen, setIsTestModalOpen] = useState(false);
  const [editingPromo, setEditingPromo] = useState<PromoCode | null>(null);
  const [viewingPromo, setViewingPromo] = useState<PromoCode | null>(null);
  const [deleteConfirmPromo, setDeleteConfirmPromo] = useState<PromoCode | null>(null);

  // Copy feedback state
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Status feedback toast
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Real-time listener for Promo Codes, Redemptions, and Telegram Promo Settings
  useEffect(() => {
    setIsLoading(true);
    const unsubCodes = subscribeToPromoCodes(
      (list) => {
        setPromoCodes(list);
        setIsLoading(false);
      },
      (err) => {
        console.error('Promo codes subscription error:', err);
        setIsLoading(false);
      }
    );

    const unsubRedemptions = subscribeToPromoRedemptions(
      (list) => {
        setRedemptions(list);
      },
      undefined,
      (err) => console.error('Redemptions subscription error:', err)
    );

    const unsubTelegram = subscribeToTelegramPromoSettings(
      (settings) => {
        setTelegramSettings(settings);
      },
      (err) => console.error('Telegram promo settings subscription error:', err)
    );

    return () => {
      unsubCodes();
      unsubRedemptions();
      unsubTelegram();
    };
  }, []);

  const showToast = (type: 'success' | 'error', message: string) => {
    setActionFeedback({ type, message });
    setTimeout(() => setActionFeedback(null), 4000);
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedCode(text);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  // -------------------------------------------------------------
  // DASHBOARD STATISTICS
  // -------------------------------------------------------------
  const stats = useMemo(() => {
    let active = 0;
    let disabled = 0;
    let expired = 0;
    let fullyUsed = 0;
    let totalRewardDistributed = 0;

    promoCodes.forEach((p) => {
      const st = getPromoAutoStatus(p);
      if (st === 'active') active++;
      else if (st === 'disabled') disabled++;
      else if (st === 'expired') expired++;
      else if (st === 'fully_used') fullyUsed++;
    });

    redemptions.forEach((r) => {
      if (r.status === 'successful') {
        totalRewardDistributed += Number(r.rewardAmount || 0);
      }
    });

    return {
      totalCodes: promoCodes.length,
      activeCodes: active,
      disabledCodes: disabled,
      expiredCodes: expired,
      fullyUsedCodes: fullyUsed,
      totalRedemptions: redemptions.length,
      totalRewardDistributed
    };
  }, [promoCodes, redemptions]);

  // -------------------------------------------------------------
  // FILTERED PROMO CODES LIST
  // -------------------------------------------------------------
  const filteredPromoCodes = useMemo(() => {
    return promoCodes.filter((p) => {
      const st = getPromoAutoStatus(p);

      if (statusFilter !== 'all' && st !== statusFilter) return false;
      if (balanceFilter !== 'all' && p.balanceType !== balanceFilter) return false;

      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase();
        const codeMatch = p.code.toLowerCase().includes(query);
        const descMatch = (p.description || '').toLowerCase().includes(query);
        const rewardMatch = String(p.rewardAmount).includes(query);
        if (!codeMatch && !descMatch && !rewardMatch) return false;
      }

      return true;
    });
  }, [promoCodes, statusFilter, balanceFilter, searchTerm]);

  // -------------------------------------------------------------
  // FILTERED REDEMPTIONS LIST
  // -------------------------------------------------------------
  const filteredRedemptions = useMemo(() => {
    const now = Date.now();
    return redemptions.filter((r) => {
      if (redemptionCodeFilter !== 'all' && r.code !== redemptionCodeFilter && r.promoCodeId !== redemptionCodeFilter) {
        return false;
      }

      if (redemptionDateFilter !== 'all') {
        const rTime = new Date(r.redeemedAt).getTime();
        const diffDays = (now - rTime) / (1000 * 60 * 60 * 24);
        if (redemptionDateFilter === 'today' && diffDays > 1) return false;
        if (redemptionDateFilter === '7days' && diffDays > 7) return false;
        if (redemptionDateFilter === '30days' && diffDays > 30) return false;
      }

      if (redemptionSearch.trim()) {
        const q = redemptionSearch.toLowerCase();
        const nameMatch = (r.userName || '').toLowerCase().includes(q);
        const emailMatch = (r.userEmail || '').toLowerCase().includes(q);
        const ffMatch = (r.freeFireName || '').toLowerCase().includes(q) || (r.freeFireUid || '').toLowerCase().includes(q);
        const uidMatch = (r.userId || '').toLowerCase().includes(q);
        const codeMatch = (r.code || '').toLowerCase().includes(q);
        const txnMatch = (r.transactionId || '').toLowerCase().includes(q);
        if (!nameMatch && !emailMatch && !ffMatch && !uidMatch && !codeMatch && !txnMatch) {
          return false;
        }
      }

      return true;
    });
  }, [redemptions, redemptionCodeFilter, redemptionDateFilter, redemptionSearch]);

  // -------------------------------------------------------------
  // ACTIONS: Toggle Status, Delete
  // -------------------------------------------------------------
  const handleToggleStatus = async (promo: PromoCode) => {
    try {
      await togglePromoCodeStatus(promo.id, !promo.enabled);
      showToast('success', `Promo code "${promo.code}" ${!promo.enabled ? 'enabled' : 'disabled'} successfully.`);
    } catch (err) {
      console.error('Toggle status error:', err);
      showToast('error', formatUserFacingError(err));
    }
  };

  const handleDeletePromo = async () => {
    if (!deleteConfirmPromo) return;
    try {
      await deletePromoCode(deleteConfirmPromo.id);
      showToast('success', `Promo code "${deleteConfirmPromo.code}" deleted permanently.`);
      setDeleteConfirmPromo(null);
    } catch (err) {
      console.error('Delete promo error:', err);
      showToast('error', formatUserFacingError(err));
    }
  };

  // Helper badge renderers
  const renderBalanceTypeBadge = (type: PromoBalanceType) => {
    switch (type) {
      case 'bonus':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30">
            <Sparkles className="w-2.5 h-2.5" />
            <span>Bonus Balance</span>
          </span>
        );
      case 'main':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
            <Coins className="w-2.5 h-2.5" />
            <span>Main Balance</span>
          </span>
        );
      case 'winning':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
            <TrendingUp className="w-2.5 h-2.5" />
            <span>Winning Balance</span>
          </span>
        );
      default:
        return null;
    }
  };

  const renderStatusBadge = (status: PromoAutoStatus) => {
    switch (status) {
      case 'active':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 animate-pulse">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>ACTIVE</span>
          </span>
        );
      case 'disabled':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-slate-800 text-slate-400 border border-slate-700">
            <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
            <span>DISABLED</span>
          </span>
        );
      case 'expired':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30">
            <Clock className="w-2.5 h-2.5" />
            <span>EXPIRED</span>
          </span>
        );
      case 'fully_used':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/40">
            <CheckCircle2 className="w-2.5 h-2.5" />
            <span>FULLY USED</span>
          </span>
        );
      case 'upcoming':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-bold bg-blue-500/20 text-blue-300 border border-blue-500/40">
            <Calendar className="w-2.5 h-2.5" />
            <span>UPCOMING</span>
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {actionFeedback && (
        <div className={`p-4 rounded-xl border flex items-center justify-between text-xs font-semibold ${
          actionFeedback.type === 'success' 
            ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
            : 'bg-red-950/60 border-red-500/50 text-red-300'
        }`}>
          <div className="flex items-center gap-2">
            {actionFeedback.type === 'success' ? <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" /> : <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />}
            <span>{actionFeedback.message}</span>
          </div>
          <button onClick={() => setActionFeedback(null)} className="p-1 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Header & Quick Action Buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-[#0c101a] border border-slate-800 shadow-xl">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-400">
              <Ticket className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-black text-white tracking-wide">
              Promo Codes & Rewards
            </h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Create, manage, and track promotional vouchers with atomic wallet credit protection
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* View Toggles */}
          <div className="flex items-center p-1 bg-slate-900 border border-slate-800 rounded-xl">
            <button
              onClick={() => setActiveView('codes')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeView === 'codes' 
                  ? 'bg-purple-600 text-white shadow-md' 
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              All Promo Codes ({promoCodes.length})
            </button>
            <button
              onClick={() => setActiveView('telegram')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeView === 'telegram' 
                  ? 'bg-sky-500 text-white shadow-md' 
                  : 'text-sky-400 hover:text-white'
              }`}
            >
              <Send className="w-3 h-3" />
              <span>Telegram &amp; Announcements ({telegramSettings.announcements.length})</span>
            </button>
            <button
              onClick={() => setActiveView('redemptions')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeView === 'redemptions' 
                  ? 'bg-purple-600 text-white shadow-md' 
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Redemption History ({redemptions.length})
            </button>
          </div>

          {/* Redeem Promo Code / Test Modal Trigger */}
          <button
            onClick={() => setIsTestModalOpen(true)}
            className="px-3.5 py-2 bg-sky-950/70 hover:bg-sky-900/70 text-sky-200 border border-sky-500/40 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
            title="Open User App Redeem Promo Code Dialog & Test Redemption"
          >
            <Play className="w-3.5 h-3.5 text-sky-400" />
            <span>Redeem Promo Code</span>
          </button>

          {/* Bulk Generation Trigger */}
          <button
            onClick={() => setIsBulkModalOpen(true)}
            className="px-3.5 py-2 bg-purple-950/60 hover:bg-purple-900/60 text-purple-300 border border-purple-500/40 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-purple-400" />
            <span>Bulk Generator</span>
          </button>

          {/* Create Code Trigger */}
          <button
            onClick={() => {
              setEditingPromo(null);
              setIsCreateModalOpen(true);
            }}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs rounded-xl flex items-center gap-1.5 shadow-[0_0_20px_rgba(16,185,129,0.3)] transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create Promo Code</span>
          </button>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 7 DASHBOARD STAT CARDS                                         */}
      {/* ------------------------------------------------------------- */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        <div className="p-3.5 rounded-2xl bg-[#0f1422] border border-slate-800/80">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Codes</div>
          <div className="text-xl font-black text-white mt-1 tabular-nums">{stats.totalCodes}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Configured</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0f1422] border border-emerald-500/20">
          <div className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">Active</div>
          <div className="text-xl font-black text-emerald-400 mt-1 tabular-nums">{stats.activeCodes}</div>
          <div className="text-[10px] text-emerald-500/80 mt-0.5">Ready to redeem</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0f1422] border border-slate-800/80">
          <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Disabled</div>
          <div className="text-xl font-black text-slate-300 mt-1 tabular-nums">{stats.disabledCodes}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Paused by admin</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0f1422] border border-red-500/20">
          <div className="text-[10px] font-bold text-red-400 uppercase tracking-wider">Expired</div>
          <div className="text-xl font-black text-red-400 mt-1 tabular-nums">{stats.expiredCodes}</div>
          <div className="text-[10px] text-red-400/60 mt-0.5">Past expiry date</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0f1422] border border-purple-500/20">
          <div className="text-[10px] font-bold text-purple-300 uppercase tracking-wider">Fully Used</div>
          <div className="text-xl font-black text-purple-300 mt-1 tabular-nums">{stats.fullyUsedCodes}</div>
          <div className="text-[10px] text-purple-400/60 mt-0.5">Max limit reached</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0f1422] border border-blue-500/20">
          <div className="text-[10px] font-bold text-blue-400 uppercase tracking-wider">Redemptions</div>
          <div className="text-xl font-black text-blue-300 mt-1 tabular-nums">{stats.totalRedemptions}</div>
          <div className="text-[10px] text-blue-400/60 mt-0.5">Successful claims</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0f1422] border border-emerald-500/30 col-span-2 sm:col-span-1">
          <div className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">Distributed</div>
          <div className="text-xl font-black text-emerald-400 mt-1 tabular-nums">
            ₹{stats.totalRewardDistributed.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] text-emerald-500/80 mt-0.5">Credited to wallets</div>
        </div>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* TELEGRAM CHANNEL SETTINGS & MULTIPLE PROMO ANNOUNCEMENTS       */}
      {/* ------------------------------------------------------------- */}
      {(activeView === 'codes' || activeView === 'telegram') && (
        <TelegramChannelSettingsSection
          settings={telegramSettings}
          onShowToast={showToast}
          onOpenRedeemDialog={() => setIsTestModalOpen(true)}
        />
      )}

      {/* ------------------------------------------------------------- */}
      {/* VIEW 1: PROMO CODES LIST                                       */}
      {/* ------------------------------------------------------------- */}
      {activeView === 'codes' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="p-4 rounded-2xl bg-[#0c101a] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex-1 relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                placeholder="Search promo code, description, amount..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Status Filter */}
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <Filter className="w-3.5 h-3.5 text-slate-500" />
                <span>Status:</span>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as any)}
                  className="px-2.5 py-1.5 bg-[#090c13] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-purple-500 cursor-pointer"
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="disabled">Disabled</option>
                  <option value="expired">Expired</option>
                  <option value="fully_used">Fully Used</option>
                  <option value="upcoming">Upcoming</option>
                </select>
              </div>

              {/* Balance Filter */}
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>Balance:</span>
                <select
                  value={balanceFilter}
                  onChange={(e) => setBalanceFilter(e.target.value as any)}
                  className="px-2.5 py-1.5 bg-[#090c13] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-purple-500 cursor-pointer"
                >
                  <option value="all">All Balances</option>
                  <option value="bonus">Bonus Balance</option>
                  <option value="main">Main Balance</option>
                  <option value="winning">Winning Balance</option>
                </select>
              </div>

              {(searchTerm || statusFilter !== 'all' || balanceFilter !== 'all') && (
                <button
                  onClick={() => {
                    setSearchTerm('');
                    setStatusFilter('all');
                    setBalanceFilter('all');
                  }}
                  className="px-2.5 py-1.5 text-xs text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Table Container */}
          <div className="rounded-2xl bg-[#0c101a] border border-slate-800 overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-[#080b12] text-[10px] text-slate-400 font-bold uppercase tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">Code</th>
                    <th className="px-4 py-3">Reward</th>
                    <th className="px-4 py-3">Redemptions</th>
                    <th className="px-4 py-3">Limits</th>
                    <th className="px-4 py-3">Eligibility</th>
                    <th className="px-4 py-3">Validity Window</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-medium">
                  {filteredPromoCodes.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                        <Ticket className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
                        <div className="text-sm font-bold text-slate-400">No promo codes found</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {searchTerm || statusFilter !== 'all' || balanceFilter !== 'all'
                            ? 'Try clearing the search filters'
                            : 'Click "+ Create Promo Code" or "Bulk Generator" to add your first code'}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredPromoCodes.map((promo) => {
                      const autoStatus = getPromoAutoStatus(promo);
                      const used = promo.redemptionCount || 0;
                      const max = promo.maxRedemptions || 0;
                      const remaining = Math.max(0, max - used);
                      const usagePercent = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 0;
                      const isExpired = new Date(promo.expiresAt).getTime() < Date.now();

                      return (
                        <tr key={promo.id} className="hover:bg-slate-800/30 transition-colors">
                          {/* Code */}
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-black text-sm text-white tracking-wider bg-slate-900 px-2.5 py-1 rounded-lg border border-slate-700">
                                {promo.code}
                              </span>
                              <button
                                onClick={() => copyToClipboard(promo.code)}
                                title="Copy code"
                                className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors cursor-pointer"
                              >
                                {copiedCode === promo.code ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                            {promo.description && (
                              <div className="text-[11px] text-slate-500 truncate max-w-xs mt-0.5">
                                {promo.description}
                              </div>
                            )}
                          </td>

                          {/* Reward & Balance Type */}
                          <td className="px-4 py-3">
                            <div className="text-sm font-black text-emerald-400 font-mono">
                              ₹{promo.rewardAmount}
                            </div>
                            <div className="mt-0.5">
                              {renderBalanceTypeBadge(promo.balanceType)}
                            </div>
                          </td>

                          {/* Usage Progress */}
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-between text-[11px] font-mono text-slate-300 mb-1">
                              <span><strong className="text-white">{used}</strong> used</span>
                              <span className="text-slate-500">{remaining} left</span>
                            </div>
                            <div className="w-28 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                              <div 
                                className={`h-full transition-all duration-300 ${
                                  usagePercent >= 100 ? 'bg-purple-500' : 'bg-emerald-500'
                                }`}
                                style={{ width: `${usagePercent}%` }}
                              />
                            </div>
                          </td>

                          {/* Limits */}
                          <td className="px-4 py-3 text-[11px] text-slate-300 space-y-0.5">
                            <div>Per User: <strong className="text-white">{promo.maxUsesPerUser || 1}</strong></div>
                            {promo.minimumDeposit > 0 ? (
                              <div className="text-amber-400 font-mono">Min Dep: ₹{promo.minimumDeposit}</div>
                            ) : (
                              <div className="text-slate-500">Min Dep: None</div>
                            )}
                          </td>

                          {/* Eligibility */}
                          <td className="px-4 py-3">
                            <span className="capitalize text-xs font-semibold text-slate-300">
                              {promo.eligibility === 'new' ? 'New Users Only' : promo.eligibility === 'existing' ? 'Existing Users Only' : 'All Users'}
                            </span>
                          </td>

                          {/* Validity Window & Created At */}
                          <td className="px-4 py-3 text-[11px] text-slate-300 space-y-0.5">
                            {isSameDayMidnightIST(promo.startAt, promo.expiresAt) && (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[9px] font-bold uppercase tracking-wider mb-0.5">
                                <Clock className="w-2.5 h-2.5" />
                                Today Valid · 12:00 AM Exp
                              </span>
                            )}
                            <div className="text-slate-400">
                              Start: {formatPromoISTDate(promo.startAt, false)}
                            </div>
                            <div className={isExpired ? 'text-red-400 font-bold' : 'text-slate-300'}>
                              Exp: {formatPromoISTDate(promo.expiresAt, true)}
                            </div>
                            {promo.createdAt && (
                              <div className="text-[10px] text-slate-500 font-mono">
                                Created: {formatPromoISTDate(promo.createdAt, false)}
                              </div>
                            )}
                          </td>

                          {/* Status */}
                          <td className="px-4 py-3">
                            {renderStatusBadge(autoStatus)}
                          </td>

                          {/* Actions */}
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* View Details */}
                              <button
                                onClick={() => setViewingPromo(promo)}
                                title="View details"
                                className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                              >
                                <Eye className="w-4 h-4" />
                              </button>

                              {/* Edit */}
                              <button
                                onClick={() => {
                                  setEditingPromo(promo);
                                  setIsCreateModalOpen(true);
                                }}
                                title="Edit code"
                                className="p-1.5 text-slate-400 hover:text-blue-400 hover:bg-blue-500/10 rounded-lg transition-colors cursor-pointer"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>

                              {/* Enable / Disable */}
                              <button
                                onClick={() => handleToggleStatus(promo)}
                                title={promo.enabled ? 'Disable code' : 'Enable code'}
                                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                  promo.enabled 
                                    ? 'text-emerald-400 hover:text-red-400 hover:bg-red-500/10'
                                    : 'text-slate-500 hover:text-emerald-400 hover:bg-emerald-500/10'
                                }`}
                              >
                                <Power className="w-4 h-4" />
                              </button>

                              {/* View Redemptions History */}
                              <button
                                onClick={() => {
                                  setRedemptionCodeFilter(promo.code);
                                  setActiveView('redemptions');
                                }}
                                title="View redemption history"
                                className="p-1.5 text-slate-400 hover:text-purple-300 hover:bg-purple-500/10 rounded-lg transition-colors cursor-pointer"
                              >
                                <History className="w-4 h-4" />
                              </button>

                              {/* Delete */}
                              <button
                                onClick={() => setDeleteConfirmPromo(promo)}
                                title="Delete code"
                                className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* VIEW 2: REDEMPTION HISTORY                                     */}
      {/* ------------------------------------------------------------- */}
      {activeView === 'redemptions' && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="p-4 rounded-2xl bg-[#0c101a] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex-1 relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                placeholder="Search user name, email, Free Fire UID, code, transaction ID..."
                value={redemptionSearch}
                onChange={(e) => setRedemptionSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Promo Code Filter */}
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>Code:</span>
                <select
                  value={redemptionCodeFilter}
                  onChange={(e) => setRedemptionCodeFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-[#090c13] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-purple-500 cursor-pointer font-mono"
                >
                  <option value="all">All Promo Codes</option>
                  {promoCodes.map((p) => (
                    <option key={p.id} value={p.code}>
                      {p.code} (₹{p.rewardAmount})
                    </option>
                  ))}
                </select>
              </div>

              {/* Date Filter */}
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>Date:</span>
                <select
                  value={redemptionDateFilter}
                  onChange={(e) => setRedemptionDateFilter(e.target.value as any)}
                  className="px-2.5 py-1.5 bg-[#090c13] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-purple-500 cursor-pointer"
                >
                  <option value="all">All Time</option>
                  <option value="today">Today Only</option>
                  <option value="7days">Last 7 Days</option>
                  <option value="30days">Last 30 Days</option>
                </select>
              </div>

              {(redemptionSearch || redemptionCodeFilter !== 'all' || redemptionDateFilter !== 'all') && (
                <button
                  onClick={() => {
                    setRedemptionSearch('');
                    setRedemptionCodeFilter('all');
                    setRedemptionDateFilter('all');
                  }}
                  className="px-2.5 py-1.5 text-xs text-slate-400 hover:text-white underline cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>

          {/* Redemptions Table */}
          <div className="rounded-2xl bg-[#0c101a] border border-slate-800 overflow-hidden shadow-xl">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs text-slate-300">
                <thead className="bg-[#080b12] text-[10px] text-slate-400 font-bold uppercase tracking-wider border-b border-slate-800">
                  <tr>
                    <th className="px-4 py-3">Redeemed At</th>
                    <th className="px-4 py-3">User Details</th>
                    <th className="px-4 py-3">Free Fire Info</th>
                    <th className="px-4 py-3">Promo Code</th>
                    <th className="px-4 py-3">Reward Credited</th>
                    <th className="px-4 py-3">Balance Type</th>
                    <th className="px-4 py-3">Transaction ID</th>
                    <th className="px-4 py-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-medium">
                  {filteredRedemptions.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-12 text-center text-slate-500">
                        <History className="w-8 h-8 mx-auto text-slate-600 mb-2 opacity-50" />
                        <div className="text-sm font-bold text-slate-400">No redemptions recorded yet</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          When users redeem promo codes in the app, their claims and wallet credits appear here in real-time
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredRedemptions.map((redemption) => {
                      return (
                        <tr key={redemption.id} className="hover:bg-slate-800/30 transition-colors">
                          {/* Redeemed Date */}
                          <td className="px-4 py-3 whitespace-nowrap text-[11px] text-slate-300">
                            <div>{new Date(redemption.redeemedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
                            <div className="text-[10px] text-slate-500">{new Date(redemption.redeemedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</div>
                          </td>

                          {/* User Details */}
                          <td className="px-4 py-3">
                            <div className="font-bold text-white text-xs">{redemption.userName || 'Moin Battle Player'}</div>
                            <div className="text-[11px] text-slate-400">{redemption.userEmail || '—'}</div>
                            <div className="text-[10px] text-slate-500 font-mono">UID: {redemption.userId}</div>
                          </td>

                          {/* Free Fire Info */}
                          <td className="px-4 py-3">
                            {redemption.freeFireName ? (
                              <div>
                                <div className="text-amber-400 font-bold text-xs">{redemption.freeFireName}</div>
                                <div className="text-[10px] text-slate-400 font-mono">IGN UID: {redemption.freeFireUid || '—'}</div>
                              </div>
                            ) : (
                              <span className="text-slate-500 italic">Not set</span>
                            )}
                          </td>

                          {/* Promo Code */}
                          <td className="px-4 py-3">
                            <span className="font-mono font-black text-xs text-purple-300 bg-purple-950/60 border border-purple-500/30 px-2 py-0.5 rounded">
                              {redemption.code}
                            </span>
                          </td>

                          {/* Reward Amount */}
                          <td className="px-4 py-3">
                            <span className="font-mono font-black text-sm text-emerald-400">
                              +₹{redemption.rewardAmount}
                            </span>
                          </td>

                          {/* Balance Type */}
                          <td className="px-4 py-3">
                            {renderBalanceTypeBadge(redemption.balanceType)}
                          </td>

                          {/* Transaction ID */}
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-[11px] text-slate-300 truncate max-w-[120px]">
                                {redemption.transactionId}
                              </span>
                              <button
                                onClick={() => copyToClipboard(redemption.transactionId)}
                                className="p-1 text-slate-500 hover:text-white rounded"
                                title="Copy Transaction ID"
                              >
                                {copiedCode === redemption.transactionId ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          </td>

                          {/* Status */}
                          <td className="px-4 py-3 text-right">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>SUCCESSFUL</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 1: CREATE / EDIT PROMO CODE                              */}
      {/* ------------------------------------------------------------- */}
      {isCreateModalOpen && (
        <CreateOrEditPromoModal
          existingPromo={editingPromo}
          onClose={() => {
            setIsCreateModalOpen(false);
            setEditingPromo(null);
          }}
          onSuccess={(msg) => {
            showToast('success', msg);
            setIsCreateModalOpen(false);
            setEditingPromo(null);
            if (onRefreshAll) onRefreshAll();
          }}
        />
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 2: BULK CODE GENERATOR                                   */}
      {/* ------------------------------------------------------------- */}
      {isBulkModalOpen && (
        <BulkGenerateModal
          onClose={() => setIsBulkModalOpen(false)}
          onSuccess={(codesCount) => {
            showToast('success', `Successfully generated ${codesCount} unique promo codes!`);
            setIsBulkModalOpen(false);
            if (onRefreshAll) onRefreshAll();
          }}
        />
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 3: VIEW DETAILS MODAL                                    */}
      {/* ------------------------------------------------------------- */}
      {viewingPromo && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#0f1422] border border-slate-800 rounded-3xl max-w-lg w-full p-6 space-y-5 shadow-2xl animate-in fade-in zoom-in-95">
            <div className="flex items-start justify-between border-b border-slate-800/80 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-2xl bg-purple-500/20 border border-purple-500/30 text-purple-400">
                  <Ticket className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white font-mono">{viewingPromo.code}</h3>
                  <p className="text-xs text-slate-400">Promo Code Details & Constraints</p>
                </div>
              </div>
              <button 
                onClick={() => setViewingPromo(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3.5 text-xs">
              <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Reward Amount</span>
                <span className="text-base font-black text-emerald-400 font-mono mt-0.5 block">₹{viewingPromo.rewardAmount}</span>
              </div>

              <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Balance Destination</span>
                <div className="mt-1">{renderBalanceTypeBadge(viewingPromo.balanceType)}</div>
              </div>

              <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Redemption Count</span>
                <span className="text-sm font-bold text-white mt-0.5 block">
                  {viewingPromo.redemptionCount} / {viewingPromo.maxRedemptions} Users
                </span>
              </div>

              <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Per-User Limit</span>
                <span className="text-sm font-bold text-white mt-0.5 block">{viewingPromo.maxUsesPerUser} use per user</span>
              </div>

              <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Minimum Deposit</span>
                <span className="text-sm font-bold text-white mt-0.5 block">
                  {viewingPromo.minimumDeposit > 0 ? `₹${viewingPromo.minimumDeposit}` : 'No Minimum'}
                </span>
              </div>

              <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800">
                <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Eligibility</span>
                <span className="text-sm font-bold text-white mt-0.5 block capitalize">{viewingPromo.eligibility} Users</span>
              </div>

              <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800 col-span-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Validity Schedule & Created At</span>
                  {isSameDayMidnightIST(viewingPromo.startAt, viewingPromo.expiresAt) && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-bold uppercase tracking-wider">
                      <Clock className="w-3 h-3" />
                      Today Valid (12:00 AM Exp)
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 mt-1">
                  <span>Start: <strong>{formatPromoISTDate(viewingPromo.startAt, true)}</strong></span>
                  <span>Expiry: <strong>{formatPromoISTDate(viewingPromo.expiresAt, true)}</strong></span>
                </div>
                {viewingPromo.createdAt && (
                  <div className="text-[11px] text-slate-400 font-mono mt-1 pt-1 border-t border-slate-800">
                    Created At: <strong className="text-slate-200">{formatPromoISTDate(viewingPromo.createdAt, true)}</strong>
                  </div>
                )}
              </div>

              {viewingPromo.description && (
                <div className="p-3 bg-slate-900/60 rounded-xl border border-slate-800 col-span-2">
                  <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider block">Admin Notes</span>
                  <p className="text-xs text-slate-300 mt-1">{viewingPromo.description}</p>
                </div>
              )}
            </div>

            <div className="flex justify-between items-center pt-2 border-t border-slate-800/80">
              <button
                onClick={() => {
                  setRedemptionCodeFilter(viewingPromo.code);
                  setActiveView('redemptions');
                  setViewingPromo(null);
                }}
                className="px-3 py-1.5 text-xs text-purple-300 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <History className="w-3.5 h-3.5" />
                <span>View Redemptions ({viewingPromo.redemptionCount})</span>
              </button>

              <button
                onClick={() => setViewingPromo(null)}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 4: DELETE CONFIRMATION MODAL                             */}
      {/* ------------------------------------------------------------- */}
      {deleteConfirmPromo && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-[#0f1422] border border-red-500/40 rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="p-3 rounded-2xl bg-red-500/20 text-red-400">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Delete Promo Code</h3>
                <p className="text-xs text-slate-400">This action cannot be undone.</p>
              </div>
            </div>

            <div className="p-3 bg-slate-900 rounded-xl border border-slate-800 text-xs text-slate-300 space-y-1">
              <div>Are you sure you want to permanently delete:</div>
              <div className="text-sm font-mono font-black text-red-400">{deleteConfirmPromo.code}</div>
              <div className="text-[11px] text-slate-400">Reward: ₹{deleteConfirmPromo.rewardAmount} ({deleteConfirmPromo.balanceType} balance)</div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                onClick={() => setDeleteConfirmPromo(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleDeletePromo}
                className="px-5 py-2 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-xl shadow-[0_0_20px_rgba(239,68,68,0.4)] cursor-pointer"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* MODAL 5: USER APP REDEEM PROMO CODE & TEST REDEMPTION DIALOG   */}
      {/* ------------------------------------------------------------- */}
      {isTestModalOpen && (
        <TestRedemptionModal
          users={users}
          promoCodes={promoCodes}
          telegramSettings={telegramSettings}
          onClose={() => setIsTestModalOpen(false)}
          onSuccess={(res) => {
            showToast('success', res.message);
            if (onRefreshAll) onRefreshAll();
          }}
        />
      )}
    </div>
  );
};

// =========================================================================
// SUBCOMPONENT: CREATE OR EDIT PROMO CODE MODAL
// =========================================================================
// Format Date / ISO string into local YYYY-MM-DDTHH:mm for <input type="datetime-local">
const toLocalDatetimeInputString = (value?: string | number | Date): string => {
  const parsed = value !== undefined && value !== '' ? new Date(value) : new Date(Date.now() - 60000);
  const d = Number.isNaN(parsed.getTime()) ? new Date(Date.now() - 60000) : parsed;
  const localMs = d.getTime() - d.getTimezoneOffset() * 60000;
  return new Date(localMs).toISOString().slice(0, 16);
};

// Returns YYYY-MM-DD in IST (Asia/Kolkata) for a given Date
const getISTDateKey = (date: Date = new Date()): string => {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
};

// Returns exact end-of-today IST (23:59:59.999+05:30 -> expires at 12:00 AM midnight IST tonight)
const getTodayMidnightISTIso = (baseDate: Date = new Date()): string => {
  const todayIST = getISTDateKey(baseDate);
  return new Date(`${todayIST}T23:59:59.999+05:30`).toISOString();
};

// Checks whether a promo's expiry is set to midnight (23:59 IST) of the same IST day as its start
const isSameDayMidnightIST = (startIso?: string, expiresIso?: string): boolean => {
  if (!expiresIso) return false;
  const expDate = new Date(expiresIso);
  if (Number.isNaN(expDate.getTime())) return false;

  const expTimeParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(expDate);
  const expHour = expTimeParts.find((p) => p.type === 'hour')?.value;
  const expMinute = expTimeParts.find((p) => p.type === 'minute')?.value;

  if (expHour !== '23' || expMinute !== '59') return false;
  if (!startIso) return true;

  const startDate = new Date(startIso);
  if (Number.isNaN(startDate.getTime())) return true;
  return getISTDateKey(startDate) === getISTDateKey(expDate);
};

// Formats a promo date/time string clearly in IST
const formatPromoISTDate = (iso?: string, includeTime = false): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  if (includeTime) {
    return `${d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    })} IST`;
  }
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  });
};

interface CreateOrEditPromoModalProps {
  existingPromo: PromoCode | null;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

const CreateOrEditPromoModal: React.FC<CreateOrEditPromoModalProps> = ({
  existingPromo,
  onClose,
  onSuccess
}) => {
  const isEditing = Boolean(existingPromo);

  const [code, setCode] = useState(existingPromo?.code || '');
  const [rewardAmount, setRewardAmount] = useState<number>(existingPromo?.rewardAmount || 50);
  const [balanceType, setBalanceType] = useState<PromoBalanceType>(existingPromo?.balanceType || 'bonus');
  const [maxRedemptions, setMaxRedemptions] = useState<number>(existingPromo?.maxRedemptions || 100);
  const [maxUsesPerUser, setMaxUsesPerUser] = useState<number>(existingPromo?.maxUsesPerUser || 1);
  const [minimumDeposit, setMinimumDeposit] = useState<number>(existingPromo?.minimumDeposit || 0);
  const [eligibility, setEligibility] = useState<PromoEligibility>(existingPromo?.eligibility || 'all');

  const initialTodayValid = existingPromo
    ? isSameDayMidnightIST(existingPromo.startAt, existingPromo.expiresAt)
    : false;
  const [validityMode, setValidityMode] = useState<'today' | 'custom'>(
    initialTodayValid ? 'today' : 'custom'
  );

  // Dates formatted in local time for datetime-local input (prevents UTC offset shifting startAt into the future)
  const defaultStart = existingPromo?.startAt
    ? toLocalDatetimeInputString(existingPromo.startAt)
    : toLocalDatetimeInputString(Date.now() - 60000);

  const defaultExpiry = existingPromo?.expiresAt
    ? toLocalDatetimeInputString(existingPromo.expiresAt)
    : toLocalDatetimeInputString(Date.now() + 86400000 * 30);

  const [startAt, setStartAt] = useState(defaultStart);
  const [expiresAt, setExpiresAt] = useState(defaultExpiry);
  const [enabled, setEnabled] = useState(existingPromo ? existingPromo.enabled : true);
  const [description, setDescription] = useState(existingPromo?.description || '');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSelectValidityMode = (mode: 'today' | 'custom') => {
    setValidityMode(mode);
    if (mode === 'today') {
      const nowInput = toLocalDatetimeInputString(Date.now() - 60000);
      const tonightIso = getTodayMidnightISTIso();
      setStartAt(nowInput);
      setExpiresAt(toLocalDatetimeInputString(tonightIso));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanCode = normalizePromoCodeString(code);
    if (!cleanCode || cleanCode.length < 3) {
      setErrorMsg('Promo code must be at least 3 characters long.');
      return;
    }

    if (!/^[A-Z0-9_-]+$/.test(cleanCode)) {
      setErrorMsg('Promo code can only contain letters, numbers, hyphens, and underscores.');
      return;
    }

    if (rewardAmount <= 0) {
      setErrorMsg('Reward amount must be greater than ₹0.');
      return;
    }

    if (maxRedemptions <= 0) {
      setErrorMsg('Maximum total users must be at least 1.');
      return;
    }

    const finalStartIso =
      validityMode === 'today'
        ? new Date(Date.now() - 60000).toISOString()
        : new Date(startAt).toISOString();
    const finalExpiryIso =
      validityMode === 'today'
        ? getTodayMidnightISTIso()
        : new Date(expiresAt).toISOString();

    if (new Date(finalExpiryIso).getTime() <= new Date(finalStartIso).getTime()) {
      setErrorMsg('Expiry Date & Time must be after the Start Date & Time.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (isEditing && existingPromo) {
        await updatePromoCode(existingPromo.id, {
          code: cleanCode,
          rewardAmount: Number(rewardAmount),
          balanceType,
          maxRedemptions: Number(maxRedemptions),
          maxUsesPerUser: Number(maxUsesPerUser),
          minimumDeposit: Number(minimumDeposit),
          eligibility,
          startAt: finalStartIso,
          expiresAt: finalExpiryIso,
          enabled,
          description
        });
        onSuccess(`Promo code "${cleanCode}" updated successfully.`);
      } else {
        await createPromoCode({
          code: cleanCode,
          rewardType: 'fixed_amount',
          rewardAmount: Number(rewardAmount),
          balanceType,
          maxRedemptions: Number(maxRedemptions),
          maxUsesPerUser: Number(maxUsesPerUser),
          minimumDeposit: Number(minimumDeposit),
          eligibility,
          startAt: finalStartIso,
          expiresAt: finalExpiryIso,
          enabled,
          description,
          createdBy: 'admin'
        });
        onSuccess(
          validityMode === 'today'
            ? `Today-Valid promo code "${cleanCode}" created! Expires tonight at 12:00 AM IST.`
            : `Promo code "${cleanCode}" created successfully!`
        );
      }
    } catch (err) {
      console.error('Promo code save error:', err);
      setErrorMsg(formatUserFacingError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-[#0f1422] border border-slate-800 rounded-3xl max-w-xl w-full p-6 space-y-5 shadow-2xl my-8">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-2xl bg-purple-500/20 border border-purple-500/30 text-purple-400">
              <Ticket className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-white">
                {isEditing ? `Edit Promo Code: ${existingPromo?.code}` : 'Create New Promo Code'}
              </h3>
              <p className="text-xs text-slate-400">
                Configure reward amount, balance wallet, user eligibility and usage limits
              </p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-950/60 border border-red-500/50 rounded-xl text-xs text-red-300 font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Promo Code Input */}
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Promo Code <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  placeholder="e.g. WELCOME50, BOOYAH100"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-sm font-mono font-black text-purple-300 tracking-wider uppercase placeholder:normal-case placeholder:font-sans placeholder:font-normal placeholder:text-slate-600 focus:outline-none focus:border-purple-500"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-slate-500 font-mono">
                  UPPERCASE ONLY
                </span>
              </div>
              <p className="text-[11px] text-slate-500 mt-1">
                Letters, numbers, and hyphens only. Spaces will be automatically removed.
              </p>
            </div>

            {/* Reward Amount */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Reward Amount (₹) <span className="text-red-400">*</span>
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold">₹</span>
                <input
                  type="number"
                  min="1"
                  required
                  value={rewardAmount}
                  onChange={(e) => setRewardAmount(Number(e.target.value))}
                  className="w-full pl-8 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:border-purple-500"
                />
              </div>
            </div>

            {/* Balance Destination Type */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Wallet Balance Destination <span className="text-red-400">*</span>
              </label>
              <select
                value={balanceType}
                onChange={(e) => setBalanceType(e.target.value as PromoBalanceType)}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-500 cursor-pointer"
              >
                <option value="bonus">Bonus Balance (Default)</option>
                <option value="main">Main Balance (Cash Wallet)</option>
                <option value="winning">Winning Balance (Withdrawable)</option>
              </select>
            </div>

            {/* Maximum Total Users */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Maximum Total Users (Total Quota) <span className="text-red-400">*</span>
              </label>
              <input
                type="number"
                min="1"
                required
                value={maxRedemptions}
                onChange={(e) => setMaxRedemptions(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-purple-500"
              />
              <span className="text-[10px] text-slate-500">e.g. 100 users can redeem this code</span>
            </div>

            {/* Maximum Uses Per User */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Maximum Uses Per User
              </label>
              <input
                type="number"
                min="1"
                required
                value={maxUsesPerUser}
                onChange={(e) => setMaxUsesPerUser(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-purple-500"
              />
              <span className="text-[10px] text-slate-500">Default: 1 (Prevents duplicate redemption)</span>
            </div>

            {/* Minimum Deposit */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Minimum Deposit Required (₹)
              </label>
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold">₹</span>
                <input
                  type="number"
                  min="0"
                  value={minimumDeposit}
                  onChange={(e) => setMinimumDeposit(Number(e.target.value))}
                  className="w-full pl-8 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-purple-500"
                />
              </div>
              <span className="text-[10px] text-slate-500">0 = No minimum deposit needed</span>
            </div>

            {/* User Eligibility */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                User Eligibility
              </label>
              <select
                value={eligibility}
                onChange={(e) => setEligibility(e.target.value as PromoEligibility)}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-500 cursor-pointer"
              >
                <option value="all">All Users</option>
                <option value="new">New Users Only</option>
                <option value="existing">Existing Users Only</option>
              </select>
            </div>

            {/* Validity Duration Mode (Today Valid vs Custom Date) */}
            <div className="sm:col-span-2 p-3 bg-slate-900/60 rounded-xl border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  <span>Validity Period</span>
                </label>
                <span className="text-[10px] text-slate-400 font-mono">IST (Asia/Kolkata)</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => handleSelectValidityMode('today')}
                  className={`px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    validityMode === 'today'
                      ? 'bg-amber-500/15 border-amber-400/70 text-amber-200 shadow-[0_0_16px_rgba(245,158,11,0.18)]'
                      : 'bg-[#090c13] border-slate-700 text-slate-400 hover:text-white hover:border-slate-600'
                  }`}
                >
                  <div className="text-xs font-extrabold flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>Today Valid</span>
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    Valid today only · 12:00 AM Expire
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectValidityMode('custom')}
                  className={`px-3 py-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                    validityMode === 'custom'
                      ? 'bg-purple-500/15 border-purple-400/70 text-purple-200'
                      : 'bg-[#090c13] border-slate-700 text-slate-400 hover:text-white hover:border-slate-600'
                  }`}
                >
                  <div className="text-xs font-extrabold flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                    <span>Custom Date</span>
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    Pick custom start &amp; expiry
                  </div>
                </button>
              </div>

              {validityMode === 'today' && (
                <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/30 text-[11px] text-amber-200 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    Active today only — automatically expires tonight at{' '}
                    <strong className="text-amber-300">12:00 AM (Midnight IST)</strong> (
                    {formatPromoISTDate(getTodayMidnightISTIso(), true)}).
                  </span>
                </div>
              )}
            </div>

            {/* Start Date & Time */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Start Date & Time <span className="text-red-400">*</span>
              </label>
              <input
                type="datetime-local"
                required
                disabled={validityMode === 'today'}
                value={startAt}
                onChange={(e) => setStartAt(e.target.value)}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-500 disabled:opacity-60 disabled:cursor-not-allowed"
              />
            </div>

            {/* Expiry Date & Time */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Expiry Date & Time <span className="text-red-400">*</span>
              </label>
              <input
                type="datetime-local"
                required
                disabled={validityMode === 'today'}
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-500 disabled:opacity-60 disabled:cursor-not-allowed"
              />
            </div>

            {/* Description */}
            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Internal Admin Description / Campaign Note
              </label>
              <textarea
                rows={2}
                placeholder="Optional campaign details, target tournament, or partnership note..."
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-600 focus:outline-none focus:border-purple-500"
              />
            </div>

            {/* Status Toggle */}
            <div className="sm:col-span-2 p-3 bg-slate-900/60 rounded-xl border border-slate-800 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold text-white block">Initial Status</span>
                <span className="text-[11px] text-slate-400">
                  {enabled ? 'Active immediately if start date is reached' : 'Disabled (Cannot be redeemed)'}
                </span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-500"></div>
              </label>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-800/80">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs rounded-xl shadow-[0_0_20px_rgba(16,185,129,0.3)] transition-all cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? 'Saving...' : isEditing ? 'Save Changes' : 'Create Promo Code'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================================
// SUBCOMPONENT: BULK CODE GENERATION MODAL
// =========================================================================
interface BulkGenerateModalProps {
  onClose: () => void;
  onSuccess: (count: number) => void;
}

const BulkGenerateModal: React.FC<BulkGenerateModalProps> = ({ onClose, onSuccess }) => {
  const [prefix, setPrefix] = useState('MOIN');
  const [count, setCount] = useState<number>(20);
  const [rewardAmount, setRewardAmount] = useState<number>(25);
  const [balanceType, setBalanceType] = useState<PromoBalanceType>('bonus');
  const [maxRedemptions, setMaxRedemptions] = useState<number>(1);
  const [todayValidOnly, setTodayValidOnly] = useState<boolean>(false);
  const [expiresAt, setExpiresAt] = useState(
    toLocalDatetimeInputString(Date.now() + 86400000 * 30)
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleToggleTodayValid = (enabled: boolean) => {
    setTodayValidOnly(enabled);
    if (enabled) {
      setExpiresAt(toLocalDatetimeInputString(getTodayMidnightISTIso()));
    }
  };

  const handleBulkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const cleanPrefix = normalizePromoCodeString(prefix);
    if (!cleanPrefix || cleanPrefix.length < 2) {
      setErrorMsg('Prefix must be at least 2 characters long.');
      return;
    }

    if (count < 1 || count > 200) {
      setErrorMsg('You can generate between 1 and 200 codes per batch.');
      return;
    }

    if (rewardAmount <= 0) {
      setErrorMsg('Reward amount must be greater than ₹0.');
      return;
    }

    setIsSubmitting(true);
    try {
      const finalExpiresAt = todayValidOnly
        ? getTodayMidnightISTIso()
        : new Date(expiresAt).toISOString();

      const generated = await bulkGeneratePromoCodes({
        prefix: cleanPrefix,
        count: Number(count),
        rewardAmount: Number(rewardAmount),
        balanceType,
        maxRedemptions: Number(maxRedemptions),
        expiresAt: finalExpiresAt,
        description: todayValidOnly
          ? `Today Valid (12:00 AM IST Exp) batch ${cleanPrefix} on ${new Date().toLocaleDateString('en-IN')}`
          : `Batch generated ${cleanPrefix} on ${new Date().toLocaleDateString('en-IN')}`
      });
      onSuccess(generated.length);
    } catch (err) {
      setErrorMsg(formatUserFacingError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-[#0f1422] border border-purple-500/40 rounded-3xl max-w-lg w-full p-6 space-y-5 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800/80 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-2xl bg-purple-500/20 text-purple-400 border border-purple-500/30">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-white">Bulk Code Generator</h3>
              <p className="text-xs text-slate-400">Generate multiple unique codes with identical reward properties</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 bg-red-950/60 border border-red-500/50 rounded-xl text-xs text-red-300 font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleBulkSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Code Prefix
              </label>
              <input
                type="text"
                required
                value={prefix}
                onChange={(e) => setPrefix(e.target.value.toUpperCase())}
                placeholder="e.g. MOIN, SUMMER"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-purple-300 uppercase focus:outline-none focus:border-purple-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Quantity (Number of codes)
              </label>
              <input
                type="number"
                min="1"
                max="200"
                required
                value={count}
                onChange={(e) => setCount(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-purple-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Reward Amount (₹)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">₹</span>
                <input
                  type="number"
                  min="1"
                  required
                  value={rewardAmount}
                  onChange={(e) => setRewardAmount(Number(e.target.value))}
                  className="w-full pl-7 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:border-purple-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Balance Type
              </label>
              <select
                value={balanceType}
                onChange={(e) => setBalanceType(e.target.value as PromoBalanceType)}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-500 cursor-pointer"
              >
                <option value="bonus">Bonus Balance</option>
                <option value="main">Main Balance</option>
                <option value="winning">Winning Balance</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Max Uses Per Code
              </label>
              <input
                type="number"
                min="1"
                required
                value={maxRedemptions}
                onChange={(e) => setMaxRedemptions(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-purple-500"
              />
              <span className="text-[10px] text-slate-500">1 = Single use voucher</span>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Expiry Date
                </label>
                <button
                  type="button"
                  onClick={() => handleToggleTodayValid(!todayValidOnly)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                    todayValidOnly
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
                  }`}
                >
                  {todayValidOnly ? '✓ Today Valid (12:00 AM)' : 'Today Valid'}
                </button>
              </div>
              <input
                type="datetime-local"
                required
                disabled={todayValidOnly}
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-purple-500 disabled:opacity-60 disabled:cursor-not-allowed"
              />
              {todayValidOnly && (
                <span className="text-[10px] text-amber-300 mt-0.5 block">
                  Expires tonight at 12:00 AM IST
                </span>
              )}
            </div>
          </div>

          <div className="p-3 bg-purple-950/30 rounded-xl border border-purple-500/20 text-xs text-purple-200">
            <span className="font-bold block mb-1">Sample format preview:</span>
            <div className="font-mono text-[11px] text-purple-300 space-x-2">
              <span>{prefix || 'MOIN'}-A7K2</span>
              <span>{prefix || 'MOIN'}-X92P</span>
              <span>{prefix || 'MOIN'}-K4TZ</span>
            </div>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 bg-purple-600 hover:bg-purple-500 text-white font-extrabold text-xs rounded-xl shadow-[0_0_20px_rgba(147,51,234,0.3)] transition-all cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? 'Generating...' : `Generate ${count} Codes`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// =========================================================================
// SUBCOMPONENT: TELEGRAM PROMOTION BANNER (USED IN USER APP REDEEM DIALOG)
// =========================================================================
interface UserAppTelegramPromoCardProps {
  telegramSettings: TelegramPromoSettings;
  defaultDisplayMode?: 'list' | 'carousel';
}

const UserAppTelegramPromoCard: React.FC<UserAppTelegramPromoCardProps> = ({
  telegramSettings,
  defaultDisplayMode = 'list'
}) => {
  const [displayMode, setDisplayMode] = useState<'list' | 'carousel'>(defaultDisplayMode);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [touchStartX, setTouchStartX] = useState<number | null>(null);

  const activeAnnouncements = useMemo(() => {
    return [...(telegramSettings.announcements || [])]
      .filter((a) => a && a.isActive && a.message && a.message.trim().length > 0)
      .sort((a, b) => (a.displayOrder || 1) - (b.displayOrder || 1));
  }, [telegramSettings.announcements]);

  useEffect(() => {
    if (activeSlideIndex >= activeAnnouncements.length) {
      setActiveSlideIndex(0);
    }
  }, [activeAnnouncements.length, activeSlideIndex]);

  // Hide the entire Telegram promotion section if Master Promotion Status is OFF
  // or if there is no channel and no active announcements
  if (!telegramSettings.promotionEnabled) {
    return null;
  }

  const hasChannelInfo =
    Boolean(telegramSettings.channelName && telegramSettings.channelName.trim()) ||
    Boolean(telegramSettings.channelLink && telegramSettings.channelLink.trim());

  if (!hasChannelInfo && activeAnnouncements.length === 0) {
    return null;
  }

  const safeChannelName = telegramSettings.channelName?.trim() || 'Official Telegram Channel';
  const safeChannelLink = telegramSettings.channelLink?.trim() || '';

  const handlePrevSlide = () => {
    if (activeAnnouncements.length <= 1) return;
    setActiveSlideIndex((prev) => (prev === 0 ? activeAnnouncements.length - 1 : prev - 1));
  };

  const handleNextSlide = () => {
    if (activeAnnouncements.length <= 1) return;
    setActiveSlideIndex((prev) => (prev + 1) % activeAnnouncements.length);
  };

  return (
    <div className="rounded-2xl bg-gradient-to-br from-[#071a33] via-[#0a2244] to-[#08172e] border border-sky-500/40 p-4 space-y-3.5 shadow-[0_0_25px_rgba(14,165,233,0.18)]">
      {/* Top Channel Header + Join Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-sky-500/20 border border-sky-400/40 flex items-center justify-center text-sky-400 shrink-0 shadow-[0_0_15px_rgba(56,189,248,0.25)]">
            <Send className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-sky-500/20 text-sky-300 border border-sky-400/30">
                Official Telegram
              </span>
              {activeAnnouncements.length > 0 && (
                <span className="text-[10px] font-bold text-sky-300/80">
                  • {activeAnnouncements.length} Active {activeAnnouncements.length === 1 ? 'Update' : 'Updates'}
                </span>
              )}
            </div>
            <h4 className="text-sm font-black text-white mt-0.5 tracking-wide">
              {safeChannelName}
            </h4>
          </div>
        </div>

        {safeChannelLink && (
          <a
            href={safeChannelLink}
            target="_blank"
            rel="noopener noreferrer"
            className="px-4 py-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-extrabold text-xs rounded-xl shadow-[0_0_18px_rgba(14,165,233,0.4)] flex items-center justify-center gap-1.5 transition-all shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Join Telegram Channel</span>
            <ExternalLink className="w-3 h-3 opacity-80" />
          </a>
        )}
      </div>

      {/* Active Announcements Section */}
      {activeAnnouncements.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-sky-500/25">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
              <Megaphone className="w-3.5 h-3.5 text-sky-400" />
              <span>Promo Code Announcements ({activeAnnouncements.length})</span>
            </span>

            {activeAnnouncements.length > 1 && (
              <div className="flex items-center gap-1 bg-[#051122] p-0.5 rounded-lg border border-sky-500/30">
                <button
                  type="button"
                  onClick={() => setDisplayMode('list')}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                    displayMode === 'list'
                      ? 'bg-sky-500 text-white'
                      : 'text-sky-300/70 hover:text-white'
                  }`}
                >
                  List
                </button>
                <button
                  type="button"
                  onClick={() => setDisplayMode('carousel')}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer ${
                    displayMode === 'carousel'
                      ? 'bg-sky-500 text-white'
                      : 'text-sky-300/70 hover:text-white'
                  }`}
                >
                  Carousel
                </button>
              </div>
            )}
          </div>

          {displayMode === 'list' || activeAnnouncements.length === 1 ? (
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {activeAnnouncements.map((ann, idx) => (
                <div
                  key={ann.id}
                  className="p-2.5 rounded-xl bg-[#051224]/90 border border-sky-500/25 flex items-start gap-2.5 text-xs text-sky-100"
                >
                  <span className="px-1.5 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/30 text-[10px] font-mono font-bold text-sky-300 shrink-0 mt-0.5">
                    #{idx + 1}
                  </span>
                  <p className="leading-relaxed break-words flex-1 font-medium">
                    {ann.message}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div
              className="relative p-3 rounded-xl bg-[#051224]/90 border border-sky-500/30 select-none"
              onTouchStart={(e) => setTouchStartX(e.touches[0]?.clientX ?? null)}
              onTouchEnd={(e) => {
                if (touchStartX === null) return;
                const endX = e.changedTouches[0]?.clientX ?? touchStartX;
                const delta = endX - touchStartX;
                if (delta > 35) handlePrevSlide();
                else if (delta < -35) handleNextSlide();
                setTouchStartX(null);
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handlePrevSlide}
                  className="p-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/30 text-sky-300 border border-sky-500/30 cursor-pointer shrink-0"
                  title="Previous announcement"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <div className="flex-1 text-center px-2">
                  <p className="text-xs font-medium text-sky-100 leading-relaxed break-words">
                    {activeAnnouncements[activeSlideIndex]?.message}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleNextSlide}
                  className="p-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/30 text-sky-300 border border-sky-500/30 cursor-pointer shrink-0"
                  title="Next announcement"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Carousel Dots */}
              <div className="flex items-center justify-center gap-1.5 mt-2.5">
                {activeAnnouncements.map((ann, idx) => (
                  <button
                    key={ann.id}
                    type="button"
                    onClick={() => setActiveSlideIndex(idx)}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      idx === activeSlideIndex ? 'w-5 bg-sky-400' : 'w-1.5 bg-sky-500/30 hover:bg-sky-400/60'
                    }`}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// =========================================================================
// SUBCOMPONENT: ADMIN WEB – TELEGRAM CHANNEL SETTINGS & ANNOUNCEMENTS
// =========================================================================
interface TelegramChannelSettingsSectionProps {
  settings: TelegramPromoSettings;
  onShowToast: (type: 'success' | 'error', message: string) => void;
  onOpenRedeemDialog: () => void;
}

const SAMPLE_ANNOUNCEMENT_TEMPLATES = [
  '🎁 New Promo Code Available! Use this code in Moin Battle and claim ₹50 bonus.',
  '🔥 Special Tournament Promo Code Available! Check our official Telegram channel.',
  '🎉 New Rewards Available! Join our Telegram channel for updates.',
  '🏆 Exclusive Moin Battle Bonus! Redeem your promo code now.'
];

const TelegramChannelSettingsSection: React.FC<TelegramChannelSettingsSectionProps> = ({
  settings,
  onShowToast,
  onOpenRedeemDialog
}) => {
  const [promotionEnabled, setPromotionEnabled] = useState<boolean>(Boolean(settings.promotionEnabled));
  const [channelName, setChannelName] = useState<string>(settings.channelName ?? '');
  const [channelLink, setChannelLink] = useState<string>(settings.channelLink ?? '');
  const [isSavingSettings, setIsSavingSettings] = useState(false);

  // Add / Edit Announcement Form State
  const [isAddingAnnouncement, setIsAddingAnnouncement] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState<TelegramPromoAnnouncement | null>(null);
  const [announcementMessage, setAnnouncementMessage] = useState('');
  const [announcementOrder, setAnnouncementOrder] = useState<number>(1);
  const [announcementActive, setAnnouncementActive] = useState<boolean>(true);
  const [isSavingAnnouncement, setIsSavingAnnouncement] = useState(false);
  const [deletingAnnouncementId, setDeletingAnnouncementId] = useState<string | null>(null);

  // Sync local state when Firestore updates arrive
  useEffect(() => {
    setPromotionEnabled(Boolean(settings.promotionEnabled));
    setChannelName(settings.channelName ?? '');
    setChannelLink(settings.channelLink ?? '');
  }, [settings.promotionEnabled, settings.channelName, settings.channelLink]);

  const sortedAnnouncements = useMemo(() => {
    return [...(settings.announcements || [])].sort(
      (a, b) => (a.displayOrder || 1) - (b.displayOrder || 1)
    );
  }, [settings.announcements]);

  const activeCount = useMemo(
    () => sortedAnnouncements.filter((a) => a.isActive).length,
    [sortedAnnouncements]
  );

  // Toggle Master Promotion ON/OFF
  const handleToggleMasterPromotion = async () => {
    const nextState = !promotionEnabled;
    setPromotionEnabled(nextState);
    try {
      await toggleTelegramPromotionMasterStatus(nextState);
      onShowToast(
        'success',
        `Telegram Promotion Status turned ${nextState ? 'ON' : 'OFF'} and synced to Firestore.`
      );
    } catch (err) {
      setPromotionEnabled(!nextState);
      onShowToast('error', formatUserFacingError(err));
    }
  };

  // Save Channel Settings (Name, Link, Master Status)
  const handleSaveChannelSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSavingSettings(true);
    try {
      await saveTelegramPromoSettings({
        promotionEnabled,
        channelName: channelName.trim(),
        channelLink: channelLink.trim(),
        announcements: sortedAnnouncements
      });
      onShowToast('success', 'Telegram Channel Settings & Announcements saved to Firestore!');
    } catch (err) {
      onShowToast('error', formatUserFacingError(err));
    } finally {
      setIsSavingSettings(false);
    }
  };

  const openAddAnnouncementForm = () => {
    const nextOrder =
      sortedAnnouncements.reduce((max, a) => Math.max(max, Number(a.displayOrder) || 0), 0) + 1;
    setEditingAnnouncement(null);
    setAnnouncementMessage('');
    setAnnouncementOrder(nextOrder);
    setAnnouncementActive(true);
    setIsAddingAnnouncement(true);
  };

  const openEditAnnouncementForm = (ann: TelegramPromoAnnouncement) => {
    setEditingAnnouncement(ann);
    setAnnouncementMessage(ann.message ?? '');
    setAnnouncementOrder(ann.displayOrder || 1);
    setAnnouncementActive(Boolean(ann.isActive));
    setIsAddingAnnouncement(true);
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announcementMessage.trim()) {
      onShowToast('error', 'Please enter an announcement message.');
      return;
    }

    setIsSavingAnnouncement(true);
    try {
      if (editingAnnouncement) {
        await updateTelegramPromoAnnouncement(editingAnnouncement.id, {
          message: announcementMessage.trim(),
          displayOrder: Math.max(1, Number(announcementOrder) || 1),
          isActive: announcementActive
        });
        onShowToast('success', 'Announcement updated in Firestore.');
      } else {
        await addTelegramPromoAnnouncement({
          message: announcementMessage.trim(),
          displayOrder: Math.max(1, Number(announcementOrder) || 1),
          isActive: announcementActive
        });
        onShowToast('success', 'New promo code announcement added to Firestore.');
      }
      setIsAddingAnnouncement(false);
      setEditingAnnouncement(null);
      setAnnouncementMessage('');
    } catch (err) {
      onShowToast('error', formatUserFacingError(err));
    } finally {
      setIsSavingAnnouncement(false);
    }
  };

  const handleToggleAnnouncementActive = async (ann: TelegramPromoAnnouncement) => {
    try {
      await toggleTelegramPromoAnnouncementStatus(ann.id, !ann.isActive);
      onShowToast(
        'success',
        `Announcement #${ann.displayOrder} ${!ann.isActive ? 'enabled' : 'disabled'}.`
      );
    } catch (err) {
      onShowToast('error', formatUserFacingError(err));
    }
  };

  const handleChangeAnnouncementOrder = async (ann: TelegramPromoAnnouncement, newOrder: number) => {
    const safeOrder = Math.max(1, Number(newOrder) || 1);
    try {
      await updateTelegramPromoAnnouncement(ann.id, { displayOrder: safeOrder });
      onShowToast('success', `Updated display order to #${safeOrder}.`);
    } catch (err) {
      onShowToast('error', formatUserFacingError(err));
    }
  };

  const handleMoveAnnouncement = async (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= sortedAnnouncements.length) return;

    const reordered = [...sortedAnnouncements];
    const temp = reordered[index];
    reordered[index] = reordered[targetIdx];
    reordered[targetIdx] = temp;

    const nowIso = new Date().toISOString();
    const normalizedOrders = reordered.map((item, idx) => ({
      ...item,
      displayOrder: idx + 1,
      order: idx + 1,
      updatedAt: item.id === temp.id ? nowIso : item.updatedAt
    }));

    try {
      await saveTelegramPromoSettings({
        promotionEnabled,
        channelName: channelName.trim(),
        channelLink: channelLink.trim(),
        announcements: normalizedOrders
      });
      onShowToast('success', 'Announcement display order updated.');
    } catch (err) {
      onShowToast('error', formatUserFacingError(err));
    }
  };

  const handleConfirmDeleteAnnouncement = async (announcementId: string) => {
    try {
      await deleteTelegramPromoAnnouncement(announcementId);
      setDeletingAnnouncementId(null);
      onShowToast('success', 'Announcement deleted from Firestore.');
    } catch (err) {
      onShowToast('error', formatUserFacingError(err));
    }
  };

  // Live preview object combining current unsaved inputs with live announcements
  const livePreviewSettings: TelegramPromoSettings = useMemo(
    () => ({
      ...settings,
      promotionEnabled,
      isActive: promotionEnabled,
      active: promotionEnabled,
      enabled: promotionEnabled,
      channelName,
      telegramChannelName: channelName,
      channelLink,
      telegramChannelLink: channelLink,
      telegramUrl: channelLink
    }),
    [settings, promotionEnabled, channelName, channelLink]
  );

  return (
    <div className="rounded-3xl bg-gradient-to-br from-[#081529] via-[#0b182e] to-[#0c101a] border border-sky-500/35 p-5 sm:p-6 space-y-6 shadow-[0_0_35px_rgba(14,165,233,0.12)]">
      {/* Header Row with Master Promotion ON/OFF Switch */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-sky-500/20">
        <div className="flex items-start gap-3.5">
          <div className="p-3 rounded-2xl bg-sky-500/20 border border-sky-400/40 text-sky-400 shadow-[0_0_20px_rgba(56,189,248,0.2)] shrink-0">
            <Send className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-black text-white tracking-wide">
                Telegram Channel Settings &amp; Promo Announcements
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border ${
                  promotionEnabled
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    promotionEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                  }`}
                />
                <span>{promotionEnabled ? 'PROMOTION ON' : 'PROMOTION OFF'}</span>
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Configure your official Telegram channel and manage unlimited real-time promo code announcements displayed inside the User App&apos;s Redeem Promo Code screen
            </p>
          </div>
        </div>

        {/* Master ON / OFF Switch Card */}
        <div className="flex flex-wrap items-center gap-3 bg-[#061121]/90 border border-sky-500/30 px-4 py-2.5 rounded-2xl">
          <div>
            <div className="text-xs font-extrabold text-white">Promotion Status</div>
            <div className="text-[10px] text-sky-300/80">
              {promotionEnabled ? 'Visible in Redeem Promo Dialog' : 'Hidden from User App'}
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleMasterPromotion}
            aria-label="Toggle Promotion Status"
            className={`w-14 h-7 flex items-center rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
              promotionEnabled
                ? 'bg-gradient-to-r from-sky-500 to-emerald-500 justify-end shadow-[0_0_15px_rgba(14,165,233,0.4)]'
                : 'bg-slate-700 justify-start'
            }`}
          >
            <div className="w-5 h-5 bg-white rounded-full shadow-md" />
          </button>
        </div>
      </div>

      {/* Main Grid: Left = Channel Settings & Multiple Announcements, Right = Live User App Redeem Dialog Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN (7 cols): Channel Inputs + Announcements Management */}
        <div className="xl:col-span-7 space-y-5">
          {/* 1. Telegram Channel Name & Link Form */}
          <form
            onSubmit={handleSaveChannelSettings}
            className="p-4 sm:p-5 rounded-2xl bg-[#071224]/90 border border-sky-500/25 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-extrabold text-sky-300 uppercase tracking-wider flex items-center gap-2">
                <Send className="w-3.5 h-3.5 text-sky-400" />
                <span>Telegram Channel Configuration</span>
              </h3>
              {settings.updatedAt && (
                <span className="text-[10px] text-slate-500 font-mono">
                  Synced: {new Date(settings.updatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Telegram Channel Name
                </label>
                <input
                  type="text"
                  placeholder="e.g. Moin Battle Official Telegram"
                  value={channelName}
                  onChange={(e) => setChannelName(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#050d1a] border border-sky-500/30 rounded-xl text-xs font-bold text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Telegram Channel Link
                </label>
                <input
                  type="url"
                  placeholder="https://t.me/ your_channel"
                  value={channelLink}
                  onChange={(e) => setChannelLink(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-[#050d1a] border border-sky-500/30 rounded-xl text-xs font-mono text-sky-300 placeholder-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-sky-500/15">
              <div className="text-[11px] text-slate-400">
                Real-time Firestore sync to <span className="font-mono text-sky-300">appSettings/telegramPromo</span> &amp;{' '}
                <span className="font-mono text-sky-300">promoAnnouncements</span>
              </div>

              <button
                type="submit"
                disabled={isSavingSettings}
                className="px-5 py-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-extrabold text-xs rounded-xl shadow-[0_0_20px_rgba(14,165,233,0.35)] flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSavingSettings ? 'Saving to Firestore...' : 'Save Telegram Settings'}</span>
              </button>
            </div>
          </form>

          {/* 2. Multiple Promo Code Announcements Manager */}
          <div className="p-4 sm:p-5 rounded-2xl bg-[#071224]/90 border border-sky-500/25 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-extrabold text-sky-300 uppercase tracking-wider flex items-center gap-2">
                  <Megaphone className="w-4 h-4 text-sky-400" />
                  <span>Multiple Promo Code Announcements</span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Total: <strong className="text-white">{sortedAnnouncements.length}</strong> • Active:{' '}
                  <strong className="text-emerald-400">{activeCount}</strong> • Inactive:{' '}
                  <strong className="text-slate-400">{sortedAnnouncements.length - activeCount}</strong>
                </p>
              </div>

              <button
                type="button"
                onClick={openAddAnnouncementForm}
                className="px-4 py-2 bg-sky-500 hover:bg-sky-400 text-black font-extrabold text-xs rounded-xl shadow-[0_0_15px_rgba(56,189,248,0.35)] flex items-center gap-1.5 transition-all cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Add Announcement</span>
              </button>
            </div>

            {/* Add / Edit Announcement Form Box */}
            {isAddingAnnouncement && (
              <form
                onSubmit={handleSaveAnnouncement}
                className="p-4 rounded-2xl bg-[#050d1a] border border-sky-400/40 space-y-3.5 shadow-xl"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-sky-300">
                    {editingAnnouncement
                      ? `Edit Announcement (${editingAnnouncement.id})`
                      : 'Create New Promo Code Announcement'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingAnnouncement(false);
                      setEditingAnnouncement(null);
                    }}
                    className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Announcement Message <span className="text-red-400">*</span>
                  </label>
                  <textarea
                    rows={2}
                    required
                    placeholder="Enter promo code announcement message..."
                    value={announcementMessage}
                    onChange={(e) => setAnnouncementMessage(e.target.value)}
                    className="w-full px-3 py-2 bg-[#091526] border border-sky-500/30 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                  />
                </div>

                {/* Quick Sample Templates */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    Quick Sample Templates (Click to fill):
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {SAMPLE_ANNOUNCEMENT_TEMPLATES.map((sample, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setAnnouncementMessage(sample)}
                        className="text-left text-[10px] px-2.5 py-1 rounded-lg bg-sky-950/60 hover:bg-sky-900/70 text-sky-200 border border-sky-500/30 transition-colors cursor-pointer truncate max-w-full"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                      Display Order
                    </label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={announcementOrder}
                      onChange={(e) => setAnnouncementOrder(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full px-3 py-2 bg-[#091526] border border-sky-500/30 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-sky-400"
                    />
                  </div>

                  <div className="flex items-center justify-between p-2.5 rounded-xl bg-[#091526] border border-sky-500/20">
                    <div>
                      <span className="text-xs font-bold text-white block">Announcement Status</span>
                      <span className="text-[10px] text-slate-400">
                        {announcementActive ? 'Active (Shown to users)' : 'Inactive (Hidden)'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAnnouncementActive(!announcementActive)}
                      className={`w-12 h-6 flex items-center rounded-full p-1 transition-colors cursor-pointer ${
                        announcementActive ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start'
                      }`}
                    >
                      <div className="w-4 h-4 bg-white rounded-full shadow" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingAnnouncement(false);
                      setEditingAnnouncement(null);
                    }}
                    className="px-3.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingAnnouncement}
                    className="px-4 py-1.5 bg-sky-500 hover:bg-sky-400 text-black font-extrabold text-xs rounded-xl shadow-[0_0_15px_rgba(56,189,248,0.3)] cursor-pointer disabled:opacity-50"
                  >
                    {isSavingAnnouncement
                      ? 'Saving...'
                      : editingAnnouncement
                      ? 'Update Announcement'
                      : 'Save Announcement'}
                  </button>
                </div>
              </form>
            )}

            {/* Announcements List */}
            {sortedAnnouncements.length === 0 ? (
              <div className="p-8 rounded-2xl bg-[#050d1a]/70 border border-dashed border-sky-500/25 text-center space-y-2">
                <Megaphone className="w-8 h-8 text-sky-400/50 mx-auto" />
                <div className="text-xs font-bold text-slate-300">
                  No Promo Code Announcements Created Yet
                </div>
                <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                  Click &ldquo;+ Add Announcement&rdquo; above to add unlimited promo code announcements that sync in real time to the User App Redeem Promo Code screen.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {sortedAnnouncements.map((ann, idx) => (
                  <div
                    key={ann.id}
                    className={`p-3.5 rounded-2xl border transition-all ${
                      ann.isActive
                        ? 'bg-[#051020] border-sky-500/35 shadow-[0_0_15px_rgba(14,165,233,0.08)]'
                        : 'bg-[#060b14]/70 border-slate-800 opacity-75'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="flex items-start gap-3 flex-1 min-w-0">
                        {/* Order Badge & Up/Down Reorder Controls */}
                        <div className="flex flex-col items-center gap-1 shrink-0">
                          <span className="px-2 py-0.5 rounded-lg bg-sky-500/20 border border-sky-400/30 text-[11px] font-mono font-black text-sky-300">
                            #{ann.displayOrder}
                          </span>
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveAnnouncement(idx, 'up')}
                              title="Move Up"
                              className="p-1 text-slate-400 hover:text-sky-300 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === sortedAnnouncements.length - 1}
                              onClick={() => handleMoveAnnouncement(idx, 'down')}
                              title="Move Down"
                              className="p-1 text-slate-400 hover:text-sky-300 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {/* Message & Metadata */}
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <p className="text-xs font-semibold text-white leading-relaxed break-words">
                            {ann.message}
                          </p>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400 font-mono">
                            <span>ID: {ann.id}</span>
                            <span>
                              Created:{' '}
                              {new Date(ann.createdAt).toLocaleString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit'
                              })}
                            </span>
                            <span>
                              Updated:{' '}
                              {new Date(ann.updatedAt).toLocaleString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit'
                              })}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Controls: Order Input, Active Switch, Edit, Delete */}
                      <div className="flex items-center justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-800/80">
                        {/* Direct Order Input */}
                        <div className="flex items-center gap-1" title="Display Order">
                          <span className="text-[10px] text-slate-500">Order:</span>
                          <input
                            type="number"
                            min={1}
                            value={ann.displayOrder ?? 1}
                            onChange={(e) =>
                              handleChangeAnnouncementOrder(ann, Math.max(1, Number(e.target.value) || 1))
                            }
                            className="w-12 px-1.5 py-1 bg-[#091526] border border-slate-700 rounded-lg text-[11px] font-mono font-bold text-center text-sky-300 focus:outline-none focus:border-sky-400"
                          />
                        </div>

                        {/* Individual ON/OFF Switch */}
                        <button
                          type="button"
                          onClick={() => handleToggleAnnouncementActive(ann)}
                          title={ann.isActive ? 'Active (Click to disable)' : 'Inactive (Click to enable)'}
                          className={`px-2.5 py-1 rounded-xl text-[10px] font-extrabold border flex items-center gap-1.5 cursor-pointer transition-all ${
                            ann.isActive
                              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                              : 'bg-slate-800 text-slate-400 border-slate-700'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              ann.isActive ? 'bg-emerald-400' : 'bg-slate-500'
                            }`}
                          />
                          <span>{ann.isActive ? 'ON' : 'OFF'}</span>
                        </button>

                        {/* Edit Button */}
                        <button
                          type="button"
                          onClick={() => openEditAnnouncementForm(ann)}
                          title="Edit Announcement"
                          className="p-1.5 text-slate-400 hover:text-sky-300 hover:bg-sky-500/15 rounded-lg transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>

                        {/* Delete Button */}
                        {deletingAnnouncementId === ann.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleConfirmDeleteAnnouncement(ann.id)}
                              className="px-2 py-1 bg-red-600 hover:bg-red-500 text-white text-[10px] font-bold rounded-lg cursor-pointer"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingAnnouncementId(null)}
                              className="px-1.5 py-1 bg-slate-800 text-slate-300 text-[10px] rounded-lg cursor-pointer"
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setDeletingAnnouncementId(ann.id)}
                            title="Delete Announcement"
                            className="p-1.5 text-slate-500 hover:text-red-400 hover:bg-red-500/15 rounded-lg transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT COLUMN (5 cols): User App – Redeem Promo Code Dialog Live View */}
        <div className="xl:col-span-5">
          <div className="p-4 sm:p-5 rounded-2xl bg-[#060e1c] border border-sky-500/30 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-sky-400" />
                <h3 className="text-xs font-extrabold text-white uppercase tracking-wider">
                  User App – Redeem Promo Code Dialog
                </h3>
              </div>
              <button
                type="button"
                onClick={onOpenRedeemDialog}
                className="px-2.5 py-1 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-300 border border-sky-400/30 text-[10px] font-bold cursor-pointer flex items-center gap-1"
              >
                <Play className="w-3 h-3" />
                <span>Open Interactive Dialog</span>
              </button>
            </div>

            {/* Simulated Mobile User App Redeem Promo Code Dialog */}
            <div className="rounded-3xl bg-[#0b1220] border border-slate-800 p-4 sm:p-5 space-y-4 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-purple-500/20 border border-purple-500/30 text-purple-400">
                    <Ticket className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-sm font-black text-white">Redeem Promo Code</div>
                    <div className="text-[10px] text-slate-400">
                      Enter your Moin Battle voucher code to claim instant bonus
                    </div>
                  </div>
                </div>
              </div>

              {/* Telegram Promotion Section inside User App Redeem Promo Code Dialog */}
              {livePreviewSettings.promotionEnabled &&
              (livePreviewSettings.channelName.trim() ||
                livePreviewSettings.channelLink.trim() ||
                activeCount > 0) ? (
                <UserAppTelegramPromoCard telegramSettings={livePreviewSettings} />
              ) : (
                <div className="p-3 rounded-xl bg-slate-900/70 border border-dashed border-slate-800 text-[11px] text-slate-500 text-center">
                  {!livePreviewSettings.promotionEnabled
                    ? 'Telegram promotion section is currently hidden in User App (Promotion Status is OFF).'
                    : 'Add a Telegram channel name/link or active announcement to display the Telegram promotion card.'}
                </div>
              )}

              {/* Promo Code Input Preview */}
              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                    Enter Promo Code
                  </label>
                  <div className="w-full px-3.5 py-2.5 bg-[#070b14] border border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-400 flex items-center justify-between">
                    <span>MOIN-XXXX</span>
                    <span className="text-[10px] text-purple-400">UPPERCASE</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onOpenRedeemDialog}
                  className="w-full py-2.5 bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-black font-black text-xs rounded-xl shadow-[0_0_20px_rgba(16,185,129,0.25)] transition-all cursor-pointer"
                >
                  Redeem Promo Code Now
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

// =========================================================================
// SUBCOMPONENT: USER APP REDEEM PROMO CODE & TEST REDEMPTION MODAL
// =========================================================================
interface TestRedemptionModalProps {
  users: UserProfile[];
  promoCodes: PromoCode[];
  telegramSettings: TelegramPromoSettings;
  onClose: () => void;
  onSuccess: (res: { message: string }) => void;
}

const TestRedemptionModal: React.FC<TestRedemptionModalProps> = ({
  users,
  promoCodes,
  telegramSettings,
  onClose,
  onSuccess
}) => {
  const [selectedUserId, setSelectedUserId] = useState(users[0]?.uid || '');
  const [customUserId, setCustomUserId] = useState('');
  const [selectedCode, setSelectedCode] = useState(promoCodes[0]?.code || '');
  const [customPromoCode, setCustomPromoCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isValidatingOnly, setIsValidatingOnly] = useState(false);
  const [walletSnapshot, setWalletSnapshot] = useState<{
    depositBalance: number;
    winningBalance: number;
    bonusBalance: number;
    totalDeposits: number;
  } | null>(null);
  const [resultMsg, setResultMsg] = useState<{
    type: 'success' | 'error';
    title: string;
    text: string;
  } | null>(null);

  const targetUid = customUserId.trim() || selectedUserId;
  const activeUser = users.find((u) => u.uid === targetUid);

  const refreshTargetWallet = async (uid: string) => {
    if (!uid) {
      setWalletSnapshot(null);
      return;
    }
    try {
      const wallet = await fetchUserWallet(uid);
      if (wallet) {
        setWalletSnapshot({
          depositBalance: Number(wallet.mainBalance || 0),
          winningBalance: Number(wallet.winningBalance || 0),
          bonusBalance: Number(wallet.bonusBalance || 0),
          totalDeposits: Number(wallet.totalDeposits || 0)
        });
      } else {
        setWalletSnapshot({
          depositBalance: 0,
          winningBalance: 0,
          bonusBalance: 0,
          totalDeposits: 0
        });
      }
    } catch {
      // ignore snapshot load error
    }
  };

  useEffect(() => {
    refreshTargetWallet(targetUid);
  }, [targetUid]);

  const handleValidateOnly = async () => {
    setResultMsg(null);
    if (!targetUid) {
      setResultMsg({
        type: 'error',
        title: 'User Required',
        text: 'Please select or enter a valid User ID.'
      });
      return;
    }

    const rawCodeInput = customPromoCode.trim() ? customPromoCode : selectedCode;
    const normalizedInput = normalizePromoCodeString(rawCodeInput);
    if (!normalizedInput) {
      setResultMsg({
        type: 'error',
        title: 'Invalid Promo Code',
        text: 'Invalid Promo Code'
      });
      return;
    }

    setIsValidatingOnly(true);
    try {
      const check = await validatePromoCodeForUser({
        code: rawCodeInput,
        userId: targetUid
      });

      if (!check.valid) {
        setResultMsg({
          type: 'error',
          title: check.message,
          text: check.message
        });
      } else {
        setResultMsg({
          type: 'success',
          title: 'Promo Code Valid',
          text: `Code "${check.normalizedCode}" is active and eligible! Reward: ₹${check.rewardAmount} (${check.balanceType?.toUpperCase()} balance).`
        });
      }
    } catch (err) {
      const canonical = mapToCanonicalPromoErrorMessage(err);
      setResultMsg({
        type: 'error',
        title: canonical,
        text: canonical
      });
    } finally {
      setIsValidatingOnly(false);
    }
  };

  const handleTestRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    setResultMsg(null);

    if (!targetUid) {
      setResultMsg({
        type: 'error',
        title: 'User Required',
        text: 'Please select or enter a valid User ID.'
      });
      return;
    }

    const rawCodeToRedeem = customPromoCode.trim() ? customPromoCode : selectedCode;
    const normalizedPreview = normalizePromoCodeString(rawCodeToRedeem);
    if (!normalizedPreview) {
      setResultMsg({
        type: 'error',
        title: 'Invalid Promo Code',
        text: 'Invalid Promo Code'
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await redeemPromoCode({
        code: rawCodeToRedeem,
        userId: targetUid,
        userName: activeUser?.fullName || activeUser?.freeFireName || 'Player',
        userEmail: activeUser?.email || 'player@moinbattle.com',
        freeFireName: activeUser?.freeFireName || activeUser?.ffName,
        freeFireUid: activeUser?.freeFireUid || activeUser?.ffUid
      });

      await refreshTargetWallet(targetUid);
      setResultMsg({
        type: 'success',
        title: 'Promo Code Applied Successfully',
        text: res.message
      });
      onSuccess(res);
    } catch (err) {
      const canonical = mapToCanonicalPromoErrorMessage(err);
      setResultMsg({
        type: 'error',
        title: canonical,
        text: canonical
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-[#0f1422] border border-sky-500/40 rounded-3xl max-w-lg w-full p-6 space-y-5 shadow-2xl my-8">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 rounded-2xl bg-purple-500/20 text-purple-400 border border-purple-500/30">
              <Ticket className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-white">Redeem Promo Code</h3>
              <p className="text-xs text-slate-400">
                User App Redeem Promo Code dialog with live Telegram promotion &amp; atomic wallet credit
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-xl hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Telegram Promotion Section inside Redeem Promo Code Dialog */}
        <UserAppTelegramPromoCard telegramSettings={telegramSettings} />

        {resultMsg && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2.5 ${
              resultMsg.type === 'success'
                ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
                : 'bg-red-950/60 border-red-500/50 text-red-300'
            }`}
          >
            {resultMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <div className="font-black text-xs">{resultMsg.title}</div>
              {resultMsg.text !== resultMsg.title && (
                <div className="text-[11px] opacity-90">{resultMsg.text}</div>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleTestRedeem} className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                Enter Promo Code
              </label>
              {customPromoCode.trim() && (
                <span className="text-[10px] font-mono text-sky-400">
                  Canonical: {normalizePromoCodeString(customPromoCode)}
                </span>
              )}
            </div>
            <input
              type="text"
              placeholder="Type code in lowercase or uppercase (spaces trimmed automatically)"
              value={customPromoCode}
              onChange={(e) => setCustomPromoCode(e.target.value)}
              disabled={isSubmitting || isValidatingOnly}
              className="w-full px-3.5 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-black text-purple-300 focus:outline-none focus:border-sky-500 disabled:opacity-50"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
              Or Select Existing Promo Code
            </label>
            <select
              value={selectedCode}
              disabled={isSubmitting || isValidatingOnly}
              onChange={(e) => {
                setSelectedCode(e.target.value);
                setCustomPromoCode('');
              }}
              className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-purple-300 focus:outline-none focus:border-sky-500 cursor-pointer disabled:opacity-50"
            >
              {promoCodes.map((p) => (
                <option key={p.id} value={p.code}>
                  {p.code} — ₹{p.rewardAmount} ({p.balanceType}) [{p.redemptionCount}/{p.maxRedemptions}]
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
              Select User Account
            </label>
            <select
              value={selectedUserId}
              disabled={isSubmitting || isValidatingOnly}
              onChange={(e) => {
                setSelectedUserId(e.target.value);
                setCustomUserId('');
              }}
              className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500 cursor-pointer disabled:opacity-50"
            >
              {users.slice(0, 50).map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.fullName || u.freeFireName || u.email} (UID: {u.uid.slice(0, 10)}...)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
              Or Custom User UID
            </label>
            <input
              type="text"
              placeholder="Paste arbitrary user UID here"
              value={customUserId}
              disabled={isSubmitting || isValidatingOnly}
              onChange={(e) => setCustomUserId(e.target.value)}
              className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-sky-500 disabled:opacity-50"
            />
          </div>

          {walletSnapshot && (
            <div className="p-3 bg-slate-900/90 border border-slate-800 rounded-xl space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Live User Wallet Balance (Database: default)
                </span>
                <span className="text-[10px] font-mono text-emerald-400">
                  Total: ₹{walletSnapshot.depositBalance + walletSnapshot.winningBalance + walletSnapshot.bonusBalance}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="bg-[#090c13] border border-slate-800/80 rounded-lg p-2">
                  <div className="text-[10px] text-slate-400">Main / Deposit</div>
                  <div className="text-xs font-black text-sky-400">₹{walletSnapshot.depositBalance}</div>
                </div>
                <div className="bg-[#090c13] border border-slate-800/80 rounded-lg p-2">
                  <div className="text-[10px] text-slate-400">Bonus</div>
                  <div className="text-xs font-black text-purple-400">₹{walletSnapshot.bonusBalance}</div>
                </div>
                <div className="bg-[#090c13] border border-slate-800/80 rounded-lg p-2">
                  <div className="text-[10px] text-slate-400">Winnings</div>
                  <div className="text-xs font-black text-emerald-400">₹{walletSnapshot.winningBalance}</div>
                </div>
              </div>
            </div>
          )}

          <div className="p-3 bg-amber-950/20 border border-amber-500/20 rounded-xl text-[11px] text-amber-200/90 space-y-1">
            <span className="font-bold flex items-center gap-1.5 text-amber-300">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Trusted Atomic Redemption Guarantee:</span>
            </span>
            <p>
              Normalizes lowercase/uppercase input, verifies code in default Firestore <code className="text-amber-300">promoCodes</code>, enforces start/expiry/usage/per-user limits, atomically increments usage count, and credits the user&apos;s wallet once.
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl cursor-pointer"
            >
              Close
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isSubmitting || isValidatingOnly}
                onClick={handleValidateOnly}
                className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 font-bold text-xs rounded-xl transition-all cursor-pointer disabled:opacity-50"
              >
                {isValidatingOnly ? 'Checking...' : 'Check Eligibility'}
              </button>
              <button
                type="submit"
                disabled={isSubmitting || isValidatingOnly}
                className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs rounded-xl shadow-[0_0_20px_rgba(16,185,129,0.3)] transition-all cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{isSubmitting ? 'Applying...' : 'Apply Promo Code'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

