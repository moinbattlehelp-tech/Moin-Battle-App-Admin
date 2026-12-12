import React, { useState, useEffect, useMemo } from 'react';
import { 
  Award, 
  Trophy, 
  Search, 
  Filter, 
  CheckCircle2, 
  AlertCircle, 
  Clock, 
  Users, 
  DollarSign, 
  Zap, 
  FileText, 
  Check, 
  X, 
  RefreshCw,
  Crosshair,
  ShieldAlert,
  ChevronRight,
  Copy,
  Swords,
  Flame,
  Crown
} from 'lucide-react';
import { Tournament, TournamentPlayerScore } from '../../types';
import { fetchTournamentPlayers, distributeBulkTournamentPrizes, updateTournament } from '../../services/adminService';
import {
  TournamentModeTab,
  getTournamentModeTab,
  isBooyahPrizeMatch,
  getWinnerTeamSize,
  calculatePerWinnerPrize,
  formatDisplayName,
  getAllowedTournamentModes,
  ALL_TOURNAMENT_MODES,
  canGoLiveWithoutRoom,
  canStaffAccessTournament,
  isFormatScopedStaff,
  getAllowedFormatLabelsSummary
} from '../../utils/tournamentUtils';
import { useAdminAuth } from '../../context/AdminAuthContext';

interface PrizeManagementProps {
  tournaments: Tournament[];
  onRefreshTournaments: () => void;
  selectedTournamentId?: string;
}

