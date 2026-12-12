import React, { useState, useMemo, useEffect } from 'react';
import {
  Trophy,
  Search,
  Medal,
  Crown,
  Flame,
  Plus,
  Edit3,
  Trash2,
  X,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  UserCheck,
  ShieldCheck,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { LeaderboardEntry, TournamentResult, UserProfile } from '../../types';
import {
  saveLeaderboardEntry,
  deleteLeaderboardEntry,
  syncLeaderboardFromResults,
  subscribeToLeaderboard,
  subscribeToResults,
  formatUserFacingError
} from '../../services/adminService';
import {
  aggregateCumulativeLeaderboard,
  buildCleanLeaderboardRows,
  LeaderboardPeriod
} from '../../utils/leaderboardUtils';
import { formatISTDateTime } from '../../utils/dateUtils';

interface LeaderboardManagementProps {
  entries: LeaderboardEntry[];
  results?: TournamentResult[];
  users?: UserProfile[];
  onRefreshLeaderboard: () => void;
}

const PAGE_SIZE = 20;

export const LeaderboardManagement: React.FC<LeaderboardManagementProps> = ({
  entries: parentEntries,
  results: parentResults = [],
  users = [],
  onRefreshLeaderboard
}) => {
  const [liveEntries, setLiveEntries] = useState<LeaderboardEntry[]>(parentEntries || []);
  const [liveResults, setLiveResults] = useState<TournamentResult[]>(parentResults || []);
  const [isLoadingLive, setIsLoadingLive] = useState<boolean>(
    (parentEntries || []).length === 0 && (parentResults || []).length === 0
  );
  const [listenerError, setListenerError] = useState<string | null>(null);

  const [periodFilter, setPeriodFilter] = useState<LeaderboardPeriod>('all_time');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  // Sync from match results state
  const [isSyncing, setIsSyncing] = useState(false);

  // Add/Edit Modal State
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<LeaderboardEntry | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<LeaderboardEntry | null>(null);
  const [actionMsg, setActionMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Form State
  const [userSearchTerm, setUserSearchTerm] = useState('');
  const [formData, setFormData] = useState({
    userId: '',
    playerName: '',
    realName: '',
    freeFireName: '',
    freeFireUid: '',
    rank: '1',
    totalMatches: '1',
    totalWins: '0',
    totalKills: '0',
    totalEarnings: '0',
    period: 'all_time' as LeaderboardPeriod
  });

  // Keep synced with parent props if updated externally
  useEffect(() => {
    if (parentEntries && parentEntries.length > 0 && liveEntries.length === 0) {
      setLiveEntries(parentEntries);
      setIsLoadingLive(false);
    }
  }, [parentEntries]);

  useEffect(() => {
    if (parentResults && parentResults.length > 0 && liveResults.length === 0) {
      setLiveResults(parentResults);
      setIsLoadingLive(false);
    }
  }, [parentResults]);

  // Real-time Firestore listeners for BOTH `leaderboard` AND `results` (with clean unmount cleanup)
  useEffect(() => {
    let lbReady = false;
    let resReady = false;
    const markReady = () => {
      if (lbReady || resReady) setIsLoadingLive(false);
    };

    const unsubLb = subscribeToLeaderboard(
      (data) => {
        setLiveEntries(data);
        lbReady = true;
        setListenerError(null);
        markReady();
      },
      (err) => {
        lbReady = true;
        markReady();
        setListenerError(`Firestore leaderboard sync error: ${formatUserFacingError(err)}`);
      }
    );

    const unsubRes = subscribeToResults(
      (data) => {
        setLiveResults(data);
        resReady = true;
        markReady();
      },
      (err) => {
        resReady = true;
        markReady();
        setListenerError((prev) => prev || `Firestore match results sync error: ${formatUserFacingError(err)}`);
      }
    );

    return () => {
      unsubLb();
      unsubRes();
    };
  }, []);

  // Compute live cumulative rows from verified match results + Firestore leaderboard docs
  // Guarantees: one cumulative entry per user, zero duplicates, instant update when match results change
  const periodRows = useMemo(() => {
    const activeResults = liveResults.length > 0 ? liveResults : parentResults;
    const activeEntries = liveEntries.length > 0 ? liveEntries : parentEntries;

    const computedFromResults = aggregateCumulativeLeaderboard(activeResults, users);
    const resultRowsForPeriod = computedFromResults[periodFilter] || [];

    // Merge verified cumulative match totals with any manually maintained Firestore leaderboard entries
    // Verified cumulative totals always take precedence for any user with verified match results
    const verifiedUserIds = new Set(resultRowsForPeriod.map((r) => r.userId));
    const supplementalLbEntries = activeEntries.filter(
      (e) =>
        (e.period || 'all_time') === periodFilter &&
        !verifiedUserIds.has(String(e.userId || '').trim())
    );

    const combined: LeaderboardEntry[] = [
      ...resultRowsForPeriod,
      ...supplementalLbEntries
    ];

    return buildCleanLeaderboardRows(combined, periodFilter, users);
  }, [liveResults, parentResults, liveEntries, parentEntries, periodFilter, users]);

  // Period counts for tabs
  const periodCounts = useMemo(() => {
    const activeResults = liveResults.length > 0 ? liveResults : parentResults;
    const activeEntries = liveEntries.length > 0 ? liveEntries : parentEntries;
    const computed = aggregateCumulativeLeaderboard(activeResults, users);

    const countFor = (p: LeaderboardPeriod) => {
      const fromRes = computed[p] || [];
      const resIds = new Set(fromRes.map((r) => r.userId));
      const extra = activeEntries.filter(
        (e) => (e.period || 'all_time') === p && !resIds.has(String(e.userId || '').trim())
      );
      return buildCleanLeaderboardRows([...fromRes, ...extra], p, users).length;
    };

    return {
      daily: countFor('daily'),
      weekly: countFor('weekly'),
      monthly: countFor('monthly'),
      all_time: countFor('all_time')
    };
  }, [liveResults, parentResults, liveEntries, parentEntries, users]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return periodRows.filter((e) => {
      if (!q) return true;
      return (
        String(e.realName || '').toLowerCase().includes(q) ||
        String(e.freeFireName || '').toLowerCase().includes(q) ||
        String(e.playerName || '').toLowerCase().includes(q) ||
        String(e.freeFireUid || '').toLowerCase().includes(q) ||
        String(e.userId || '').toLowerCase().includes(q)
      );
    });
  }, [periodRows, searchQuery]);

  // Reset to page 1 when filters change
  useEffect(() => {
    setCurrentPage(1);
  }, [periodFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const paginatedEntries = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredEntries.slice(start, start + PAGE_SIZE);
  }, [filteredEntries, currentPage]);

  const topThree = useMemo(() => periodRows.slice(0, 3), [periodRows]);

  const matchedUsers = useMemo(() => {
    const q = userSearchTerm.trim().toLowerCase();
    if (!q) return users.slice(0, 6);
    return users
      .filter(
        (u) =>
          (u.freeFireName || '').toLowerCase().includes(q) ||
          (u.freeFireUid || '').toLowerCase().includes(q) ||
          (u.fullName || '').toLowerCase().includes(q) ||
          (u.email || '').toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [users, userSearchTerm]);

  const showFeedback = (type: 'success' | 'error', text: string) => {
    setActionMsg({ type, text });
    if (type === 'success') {
      setTimeout(() => setActionMsg(null), 5000);
    }
  };

  const handleSyncFromResults = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setActionMsg(null);
    try {
      const res = await syncLeaderboardFromResults();
      if (res.syncedPlayers === 0) {
        showFeedback(
          'success',
          'Sync completed. No verified match results found yet in Firestore — record or approve match results to populate player rankings.'
        );
      } else {
        showFeedback(
          'success',
          `Synced ${res.updatedEntries} cumulative leaderboard entries across ${res.syncedPlayers} player(s) to Firestore (zero duplicates).`
        );
      }
      onRefreshLeaderboard();
    } catch (err) {
      showFeedback('error', `Sync failed: ${formatUserFacingError(err)}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const openAddModal = () => {
    setEditingEntry(null);
    setUserSearchTerm('');
    setFormData({
      userId: '',
      playerName: '',
      realName: '',
      freeFireName: '',
      freeFireUid: '',
      rank: String(periodRows.length + 1),
      totalMatches: '1',
      totalWins: '0',
      totalKills: '0',
      totalEarnings: '0',
      period: periodFilter
    });
    setIsModalOpen(true);
  };

  const openEditModal = (entry: LeaderboardEntry & { realName?: string; freeFireName?: string }) => {
    setEditingEntry(entry);
    setUserSearchTerm('');
    setFormData({
      userId: entry.userId || '',
      playerName: entry.freeFireName || entry.playerName || '',
      realName: entry.realName || entry.playerName || '',
      freeFireName: entry.freeFireName || entry.playerName || '',
      freeFireUid: entry.freeFireUid || '',
      rank: String(Math.max(1, Number(entry.rank || 1))),
      totalMatches: String(Math.max(0, Number(entry.totalMatches || 0))),
      totalWins: String(Math.max(0, Number(entry.totalWins || 0))),
      totalKills: String(Math.max(0, Number(entry.totalKills || 0))),
      totalEarnings: String(Math.max(0, Number(entry.totalEarnings || 0))),
      period: entry.period || periodFilter
    });
    setIsModalOpen(true);
  };

  const handleSelectRegisteredUser = (u: UserProfile) => {
    const uid = u.uid || u.id || '';
    const ffName = u.freeFireName || u.ffName || u.fullName || 'Player';
    const realName = u.fullName || ffName;
    const ffUid = u.freeFireUid || u.ffUid || '';
    setFormData((prev) => ({
      ...prev,
      userId: uid,
      playerName: ffName,
      realName,
      freeFireName: ffName,
      freeFireUid: ffUid
    }));
    setUserSearchTerm('');
  };

  const sanitizeIntInput = (raw: string, allowZero: boolean = true): string => {
    const digits = raw.replace(/[^\d]/g, '');
    if (!digits) return '';
    const stripped = digits.replace(/^0+(?=\d)/, '');
    if (!allowZero && stripped === '0') return '1';
    return stripped;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    const cleanFFName = (formData.freeFireName || formData.playerName).trim();
    const cleanRealName = (formData.realName || cleanFFName).trim();
    const cleanFFUid = formData.freeFireUid.trim();

    if (!cleanFFName) {
      showFeedback('error', 'Free Fire Name / Player Name is required.');
      return;
    }

    const totalMatches = Math.max(0, Number(formData.totalMatches || 0));
    const totalWins = Math.max(0, Number(formData.totalWins || 0));
    const totalKills = Math.max(0, Number(formData.totalKills || 0));
    const totalEarnings = Math.max(0, Number(formData.totalEarnings || 0));
    const rank = Math.max(1, Number(formData.rank || 1));

    if (totalWins > totalMatches && totalMatches > 0) {
      showFeedback('error', 'Total Wins cannot exceed Total Matches.');
      return;
    }

    setIsSaving(true);
    setActionMsg(null);
    try {
      await saveLeaderboardEntry({
        id: editingEntry?.id,
        userId: formData.userId.trim() || undefined,
        playerName: cleanFFName,
        realName: cleanRealName,
        freeFireName: cleanFFName,
        freeFireUid: cleanFFUid || '—',
        rank,
        totalMatches,
        totalWins,
        totalKills,
        totalEarnings,
        period: formData.period
      });
      setIsModalOpen(false);
      showFeedback(
        'success',
        editingEntry
          ? `Updated leaderboard stats for "${cleanFFName}" (metadata only — no wallet credit created).`
          : `Added "${cleanFFName}" to ${formData.period.replace('_', ' ')} leaderboard.`
      );
      onRefreshLeaderboard();
    } catch (err) {
      showFeedback('error', `Failed to save entry: ${formatUserFacingError(err)}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteEntry || deletingId) return;
    setDeletingId(confirmDeleteEntry.id);
    setActionMsg(null);
    try {
      await deleteLeaderboardEntry(confirmDeleteEntry.id);
      setConfirmDeleteEntry(null);
      showFeedback('success', `Removed "${confirmDeleteEntry.playerName}" from leaderboard.`);
      onRefreshLeaderboard();
    } catch (err) {
      showFeedback('error', `Failed to delete entry: ${formatUserFacingError(err)}`);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex flex-wrap items-center gap-2">
            <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
            <span>Competitive Esports Leaderboard</span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live Cumulative Sync
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Auto-refreshes in real time from verified match results · One cumulative entry per player · Displays backend-calculated stats (never creates wallet credits)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Period Filter Buttons */}
          <div className="flex items-center gap-1 p-1 bg-[#090c13] border border-slate-800 rounded-xl overflow-x-auto max-w-full">
            {(
              [
                { id: 'all_time', label: 'All Time' },
                { id: 'monthly', label: 'Monthly' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'daily', label: 'Daily' }
              ] as const
            ).map((period) => (
              <button
                key={period.id}
                type="button"
                onClick={() => setPeriodFilter(period.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                  periodFilter === period.id
                    ? 'bg-amber-500 text-black shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>{period.label}</span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-md font-mono ${
                    periodFilter === period.id
                      ? 'bg-black/20 text-black'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {periodCounts[period.id]}
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleSyncFromResults}
            disabled={isSyncing}
            title="Rebuild and persist cumulative leaderboard documents in Firestore from all verified match results"
            className="px-3 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            <span>{isSyncing ? 'Syncing...' : 'Sync Firestore'}</span>
          </button>

          <button
            type="button"
            onClick={openAddModal}
            className="px-3.5 py-2 bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs rounded-xl transition-all shadow-md shadow-amber-500/20 flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Add Player</span>
          </button>
        </div>
      </div>

      {/* Firestore Permission / Listener Error Banner */}
      {listenerError && (
        <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span className="break-words">{listenerError}</span>
          </div>
          <button
            type="button"
            onClick={onRefreshLeaderboard}
            className="px-2.5 py-1 bg-red-500/20 hover:bg-red-500/30 text-red-200 rounded-lg font-bold shrink-0 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Feedback Banner */}
      {actionMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            actionMsg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {actionMsg.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="break-words">{actionMsg.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionMsg(null)}
            className="p-1 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Podium Highlights for Top 3 */}
      {topThree.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {topThree.map((entry, idx) => {
            const isFirst = idx === 0;
            const isSecond = idx === 1;
            return (
              <div
                key={`${entry.period}_${entry.userId}_${idx}`}
                className={`p-5 rounded-2xl border relative overflow-hidden flex flex-col justify-between ${
                  isFirst
                    ? 'bg-gradient-to-br from-amber-500/15 via-[#0f131c] to-[#0f131c] border-amber-500/40 shadow-[0_0_25px_rgba(245,158,11,0.1)]'
                    : isSecond
                    ? 'bg-gradient-to-br from-slate-300/10 via-[#0f131c] to-[#0f131c] border-slate-500/30'
                    : 'bg-gradient-to-br from-amber-800/15 via-[#0f131c] to-[#0f131c] border-amber-700/30'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center font-black text-lg shrink-0 ${
                        isFirst
                          ? 'bg-amber-500 text-black shadow-lg shadow-amber-500/30'
                          : isSecond
                          ? 'bg-slate-300 text-black'
                          : 'bg-amber-700 text-white'
                      }`}
                    >
                      #{entry.rank}
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-white text-sm truncate flex items-center gap-1.5">
                        <span className="truncate">{entry.freeFireName}</span>
                        {isFirst && <Crown className="w-4 h-4 text-amber-400 shrink-0" />}
                      </div>
                      <div className="text-[11px] text-slate-300 truncate">{entry.realName}</div>
                      <div className="text-[10px] text-slate-400 font-mono">
                        FF UID: {entry.freeFireUid || '—'}
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-base font-black text-emerald-400 font-mono tabular-nums">
                      ₹{Number(entry.totalEarnings || 0).toLocaleString('en-IN')}
                    </div>
                    <div className="text-[10px] text-slate-400 uppercase font-bold tracking-wider">
                      Total Earned
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-4 gap-2 pt-4 mt-4 border-t border-slate-800/80 text-center">
                  <div>
                    <div className="text-xs font-bold text-white font-mono">{entry.totalMatches}</div>
                    <div className="text-[10px] text-slate-500 uppercase">Matches</div>
                  </div>
                  <div>
                    <div className="text-xs font-bold text-amber-400 font-mono">{entry.totalWins}</div>
                    <div className="text-[10px] text-slate-500 uppercase">Wins</div>
                  </div>
                  <div>
                    <div className="text-xs font-bold text-red-400 font-mono flex items-center justify-center gap-0.5">
                      <Flame className="w-3 h-3 text-red-500" />
                      <span>{entry.totalKills}</span>
                    </div>
                    <div className="text-[10px] text-slate-500 uppercase">Kills</div>
                  </div>
                  <div>
                    <div className="text-xs font-bold text-cyan-400 font-mono">{entry.winRate}%</div>
                    <div className="text-[10px] text-slate-500 uppercase">Win Rate</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Search & Info Bar */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search ${periodFilter.replace('_', ' ')} leaderboard by player name, Free Fire IGN, or FF UID...`}
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500"
          />
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono shrink-0">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{filteredEntries.length} unique player{filteredEntries.length === 1 ? '' : 's'}</span>
        </div>
      </div>

      {/* Leaderboard Table */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4 w-20">Rank</th>
                <th className="py-3.5 px-4">Player Name</th>
                <th className="py-3.5 px-4">Free Fire Name</th>
                <th className="py-3.5 px-4">Free Fire UID</th>
                <th className="py-3.5 px-4 text-center">Matches</th>
                <th className="py-3.5 px-4 text-center">Total Kills</th>
                <th className="py-3.5 px-4 text-right">Total Earnings</th>
                <th className="py-3.5 px-4 text-center">Winning Stats</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {isLoadingLive ? (
                [1, 2, 3, 4].map((i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={9} className="py-5 px-4 bg-slate-900/20" />
                  </tr>
                ))
              ) : paginatedEntries.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-14 text-center text-slate-400 font-sans">
                    <div className="flex flex-col items-center gap-2 max-w-md mx-auto">
                      <Trophy className="w-8 h-8 text-slate-600" />
                      <div className="text-sm font-bold text-slate-300">
                        {searchQuery
                          ? `No players matching "${searchQuery}"`
                          : `No verified ${periodFilter.replace('_', ' ')} rankings yet`}
                      </div>
                      <p className="text-xs text-slate-500">
                        Leaderboard automatically populates with cumulative kills and earnings as soon as match results are approved in Match Results or Prize Management.
                      </p>
                      {!searchQuery && (
                        <button
                          type="button"
                          onClick={handleSyncFromResults}
                          disabled={isSyncing}
                          className="mt-2 px-4 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                          <span>Sync from Verified Results</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedEntries.map((e) => (
                  <tr key={`${e.period}_${e.userId}_${e.id}`} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-3 px-4 font-bold text-white">
                      <div className="flex items-center gap-1.5">
                        {e.rank === 1 && <Crown className="w-4 h-4 text-amber-400 shrink-0" />}
                        {e.rank === 2 && <Medal className="w-4 h-4 text-slate-300 shrink-0" />}
                        {e.rank === 3 && <Medal className="w-4 h-4 text-amber-600 shrink-0" />}
                        <span
                          className={
                            e.rank === 1
                              ? 'text-amber-400 text-sm'
                              : e.rank === 2
                              ? 'text-slate-200'
                              : e.rank === 3
                              ? 'text-amber-500'
                              : 'text-slate-400'
                          }
                        >
                          #{e.rank}
                        </span>
                      </div>
                    </td>

                    <td className="py-3 px-4 font-sans">
                      <div className="font-bold text-white truncate max-w-[160px]" title={e.realName}>
                        {e.realName}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono truncate max-w-[160px]" title={e.userId}>
                        {e.userId}
                      </div>
                    </td>

                    <td className="py-3 px-4 font-sans">
                      <span className="font-bold text-amber-300 truncate block max-w-[150px]" title={e.freeFireName}>
                        {e.freeFireName}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-slate-300">
                      <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-[11px]">
                        {e.freeFireUid || '—'}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-center text-slate-200 font-bold tabular-nums">
                      {e.totalMatches}
                    </td>

                    <td className="py-3 px-4 text-center text-red-400 font-bold tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Flame className="w-3 h-3 text-red-500" />
                        {e.totalKills}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-right font-bold text-emerald-400 tabular-nums text-sm">
                      ₹{Number(e.totalEarnings || 0).toLocaleString('en-IN')}
                    </td>

                    <td className="py-3 px-4 text-center font-sans">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/25 text-amber-300 font-mono font-bold text-[11px]">
                          {e.totalWins} {e.totalWins === 1 ? 'Win' : 'Wins'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 font-mono text-[10px]">
                          {e.winRate}%
                        </span>
                      </div>
                      {e.updatedAt && (
                        <div className="text-[9px] text-slate-500 mt-0.5">
                          {formatISTDateTime(e.updatedAt)}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4 text-right font-sans">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(e)}
                          title="Edit leaderboard entry metadata"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-amber-500/20 text-slate-300 hover:text-amber-400 border border-slate-700 hover:border-amber-500/40 transition-colors cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteEntry(e)}
                          disabled={deletingId === e.id}
                          title="Delete leaderboard entry"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-red-500/20 text-slate-300 hover:text-red-400 border border-slate-700 hover:border-red-500/40 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        {filteredEntries.length > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-slate-800 bg-[#090c13]/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–
              {Math.min(currentPage * PAGE_SIZE, filteredEntries.length)} of {filteredEntries.length} players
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

      {/* Add / Edit Leaderboard Player Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  <Trophy className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {editingEntry ? 'Edit Leaderboard Player Stats' : 'Add Player to Leaderboard'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Updates leaderboard ranking display only (does not modify player wallets)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              {/* Quick-pick from registered users */}
              {!editingEntry && users.length > 0 && (
                <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 space-y-2">
                  <label className="text-[11px] font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-amber-400" />
                    <span>Pick Registered Player (Auto-fill)</span>
                  </label>
                  <input
                    type="text"
                    value={userSearchTerm}
                    onChange={(e) => setUserSearchTerm(e.target.value)}
                    placeholder="Type Free Fire IGN, UID, Name, or Email..."
                    className="w-full px-3 py-1.5 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500"
                  />
                  {matchedUsers.length > 0 && (
                    <div className="max-h-32 overflow-y-auto space-y-1">
                      {matchedUsers.map((u) => {
                        const uid = u.uid || u.id || '';
                        return (
                          <button
                            key={uid}
                            type="button"
                            onClick={() => handleSelectRegisteredUser(u)}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[#0f131c] hover:bg-amber-500/10 border border-slate-800 hover:border-amber-500/40 text-left flex items-center justify-between text-xs cursor-pointer transition-colors"
                          >
                            <span className="font-semibold text-white truncate">
                              {u.freeFireName || u.fullName || 'Player'}
                              {u.fullName && u.freeFireName && u.fullName !== u.freeFireName
                                ? ` (${u.fullName})`
                                : ''}
                            </span>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0 ml-2">
                              UID: {u.freeFireUid || '—'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Player Name (Real Name)
                  </label>
                  <input
                    type="text"
                    value={formData.realName}
                    onChange={(e) => setFormData({ ...formData, realName: e.target.value })}
                    placeholder="e.g. Moin Khan"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Free Fire Name (IGN) *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.freeFireName}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        freeFireName: e.target.value,
                        playerName: e.target.value
                      })
                    }
                    placeholder="e.g. MOIN_KILLER"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Free Fire UID
                  </label>
                  <input
                    type="text"
                    value={formData.freeFireUid}
                    onChange={(e) => setFormData({ ...formData, freeFireUid: e.target.value })}
                    placeholder="e.g. 1092837465"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Leaderboard Period
                  </label>
                  <select
                    value={formData.period}
                    onChange={(e) =>
                      setFormData({ ...formData, period: e.target.value as LeaderboardPeriod })
                    }
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-amber-500"
                  >
                    <option value="all_time">All Time</option>
                    <option value="monthly">Monthly</option>
                    <option value="weekly">Weekly</option>
                    <option value="daily">Daily</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Matches
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formData.totalMatches}
                    onChange={(e) =>
                      setFormData({ ...formData, totalMatches: sanitizeIntInput(e.target.value) })
                    }
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Wins
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formData.totalWins}
                    onChange={(e) =>
                      setFormData({ ...formData, totalWins: sanitizeIntInput(e.target.value) })
                    }
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-amber-400 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Total Kills
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formData.totalKills}
                    onChange={(e) =>
                      setFormData({ ...formData, totalKills: sanitizeIntInput(e.target.value) })
                    }
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-red-400 focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Earnings (₹)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={formData.totalEarnings}
                    onChange={(e) =>
                      setFormData({ ...formData, totalEarnings: sanitizeIntInput(e.target.value) })
                    }
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-emerald-400 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs rounded-xl transition-all shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? 'Saving...' : editingEntry ? 'Save Changes' : 'Add to Leaderboard'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Trash2 className="w-5 h-5 text-red-400" />
              <span>Remove Leaderboard Entry?</span>
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Remove <strong className="text-white">{confirmDeleteEntry.playerName}</strong> (FF UID:{' '}
              <span className="font-mono text-amber-300">{confirmDeleteEntry.freeFireUid || '—'}</span>) from the{' '}
              <span className="font-semibold uppercase">{confirmDeleteEntry.period.replace('_', ' ')}</span> leaderboard?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setConfirmDeleteEntry(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingId === confirmDeleteEntry.id}
                onClick={handleConfirmDelete}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-xl cursor-pointer disabled:opacity-50"
              >
                {deletingId === confirmDeleteEntry.id ? 'Removing...' : 'Confirm Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
