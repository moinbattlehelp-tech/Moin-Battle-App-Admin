import React, { useState, useMemo, useEffect } from 'react';
import { 
  KeyRound, 
  Search, 
  Lock, 
  Eye, 
  EyeOff, 
  CheckCircle2, 
  Send, 
  Save, 
  Clock, 
  MapPin, 
  Users, 
  AlertCircle,
  Radio,
  Flame,
  ShieldCheck,
  RefreshCw,
  Copy,
  Check,
  Zap,
  Sparkles,
  Swords,
  Trophy,
  Gift
} from 'lucide-react';
import { Tournament, TournamentRoom } from '../../types';
import { getTournamentRoom, saveTournamentRoom, updateTournament } from '../../services/adminService';
import { MatchCountdown } from '../tournaments/MatchCountdown';
import { formatISTDateTime, getSecondsUntilMatch } from '../../utils/dateUtils';
import { useAdminAuth } from '../../context/AdminAuthContext';
import {
  TournamentModeTab,
  RoomModeTab,
  TournamentFormatPerm,
  FORMAT_PERM_META,
  getTournamentModeTab,
  getTournamentFormatKey,
  formatDisplayName,
  getAllowedRoomModes,
  getAllowedRoomFormats,
  ALL_TOURNAMENT_MODES,
  isFreeMatchTournament,
  isSundaySpecialTournament,
  canGoLiveWithoutRoom,
  canStaffAccessRoomTournament,
  isRoomFormatScopedStaff,
  getAllowedRoomFormatLabelsSummary
} from '../../utils/tournamentUtils';

interface RoomCredentialsManagerProps {
  tournaments: Tournament[];
  onRefreshTournaments: () => void;
  initialModeTab?: RoomModeTab;
  onModeTabChange?: (mode: RoomModeTab) => void;
}

type TabType = 'starting_soon' | 'all_pending' | 'released_history';

