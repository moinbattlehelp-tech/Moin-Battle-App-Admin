import React, { useState, useMemo, useEffect } from 'react';
import {
  FileCheck,
  Search,
  CheckCircle2,
  XCircle,
  Clock,
  Eye,
  X,
  Plus,
  Edit3,
  AlertCircle,
  UserCheck,
  Flame,
  Trophy,
  ChevronLeft,
  ChevronRight,
  RefreshCw
} from 'lucide-react';
import { TournamentResult, Tournament, UserProfile } from '../../types';
import {
  processResultPayout,
  saveOrEditMatchResult,
  rejectMatchResult,
  subscribeToResults,
  formatUserFacingError
} from '../../services/adminService';
import { formatDisplayName } from '../../utils/tournamentUtils';
import { isTestOrDummyRecord } from '../../utils/leaderboardUtils';
import { formatISTDateTime } from '../../utils/dateUtils';

interface ResultsManagementProps {
  results: TournamentResult[];
  tournaments: Tournament[];
  users?: UserProfile[];
  onRefreshResults: () => void;
  selectedTournamentId?: string;
}

const PAGE_SIZE = 20;

const sanitizeInt = (raw: string, allowZero = true): string => {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return '';
  const stripped = digits.replace(/^0+(?=\d)/, '');
  if (!allowZero && stripped === '0') return '1';
  return stripped;
};