export const PrizeManagement: React.FC<PrizeManagementProps> = ({
  tournaments,
  onRefreshTournaments,
  selectedTournamentId
}) => {
  const { isSuperAdmin, adminProfile } = useAdminAuth();
  const staffPermissions = adminProfile?.permissions || [];
  const allowedModes = useMemo(
    () => getAllowedTournamentModes(isSuperAdmin, staffPermissions),
    [isSuperAdmin, staffPermissions]
  );
  const isFormatScoped = useMemo(
    () => isFormatScopedStaff(isSuperAdmin, staffPermissions),
    [isSuperAdmin, staffPermissions]
  );
  const assignedFormatSummary = useMemo(
    () => getAllowedFormatLabelsSummary(isSuperAdmin, staffPermissions),
    [isSuperAdmin, staffPermissions]
  );

  const authorizedTournaments = useMemo(
    () => tournaments.filter((t) => canStaffAccessTournament(t, isSuperAdmin, staffPermissions)),
    [tournaments, isSuperAdmin, staffPermissions]
  );

  const [modeFilter, setModeFilter] = useState<'All' | TournamentModeTab>(() =>
    allowedModes.length === 3 ? 'All' : (allowedModes[0] || 'BR')
  );

  useEffect(() => {
    if (allowedModes.length < 3) {
      if (modeFilter === 'All' || !allowedModes.includes(modeFilter)) {
        setModeFilter(allowedModes[0] || 'BR');
      }
    }
  }, [allowedModes, modeFilter]);

  const modeScopedTournaments = useMemo(() => {
    if (modeFilter === 'All') return authorizedTournaments;
    return authorizedTournaments.filter(t => getTournamentModeTab(t) === modeFilter);
  }, [authorizedTournaments, modeFilter]);

  // Live matches filter
  const liveTournaments = useMemo(() => {
    return modeScopedTournaments.filter(t => t.tournamentStatus === 'Live');
  }, [modeScopedTournaments]);

  const [filterMode, setFilterMode] = useState<'live_only' | 'all'>(() => {
    return authorizedTournaments.some(t => t.tournamentStatus === 'Live') ? 'live_only' : 'all';
  });

  const availableTournaments = useMemo(() => {
    if (filterMode === 'live_only') {
      return liveTournaments;
    }
    return modeScopedTournaments;
  }, [filterMode, liveTournaments, modeScopedTournaments]);

  // Select default tournament
  const [selectedTournId, setSelectedTournId] = useState<string>(() => {
    if (selectedTournamentId && authorizedTournaments.some(t => t.id === selectedTournamentId)) {
      return selectedTournamentId;
    }
    const live = authorizedTournaments.find(t => t.tournamentStatus === 'Live');
    if (live) return live.id;
    const completed = authorizedTournaments.find(t => t.tournamentStatus === 'Completed');
    return completed ? completed.id : (authorizedTournaments[0]?.id || '');
  });

  // Sync if parent passes a specific selectedTournamentId
  useEffect(() => {
    if (selectedTournamentId && selectedTournamentId !== 'all' && authorizedTournaments.some(t => t.id === selectedTournamentId)) {
      setSelectedTournId(selectedTournamentId);
      const target = authorizedTournaments.find(t => t.id === selectedTournamentId);
      if (target && target.tournamentStatus !== 'Live') {
        setFilterMode('all');
      }
    }
  }, [selectedTournamentId, authorizedTournaments]);

  // Keep selected ID valid when mode or status filter changes
  useEffect(() => {
    if (availableTournaments.length > 0 && !availableTournaments.some(t => t.id === selectedTournId)) {
      setSelectedTournId(availableTournaments[0].id);
    } else if (availableTournaments.length === 0 && selectedTournId !== '') {
      setSelectedTournId('');
    }
  }, [availableTournaments, selectedTournId]);

  const [players, setPlayers] = useState<TournamentPlayerScore[]>([]);
  const [isLoadingPlayers, setIsLoadingPlayers] = useState(false);
  const [searchPlayerQuery, setSearchPlayerQuery] = useState('');
  const [copiedUid, setCopiedUid] = useState<string | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Review & Confirm Modal
  const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
  const [isDistributing, setIsDistributing] = useState(false);
  const [distributeResult, setDistributeResult] = useState<{ paidCount: number; totalDistributed: number } | null>(null);

  const currentTournament = useMemo(() => {
    return tournaments.find(t => t.id === selectedTournId);
  }, [tournaments, selectedTournId]);

  const isBooyahMatch = useMemo(() => isBooyahPrizeMatch(currentTournament), [currentTournament]);
  const winnerTeamSize = useMemo(() => getWinnerTeamSize(currentTournament), [currentTournament]);
  const booyahPoolValue = useMemo(
    () => (currentTournament ? (currentTournament.booyahPrize || currentTournament.prizePool || 0) : 0),
    [currentTournament]
  );
  const perWinnerShare = useMemo(
    () => calculatePerWinnerPrize(booyahPoolValue, winnerTeamSize),
    [booyahPoolValue, winnerTeamSize]
  );

  // Quick Status change (e.g. Set Live or Set Completed)
  const handleQuickStatusChange = async (newStatus: 'Live' | 'Completed' | 'Upcoming') => {
    if (!currentTournament) return;
    setErrorBanner(null);
    if (!canStaffAccessTournament(currentTournament, isSuperAdmin, staffPermissions)) {
      setErrorBanner(`Permission restricted: Your account can only manage ${assignedFormatSummary} matches.`);
      return;
    }

    if (newStatus === 'Live') {
      const hasRoom = Boolean(currentTournament.roomId?.trim() && currentTournament.roomPassword?.trim());
      if (!hasRoom && !canGoLiveWithoutRoom(currentTournament)) {
        setErrorBanner(
          'Only Free Match or Sunday Special can go LIVE without Room ID & Password. Please release Room ID & Password first.'
        );
        return;
      }
    }

    setIsUpdatingStatus(true);
    try {
      await updateTournament(currentTournament.id, { tournamentStatus: newStatus }, `Admin changed match status to ${newStatus}`);
      onRefreshTournaments();
    } catch (e) {
      setErrorBanner(`Status update failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  // Load players whenever selected tournament changes
  useEffect(() => {
    if (!selectedTournId) {
      setPlayers([]);
      return;
    }
    let isMounted = true;
    setIsLoadingPlayers(true);
    setDistributeResult(null);
    setErrorBanner(null);

    fetchTournamentPlayers(selectedTournId)
      .then((data) => {
        if (isMounted) {
          setPlayers(data);
        }
      })
      .catch((err) => {
        console.error('Failed to load tournament players:', err);
        if (isMounted) {
          setErrorBanner(`Failed to load match participants: ${err instanceof Error ? err.message : String(err)}`);
        }
      })
      .finally(() => {
        if (isMounted) setIsLoadingPlayers(false);
      });

    return () => { isMounted = false; };
  }, [selectedTournId]);

  // Toggle Booyah Winner for CS / Lone Wolf with automatic team share split (1vs1 / 2vs2 / 4vs4)
  const handleToggleBooyahWinner = (userId: string) => {
    setErrorBanner(null);
    setPlayers((prev) => {
      const target = prev.find((p) => p.userId === userId);
      if (!target || target.payoutStatus === 'Paid') return prev;

      const isCurrentlyWinner = (target.positionPrize || 0) > 0;

      // Single-winner mode (1vs1): radio-style replace
      if (winnerTeamSize <= 1) {
        return prev.map((p) => {
          if (p.payoutStatus === 'Paid') return p;
          if (p.userId === userId) {
            const nextPos = isCurrentlyWinner ? 0 : perWinnerShare;
            const nextRank = isCurrentlyWinner ? 2 : 1;
            return {
              ...p,
              rank: nextRank,
              positionPrize: nextPos,
              finalPrize: (p.kills * p.perKillReward) + nextPos
            };
          }
          return {
            ...p,
            rank: 2,
            positionPrize: 0,
            finalPrize: p.kills * p.perKillReward
          };
        });
      }

      // Multi-winner team mode (2vs2 = 2 winners, 4vs4 = 4 winners)
      const currentWinners = prev.filter((p) => (p.positionPrize || 0) > 0);
      if (!isCurrentlyWinner && currentWinners.length >= winnerTeamSize) {
        setErrorBanner(
          `This ${formatDisplayName(currentTournament?.format || 'CS')} match allows up to ${winnerTeamSize} winning players (₹${perWinnerShare} each). Deselect a winner first to swap.`
        );
        return prev;
      }

      return prev.map((p) => {
        if (p.payoutStatus === 'Paid' || p.userId !== userId) return p;
        const nextPos = isCurrentlyWinner ? 0 : perWinnerShare;
        const nextRank = isCurrentlyWinner ? 2 : 1;
        return {
          ...p,
          rank: nextRank,
          positionPrize: nextPos,
          finalPrize: (p.kills * p.perKillReward) + nextPos
        };
      });
    });
  };

  // Update player score in local state
  const handleScoreChange = (
    userId: string, 
    field: 'kills' | 'perKillReward' | 'positionPrize' | 'rank', 
    value: number
  ) => {
    setPlayers((prev) =>
      prev.map((p) => {
        if (p.userId !== userId) return p;
        const kills = field === 'kills' ? Math.max(0, value) : p.kills;
        const perKillReward = field === 'perKillReward' ? Math.max(0, value) : p.perKillReward;
        const positionPrize = field === 'positionPrize' ? Math.max(0, value) : p.positionPrize;
        const rank = field === 'rank' ? Math.max(1, value) : p.rank;
        const finalPrize = (kills * perKillReward) + positionPrize;

        return {
          ...p,
          kills,
          perKillReward,
          positionPrize,
          finalPrize,
          rank
        };
      })
    );
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedUid(text);
    setTimeout(() => setCopiedUid(null), 2000);
  };

  // Filtered players
  const filteredPlayers = useMemo(() => {
    const q = searchPlayerQuery.toLowerCase().trim();
    return players.filter((p) => {
      return (
        !q ||
        String(p.freeFireName || '').toLowerCase().includes(q) ||
        String(p.freeFireUid || '').toLowerCase().includes(q) ||
        String(p.userId || '').toLowerCase().includes(q)
      );
    });
  }, [players, searchPlayerQuery]);

  // Totals
  const totalCalculatedPayout = useMemo(() => {
    return players.reduce((sum, p) => sum + (p.finalPrize || 0), 0);
  }, [players]);

  const selectedWinnerCount = useMemo(() => {
    return players.filter(p => (p.positionPrize || 0) > 0).length;
  }, [players]);

  const unpaidWinners = useMemo(() => {
    return players.filter(p => p.payoutStatus !== 'Paid' && p.finalPrize > 0);
  }, [players]);

  const totalUnpaidAmount = useMemo(() => {
    return unpaidWinners.reduce((sum, p) => sum + p.finalPrize, 0);
  }, [unpaidWinners]);

  // Confirm and Execute Payout
  const handleConfirmBulkPayout = async () => {
    if (!currentTournament || isDistributing) return;
    setErrorBanner(null);
    if (!canStaffAccessTournament(currentTournament, isSuperAdmin, staffPermissions)) {
      setErrorBanner(`Permission restricted: Your account can only distribute prizes for ${assignedFormatSummary}.`);
      setIsReviewModalOpen(false);
      return;
    }
    setIsDistributing(true);
    try {
      const res = await distributeBulkTournamentPrizes(
        currentTournament.id,
        formatDisplayName(currentTournament.tournamentName),
        players
      );
      setDistributeResult(res);
      setIsReviewModalOpen(false);
      onRefreshTournaments();
      // Reload players to reflect 'Paid' status
      const updated = await fetchTournamentPlayers(currentTournament.id);
      setPlayers(updated);
    } catch (err) {
      setErrorBanner(`Payout distribution error: ${err instanceof Error ? err.message : String(err)}`);
      setIsReviewModalOpen(false);
    } finally {
      setIsDistributing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Tournament Selector */}
      <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
                <Award className="w-5 h-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-white flex flex-wrap items-center gap-2">
                  <span>Prize Management & Payouts</span>
                  {isFormatScoped && (
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                      Assigned: {assignedFormatSummary}
                    </span>
                  )}
                  {currentTournament?.tournamentStatus === 'Live' && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-red-500/20 text-red-400 border border-red-500/30 text-[11px] font-black uppercase tracking-wider animate-pulse">
                      <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                      LIVE MATCH
                    </span>
                  )}
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Calculate kill bounties, rank position prizes, and distribute atomic wallet credits
                </p>
              </div>
            </div>
          </div>

          {/* Mode Tabs + Status Filter */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Mode Tabs filtered by allowedModes */}
            <div className="flex items-center gap-1 p-1 bg-[#090c13] rounded-xl border border-slate-800">
              {(allowedModes.length === 3
                ? (['All', ...ALL_TOURNAMENT_MODES] as const)
                : ALL_TOURNAMENT_MODES.filter((m) => allowedModes.includes(m))
              ).map((m) => {
                const count =
                  m === 'All'
                    ? authorizedTournaments.length
                    : authorizedTournaments.filter((t) => getTournamentModeTab(t) === m).length;
                const isSelected = modeFilter === m;
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setModeFilter(m)}
                    className={`px-2.5 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1 cursor-pointer ${
                      isSelected
                        ? m === 'BR'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : m === 'CS'
                          ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                          : m === 'Lone Wolf'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          : 'bg-slate-700 text-white'
                        : 'text-slate-400 hover:text-white border border-transparent'
                    }`}
                  >
                    <span>{m}</span>
                    <span className="text-[10px] opacity-75 font-mono">({count})</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#090c13] rounded-xl border border-slate-800">
              <button
                type="button"
                onClick={() => setFilterMode('live_only')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                  filterMode === 'live_only'
                    ? 'bg-red-600 text-white shadow-md shadow-red-900/40'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span className="w-2 h-2 rounded-full bg-red-400" />
                <span>Live Matches Only ({liveTournaments.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-amber-500 text-black shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <span>All Matches ({modeScopedTournaments.length})</span>
              </button>
            </div>
          </div>
        </div>

        {/* Tournament Dropdown Selector & Quick Status Changer */}
        <div className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <label className="text-xs font-bold text-slate-400 uppercase tracking-wider shrink-0">
              Selected Match:
            </label>
            {availableTournaments.length === 0 ? (
              <span className="text-xs text-red-400 font-semibold">
                No active Live matches found for {modeFilter}. Switch to "All Matches" to view all tournaments.
              </span>
            ) : (
              <select
                value={selectedTournId}
                onChange={(e) => setSelectedTournId(e.target.value)}
                className="px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-semibold text-white focus:outline-none focus:border-amber-500 transition-colors max-w-md truncate"
              >
                {availableTournaments.map((t) => (
                  <option key={t.id} value={t.id}>
                    [{t.tournamentStatus}] {formatDisplayName(t.tournamentName)} ({t.matchDate} {t.matchTime})
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Quick status controller */}
          {currentTournament && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] text-slate-500 font-medium">Status:</span>
              <span className={`px-2 py-0.5 rounded text-[11px] font-bold uppercase ${
                currentTournament.tournamentStatus === 'Live' ? 'bg-red-500/20 text-red-400 border border-red-500/40' :
                currentTournament.tournamentStatus === 'Completed' ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40' :
                'bg-blue-500/20 text-blue-400 border border-blue-500/40'
              }`}>
                {currentTournament.tournamentStatus}
              </span>

              {currentTournament.tournamentStatus === 'Completed' ? (
                <span className="text-[11px] text-slate-500 font-semibold px-2 py-0.5 bg-slate-800/80 rounded border border-slate-700/50">
                  Locked
                </span>
              ) : (
                <>
                  {currentTournament.tournamentStatus !== 'Live' && (
                    <button
                      type="button"
                      disabled={isUpdatingStatus}
                      onClick={() => handleQuickStatusChange('Live')}
                      className="px-2.5 py-1 bg-red-600/20 hover:bg-red-600/30 text-red-300 border border-red-500/40 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                      title="Set match to Live for real-time scoring"
                    >
                      Set Live
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={isUpdatingStatus}
                    onClick={() => handleQuickStatusChange('Completed')}
                    className="px-2.5 py-1 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/40 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                    title="Mark match as Completed after payout"
                  >
                    Set Completed
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {errorBanner && (
        <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-500/40 flex items-center justify-between gap-2 text-xs text-red-300">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-red-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {distributeResult && (
        <div className="p-4 rounded-xl bg-emerald-950/40 border border-emerald-500/40 flex items-center justify-between text-xs text-emerald-300">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>
              Prizes distributed successfully! Credited ₹<strong>{distributeResult.totalDistributed}</strong> to{' '}
              <strong>{distributeResult.paidCount}</strong> player winning wallets. Ledger and leaderboard updated.
            </span>
          </div>
          <button 
            onClick={() => setDistributeResult(null)}
            className="text-slate-400 hover:text-white text-xs"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Booyah Team Auto-Split Banner for CS / Lone Wolf */}
      {currentTournament && isBooyahMatch && (
        <div className="p-4 rounded-xl bg-purple-950/25 border border-purple-500/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start sm:items-center gap-2.5">
            <div className="p-2 rounded-lg bg-purple-500/20 text-purple-300 border border-purple-500/30 shrink-0">
              {getTournamentModeTab(currentTournament) === 'CS' ? (
                <Swords className="w-4 h-4" />
              ) : (
                <Flame className="w-4 h-4" />
              )}
            </div>
            <div>
              <div className="font-bold text-white flex flex-wrap items-center gap-2">
                <span>
                  {formatDisplayName(currentTournament.format || currentTournament.tournamentType)} — Auto Prize Split
                </span>
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-mono text-[11px]">
                  {winnerTeamSize === 1
                    ? `1 Winner gets ₹${perWinnerShare}`
                    : `${winnerTeamSize} Winners get ₹${perWinnerShare} each (Total ₹${booyahPoolValue})`}
                </span>
              </div>
              <p className="text-slate-400 text-[11px] mt-0.5">
                Click &ldquo;Select Winner&rdquo; on up to {winnerTeamSize} winning player{winnerTeamSize > 1 ? 's' : ''} below to auto-credit ₹{perWinnerShare} each.
              </p>
            </div>
          </div>
          <div className="px-3 py-1.5 rounded-lg bg-[#090c13] border border-slate-700 font-mono font-bold text-xs shrink-0 text-center">
            Selected:{' '}
            <span className={selectedWinnerCount === winnerTeamSize ? 'text-emerald-400' : 'text-amber-300'}>
              {selectedWinnerCount} / {winnerTeamSize}
            </span>
          </div>
        </div>
      )}

      {/* Selected Tournament Overview Strip */}
      {currentTournament && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-4 rounded-xl bg-[#0f131c] border border-slate-800">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Tournament Prize Pool</span>
            <div className="text-xl font-bold font-mono text-emerald-400 mt-1">
              ₹{currentTournament.prizePool}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Configured budget</div>
          </div>

          <div className="p-4 rounded-xl bg-[#0f131c] border border-slate-800">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Per Kill Bounty</span>
            <div className="text-xl font-bold font-mono text-amber-400 mt-1">
              ₹{currentTournament.perKillReward}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">Per verified kill</div>
          </div>

          <div className="p-4 rounded-xl bg-[#0f131c] border border-slate-800">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Total Calculated Payout</span>
            <div className="text-xl font-bold font-mono text-white mt-1">
              ₹{totalCalculatedPayout}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">{players.length} players listed</div>
          </div>

          <div className="p-4 rounded-xl bg-[#0f131c] border border-slate-800">
            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Unpaid Prize Queue</span>
            <div className="text-xl font-bold font-mono text-purple-400 mt-1">
              ₹{totalUnpaidAmount}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">{unpaidWinners.length} players awaiting payout</div>
          </div>
        </div>
      )}

      {/* Table Actions & Search */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchPlayerQuery}
            onChange={(e) => setSearchPlayerQuery(e.target.value)}
            placeholder="Search registered players by FF Name, FF UID, or Firebase UID..."
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500"
          />
        </div>

        <button
          onClick={() => setIsReviewModalOpen(true)}
          disabled={unpaidWinners.length === 0}
          className="px-4 py-2 bg-gradient-to-r from-amber-500 to-emerald-500 hover:from-amber-400 hover:to-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(245,158,11,0.25)] flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
        >
          <Zap className="w-4 h-4 fill-black" />
          <span>Review Results & Payout ({unpaidWinners.length})</span>
        </button>
      </div>

      {/* Registered Players Scores Table */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3 px-4">Player & Free Fire Name</th>
                <th className="py-3 px-4">Free Fire UID</th>
                <th className="py-3 px-4">Firebase UID</th>
                {isBooyahMatch && (
                  <th className="py-3 px-4 text-center">Team Winner ({winnerTeamSize})</th>
                )}
                <th className="py-3 px-4 text-center w-24">Rank #</th>
                <th className="py-3 px-4 text-center w-24">Kills</th>
                <th className="py-3 px-4 text-center w-28">Per-Kill (₹)</th>
                <th className="py-3 px-4 text-center w-28">Position Prize (₹)</th>
                <th className="py-3 px-4 text-right">Final Prize (₹)</th>
                <th className="py-3 px-4 text-center">Payout Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {isLoadingPlayers ? (
                <tr>
                  <td colSpan={isBooyahMatch ? 10 : 9} className="py-12 text-center text-slate-500">
                    Loading tournament participants...
                  </td>
                </tr>
              ) : filteredPlayers.length === 0 ? (
                <tr>
                  <td colSpan={isBooyahMatch ? 10 : 9} className="py-12 text-center text-slate-500">
                    No players found for this tournament.
                  </td>
                </tr>
              ) : (
                filteredPlayers.map((p) => {
                  const isPaid = p.payoutStatus === 'Paid';
                  const isWinnerSelected = (p.positionPrize || 0) > 0;
                  return (
                    <tr key={p.userId} className={`hover:bg-slate-800/20 transition-colors ${isWinnerSelected ? 'bg-amber-500/5' : ''}`}>
                      {/* FF Name */}
                      <td className="py-3 px-4">
                        <div className="font-bold text-white flex items-center gap-1.5">
                          <span>{p.freeFireName}</span>
                        </div>
                      </td>

                      {/* FF UID */}
                      <td className="py-3 px-4 font-mono font-medium text-slate-300">
                        {p.freeFireUid}
                      </td>

                      {/* Firebase UID */}
                      <td className="py-3 px-4">
                        <button
                          onClick={() => handleCopy(p.userId)}
                          className="font-mono text-[11px] text-slate-400 hover:text-emerald-400 flex items-center gap-1 transition-colors cursor-pointer"
                          title="Click to copy Firebase UID"
                        >
                          <span>{p.userId.substring(0, 10)}...</span>
                          {copiedUid === p.userId ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3 text-slate-500" />
                          )}
                        </button>
                      </td>

                      {isBooyahMatch && (
                        <td className="py-2.5 px-4 text-center">
                          <button
                            type="button"
                            disabled={isPaid}
                            onClick={() => handleToggleBooyahWinner(p.userId)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer inline-flex items-center gap-1 disabled:opacity-50 ${
                              isWinnerSelected
                                ? 'bg-amber-500 text-black shadow-sm shadow-amber-500/30'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700'
                            }`}
                          >
                            <Crown className="w-3 h-3" />
                            <span>{isWinnerSelected ? `Winner (₹${perWinnerShare})` : 'Select Winner'}</span>
                          </button>
                        </td>
                      )}

                      {/* Rank # Input */}
                      <td className="py-2.5 px-4 text-center">
                        <input
                          type="number"
                          min="1"
                          max="99"
                          disabled={isPaid}
                          value={p.rank || 1}
                          onChange={(e) => handleScoreChange(p.userId, 'rank', parseInt(e.target.value) || 1)}
                          className="w-14 px-2 py-1 bg-[#090c13] border border-slate-700 rounded-lg text-center font-mono font-bold text-white text-xs disabled:opacity-50"
                        />
                      </td>

                      {/* Kills Input */}
                      <td className="py-2.5 px-4 text-center">
                        <input
                          type="number"
                          min="0"
                          max="50"
                          disabled={isPaid}
                          value={p.kills}
                          onChange={(e) => handleScoreChange(p.userId, 'kills', parseInt(e.target.value) || 0)}
                          className="w-16 px-2 py-1 bg-[#090c13] border border-slate-700 rounded-lg text-center font-mono font-bold text-emerald-400 text-xs disabled:opacity-50"
                        />
                      </td>

                      {/* Per Kill Reward Input */}
                      <td className="py-2.5 px-4 text-center">
                        <input
                          type="number"
                          min="0"
                          disabled={isPaid}
                          value={p.perKillReward}
                          onChange={(e) => handleScoreChange(p.userId, 'perKillReward', parseInt(e.target.value) || 0)}
                          className="w-20 px-2 py-1 bg-[#090c13] border border-slate-700 rounded-lg text-center font-mono text-slate-300 text-xs disabled:opacity-50"
                        />
                      </td>

                      {/* Position Prize Input */}
                      <td className="py-2.5 px-4 text-center">
                        <input
                          type="number"
                          min="0"
                          disabled={isPaid}
                          value={p.positionPrize}
                          onChange={(e) => handleScoreChange(p.userId, 'positionPrize', parseInt(e.target.value) || 0)}
                          className="w-24 px-2 py-1 bg-[#090c13] border border-slate-700 rounded-lg text-center font-mono font-bold text-amber-300 text-xs disabled:opacity-50"
                        />
                      </td>

                      {/* Final Prize Total = (Kills * PerKill) + PositionPrize */}
                      <td className="py-3 px-4 text-right font-mono font-bold text-emerald-400 text-sm tabular-nums">
                        ₹{p.finalPrize}
                      </td>

                      {/* Status */}
                      <td className="py-3 px-4 text-center">
                        {isPaid ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                            <span>PAID</span>
                          </span>
                        ) : p.finalPrize > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            <span>UNPAID</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-slate-500 font-medium">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Review Results Confirmation Modal */}
      {isReviewModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/20">
                  <Award className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Review Results & Distribute Payouts</h3>
                  <p className="text-xs text-slate-400">{formatDisplayName(currentTournament?.tournamentName)}</p>
                </div>
              </div>
              <button 
                onClick={() => setIsReviewModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between text-slate-300">
                <span>Eligible Winners Awaiting Payout:</span>
                <span className="font-bold text-white font-mono">{unpaidWinners.length} players</span>
              </div>
              <div className="flex items-center justify-between text-slate-300">
                <span>Total Prize Pool to Credit:</span>
                <span className="font-bold text-emerald-400 font-mono text-base">₹{totalUnpaidAmount}</span>
              </div>
              <div className="flex items-center justify-between text-slate-400 text-[11px] pt-1 border-t border-slate-800/80">
                <span>Credit Destination:</span>
                <span className="font-mono text-slate-300">User Wallet → Winning Balance (Instant Withdrawable)</span>
              </div>
            </div>

            {/* Recipients Summary List */}
            <div className="max-h-56 overflow-y-auto space-y-1.5 border border-slate-800 rounded-xl p-2 bg-[#090c13]/50">
              {unpaidWinners.map((w) => (
                <div key={w.userId} className="flex items-center justify-between p-2 rounded-lg bg-[#0f131c] text-xs">
                  <div>
                    <div className="font-bold text-white">{w.freeFireName}</div>
                    <div className="text-[10px] text-slate-400">
                      Rank #{w.rank || 1} · {w.kills} Kills · FF UID: {w.freeFireUid}
                    </div>
                  </div>
                  <div className="font-mono font-bold text-emerald-400">
                    +₹{w.finalPrize}
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3 bg-amber-950/20 border border-amber-500/30 rounded-xl text-xs text-amber-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>
                Atomic payout execution will credit each recipient's winning balance, generate permanent ledger transactions, update season leaderboards, and mark tournament as Completed.
              </span>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsReviewModalOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDistributing}
                onClick={handleConfirmBulkPayout}
                className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_20px_rgba(16,185,129,0.3)] flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                {isDistributing ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin text-black" />
                    <span>Processing Atomic Transfers...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4 text-black stroke-[3]" />
                    <span>Confirm & Credit ₹{totalUnpaidAmount}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