export const RoomCredentialsManager: React.FC<RoomCredentialsManagerProps> = ({
  tournaments,
  onRefreshTournaments,
  initialModeTab = 'BR',
  onModeTabChange
}) => {
  const { adminProfile, isSuperAdmin } = useAdminAuth();
  const staffPermissions = adminProfile?.permissions || [];
  const allowedModes = useMemo(
    () => getAllowedRoomModes(isSuperAdmin, staffPermissions),
    [isSuperAdmin, staffPermissions]
  );
  const allowedFormats = useMemo(
    () => getAllowedRoomFormats(isSuperAdmin, staffPermissions),
    [isSuperAdmin, staffPermissions]
  );
  const isFormatScoped = useMemo(
    () => isRoomFormatScopedStaff(isSuperAdmin, staffPermissions),
    [isSuperAdmin, staffPermissions]
  );
  const assignedFormatSummary = useMemo(
    () => getAllowedRoomFormatLabelsSummary(isSuperAdmin, staffPermissions),
    [isSuperAdmin, staffPermissions]
  );

  const isModeAllowed = (mode: RoomModeTab): boolean =>
    mode === 'Free Match' || mode === 'Sunday Special'
      ? allowedModes.length > 0
      : allowedModes.includes(mode);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeModeTab, setActiveModeTab] = useState<RoomModeTab>(() =>
    isModeAllowed(initialModeTab) ? initialModeTab : (allowedModes[0] || 'BR')
  );
  const [activeFormatFilter, setActiveFormatFilter] = useState<'all' | TournamentFormatPerm>('all');
  const [activeTab, setActiveTab] = useState<TabType>('starting_soon');

  // Formats available under the currently selected mode tab
  const availableFormatsForActiveMode = useMemo(() => {
    if (activeModeTab === 'Free Match' || activeModeTab === 'Sunday Special') {
      return allowedFormats;
    }
    return allowedFormats.filter((fmt) => FORMAT_PERM_META[fmt].mode === activeModeTab);
  }, [activeModeTab, allowedFormats]);

  useEffect(() => {
    if (isModeAllowed(initialModeTab)) {
      setActiveModeTab(initialModeTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialModeTab, allowedModes]);

  useEffect(() => {
    if (!isModeAllowed(activeModeTab)) {
      const fallback = allowedModes[0] || 'BR';
      setActiveModeTab(fallback);
      if (onModeTabChange) onModeTabChange(fallback);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allowedModes, activeModeTab]);

  // Keep activeFormatFilter synced when switching modes or when staff is locked to a single format
  useEffect(() => {
    if (availableFormatsForActiveMode.length === 1) {
      setActiveFormatFilter(availableFormatsForActiveMode[0]);
    } else if (
      activeFormatFilter !== 'all' &&
      !availableFormatsForActiveMode.includes(activeFormatFilter)
    ) {
      setActiveFormatFilter('all');
    }
  }, [availableFormatsForActiveMode, activeFormatFilter]);

  const handleSelectModeTab = (mode: RoomModeTab) => {
    setActiveModeTab(mode);
    setActiveFormatFilter('all');
    if (onModeTabChange) onModeTabChange(mode);
  };

  // Real-time ticker: tick every second for 15-minute countdown calculation
  const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Room state cache per tournament ID
  const [roomData, setRoomData] = useState<Record<string, { roomId: string; roomPassword: string; isReleased: boolean; releasedAt?: string }>>({});
  const [showPasswordMap, setShowPasswordMap] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savingTournId, setSavingTournId] = useState<string | null>(null);
  const [releasingTournId, setReleasingTournId] = useState<string | null>(null);
  const [actionSuccessMsg, setActionSuccessMsg] = useState<{ id: string; text: string } | null>(null);
  const [actionErrorMsg, setActionErrorMsg] = useState<string | null>(null);

  // Filter STRICTLY to Upcoming/Active tournaments (excluding Completed and Cancelled) within allowed room formats/modes
  const activeTournaments = useMemo(() => {
    return tournaments.filter((t) => {
      const st = (t.tournamentStatus || '').toLowerCase();
      if (st === 'completed' || st === 'cancelled') return false;
      return canStaffAccessRoomTournament(t, isSuperAdmin, staffPermissions);
    });
  }, [tournaments, isSuperAdmin, staffPermissions]);

  // Scope active tournaments by selected Mode Tab (BR / CS / Lone Wolf / Free Match / Sunday Special)
  const modeBaseTournaments = useMemo(() => {
    if (activeModeTab === 'Free Match') {
      return activeTournaments.filter((t) => isFreeMatchTournament(t));
    }
    if (activeModeTab === 'Sunday Special') {
      return activeTournaments.filter((t) => isSundaySpecialTournament(t));
    }
    return activeTournaments.filter((t) => getTournamentModeTab(t) === activeModeTab);
  }, [activeTournaments, activeModeTab]);

  // Further scope by selected Format Sub-Tab (BR Solo / BR Duo / BR Squad / CS 1vs1 / CS 2vs2 / CS 4vs4 / LW 1vs1 / LW 2vs2)
  const modeTournaments = useMemo(() => {
    if (activeFormatFilter === 'all') return modeBaseTournaments;
    return modeBaseTournaments.filter((t) => getTournamentFormatKey(t) === activeFormatFilter);
  }, [modeBaseTournaments, activeFormatFilter]);

  // Load rooms for visible tournaments
  useEffect(() => {
    let isMounted = true;
    async function loadRooms() {
      const map: Record<string, { roomId: string; roomPassword: string; isReleased: boolean; releasedAt?: string }> = {};
      await Promise.all(
        activeTournaments.map(async (t) => {
          const rawT = t as any;
          const hasCreds = Boolean((rawT.roomId || rawT.room_id) && (rawT.roomPassword || rawT.room_password));
          const fallbackEntry = {
            roomId: rawT.roomId || rawT.room_id || '',
            roomPassword: rawT.roomPassword || rawT.room_password || '',
            isReleased: Boolean(rawT.isRoomReleased || rawT.roomReleased || (hasCreds && t.tournamentStatus === 'Live')),
            releasedAt: rawT.roomReleaseTime || ''
          };
          try {
            const room = await getTournamentRoom(t.id);
            if (room) {
              map[t.id] = {
                roomId: room.roomId || fallbackEntry.roomId,
                roomPassword: room.roomPassword || fallbackEntry.roomPassword,
                isReleased: Boolean(room.isReleased || fallbackEntry.isReleased),
                releasedAt: room.releaseDateTime || (room as any).releasedAt || fallbackEntry.releasedAt
              };
            } else {
              map[t.id] = fallbackEntry;
            }
          } catch (e) {
            console.warn(`Failed to load room for ${t.id}:`, e);
            map[t.id] = fallbackEntry;
          }
        })
      );
      if (isMounted) {
        setRoomData(map);
      }
    }
    loadRooms();
    return () => { isMounted = false; };
  }, [activeTournaments]);

  // Helper: check if Room ID & Password have already been given/released (or Free/Sunday set LIVE without room)
  const isCredentialsGiven = (t: Tournament): boolean => {
    const r = roomData[t.id];
    if (r && r.isReleased && r.roomId && r.roomPassword) return true;
    const rawT = t as any;
    const docReleased = Boolean(rawT.isRoomReleased || rawT.roomReleased);
    const docHasCreds = Boolean((rawT.roomId || rawT.room_id) && (rawT.roomPassword || rawT.room_password));
    const isLive = t.tournamentStatus === 'Live';
    if (isLive && canGoLiveWithoutRoom(t)) return true;
    return (docReleased && docHasCreds) || (docHasCreds && isLive);
  };

  // Mode-wise pending counts for BR, CS, Lone Wolf, Free Match, and Sunday Special tabs
  const modeCounts = useMemo(() => {
    const counts: Record<RoomModeTab, { total: number; pending: number }> = {
      BR: { total: 0, pending: 0 },
      CS: { total: 0, pending: 0 },
      'Lone Wolf': { total: 0, pending: 0 },
      'Free Match': { total: 0, pending: 0 },
      'Sunday Special': { total: 0, pending: 0 }
    };
    activeTournaments.forEach((t) => {
      const m = getTournamentModeTab(t);
      const pending = !isCredentialsGiven(t);
      counts[m].total++;
      if (pending) {
        counts[m].pending++;
      }
      if (isFreeMatchTournament(t)) {
        counts['Free Match'].total++;
        if (pending) {
          counts['Free Match'].pending++;
        }
      }
      if (isSundaySpecialTournament(t)) {
        counts['Sunday Special'].total++;
        if (pending) {
          counts['Sunday Special'].pending++;
        }
      }
    });
    return counts;
  }, [activeTournaments, roomData]);

  // Format-wise counts inside the active Mode Tab (e.g. BR Solo / BR Duo / BR Squad)
  const formatCountsForMode = useMemo(() => {
    const counts: Record<string, { total: number; pending: number }> = {
      all: { total: 0, pending: 0 }
    };
    availableFormatsForActiveMode.forEach((fmt) => {
      counts[fmt] = { total: 0, pending: 0 };
    });
    modeBaseTournaments.forEach((t) => {
      const fmtKey = getTournamentFormatKey(t);
      const pending = !isCredentialsGiven(t);
      counts.all.total++;
      if (pending) counts.all.pending++;
      if (counts[fmtKey]) {
        counts[fmtKey].total++;
        if (pending) counts[fmtKey].pending++;
      }
    });
    return counts;
  }, [modeBaseTournaments, availableFormatsForActiveMode, roomData]);

  // 1. Matches starting in <= 15 minutes (900 seconds) whose ID & Pass are PENDING (NOT GIVEN YET)
  const startingSoonPendingTournaments = useMemo(() => {
    return modeTournaments.filter((t) => {
      if (isCredentialsGiven(t)) return false; // Hide if ID/pass already given
      const sec = getSecondsUntilMatch(t.matchDate, t.matchTime);
      return sec <= 900 && sec > -3600; // In 15 min window or just started without room creds
    });
  }, [modeTournaments, roomData, nowTick]);

  // 2. All upcoming matches whose ID & Pass are PENDING (NOT GIVEN YET)
  const allPendingTournaments = useMemo(() => {
    return modeTournaments.filter((t) => {
      return !isCredentialsGiven(t); // Hide if ID/pass already given
    });
  }, [modeTournaments, roomData]);

  // 3. Matches where ID & Pass have ALREADY BEEN RELEASED (History)
  const releasedHistoryTournaments = useMemo(() => {
    return modeTournaments.filter((t) => {
      return isCredentialsGiven(t);
    });
  }, [modeTournaments, roomData]);

  // Filter based on active tab and search query
  const filteredTournaments = useMemo(() => {
    let baseList: Tournament[] = [];
    if (activeTab === 'starting_soon') {
      baseList = startingSoonPendingTournaments;
    } else if (activeTab === 'all_pending') {
      baseList = allPendingTournaments;
    } else {
      baseList = releasedHistoryTournaments;
    }

    const q = searchQuery.toLowerCase().trim();
    if (!q) return baseList;

    return baseList.filter((t) => {
      return (
        t.tournamentName.toLowerCase().includes(q) ||
        t.mapName.toLowerCase().includes(q) ||
        (t.format || '').toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q)
      );
    });
  }, [activeTab, startingSoonPendingTournaments, allPendingTournaments, releasedHistoryTournaments, searchQuery]);

  const handleInputChange = (tournId: string, field: 'roomId' | 'roomPassword', val: string) => {
    setRoomData((prev) => ({
      ...prev,
      [tournId]: {
        ...(prev[tournId] || { roomId: '', roomPassword: '', isReleased: false }),
        [field]: val
      }
    }));
  };

  const handleToggleShowPassword = (tournId: string) => {
    setShowPasswordMap((prev) => ({
      ...prev,
      [tournId]: !prev[tournId]
    }));
  };

  const handleCopy = (text: string, key: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Save Credentials as Draft (without releasing to players)
  const handleSaveDraft = async (t: Tournament) => {
    setActionErrorMsg(null);
    if (!canStaffAccessRoomTournament(t, isSuperAdmin, staffPermissions)) {
      setActionErrorMsg(`Permission restricted: Your account can only manage Room ID & Password for ${assignedFormatSummary}.`);
      return;
    }
    const creds = roomData[t.id] || { roomId: '', roomPassword: '', isReleased: false };
    if (!creds.roomId.trim()) {
      setActionErrorMsg('Please enter a valid Custom Room ID.');
      return;
    }
    if (!creds.roomPassword.trim()) {
      setActionErrorMsg('Please enter a Room Password.');
      return;
    }

    setSavingTournId(t.id);
    try {
      const roomPayload: TournamentRoom = {
        tournamentId: t.id,
        roomId: creds.roomId.trim(),
        roomPassword: creds.roomPassword.trim(),
        releaseDateTime: creds.releasedAt || '',
        matchStartTime: `${t.matchDate} ${t.matchTime}`,
        isReleased: false,
        updatedBy: adminProfile?.email || 'admin',
        updatedAt: new Date().toISOString()
      };

      await saveTournamentRoom(roomPayload);

      setActionSuccessMsg({ id: t.id, text: 'Credentials saved as hidden draft (not yet visible to players).' });
      setTimeout(() => setActionSuccessMsg(null), 3000);
      onRefreshTournaments();
    } catch (e) {
      setActionErrorMsg(`Failed to save draft: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSavingTournId(null);
    }
  };

  // RELEASE TO PLAYERS: saves credentials, sets status to LIVE, and REMOVES from pending list
  // Only Free Match or Sunday Special can go LIVE without Room ID & Password.
  const handleReleaseToPlayers = async (t: Tournament, allowWithoutRoom = false) => {
    setActionErrorMsg(null);
    if (!canStaffAccessRoomTournament(t, isSuperAdmin, staffPermissions)) {
      setActionErrorMsg(`Permission restricted: Your account can only release Room ID & Password for ${assignedFormatSummary}.`);
      return;
    }
    const creds = roomData[t.id] || { roomId: '', roomPassword: '', isReleased: false };
    const trimmedRoomId = creds.roomId.trim();
    const trimmedRoomPass = creds.roomPassword.trim();
    const canBypassRoom = canGoLiveWithoutRoom(t);
    const goLiveWithoutCreds = canBypassRoom && (allowWithoutRoom || (!trimmedRoomId && !trimmedRoomPass));

    if (!goLiveWithoutCreds) {
      if (!trimmedRoomId || !trimmedRoomPass) {
        setActionErrorMsg(
          canBypassRoom
            ? 'Enter both Room ID and Room Password, or click "Go LIVE (No Room)" to start without room credentials.'
            : 'Please enter both Room ID and Room Password before releasing to players. (Only Free Match or Sunday Special can go LIVE without Room ID & Password.)'
        );
        return;
      }
    }

    setReleasingTournId(t.id);
    try {
      const nowIso = new Date().toISOString();
      if (!goLiveWithoutCreds) {
        const roomPayload: TournamentRoom = {
          tournamentId: t.id,
          roomId: trimmedRoomId,
          roomPassword: trimmedRoomPass,
          releaseDateTime: nowIso,
          matchStartTime: `${t.matchDate} ${t.matchTime}`,
          isReleased: true,
          updatedBy: adminProfile?.email || 'admin',
          updatedAt: nowIso
        };

        // 1. Save room with isReleased = true in tournamentRooms collection
        await saveTournamentRoom(roomPayload);

        // 2. Update tournament doc directly with credentials and transition status to LIVE
        await updateTournament(
          t.id,
          {
            tournamentStatus: 'Live',
            status: 'live',
            matchStatus: 'Live',
            roomId: trimmedRoomId,
            roomPassword: trimmedRoomPass,
            isRoomReleased: true
          },
          `Room credentials released to players by ${adminProfile?.email || 'admin'}. Match status automatically set to LIVE.`
        );

        // 3. Mark released in local state cache so it instantly disappears from pending list
        setRoomData((prev) => ({
          ...prev,
          [t.id]: {
            ...creds,
            roomId: trimmedRoomId,
            roomPassword: trimmedRoomPass,
            isReleased: true,
            releasedAt: nowIso
          }
        }));

        setActionSuccessMsg({ id: t.id, text: 'Room ID & Password released to players! Match is now LIVE.' });
      } else {
        await updateTournament(
          t.id,
          {
            tournamentStatus: 'Live',
            status: 'live',
            matchStatus: 'Live'
          },
          `${isSundaySpecialTournament(t) ? 'Sunday Special' : 'Free Match'} set LIVE without Room ID & Password by ${adminProfile?.email || 'admin'}.`
        );

        setRoomData((prev) => ({
          ...prev,
          [t.id]: {
            ...creds,
            isReleased: true,
            releasedAt: nowIso
          }
        }));

        setActionSuccessMsg({ id: t.id, text: 'Match is now LIVE (without Room ID & Password)!' });
      }

      setTimeout(() => setActionSuccessMsg(null), 4000);
      onRefreshTournaments();
    } catch (e) {
      setActionErrorMsg(`Release error: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setReleasingTournId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Mode Tabs (BR / CS / Lone Wolf / Free Match / Sunday Special) */}
      <div
        className={`grid gap-2.5 p-1.5 rounded-2xl bg-[#0f131c] border border-slate-800 shadow-md ${
          allowedModes.length === 1
            ? 'grid-cols-1 sm:grid-cols-3'
            : allowedModes.length === 2
            ? 'grid-cols-2 lg:grid-cols-4'
            : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
        }`}
      >
        {ALL_TOURNAMENT_MODES.filter((mode) => allowedModes.includes(mode)).map((mode) => {
          const isSelected = activeModeTab === mode;
          const counts = modeCounts[mode];
          const IconComp = mode === 'BR' ? Trophy : mode === 'CS' ? Swords : Flame;

          return (
            <button
              key={mode}
              type="button"
              onClick={() => handleSelectModeTab(mode)}
              className={`px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between gap-2 ${
                isSelected
                  ? mode === 'BR'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 shadow-[0_0_15px_rgba(16,185,129,0.18)]'
                    : mode === 'CS'
                    ? 'bg-purple-500/20 text-purple-300 border border-purple-500/50 shadow-[0_0_15px_rgba(168,85,247,0.18)]'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/50 shadow-[0_0_15px_rgba(245,158,11,0.18)]'
                  : 'bg-[#090c13]/80 text-slate-400 hover:text-white border border-slate-800/80 hover:border-slate-700'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <IconComp className="w-4 h-4 shrink-0" />
                <span className="truncate">{mode} Rooms</span>
              </span>
              <span className="flex items-center gap-1 font-mono text-[11px] shrink-0">
                {counts.pending > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                    {counts.pending}P
                  </span>
                )}
                <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
                  {counts.total}
                </span>
              </span>
            </button>
          );
        })}

        {/* Free Match Room Tab */}
        <button
          type="button"
          onClick={() => handleSelectModeTab('Free Match')}
          className={`px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between gap-2 ${
            activeModeTab === 'Free Match'
              ? 'bg-teal-500/20 text-teal-300 border border-teal-500/50 shadow-[0_0_15px_rgba(20,184,166,0.2)]'
              : 'bg-[#090c13]/80 text-slate-400 hover:text-white border border-slate-800/80 hover:border-slate-700'
          }`}
        >
          <span className="flex items-center gap-2 truncate">
            <Gift className="w-4 h-4 shrink-0 text-teal-400" />
            <span className="truncate">Free Match</span>
          </span>
          <span className="flex items-center gap-1 font-mono text-[11px] shrink-0">
            {modeCounts['Free Match'].pending > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                {modeCounts['Free Match'].pending}P
              </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
              {modeCounts['Free Match'].total}
            </span>
          </span>
        </button>

        {/* Sunday Special Room Tab */}
        <button
          type="button"
          onClick={() => handleSelectModeTab('Sunday Special')}
          className={`px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between gap-2 ${
            activeModeTab === 'Sunday Special'
              ? 'bg-orange-500/20 text-orange-300 border border-orange-500/50 shadow-[0_0_15px_rgba(249,115,22,0.22)]'
              : 'bg-[#090c13]/80 text-slate-400 hover:text-white border border-slate-800/80 hover:border-slate-700'
          }`}
        >
          <span className="flex items-center gap-2 truncate">
            <Sparkles className="w-4 h-4 shrink-0 text-orange-400" />
            <span className="truncate">Sunday Special</span>
          </span>
          <span className="flex items-center gap-1 font-mono text-[11px] shrink-0">
            {modeCounts['Sunday Special'].pending > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                {modeCounts['Sunday Special'].pending}P
              </span>
            )}
            <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
              {modeCounts['Sunday Special'].total}
            </span>
          </span>
        </button>
      </div>

      {/* Format-Specific Room Sub-Tabs (BR Solo / BR Duo / BR Squad / CS 1vs1 / CS 2vs2 / CS 4vs4 / LW 1vs1 / LW 2vs2) */}
      {availableFormatsForActiveMode.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 p-2 rounded-xl bg-[#0f131c] border border-slate-800/90">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 px-2">
            Format Filter:
          </span>

          {availableFormatsForActiveMode.length > 1 && (
            <button
              type="button"
              onClick={() => setActiveFormatFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 border ${
                activeFormatFilter === 'all'
                  ? 'bg-purple-500/20 text-purple-300 border-purple-500/40'
                  : 'bg-[#090c13] text-slate-400 hover:text-white border-slate-800 hover:border-slate-700'
              }`}
            >
              <span>All {activeModeTab}</span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
                {formatCountsForMode.all?.total ?? 0}
              </span>
            </button>
          )}

          {availableFormatsForActiveMode.map((fmtKey) => {
            const meta = FORMAT_PERM_META[fmtKey];
            const stats = formatCountsForMode[fmtKey] || { total: 0, pending: 0 };
            const isSelected = activeFormatFilter === fmtKey;

            return (
              <button
                key={fmtKey}
                type="button"
                onClick={() => setActiveFormatFilter(fmtKey)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 border ${
                  isSelected
                    ? meta.mode === 'BR'
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40 shadow-[0_0_10px_rgba(16,185,129,0.15)]'
                      : meta.mode === 'CS'
                      ? 'bg-purple-500/20 text-purple-300 border-purple-500/40 shadow-[0_0_10px_rgba(168,85,247,0.15)]'
                      : 'bg-amber-500/20 text-amber-300 border-amber-500/40 shadow-[0_0_10px_rgba(245,158,11,0.15)]'
                    : 'bg-[#090c13] text-slate-400 hover:text-white border-slate-800 hover:border-slate-700'
                }`}
              >
                <span>{meta.label}</span>
                {stats.pending > 0 && (
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                    {stats.pending}P
                  </span>
                )}
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
                  {stats.total}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Top Header & Compact Tabs */}
      <div className="p-4 rounded-xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-md">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20">
            <KeyRound className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white flex flex-wrap items-center gap-2">
              <span>
                {activeFormatFilter !== 'all'
                  ? `${FORMAT_PERM_META[activeFormatFilter].label} Room ID & Password Release`
                  : `${activeModeTab} Room ID & Password Release`}
              </span>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-purple-500/20 text-purple-300 border border-purple-500/30">
                {activeFormatFilter !== 'all' ? FORMAT_PERM_META[activeFormatFilter].label : activeModeTab} QUEUE
              </span>
              {isFormatScoped && (
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  Assigned: {assignedFormatSummary}
                </span>
              )}
            </h2>
            <p className="text-[11px] text-slate-400">
              Manage Room ID & Password for{' '}
              {activeFormatFilter !== 'all' ? FORMAT_PERM_META[activeFormatFilter].label : activeModeTab} matches. Once released, matches go LIVE automatically.
            </p>
          </div>
        </div>

        {/* Compact Tab Selector */}
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#090c13] rounded-xl border border-slate-800 shrink-0 text-xs">
          <button
            onClick={() => setActiveTab('starting_soon')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'starting_soon'
                ? 'bg-red-600 text-white shadow-md shadow-red-900/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>≤ 15 Mins Pending ({startingSoonPendingTournaments.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('all_pending')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'all_pending'
                ? 'bg-purple-600 text-white font-bold shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            <span>All Pending ({allPendingTournaments.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('released_history')}
            className={`px-3 py-1.5 rounded-lg font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'released_history'
                ? 'bg-emerald-600 text-white font-bold shadow'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Already Released ({releasedHistoryTournaments.length})</span>
          </button>
        </div>
      </div>

      {/* Global Action Banners */}
      {actionErrorMsg && (
        <div className="p-3 bg-red-950/40 border border-red-500/40 rounded-xl text-xs text-red-300 flex items-center justify-between gap-2 animate-fadeIn">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{actionErrorMsg}</span>
          </div>
          <button type="button" onClick={() => setActionErrorMsg(null)} className="text-red-300 hover:text-white font-bold px-2">
            ✕
          </button>
        </div>
      )}

      {actionSuccessMsg && (
        <div className="p-3 bg-emerald-950/40 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 flex items-center gap-2 animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{actionSuccessMsg.text}</span>
        </div>
      )}

      {/* Compact Search Bar */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3 my-auto pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={`Filter ${activeModeTab} matches by name, map, format, or ID...`}
          className="w-full pl-9 pr-4 py-2 bg-[#0f131c] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500 transition-colors"
        />
      </div>

      {/* COMPACT TAB LIST VIEW */}
      <div className="space-y-2.5">
        {filteredTournaments.length === 0 ? (
          <div className="py-10 px-6 text-center text-xs text-slate-400 bg-[#0f131c] rounded-xl border border-slate-800 space-y-2">
            <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" />
            <div className="font-bold text-white text-sm">
              {activeTab === 'starting_soon'
                ? `All clear! No ${activeModeTab} matches in the ≤ 15-minute start window need Room ID & Password.`
                : activeTab === 'all_pending'
                ? `No pending ${activeModeTab} matches awaiting Room ID & Password.`
                : `No released ${activeModeTab} rooms found matching your search.`}
            </div>
            <p className="text-slate-500 max-w-md mx-auto text-[11px]">
              {activeTab === 'starting_soon'
                ? `${activeModeTab} matches scheduled within the next 15 minutes will automatically appear here until credentials are released.`
                : `When a new ${activeModeTab} match is created, it will queue here until you release the room credentials.`}
            </p>
            {activeTab === 'starting_soon' && allPendingTournaments.length > 0 && (
              <button
                type="button"
                onClick={() => setActiveTab('all_pending')}
                className="mt-2 px-3.5 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
              >
                View All Pending Matches ({allPendingTournaments.length})
              </button>
            )}
          </div>
        ) : (
          filteredTournaments.map((t, idx) => {
            const currentRoom = roomData[t.id] || { roomId: '', roomPassword: '', isReleased: false };
            const isReleased = isCredentialsGiven(t);
            const showPassword = showPasswordMap[t.id] || false;
            const isSaving = savingTournId === t.id;
            const isReleasing = releasingTournId === t.id;
            const secUntil = getSecondsUntilMatch(t.matchDate, t.matchTime);
            const isUrgent = secUntil <= 900 && secUntil > -3600;

            return (
              <div
                key={t.id}
                className={`p-3 sm:p-3.5 rounded-xl bg-[#0f131c] border transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-md ${
                  isReleased 
                    ? 'border-emerald-500/30 bg-[#0c1615]/50'
                    : isUrgent
                    ? 'border-red-500/40 bg-red-950/10 hover:border-red-500/60'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                {/* Left Info Column (Compact) */}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 mb-1">
                    <span className="font-mono text-[10px] font-bold text-slate-500 px-1.5 py-0.5 rounded bg-slate-800/60">
                      #{idx + 1}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold font-mono uppercase bg-purple-500/10 text-purple-300 border border-purple-500/20">
                      {formatDisplayName(t.format || t.tournamentType)} · {t.mapName}
                    </span>
                    <span className="text-emerald-400 font-mono font-bold text-[11px] px-1.5 py-0.5 bg-emerald-500/10 rounded border border-emerald-500/20">
                      Pool: ₹{t.prizePool}
                    </span>
                    {isFreeMatchTournament(t) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-teal-500/20 text-teal-300 border border-teal-500/35 uppercase">
                        <Gift className="w-3 h-3" />
                        <span>FREE MATCH</span>
                      </span>
                    )}
                    {isSundaySpecialTournament(t) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-orange-500/20 text-orange-300 border border-orange-500/35 uppercase">
                        <Sparkles className="w-3 h-3" />
                        <span>SUNDAY SPECIAL</span>
                      </span>
                    )}
                    {isReleased ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 uppercase">
                        <Radio className="w-3 h-3 animate-pulse" />
                        <span>LIVE / RELEASED</span>
                      </span>
                    ) : isUrgent ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-400 border border-red-500/30 uppercase animate-pulse">
                        <Flame className="w-3 h-3" />
                        <span>URGENT: STARTING SOON</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 uppercase">
                        <Lock className="w-3 h-3" />
                        <span>PENDING RELEASE</span>
                      </span>
                    )}
                  </div>

                  <h3 className="text-xs sm:text-sm font-bold text-white tracking-wide truncate" title={t.tournamentName}>
                    {t.tournamentName}
                  </h3>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400 mt-1 font-mono">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-500" />
                      <span>{t.matchDate} at {t.matchTime} IST</span>
                    </span>
                    <span>·</span>
                    <span className="flex items-center gap-1">
                      <Users className="w-3 h-3 text-slate-500" />
                      <span className="text-slate-300">{t.registeredCount} / {t.totalSlots} Players</span>
                    </span>
                    <span>·</span>
                    <MatchCountdown matchDate={t.matchDate} matchTime={t.matchTime} status={t.tournamentStatus} />
                  </div>
                  {!isReleased && (
                    <div className="text-[10px] text-amber-300/90 mt-1 font-mono">
                      Room ID & Password will be published 15 minutes before match start ({t.matchDate} {t.matchTime} IST).
                    </div>
                  )}
                </div>

                {/* Right Action / Input Controls (Compact & Inline) */}
                <div className="flex flex-wrap items-center gap-2 lg:shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-slate-800/80">
                  {/* Room ID Input */}
                  <div className="w-32 sm:w-36">
                    <input
                      type="text"
                      value={currentRoom.roomId}
                      onChange={(e) => handleInputChange(t.id, 'roomId', e.target.value)}
                      placeholder="Room ID"
                      disabled={isReleasing || isSaving}
                      className="w-full px-2.5 py-1.5 bg-[#090c13] border border-slate-700 rounded-lg text-xs font-mono font-bold text-white placeholder-slate-600 focus:outline-none focus:border-purple-500 transition-colors"
                    />
                  </div>

                  {/* Room Password Input with Eye */}
                  <div className="relative w-28 sm:w-32">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={currentRoom.roomPassword}
                      onChange={(e) => handleInputChange(t.id, 'roomPassword', e.target.value)}
                      placeholder="Pass"
                      disabled={isReleasing || isSaving}
                      className="w-full pl-2.5 pr-7 py-1.5 bg-[#090c13] border border-slate-700 rounded-lg text-xs font-mono font-bold text-white placeholder-slate-600 focus:outline-none focus:border-purple-500 transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => handleToggleShowPassword(t.id)}
                      className="absolute inset-y-0 right-1.5 flex items-center text-slate-400 hover:text-white cursor-pointer"
                      title={showPassword ? 'Hide Password' : 'Show Password'}
                    >
                      {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex items-center gap-1.5">
                    {/* Copy Buttons for released history */}
                    {isReleased && currentRoom.roomId && (
                      <button
                        type="button"
                        onClick={() => handleCopy(`${currentRoom.roomId} / ${currentRoom.roomPassword}`, t.id)}
                        className="px-2 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                        title="Copy Room ID & Password"
                      >
                        {copiedKey === t.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span className="hidden sm:inline">{copiedKey === t.id ? 'Copied' : 'Copy'}</span>
                      </button>
                    )}

                    {/* Save Draft */}
                    {!isReleased && (
                      <button
                        type="button"
                        onClick={() => handleSaveDraft(t)}
                        disabled={isSaving || isReleasing}
                        className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                        title="Save credentials as draft"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{isSaving ? '...' : 'Draft'}</span>
                      </button>
                    )}

                    {/* Go LIVE Without Room ID/Pass (ONLY Free Match or Sunday Special) */}
                    {!isReleased && canGoLiveWithoutRoom(t) && (
                      <button
                        type="button"
                        onClick={() => handleReleaseToPlayers(t, true)}
                        disabled={isReleasing || isSaving}
                        className="px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-500 hover:to-orange-500 text-white shadow-sm"
                        title="Mark Free Match / Sunday Special LIVE without Room ID & Password"
                      >
                        <Flame className="w-3.5 h-3.5" />
                        <span>{isReleasing ? '...' : 'Go LIVE (No Room)'}</span>
                      </button>
                    )}

                    {/* Primary RELEASE Button: Immediately gives ID/pass, sets LIVE, and removes from pending list */}
                    <button
                      type="button"
                      onClick={() => handleReleaseToPlayers(t, false)}
                      disabled={isReleasing || isSaving}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-sm ${
                        isReleased
                          ? 'bg-emerald-600/80 hover:bg-emerald-500 text-black'
                          : 'bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-600 hover:from-purple-500 hover:to-indigo-500 text-white shadow-purple-900/30'
                      }`}
                      title={isReleased ? 'Re-release or update credentials' : 'Release Room ID and Password to players and mark match as LIVE'}
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>{isReleasing ? 'Releasing...' : isReleased ? 'Re-Release' : 'Release to Players'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