export const ResultsManagement: React.FC<ResultsManagementProps> = ({
  results: parentResults,
  tournaments,
  users = [],
  onRefreshResults,
  selectedTournamentId = 'all'
}) => {
  const [liveResults, setLiveResults] = useState<TournamentResult[]>(parentResults || []);
  const [isLoadingLive, setIsLoadingLive] = useState<boolean>((parentResults || []).length === 0);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [tournFilter, setTournFilter] = useState<string>(selectedTournamentId || 'all');
  const [currentPage, setCurrentPage] = useState(1);

  // Sync external selectedTournamentId prop
  useEffect(() => {
    if (selectedTournamentId) {
      setTournFilter(selectedTournamentId);
    }
  }, [selectedTournamentId]);

  useEffect(() => {
    if (parentResults && parentResults.length > 0 && liveResults.length === 0) {
      setLiveResults(parentResults);
      setIsLoadingLive(false);
    }
  }, [parentResults]);

  // Real-time Firestore listener on `results` collection with unmount cleanup
  useEffect(() => {
    const unsub = subscribeToResults(
      (data) => {
        setLiveResults(data);
        setIsLoadingLive(false);
        setSyncError(null);
      },
      (err) => {
        setIsLoadingLive(false);
        setSyncError(`Firestore match results listener error: ${formatUserFacingError(err)}`);
      }
    );
    return () => unsub();
  }, []);

  // Screenshot modal
  const [selectedScreenshot, setSelectedScreenshot] = useState<string | null>(null);

  // Review & Payout Modal (for pending player submissions)
  const [reviewingResult, setReviewingResult] = useState<TournamentResult | null>(null);
  const [verifiedKillsInput, setVerifiedKillsInput] = useState<string>('0');
  const [rankInput, setRankInput] = useState<string>('1');
  const [rankRewardInput, setRankRewardInput] = useState<string>('0');
  const [perKillRateInput, setPerKillRateInput] = useState<string>('0');
  const [notesInput, setNotesInput] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);

  // Reject Result Modal
  const [rejectingResult, setRejectingResult] = useState<TournamentResult | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Record / Edit Match Result Modal
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingResult, setEditingResult] = useState<TournamentResult | null>(null);
  const [editorMatchId, setEditorMatchId] = useState<string>('');
  const [playerSearch, setPlayerSearch] = useState<string>('');
  const [selectedPlayer, setSelectedPlayer] = useState<UserProfile | null>(null);
  const [editorKills, setEditorKills] = useState<string>('0');
  const [editorPerKill, setEditorPerKill] = useState<string>('0');
  const [editorRank, setEditorRank] = useState<string>('1');
  const [editorRankReward, setEditorRankReward] = useState<string>('0');
  const [editorNotes, setEditorNotes] = useState<string>('');
  const [editorCreditWallet, setEditorCreditWallet] = useState<boolean>(true);
  const [editorValidationError, setEditorValidationError] = useState<string | null>(null);

  const [actionFeedback, setActionFeedback] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  const tournamentById = useMemo(() => {
    const map = new Map<string, Tournament>();
    tournaments.forEach((t) => {
      if (t.id) map.set(t.id, t);
    });
    return map;
  }, [tournaments]);

  const userById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    users.forEach((u) => {
      const uid = String(u.uid || u.id || '').trim();
      if (uid) map.set(uid, u);
    });
    return map;
  }, [users]);

  const realUsers = useMemo(() => {
    return users.filter((u) => !isTestOrDummyRecord(u as unknown as Record<string, unknown>));
  }, [users]);

  const activeResults = useMemo(() => {
    const src = liveResults.length > 0 ? liveResults : parentResults;
    return (src || []).filter((r) => {
      if (isTestOrDummyRecord(r as unknown as Record<string, unknown>)) return false;
      const linked = r.userId ? userById.get(r.userId) : undefined;
      if (linked && isTestOrDummyRecord(linked as unknown as Record<string, unknown>)) return false;
      return true;
    });
  }, [liveResults, parentResults, userById]);

  const filteredResults = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return activeResults.filter((r) => {
      const tourn = tournamentById.get(r.tournamentId || '');
      const tournName = (tourn?.tournamentName || r.tournamentName || '').toLowerCase();
      const linked = r.userId ? userById.get(r.userId) : undefined;
      const matchesSearch =
        !q ||
        String(r.playerName || '').toLowerCase().includes(q) ||
        String(r.freeFireName || '').toLowerCase().includes(q) ||
        String(linked?.fullName || '').toLowerCase().includes(q) ||
        String(r.freeFireUid || '').toLowerCase().includes(q) ||
        String(r.tournamentId || '').toLowerCase().includes(q) ||
        String(r.userId || '').toLowerCase().includes(q) ||
        tournName.includes(q);

      const matchesStatus = statusFilter === 'all' || r.status === statusFilter;
      const matchesTourn = tournFilter === 'all' || r.tournamentId === tournFilter;
      return matchesSearch && matchesStatus && matchesTourn;
    });
  }, [activeResults, searchQuery, statusFilter, tournFilter, tournamentById, userById]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, tournFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredResults.length / PAGE_SIZE));
  const paginatedResults = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredResults.slice(start, start + PAGE_SIZE);
  }, [filteredResults, currentPage]);

  const stats = useMemo(() => {
    return {
      total: activeResults.length,
      pending: activeResults.filter((r) => r.status === 'pending').length,
      approved: activeResults.filter((r) => r.status === 'approved').length,
      totalPaid: activeResults
        .filter((r) => r.status === 'approved')
        .reduce((sum, r) => sum + Number(r.totalReward || 0), 0)
    };
  }, [activeResults]);

  const matchedPlayers = useMemo(() => {
    const q = playerSearch.toLowerCase().trim();
    const list = !q
      ? realUsers
      : realUsers.filter(
          (u) =>
            String(u.fullName || '').toLowerCase().includes(q) ||
            String(u.freeFireName || u.ffName || '').toLowerCase().includes(q) ||
            String(u.freeFireUid || u.ffUid || '').toLowerCase().includes(q) ||
            String(u.email || '').toLowerCase().includes(q) ||
            String(u.uid || u.id || '').toLowerCase().includes(q)
        );
    return list.slice(0, 8);
  }, [realUsers, playerSearch]);

  const selectedEditorMatch = useMemo(
    () => tournamentById.get(editorMatchId) || null,
    [tournamentById, editorMatchId]
  );

  // Open pending player-submitted result review modal
  const openReviewModal = (res: TournamentResult) => {
    const tourn = tournamentById.get(res.tournamentId);
    const defaultPerKill = Number(res.perKillReward ?? tourn?.perKillReward ?? 0) || 0;
    const kills = Math.max(0, Number(res.submittedKills || res.verifiedKills || 0));

    setReviewingResult(res);
    setVerifiedKillsInput(String(kills));
    setRankInput(String(Math.max(1, Number(res.rank || 1))));
    setPerKillRateInput(String(defaultPerKill));
    setRankRewardInput(String(Math.max(0, Number(res.rankReward || 0))));
    setNotesInput(res.reviewNotes || '');
    setActionFeedback(null);
  };

  // Open Record New Result modal
  const openCreateResultModal = () => {
    const defaultMatch =
      (tournFilter !== 'all' ? tournamentById.get(tournFilter) : null) ||
      tournaments.find((t) => t.tournamentStatus === 'Live') ||
      tournaments[0] ||
      null;

    setEditingResult(null);
    setEditorMatchId(defaultMatch?.id || '');
    setSelectedPlayer(null);
    setPlayerSearch('');
    setEditorKills('0');
    setEditorPerKill(String(Math.max(0, Number(defaultMatch?.perKillReward || 0))));
    setEditorRank('1');
    setEditorRankReward('0');
    setEditorNotes('');
    setEditorCreditWallet(true);
    setEditorValidationError(null);
    setEditorOpen(true);
  };

  // Open Edit Existing Result modal
  const openEditResultModal = (res: TournamentResult) => {
    const tourn = tournamentById.get(res.tournamentId);
    const linked = userById.get(res.userId) || null;
    const perKill =
      res.perKillReward !== undefined && res.perKillReward > 0
        ? res.perKillReward
        : res.verifiedKills > 0 && res.killReward > 0
        ? Math.round(res.killReward / res.verifiedKills)
        : Number(tourn?.perKillReward || 0);

    setEditingResult(res);
    setEditorMatchId(res.tournamentId || '');
    setSelectedPlayer(
      linked ||
        ({
          id: res.userId,
          uid: res.userId,
          fullName: res.playerName || 'Player',
          email: '',
          freeFireName: res.freeFireName || res.playerName || 'Player',
          freeFireUid: res.freeFireUid || '—',
          accountStatus: 'active',
          kycStatus: 'not_submitted',
          totalMatches: 0,
          createdAt: '',
          updatedAt: ''
        } as UserProfile)
    );
    setPlayerSearch('');
    setEditorKills(String(Math.max(0, Number(res.verifiedKills ?? res.submittedKills ?? 0))));
    setEditorPerKill(String(Math.max(0, Number(perKill || 0))));
    setEditorRank(String(Math.max(1, Number(res.rank || 1))));
    setEditorRankReward(String(Math.max(0, Number(res.rankReward || 0))));
    setEditorNotes(res.reviewNotes || '');
    setEditorCreditWallet(!res.payoutProcessed);
    setEditorValidationError(null);
    setEditorOpen(true);
  };

  const handleEditorMatchChange = (nextMatchId: string) => {
    setEditorMatchId(nextMatchId);
    const match = tournamentById.get(nextMatchId);
    if (match) {
      setEditorPerKill(String(Math.max(0, Number(match.perKillReward || 0))));
    }
  };

  const editorKillsNum = Math.max(0, Number(editorKills || 0));
  const editorPerKillNum = Math.max(0, Number(editorPerKill || 0));
  const editorRankRewardNum = Math.max(0, Number(editorRankReward || 0));
  const editorKillEarnings = editorKillsNum * editorPerKillNum;
  const editorTotalEarnings = editorKillEarnings + editorRankRewardNum;

  const reviewKillsNum = Math.max(0, Number(verifiedKillsInput || 0));
  const reviewPerKillNum = Math.max(0, Number(perKillRateInput || 0));
  const reviewRankRewardNum = Math.max(0, Number(rankRewardInput || 0));
  const reviewKillRewardTotal = reviewKillsNum * reviewPerKillNum;
  const reviewGrandTotal = reviewKillRewardTotal + reviewRankRewardNum;

  const handleConfirmPayout = async () => {
    if (!reviewingResult || isProcessing) return;
    const rankNum = Math.trunc(Number(rankInput || 0));
    if (!Number.isFinite(rankNum) || rankNum < 1) {
      setActionFeedback({ type: 'error', text: 'Placement rank must be 1 or greater.' });
      return;
    }

    setIsProcessing(true);
    setActionFeedback(null);
    try {
      await processResultPayout(
        reviewingResult.id,
        reviewKillsNum,
        rankNum,
        reviewRankRewardNum,
        reviewKillRewardTotal,
        notesInput.trim()
      );
      setReviewingResult(null);
      setActionFeedback({
        type: 'success',
        text: `Verified result & credited ₹${reviewGrandTotal} (${reviewKillsNum} kills × ₹${reviewPerKillNum} + ₹${reviewRankRewardNum} rank) to winning wallet. Leaderboard updated.`
      });
      setTimeout(() => setActionFeedback(null), 5000);
      onRefreshResults();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: `Error processing payout: ${formatUserFacingError(err)}`
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleSaveEditorResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing) return;
    setEditorValidationError(null);

    if (!editorMatchId.trim()) {
      setEditorValidationError('Please select a tournament match.');
      return;
    }
    if (!selectedPlayer) {
      setEditorValidationError('Please search and select a registered player.');
      return;
    }
    const rankNum = Math.trunc(Number(editorRank || 0));
    if (!Number.isFinite(rankNum) || rankNum < 1) {
      setEditorValidationError('Placement rank must be 1 or greater.');
      return;
    }
    if (!Number.isFinite(editorKillsNum) || editorKillsNum < 0) {
      setEditorValidationError('Kills must be 0 or a positive whole number.');
      return;
    }

    const match = tournamentById.get(editorMatchId);
    const uid = String(selectedPlayer.uid || selectedPlayer.id || '').trim();
    const realName = selectedPlayer.fullName || selectedPlayer.freeFireName || 'Player';
    const ffName = selectedPlayer.freeFireName || selectedPlayer.ffName || realName;
    const ffUid = selectedPlayer.freeFireUid || selectedPlayer.ffUid || '—';

    setIsProcessing(true);
    setActionFeedback(null);
    try {
      await saveOrEditMatchResult({
        resultId: editingResult?.id,
        tournamentId: editorMatchId,
        tournamentName: match ? formatDisplayName(match.tournamentName) : editingResult?.tournamentName,
        userId: uid,
        playerName: realName,
        freeFireName: ffName,
        freeFireUid: ffUid,
        verifiedKills: editorKillsNum,
        perKillReward: editorPerKillNum,
        rank: rankNum,
        rankReward: editorRankRewardNum,
        reviewNotes: editorNotes.trim(),
        creditWallet: !editingResult?.payoutProcessed && editorCreditWallet
      });
      setEditorOpen(false);
      setActionFeedback({
        type: 'success',
        text: editingResult
          ? `Updated match result for ${ffName} (${editorKillsNum} kills · ₹${editorTotalEarnings}). Cumulative leaderboard refreshed.`
          : `Saved match result for ${ffName} (${editorKillsNum} kills × ₹${editorPerKillNum} + ₹${editorRankRewardNum} = ₹${editorTotalEarnings})${editorCreditWallet && editorTotalEarnings > 0 ? ' & credited winning wallet' : ''}. Leaderboard updated.`
      });
      setTimeout(() => setActionFeedback(null), 5000);
      onRefreshResults();
    } catch (err) {
      setEditorValidationError(formatUserFacingError(err));
    } finally {
      setIsProcessing(false);
    }
  };

  const handleConfirmRejectResult = async () => {
    if (!rejectingResult || isProcessing) return;
    if (!rejectReason.trim()) {
      setActionFeedback({ type: 'error', text: 'Please enter a rejection reason.' });
      return;
    }
    setIsProcessing(true);
    setActionFeedback(null);
    try {
      await rejectMatchResult(rejectingResult.id, rejectReason.trim());
      setRejectingResult(null);
      setRejectReason('');
      setActionFeedback({ type: 'success', text: 'Match result submission rejected.' });
      setTimeout(() => setActionFeedback(null), 4000);
      onRefreshResults();
    } catch (err) {
      setActionFeedback({
        type: 'error',
        text: `Failed to reject result: ${formatUserFacingError(err)}`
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
            <FileCheck className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>Match Results &amp; Kill Management</span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Real-time Sync
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Record or edit player kills &amp; placement, verify kill proofs, disburse winning rewards, and auto-update cumulative leaderboard rankings
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1.5 bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold rounded-xl font-mono">
            {stats.pending} Pending
          </span>
          <button
            type="button"
            onClick={openCreateResultModal}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.25)] flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>Record Match Result</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-3.5 rounded-xl bg-[#0f131c] border border-slate-800">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Results</div>
          <div className="text-xl font-black text-white font-mono mt-1">{stats.total}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#0f131c] border border-amber-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">Pending Review</div>
          <div className="text-xl font-black text-amber-300 font-mono mt-1">{stats.pending}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#0f131c] border border-emerald-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Verified Matches</div>
          <div className="text-xl font-black text-emerald-300 font-mono mt-1">{stats.approved}</div>
        </div>
        <div className="p-3.5 rounded-xl bg-[#0f131c] border border-purple-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-purple-400">Total Verified Earnings</div>
          <div className="text-xl font-black text-purple-300 font-mono mt-1 tabular-nums">
            ₹{stats.totalPaid.toLocaleString('en-IN')}
          </div>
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
            onClick={onRefreshResults}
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

      {/* Filters & Search */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by player name, Free Fire IGN, FF UID, or match name/ID..."
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={tournFilter}
            onChange={(e) => setTournFilter(e.target.value)}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500 max-w-[240px]"
          >
            <option value="all">All Tournaments</option>
            {tournaments.map((t) => (
              <option key={t.id} value={t.id}>
                [{t.tournamentStatus}] {formatDisplayName(t.tournamentName)} (₹{t.perKillReward || 0}/kill)
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Statuses</option>
            <option value="pending">Pending Review</option>
            <option value="approved">Verified / Approved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
      </div>

      {/* Results History Table */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">Player / Free Fire ID</th>
                <th className="py-3.5 px-4">Match</th>
                <th className="py-3.5 px-4 text-center">Kills &amp; Rate</th>
                <th className="py-3.5 px-4 text-center">Placement</th>
                <th className="py-3.5 px-4">Proof</th>
                <th className="py-3.5 px-4 text-right">Match Earnings</th>
                <th className="py-3.5 px-4">Status &amp; Date</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {isLoadingLive ? (
                [1, 2, 3].map((i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={8} className="py-5 px-4 bg-slate-900/20" />
                  </tr>
                ))
              ) : paginatedResults.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-500 font-sans">
                    No match results matching the filters. Click &ldquo;Record Match Result&rdquo; to enter verified kills and placement.
                  </td>
                </tr>
              ) : (
                paginatedResults.map((res) => {
                  const isPending = res.status === 'pending';
                  const isApproved = res.status === 'approved';
                  const tourn = tournamentById.get(res.tournamentId);
                  const linked = userById.get(res.userId);
                  const displayMatchName = tourn
                    ? formatDisplayName(tourn.tournamentName)
                    : res.tournamentName || res.tournamentId || 'Unknown Match';
                  const perKillRate =
                    res.perKillReward !== undefined && res.perKillReward > 0
                      ? res.perKillReward
                      : tourn?.perKillReward || 0;
                  const displayKills = isPending ? res.submittedKills : res.verifiedKills;

                  return (
                    <tr key={res.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4 font-sans">
                        <div className="font-bold text-white text-xs truncate max-w-[160px]">
                          {res.freeFireName || res.playerName || linked?.freeFireName || 'Player'}
                        </div>
                        {linked?.fullName && linked.fullName !== (res.freeFireName || res.playerName) && (
                          <div className="text-[10px] text-slate-400 truncate max-w-[160px]">
                            {linked.fullName}
                          </div>
                        )}
                        <div className="text-[10px] text-amber-300/90 font-mono">
                          FF UID: {res.freeFireUid || linked?.freeFireUid || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-sans">
                        <div className="font-semibold text-slate-200 text-xs truncate max-w-[170px]" title={displayMatchName}>
                          {displayMatchName}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono truncate max-w-[170px]">
                          {res.tournamentId || '—'}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-center">
                        <div className="font-bold text-red-400 text-xs flex items-center justify-center gap-1">
                          <Flame className="w-3 h-3 text-red-500" />
                          <span>{displayKills} Kills</span>
                        </div>
                        <div className="text-[10px] text-slate-500">₹{perKillRate}/kill</div>
                      </td>

                      <td className="py-3 px-4 text-center">
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-200 font-bold text-[11px]">
                          #{res.rank || '—'}
                        </span>
                      </td>

                      <td className="py-3 px-4 font-sans">
                        {res.screenshotUrl ? (
                          <button
                            type="button"
                            onClick={() => setSelectedScreenshot(res.screenshotUrl)}
                            className="inline-flex items-center gap-1 px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5 text-emerald-400" />
                            <span>View</span>
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-500">Admin Entry</span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="font-bold text-emerald-400 text-sm tabular-nums">
                          ₹{Number(res.totalReward || 0).toLocaleString('en-IN')}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Kill ₹{res.killReward || 0} + Rank ₹{res.rankReward || 0}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-sans">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                            isApproved && res.payoutProcessed
                              ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                              : isApproved
                              ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                              : res.status === 'rejected'
                              ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                              : 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                          }`}
                        >
                          {isApproved && res.payoutProcessed
                            ? 'Approved & Paid'
                            : isApproved
                            ? 'Verified (Unpaid)'
                            : res.status}
                        </span>
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {formatISTDateTime(res.reviewedAt || res.submittedAt)}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right font-sans">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {isPending && (
                            <>
                              <button
                                type="button"
                                onClick={() => openReviewModal(res)}
                                disabled={isProcessing}
                                className="px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                              >
                                Verify &amp; Pay
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingResult(res);
                                  setRejectReason('');
                                }}
                                disabled={isProcessing}
                                className="px-2 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditResultModal(res)}
                            disabled={isProcessing}
                            title="Edit match result kills/rank/earnings"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-amber-500/20 text-slate-300 hover:text-amber-400 border border-slate-700 hover:border-amber-500/40 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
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

        {/* Pagination */}
        {filteredResults.length > PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-slate-800 bg-[#090c13]/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–
              {Math.min(currentPage * PAGE_SIZE, filteredResults.length)} of {filteredResults.length} results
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

      {/* Screenshot Preview Modal */}
      {selectedScreenshot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          onClick={() => setSelectedScreenshot(null)}
        >
          <div
            className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-4 relative shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800">
              <h3 className="text-sm font-bold text-white">Match End Screenshot Verification</h3>
              <button
                type="button"
                onClick={() => setSelectedScreenshot(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="rounded-xl overflow-hidden bg-black flex items-center justify-center max-h-[70vh]">
              <img
                src={selectedScreenshot}
                alt="Kill Proof Screenshot"
                className="max-w-full max-h-[70vh] object-contain"
                referrerPolicy="no-referrer"
              />
            </div>
          </div>
        </div>
      )}

      {/* Verify & Pay Pending Submission Modal */}
      {reviewingResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                <h3 className="text-base font-bold text-white">Verify Match Proof &amp; Credit Prize</h3>
              </div>
              <button
                type="button"
                onClick={() => setReviewingResult(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 text-xs space-y-1.5">
              <div className="flex justify-between">
                <span className="text-slate-400">Player (FF IGN):</span>
                <span className="text-white font-bold">
                  {reviewingResult.freeFireName || reviewingResult.playerName} (UID: {reviewingResult.freeFireUid || '—'})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Submitted Kills:</span>
                <span className="text-amber-400 font-bold font-mono">{reviewingResult.submittedKills} Kills</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1 text-[11px]">
                  Verified Kills *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={verifiedKillsInput}
                  onChange={(e) => setVerifiedKillsInput(sanitizeInt(e.target.value))}
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl font-mono text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1 text-[11px]">
                  Per-Kill Reward (₹)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={perKillRateInput}
                  onChange={(e) => setPerKillRateInput(sanitizeInt(e.target.value))}
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl font-mono text-emerald-400 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1 text-[11px]">
                  Placement Rank # *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={rankInput}
                  onChange={(e) => setRankInput(sanitizeInt(e.target.value, false))}
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl font-mono text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1 text-[11px]">
                  Placement Prize (₹)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={rankRewardInput}
                  onChange={(e) => setRankRewardInput(sanitizeInt(e.target.value))}
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl font-mono text-amber-400 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 space-y-1 text-xs">
              <div className="flex justify-between text-slate-300">
                <span>Kill Earnings ({reviewKillsNum} × ₹{reviewPerKillNum}):</span>
                <span className="font-mono font-bold text-white">₹{reviewKillRewardTotal}</span>
              </div>
              <div className="flex justify-between text-slate-300">
                <span>Placement Prize:</span>
                <span className="font-mono font-bold text-white">₹{reviewRankRewardNum}</span>
              </div>
              <div className="flex justify-between pt-2 border-t border-emerald-500/20 items-center">
                <span className="text-emerald-300 font-bold uppercase tracking-wider">Total Credit to Winning Wallet:</span>
                <span className="text-lg font-mono font-black text-emerald-400">₹{reviewGrandTotal}</span>
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                Review Notes (Optional)
              </label>
              <input
                type="text"
                value={notesInput}
                onChange={(e) => setNotesInput(e.target.value)}
                placeholder="e.g. Verified from match lobby kill feed"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setReviewingResult(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmPayout}
                disabled={isProcessing}
                className="px-5 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
              >
                {isProcessing ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Processing...</span>
                  </>
                ) : (
                  <span>Approve &amp; Credit ₹{reviewGrandTotal}</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Record / Edit Match Result Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                  <Trophy className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {editingResult ? 'Edit Match Result' : 'Record Match Result'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Automatically recalculates match earnings and refreshes the cumulative leaderboard
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editorValidationError && (
              <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-xs text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{editorValidationError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEditorResult} className="space-y-4">
              {/* Step 1: Select Match */}
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                  1. Select Match *
                </label>
                <select
                  value={editorMatchId}
                  onChange={(e) => handleEditorMatchChange(e.target.value)}
                  disabled={Boolean(editingResult)}
                  required
                  className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                >
                  <option value="">Choose a tournament match...</option>
                  {tournaments.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.tournamentStatus}] {formatDisplayName(t.tournamentName)} · ₹{t.perKillReward || 0}/kill · Pool ₹{t.prizePool || 0}
                    </option>
                  ))}
                </select>
                {selectedEditorMatch && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span>
                      Configured Per-Kill Reward:{' '}
                      <strong className="text-emerald-400 font-mono">₹{selectedEditorMatch.perKillReward || 0}</strong>
                    </span>
                    <span>·</span>
                    <span>
                      Prize Pool:{' '}
                      <strong className="text-amber-300 font-mono">₹{selectedEditorMatch.prizePool || 0}</strong>
                    </span>
                  </div>
                )}
              </div>

              {/* Step 2: Search & Select Registered Player */}
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                  2. Registered Player *
                </label>

                {selectedPlayer ? (
                  <div className="p-3 rounded-xl bg-[#090c13] border border-emerald-500/40 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="truncate">{selectedPlayer.fullName || 'Player'}</span>
                      </div>
                      <div className="text-[11px] text-amber-300 font-mono mt-0.5">
                        FF Name: {selectedPlayer.freeFireName || selectedPlayer.ffName || '—'} · FF UID:{' '}
                        {selectedPlayer.freeFireUid || selectedPlayer.ffUid || '—'}
                      </div>
                    </div>
                    {!editingResult && (
                      <button
                        type="button"
                        onClick={() => setSelectedPlayer(null)}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-[11px] font-bold cursor-pointer shrink-0"
                      >
                        Change
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-500 absolute inset-y-0 left-3 my-auto pointer-events-none" />
                      <input
                        type="text"
                        value={playerSearch}
                        onChange={(e) => setPlayerSearch(e.target.value)}
                        placeholder="Search registered player by Name, Free Fire IGN, FF UID, or Email..."
                        className="w-full pl-9 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div className="max-h-36 overflow-y-auto space-y-1 p-1.5 rounded-xl bg-[#090c13] border border-slate-800">
                      {matchedPlayers.length === 0 ? (
                        <div className="py-3 text-center text-[11px] text-slate-500">
                          No matching registered players found.
                        </div>
                      ) : (
                        matchedPlayers.map((u) => {
                          const uid = u.uid || u.id || '';
                          return (
                            <button
                              key={uid}
                              type="button"
                              onClick={() => setSelectedPlayer(u)}
                              className="w-full px-2.5 py-2 rounded-lg bg-[#0f131c] hover:bg-emerald-500/10 border border-slate-800 hover:border-emerald-500/40 text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
                            >
                              <div className="min-w-0">
                                <div className="font-bold text-white truncate">
                                  {u.freeFireName || u.ffName || u.fullName || 'Player'}
                                </div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {u.fullName || '—'} · {u.email || uid}
                                </div>
                              </div>
                              <span className="text-[10px] font-mono text-amber-300 shrink-0">
                                UID: {u.freeFireUid || u.ffUid || '—'}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Step 3: Kills, Per-Kill Reward, Placement, Placement Prize */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Kills *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editorKills}
                    onChange={(e) => setEditorKills(sanitizeInt(e.target.value))}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-red-400 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Per-Kill (₹)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editorPerKill}
                    onChange={(e) => setEditorPerKill(sanitizeInt(e.target.value))}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Rank # *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editorRank}
                    onChange={(e) => setEditorRank(sanitizeInt(e.target.value, false))}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Rank Prize (₹)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editorRankReward}
                    onChange={(e) => setEditorRankReward(sanitizeInt(e.target.value))}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-amber-300 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Live Earnings Preview */}
              <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 space-y-1 text-xs">
                <div className="flex justify-between text-slate-300">
                  <span>
                    Kill Reward ({editorKillsNum} Kills × ₹{editorPerKillNum}):
                  </span>
                  <span className="font-mono font-bold text-white">₹{editorKillEarnings}</span>
                </div>
                <div className="flex justify-between text-slate-300">
                  <span>Placement / Booyah Prize (Rank #{editorRank || '1'}):</span>
                  <span className="font-mono font-bold text-white">₹{editorRankRewardNum}</span>
                </div>
                <div className="flex justify-between pt-2 border-t border-emerald-500/20 items-center">
                  <span className="font-bold text-emerald-300 uppercase tracking-wider">
                    Calculated Match Earnings:
                  </span>
                  <span className="text-lg font-mono font-black text-emerald-400">₹{editorTotalEarnings}</span>
                </div>
              </div>

              {/* Wallet Credit Option (protected against double credit) */}
              {editingResult?.payoutProcessed ? (
                <div className="p-3 rounded-xl bg-amber-950/25 border border-amber-500/30 text-[11px] text-amber-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    Payout was already credited for this result. Saving changes will update match stats &amp; cumulative leaderboard totals without double-crediting the player&apos;s wallet. Use Wallet Adjustment if a manual balance correction is required.
                  </span>
                </div>
              ) : (
                <label className="flex items-center gap-2.5 p-3 rounded-xl bg-[#090c13] border border-slate-800 cursor-pointer text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={editorCreditWallet}
                    onChange={(e) => setEditorCreditWallet(e.target.checked)}
                    className="w-4 h-4 rounded accent-emerald-500"
                  />
                  <span>
                    Credit <strong className="text-emerald-400">₹{editorTotalEarnings}</strong> to player&apos;s Winning Wallet &amp; create immutable ledger entry
                  </span>
                </label>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Admin Notes (Optional)
                </label>
                <input
                  type="text"
                  value={editorNotes}
                  onChange={(e) => setEditorNotes(e.target.value)}
                  placeholder="e.g. Verified official lobby scoreboard"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="px-5 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.25)] disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                >
                  {isProcessing ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>{editingResult ? 'Update Match Result' : 'Save Match Result'}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reject Pending Submission Modal */}
      {rejectingResult && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <XCircle className="w-5 h-5 text-red-400" />
                <span>Reject Kill Proof Submission</span>
              </h3>
              <button
                type="button"
                onClick={() => setRejectingResult(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Player: <strong className="text-white">{rejectingResult.freeFireName || rejectingResult.playerName}</strong> (FF UID:{' '}
              <span className="font-mono text-amber-300">{rejectingResult.freeFireUid || '—'}</span>)
            </p>
            <div>
              <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                Mandatory Rejection Reason *
              </label>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Blurry screenshot / UID mismatch / wrong match lobby"
                className="w-full p-3 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-red-500"
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setRejectingResult(null)}
                className="px-4 py-2 text-xs text-slate-400 hover:text-white rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isProcessing || !rejectReason.trim()}
                onClick={handleConfirmRejectResult}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-xl cursor-pointer disabled:opacity-50"
              >
                {isProcessing ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
