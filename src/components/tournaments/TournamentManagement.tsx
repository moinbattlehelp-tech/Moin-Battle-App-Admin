import React, { useState, useMemo, useEffect } from 'react';
import { 
  Trophy, 
  Plus, 
  Search, 
  Filter, 
  Edit, 
  Copy, 
  CheckCircle, 
  KeyRound, 
  Flame, 
  MapPin, 
  Calendar, 
  Clock, 
  Users, 
  DollarSign, 
  X,
  Crosshair,
  Award,
  AlertCircle,
  Eye,
  EyeOff,
  CheckCircle2,
  CalendarDays,
  ShieldCheck,
  Radio,
  Trash2,
  Loader2,
  AlertTriangle,
  UserPlus,
  Coins,
  CopyCheck,
  Crown,
  Zap,
  Check,
  Swords,
  BookOpen,
  Save,
  Bell,
  XCircle,
  Send,
  Gift,
  Sparkles
} from 'lucide-react';
import { Tournament, TournamentType, TournamentStatus, TournamentPlayerScore, JoinedParticipant, MatchFormat, UserProfile } from '../../types';
import { 
  createTournament, 
  updateTournament, 
  deleteTournament, 
  cancelTournament,
  sendMatchTargetedNotification,
  fetchTournamentPlayers, 
  fetchJoinedUsersForTournament,
  subscribeToJoinedUsersForTournament,
  addParticipantToTournament,
  removeParticipantFromTournament,
  distributeBulkTournamentPrizes,
  saveTournamentRoom,
  getTournamentRoom
} from '../../services/adminService';
import { MatchCountdown } from './MatchCountdown';
import { getTodayISTDateString, getNextSundayISTDateString, formatISTDate, formatISTDateTime } from '../../utils/dateUtils';
import {
  TournamentModeTab,
  TournamentSectionTab,
  CreateContextMode,
  getTournamentModeTab,
  isBooyahPrizeMatch,
  getWinnerTeamSize,
  calculateCsBooyahMetrics,
  getBooyahPayoutBreakdown,
  formatDisplayName,
  getAllowedTournamentModes,
  getAllowedTournamentFormats,
  canStaffAccessTournament,
  getDefaultFormatForMode,
  isFormatScopedStaff,
  getAllowedFormatLabelsSummary,
  ALL_TOURNAMENT_MODES,
  isFreeMatchTournament,
  isSundaySpecialTournament,
  canGoLiveWithoutRoom
} from '../../utils/tournamentUtils';
import { useAdminAuth } from '../../context/AdminAuthContext';

export interface FormatConfig {
  label: string;
  value: string;
  group: 'Battle Royale' | 'CS' | 'Lone Wolf';
  defaultSlots: number;
  isBooyahOnly: boolean;
  tournamentType: TournamentType;
}

export const MATCH_FORMAT_OPTIONS: FormatConfig[] = [
  // Battle Royale (All BR Full Map formats are strictly 48 slots)
  { label: 'BR Full Map Solo', value: 'BR Full Map Solo', group: 'Battle Royale', defaultSlots: 48, isBooyahOnly: false, tournamentType: 'Solo' },
  { label: 'BR Full Map Duos', value: 'BR Full Map Duos', group: 'Battle Royale', defaultSlots: 48, isBooyahOnly: false, tournamentType: 'Duo' },
  { label: 'BR Full Map Squads', value: 'BR Full Map Squads', group: 'Battle Royale', defaultSlots: 48, isBooyahOnly: false, tournamentType: 'Squad' },
  // CS (formerly Clash Squad)
  { label: 'CS 1vs1', value: 'CS 1vs1', group: 'CS', defaultSlots: 2, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  { label: 'CS 2vs2', value: 'CS 2vs2', group: 'CS', defaultSlots: 4, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  { label: 'CS 4vs4', value: 'CS 4vs4', group: 'CS', defaultSlots: 8, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  // Lone Wolf
  { label: 'Lone Wolf 1vs1', value: 'Lone Wolf 1vs1', group: 'Lone Wolf', defaultSlots: 2, isBooyahOnly: true, tournamentType: '1v1' },
  { label: 'Lone Wolf 2vs2', value: 'Lone Wolf 2vs2', group: 'Lone Wolf', defaultSlots: 4, isBooyahOnly: true, tournamentType: 'Duo' },
  // Backward-compat aliases
  { label: 'BR Full map solo', value: 'BR Full map solo', group: 'Battle Royale', defaultSlots: 48, isBooyahOnly: false, tournamentType: 'Solo' },
  { label: 'BR Full map duos', value: 'BR Full map duos', group: 'Battle Royale', defaultSlots: 48, isBooyahOnly: false, tournamentType: 'Duo' },
  { label: 'BR Full map squads', value: 'BR Full map squads', group: 'Battle Royale', defaultSlots: 48, isBooyahOnly: false, tournamentType: 'Squad' },
  { label: 'BR Full map 1vs squads', value: 'BR Full map 1vs squads', group: 'Battle Royale', defaultSlots: 48, isBooyahOnly: false, tournamentType: 'Squad' },
  { label: 'CS 1vs1 (Legacy)', value: 'Clash Squad 1vs1', group: 'CS', defaultSlots: 2, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  { label: 'CS 2vs2 (Legacy)', value: 'Clash Squad 2vs2', group: 'CS', defaultSlots: 4, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  { label: 'CS 4vs4 (Legacy)', value: 'Clash Squad 4vs4', group: 'CS', defaultSlots: 8, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  { label: 'CS 1vs1 (Legacy)', value: 'clash squad 1vs1', group: 'CS', defaultSlots: 2, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  { label: 'CS 2vs2 (Legacy)', value: 'clash squad 2vs2', group: 'CS', defaultSlots: 4, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  { label: 'CS 4vs4 (Legacy)', value: 'clash squad 4vs4', group: 'CS', defaultSlots: 8, isBooyahOnly: true, tournamentType: 'Clash Squad' },
  { label: 'Lone Wolf 1vs1', value: 'lone wolf 1vs1', group: 'Lone Wolf', defaultSlots: 2, isBooyahOnly: true, tournamentType: '1v1' },
  { label: 'Lone Wolf 2vs2', value: 'lone wolf 2vs2', group: 'Lone Wolf', defaultSlots: 4, isBooyahOnly: true, tournamentType: 'Duo' },
];

export type { TournamentSectionTab, CreateContextMode };

interface TournamentManagementProps {
  tournaments: Tournament[];
  users?: UserProfile[];
  onRefreshTournaments: () => void;
  onOpenRoomManager: (tournamentId: string, mode?: TournamentModeTab) => void;
  onOpenResults: (tournamentId: string) => void;
  isCreateModalOpen: boolean;
  setIsCreateModalOpen: (open: boolean) => void;
  activeModeTab?: TournamentSectionTab;
  onModeTabChange?: (mode: TournamentSectionTab) => void;
  createRequestMode?: { mode: CreateContextMode; timestamp: number } | null;
  focusTournamentId?: string | null;
  onClearFocusTournament?: () => void;
}

export const TournamentManagement: React.FC<TournamentManagementProps> = ({
  tournaments,
  users = [],
  onRefreshTournaments,
  onOpenRoomManager,
  onOpenResults,
  isCreateModalOpen,
  setIsCreateModalOpen,
  activeModeTab: externalModeTab,
  onModeTabChange,
  createRequestMode,
  focusTournamentId,
  onClearFocusTournament
}) => {
  const { isSuperAdmin, adminProfile } = useAdminAuth();
  const staffPermissions = adminProfile?.permissions || [];
  const allowedModes = useMemo(
    () => getAllowedTournamentModes(isSuperAdmin, staffPermissions),
    [isSuperAdmin, staffPermissions]
  );
  const allowedFormats = useMemo(
    () => getAllowedTournamentFormats(isSuperAdmin, staffPermissions),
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

  // Section Tab inside Tournament Management: Mode tabs + Free Match + Sunday Special
  const [activeSectionTab, setActiveSectionTab] = useState<TournamentSectionTab>(() => {
    if (externalModeTab === 'Free Match' || externalModeTab === 'Sunday Special') {
      return externalModeTab;
    }
    return externalModeTab && allowedModes.includes(externalModeTab) ? externalModeTab : (allowedModes[0] || 'BR');
  });
  const prevExternalModeRef = React.useRef<TournamentSectionTab | undefined>(externalModeTab);

  // Sync only when parent explicitly changes externalModeTab (e.g. sidebar mode click)
  useEffect(() => {
    if (externalModeTab && externalModeTab !== prevExternalModeRef.current) {
      prevExternalModeRef.current = externalModeTab;
      if (externalModeTab === 'Free Match' || externalModeTab === 'Sunday Special') {
        setActiveSectionTab(externalModeTab);
      } else {
        const safeMode = allowedModes.includes(externalModeTab) ? externalModeTab : (allowedModes[0] || 'BR');
        setActiveSectionTab(safeMode);
      }
      setTypeFilter('all');
    }
  }, [externalModeTab, allowedModes]);

  // Enforce RBAC for mode tabs
  useEffect(() => {
    if (
      (activeSectionTab === 'BR' || activeSectionTab === 'CS' || activeSectionTab === 'Lone Wolf') &&
      !allowedModes.includes(activeSectionTab)
    ) {
      const fallback = allowedModes[0] || 'BR';
      setActiveSectionTab(fallback);
      if (onModeTabChange) onModeTabChange(fallback);
    }
  }, [allowedModes, activeSectionTab, onModeTabChange]);

  const handleSelectSectionTab = (tab: TournamentSectionTab) => {
    setTypeFilter('all');
    if (tab === 'BR' || tab === 'CS' || tab === 'Lone Wolf') {
      const safeMode = allowedModes.includes(tab) ? tab : (allowedModes[0] || 'BR');
      setActiveSectionTab(safeMode);
      prevExternalModeRef.current = safeMode;
      if (onModeTabChange) onModeTabChange(safeMode);
    } else {
      setActiveSectionTab(tab);
      prevExternalModeRef.current = tab;
      if (onModeTabChange) onModeTabChange(tab);
    }
  };

  // Context locked into the Create/Edit Match modal
  const [createContextMode, setCreateContextMode] = useState<CreateContextMode>('BR');

  // Status Lifecycle Tabs inside each Match Tab: 'upcoming' | 'live' | 'completed' | 'cancelled' | 'today'
  const [activeTab, setActiveTab] = useState<'upcoming' | 'live' | 'completed' | 'cancelled' | 'today'>('upcoming');
  const [selectedDateFilter, setSelectedDateFilter] = useState<string>(() => getTodayISTDateString());
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | string>('all');

  // Edit / Create Form State
  const [editingTournament, setEditingTournament] = useState<Tournament | null>(null);
  const [formData, setFormData] = useState({
    tournamentName: '',
    description: '',
    posterUrl: '',
    gameName: 'Free Fire MAX',
    gameTitle: 'Free Fire MAX',
    format: 'BR Full Map Squads',
    mode: 'Battle Royale',
    mapName: 'Bermuda',
    tournamentType: 'Squad' as TournamentType,
    matchNumber: 1,
    matchDate: getTodayISTDateString(),
    matchTime: '19:00',
    registrationDeadline: getTodayISTDateString() + ' 18:30',
    entryFee: 50,
    prizePool: 1200,
    booyahPrize: 0,
    booyahPrizeEnabled: false,
    platformChargePerUser: 10,
    perKillReward: 25,
    totalSlots: 48,
    tournamentStatus: 'Upcoming' as TournamentStatus,
    roomId: '',
    roomPassword: '',
    matchRules: '1. No emulators or PC allowed. Mobile players only.\n2. Screen recording mandatory for proof.\n3. Room ID & Password released 15 mins before match.\n4. Toxic behavior or teaming results in instant ban.',
    isFreeMatch: false,
    isSundaySpecial: false,
    matchCategory: 'regular' as 'regular' | 'free_match' | 'sunday_special',
    specialTag: ''
  });
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [globalErrorBanner, setGlobalErrorBanner] = useState<string | null>(null);

  // 1. In-App Match Delete Confirmation Modal State
  const [tournamentToDelete, setTournamentToDelete] = useState<Tournament | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // 2. Room ID & Password Modal State (Auto Set to Live)
  const [roomModalTournament, setRoomModalTournament] = useState<Tournament | null>(null);
  const [roomModalRoomId, setRoomModalRoomId] = useState('');
  const [roomModalPassword, setRoomModalPassword] = useState('');
  const [isSavingRoom, setIsSavingRoom] = useState(false);
  const [showRoomPass, setShowRoomPass] = useState(true);
  const [roomModalError, setRoomModalError] = useState<string | null>(null);

  // 3. Live Match Results & Kill Updater Modal State
  const [liveResultsTournament, setLiveResultsTournament] = useState<Tournament | null>(null);
  const [livePlayers, setLivePlayers] = useState<TournamentPlayerScore[]>([]);
  const [isLoadingPlayers, setIsLoadingPlayers] = useState(false);
  const [isSubmittingKills, setIsSubmittingKills] = useState(false);
  const [newPlayerIgn, setNewPlayerIgn] = useState('');
  const [newPlayerGameUid, setNewPlayerGameUid] = useState('');
  const [winnerSelectionWarning, setWinnerSelectionWarning] = useState<string | null>(null);

  // 4. Match Details (Tab 1: Players | Tab 2: Rules) Modal State
  const [selectedTournamentForJoinedUsers, setSelectedTournamentForJoinedUsers] = useState<Tournament | null>(null);
  const [matchDetailsTab, setMatchDetailsTab] = useState<'players' | 'rules'>('players');
  const [joinedUsersList, setJoinedUsersList] = useState<JoinedParticipant[]>([]);
  const [isLoadingJoinedUsers, setIsLoadingJoinedUsers] = useState(false);
  const [joinedSearchQuery, setJoinedSearchQuery] = useState('');
  const [copiedUid, setCopiedUid] = useState<string | null>(null);
  const [allUidsCopied, setAllUidsCopied] = useState(false);
  const [matchRulesDraft, setMatchRulesDraft] = useState('');
  const [isSavingRules, setIsSavingRules] = useState(false);
  const [rulesSaveSuccess, setRulesSaveSuccess] = useState(false);
  const [showAddJoinedUserForm, setShowAddJoinedUserForm] = useState(false);
  const [addUserPickerQuery, setAddUserPickerQuery] = useState('');
  const [selectedExistingUserId, setSelectedExistingUserId] = useState('');
  const [addPlayerName, setAddPlayerName] = useState('');
  const [addFreeFireName, setAddFreeFireName] = useState('');
  const [addFreeFireUid, setAddFreeFireUid] = useState('');
  const [addPlayerEmail, setAddPlayerEmail] = useState('');
  const [addTeamName, setAddTeamName] = useState('');
  const [addSlotNumber, setAddSlotNumber] = useState('');
  const [isAddingJoinedUser, setIsAddingJoinedUser] = useState(false);
  const [confirmDeleteParticipantId, setConfirmDeleteParticipantId] = useState<string | null>(null);
  const [deletingParticipantId, setDeletingParticipantId] = useState<string | null>(null);
  const [joinedPlayersFeedback, setJoinedPlayersFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // 5. Cancel Match Modal State
  const [cancellingTournament, setCancellingTournament] = useState<Tournament | null>(null);
  const [cancelReason, setCancelReason] = useState('Insufficient players or schedule adjustment');
  const [cancelRefundPlayers, setCancelRefundPlayers] = useState(true);
  const [cancelNotifyPlayers, setCancelNotifyPlayers] = useState(true);
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  // 6. Match-Scoped Notification Modal State (Joined vs Non-Joined Users)
  const [notifyingTournament, setNotifyingTournament] = useState<Tournament | null>(null);
  const [notifyAudience, setNotifyAudience] = useState<'non_joined' | 'joined' | 'all'>('non_joined');
  const [notifyTitle, setNotifyTitle] = useState('');
  const [notifyMessage, setNotifyMessage] = useState('');
  const [notifyPriority, setNotifyPriority] = useState<'normal' | 'high' | 'urgent'>('high');
  const [isSendingNotify, setIsSendingNotify] = useState(false);
  const [notifyJoinedCount, setNotifyJoinedCount] = useState(0);
  const [isLoadingNotifyCounts, setIsLoadingNotifyCounts] = useState(false);
  const [notifyError, setNotifyError] = useState<string | null>(null);

  // Mode & Special Section Counts across authorized tournaments
  const modeCounts = useMemo(() => {
    const counts: Record<TournamentModeTab, { total: number; upcoming: number; live: number; completed: number; cancelled: number }> = {
      BR: { total: 0, upcoming: 0, live: 0, completed: 0, cancelled: 0 },
      CS: { total: 0, upcoming: 0, live: 0, completed: 0, cancelled: 0 },
      'Lone Wolf': { total: 0, upcoming: 0, live: 0, completed: 0, cancelled: 0 }
    };
    authorizedTournaments.forEach((t) => {
      const st = (t.tournamentStatus || '').toLowerCase();
      const m = getTournamentModeTab(t);
      if (st === 'cancelled') {
        counts[m].cancelled++;
        return;
      }
      counts[m].total++;
      if (st === 'completed') {
        counts[m].completed++;
      } else if (st === 'live' || t.isRoomReleased) {
        counts[m].live++;
      } else {
        counts[m].upcoming++;
      }
    });
    return counts;
  }, [authorizedTournaments]);

  const specialCounts = useMemo(() => {
    const counts = {
      freeTotal: 0,
      freeLive: 0,
      sundayTotal: 0,
      sundayLive: 0
    };
    authorizedTournaments.forEach((t) => {
      const st = (t.tournamentStatus || '').toLowerCase();
      if (st === 'cancelled') return;
      const isLive = st === 'live' || Boolean(t.isRoomReleased);
      if (isFreeMatchTournament(t)) {
        counts.freeTotal++;
        if (isLive) counts.freeLive++;
      }
      if (isSundaySpecialTournament(t)) {
        counts.sundayTotal++;
        if (isLive) counts.sundayLive++;
      }
    });
    return counts;
  }, [authorizedTournaments]);

  // Tournaments scoped to Active Section Tab ('BR' | 'CS' | 'Lone Wolf' | 'Free Match' | 'Sunday Special')
  const modeScopedTournaments = useMemo(() => {
    if (activeSectionTab === 'Free Match') {
      return authorizedTournaments.filter((t) => isFreeMatchTournament(t));
    }
    if (activeSectionTab === 'Sunday Special') {
      return authorizedTournaments.filter((t) => isSundaySpecialTournament(t));
    }
    return authorizedTournaments.filter((t) => getTournamentModeTab(t) === activeSectionTab);
  }, [authorizedTournaments, activeSectionTab]);

  // Tab 1: Upcoming Matches (Upcoming, Registration Open, Draft, Full - NOT Live, NOT Completed, NOT Cancelled)
  const upcomingTournaments = useMemo(() => {
    return modeScopedTournaments
      .filter((t) => {
        const st = (t.tournamentStatus || '').toLowerCase();
        const isLive = st === 'live' || t.isRoomReleased;
        const isCompleted = st === 'completed';
        const isCancelled = st === 'cancelled';
        return !isLive && !isCompleted && !isCancelled;
      })
      .sort((a, b) => new Date(`${a.matchDate}T${a.matchTime}`).getTime() - new Date(`${b.matchDate}T${b.matchTime}`).getTime());
  }, [modeScopedTournaments]);

  // Tab 2: Live Matches (Status is Live OR Room Released, and NOT Completed / Cancelled)
  const liveTournaments = useMemo(() => {
    return modeScopedTournaments
      .filter((t) => {
        const st = (t.tournamentStatus || '').toLowerCase();
        const isCompleted = st === 'completed';
        const isCancelled = st === 'cancelled';
        const isLive = st === 'live' || Boolean(t.isRoomReleased);
        return isLive && !isCompleted && !isCancelled;
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [modeScopedTournaments]);

  // Tab 3: Completed Matches
  const completedTournaments = useMemo(() => {
    return modeScopedTournaments
      .filter((t) => {
        const st = (t.tournamentStatus || '').toLowerCase();
        return st === 'completed';
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [modeScopedTournaments]);

  // Tab 4: Cancelled Matches
  const cancelledTournaments = useMemo(() => {
    return modeScopedTournaments
      .filter((t) => (t.tournamentStatus || '').toLowerCase() === 'cancelled')
      .sort((a, b) => new Date(b.cancelledAt || b.updatedAt).getTime() - new Date(a.cancelledAt || a.updatedAt).getTime());
  }, [modeScopedTournaments]);

  // Tab 5: Today's Matches
  const todayTournaments = useMemo(() => {
    return modeScopedTournaments
      .filter((t) => t.matchDate === selectedDateFilter && (t.tournamentStatus || '').toLowerCase() !== 'cancelled')
      .sort((a, b) => (a.matchTime || '').localeCompare(b.matchTime || ''));
  }, [modeScopedTournaments, selectedDateFilter]);

  // Base list depending on activeTab
  const baseList = useMemo(() => {
    if (activeTab === 'upcoming') return upcomingTournaments;
    if (activeTab === 'live') return liveTournaments;
    if (activeTab === 'completed') return completedTournaments;
    if (activeTab === 'cancelled') return cancelledTournaments;
    return todayTournaments;
  }, [activeTab, upcomingTournaments, liveTournaments, completedTournaments, cancelledTournaments, todayTournaments]);

  // Apply search & sub-format filter
  const filteredTournaments = useMemo(() => {
    return baseList.filter((t) => {
      const q = searchQuery.toLowerCase();
      const matchesSearch = 
        !q ||
        t.tournamentName.toLowerCase().includes(q) ||
        t.mapName.toLowerCase().includes(q) ||
        (t.format || '').toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q);

      if (typeFilter === 'all') return matchesSearch;

      const fmtCombo = `${t.format || ''} ${t.tournamentName || ''} ${t.tournamentType || ''}`.toLowerCase();
      let matchesType = true;
      if (typeFilter === 'BR' || typeFilter === 'CS' || typeFilter === 'Lone Wolf') {
        matchesType = getTournamentModeTab(t) === typeFilter;
      } else if (typeFilter === '1vs1') {
        matchesType = fmtCombo.includes('1vs1') || fmtCombo.includes('1v1') || t.totalSlots === 2;
      } else if (typeFilter === '2vs2') {
        matchesType = fmtCombo.includes('2vs2') || fmtCombo.includes('2v2') || t.totalSlots === 4;
      } else if (typeFilter === '4vs4') {
        matchesType = fmtCombo.includes('4vs4') || fmtCombo.includes('4v4') || t.totalSlots === 8;
      } else {
        matchesType = t.tournamentType === typeFilter || fmtCombo.includes(typeFilter.toLowerCase());
      }
      return matchesSearch && matchesType;
    });
  }, [baseList, searchQuery, typeFilter]);

  // Load Room Modal when roomModalTournament changes
  useEffect(() => {
    if (!roomModalTournament) return;
    setRoomModalRoomId(roomModalTournament.roomId || '');
    setRoomModalPassword(roomModalTournament.roomPassword || '');
    getTournamentRoom(roomModalTournament.id)
      .then((room) => {
        if (room) {
          if (room.roomId) setRoomModalRoomId(room.roomId);
          if (room.roomPassword) setRoomModalPassword(room.roomPassword);
        }
      })
      .catch(() => {});
  }, [roomModalTournament]);

  // Open Room ID & Pass Modal
  const handleOpenRoomModal = (t: Tournament) => {
    if (!canStaffAccessTournament(t, isSuperAdmin, staffPermissions)) {
      setGlobalErrorBanner(`Permission restricted: Your account can only manage Room ID & Password for ${assignedFormatSummary}.`);
      return;
    }
    setRoomModalError(null);
    setRoomModalTournament(t);
  };

  // Save Room Credentials as Hidden Draft (Before Release)
  const handleSaveRoomDraft = async () => {
    if (!roomModalTournament) return;
    setRoomModalError(null);
    if (!canStaffAccessTournament(roomModalTournament, isSuperAdmin, staffPermissions)) {
      setRoomModalError(`Permission restricted: Your account can only manage Room ID & Password for ${assignedFormatSummary}.`);
      return;
    }
    if (!roomModalRoomId.trim() || !roomModalPassword.trim()) {
      setRoomModalError('Please enter both Room ID and Room Password.');
      return;
    }

    setIsSavingRoom(true);
    try {
      await saveTournamentRoom({
        tournamentId: roomModalTournament.id,
        roomId: roomModalRoomId.trim(),
        roomPassword: roomModalPassword.trim(),
        releaseDateTime: '',
        matchStartTime: `${roomModalTournament.matchDate} ${roomModalTournament.matchTime}`,
        isReleased: false,
        updatedBy: adminProfile?.email || 'admin',
        updatedAt: new Date().toISOString()
      });
      setSuccessBanner(
        `Room credentials saved as hidden draft for "${roomModalTournament.tournamentName}". Room ID & Password will be published 15 minutes before match start (${roomModalTournament.matchDate} ${roomModalTournament.matchTime} IST).`
      );
      setRoomModalTournament(null);
      onRefreshTournaments();
      setTimeout(() => setSuccessBanner(null), 5000);
    } catch (err) {
      setRoomModalError(`Error saving room draft: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSavingRoom(false);
    }
  };

  const [settingLiveWithoutRoomId, setSettingLiveWithoutRoomId] = useState<string | null>(null);

  // Direct Go LIVE without Room ID & Password (ONLY for Free Match or Sunday Special)
  const handleGoLiveWithoutRoom = async (t: Tournament) => {
    if (!canStaffAccessTournament(t, isSuperAdmin, staffPermissions)) {
      setGlobalErrorBanner(`Permission restricted: Your account can only manage ${assignedFormatSummary} matches.`);
      return;
    }
    if (!canGoLiveWithoutRoom(t)) {
      setGlobalErrorBanner('Only Free Match or Sunday Special can go LIVE without Room ID & Password.');
      return;
    }
    setGlobalErrorBanner(null);
    setSettingLiveWithoutRoomId(t.id);
    try {
      await updateTournament(
        t.id,
        {
          tournamentStatus: 'Live',
          status: 'live',
          matchStatus: 'Live'
        },
        `Admin set ${isSundaySpecialTournament(t) ? 'Sunday Special' : 'Free Match'} LIVE without Room ID & Password.`
      );
      setSuccessBanner(`"${t.tournamentName}" is now LIVE (without Room ID & Password).`);
      setActiveTab('live');
      onRefreshTournaments();
      setTimeout(() => setSuccessBanner(null), 5000);
    } catch (err) {
      setGlobalErrorBanner(`Failed to set match LIVE: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSettingLiveWithoutRoomId(null);
    }
  };

  // Save Room Credentials & Release to Joined Players (Set Live)
  const handleSaveRoomAndSetLive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roomModalTournament) return;
    setRoomModalError(null);
    if (!canStaffAccessTournament(roomModalTournament, isSuperAdmin, staffPermissions)) {
      setRoomModalError(`Permission restricted: Your account can only release Room ID & Password for ${assignedFormatSummary}.`);
      return;
    }

    const allowNoRoom = canGoLiveWithoutRoom(roomModalTournament);
    const trimmedRoomId = roomModalRoomId.trim();
    const trimmedPassword = roomModalPassword.trim();
    const hasAnyCreds = Boolean(trimmedRoomId || trimmedPassword);

    if (!allowNoRoom) {
      if (!trimmedRoomId) {
        setRoomModalError('Please enter a valid Custom Room ID.');
        return;
      }
      if (!trimmedPassword) {
        setRoomModalError('Please enter a Room Password.');
        return;
      }
    } else if (hasAnyCreds && (!trimmedRoomId || !trimmedPassword)) {
      setRoomModalError('Please enter both Room ID and Room Password, or leave both empty to go LIVE without room details.');
      return;
    }

    setIsSavingRoom(true);
    try {
      const nowIso = new Date().toISOString();
      if (trimmedRoomId && trimmedPassword) {
        await saveTournamentRoom({
          tournamentId: roomModalTournament.id,
          roomId: trimmedRoomId,
          roomPassword: trimmedPassword,
          releaseDateTime: nowIso,
          matchStartTime: `${roomModalTournament.matchDate} ${roomModalTournament.matchTime}`,
          isReleased: true,
          updatedBy: adminProfile?.email || 'admin',
          updatedAt: nowIso
        });
        await updateTournament(
          roomModalTournament.id,
          {
            roomId: trimmedRoomId,
            roomPassword: trimmedPassword,
            isRoomReleased: true,
            tournamentStatus: 'Live'
          },
          'Room ID & Password released by Admin. Match moved to LIVE.'
        );
        setSuccessBanner(`Room ID & Password released! Match "${roomModalTournament.tournamentName}" is now LIVE.`);
      } else {
        await updateTournament(
          roomModalTournament.id,
          {
            tournamentStatus: 'Live',
            status: 'live',
            matchStatus: 'Live'
          },
          `Admin set ${isSundaySpecialTournament(roomModalTournament) ? 'Sunday Special' : 'Free Match'} LIVE without Room ID & Password.`
        );
        setSuccessBanner(`Match "${roomModalTournament.tournamentName}" is now LIVE (without Room ID & Password).`);
      }

      setRoomModalTournament(null);
      setActiveTab('live');
      onRefreshTournaments();
      setTimeout(() => setSuccessBanner(null), 5000);
    } catch (err) {
      setRoomModalError(`Error setting match LIVE: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSavingRoom(false);
    }
  };

  // Open Live Results & Kill Updater Modal
  const handleOpenLiveResults = async (t: Tournament) => {
    if (!canStaffAccessTournament(t, isSuperAdmin, staffPermissions)) {
      setGlobalErrorBanner(`Permission restricted: Your account can only manage ${assignedFormatSummary} matches.`);
      return;
    }
    setWinnerSelectionWarning(null);
    setLiveResultsTournament(t);
    setIsLoadingPlayers(true);
    try {
      const players = await fetchTournamentPlayers(t.id);
      setLivePlayers(players);
    } catch (err) {
      console.warn('Failed to fetch tournament players:', err);
    } finally {
      setIsLoadingPlayers(false);
    }
  };

  // Update Player Kills in State
  const handlePlayerKillChange = (userId: string, delta: number) => {
    setLivePlayers((prev) =>
      prev.map((p) => {
        if (p.userId !== userId) return p;
        const newKills = Math.max(0, p.kills + delta);
        const perKill = p.perKillReward || (liveResultsTournament?.perKillReward || 20);
        const finalPrize = (newKills * perKill) + (p.positionPrize || 0);
        return {
          ...p,
          kills: newKills,
          finalPrize
        };
      })
    );
  };

  // Update Player Rank & Position Prize in State
  const handlePlayerRankChange = (userId: string, rank: number, posPrize: number) => {
    setLivePlayers((prev) =>
      prev.map((p) => {
        if (p.userId !== userId) return p;
        const perKill = p.perKillReward || (liveResultsTournament?.perKillReward || 20);
        const finalPrize = (p.kills * perKill) + posPrize;
        return {
          ...p,
          rank,
          positionPrize: posPrize,
          finalPrize
        };
      })
    );
  };

  // Add Manual Player
  const handleAddManualPlayer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlayerIgn.trim()) return;

    const mockId = 'user_player_' + Date.now().toString(36);
    const perKill = liveResultsTournament?.perKillReward || 20;

    const newScore: TournamentPlayerScore = {
      userId: mockId,
      freeFireName: newPlayerIgn.trim(),
      freeFireUid: newPlayerGameUid.trim() || '—',
      kills: 0,
      perKillReward: perKill,
      positionPrize: 0,
      finalPrize: 0,
      payoutStatus: 'Unpaid',
      rank: livePlayers.length + 1
    };

    setLivePlayers((prev) => [...prev, newScore]);
    setNewPlayerIgn('');
    setNewPlayerGameUid('');
  };

  // Submit Kills, Pay User Wallets, and Move to Completed
  const handleSubmitKillsAndCompleteMatch = async () => {
    if (!liveResultsTournament) return;
    if (!canStaffAccessTournament(liveResultsTournament, isSuperAdmin, staffPermissions)) {
      setWinnerSelectionWarning(`Permission restricted: Your account can only manage ${assignedFormatSummary} matches.`);
      return;
    }

    setWinnerSelectionWarning(null);
    setIsSubmittingKills(true);
    try {
      const res = await distributeBulkTournamentPrizes(
        liveResultsTournament.id,
        liveResultsTournament.tournamentName,
        livePlayers
      );

      setSuccessBanner(
        `Prizes distributed! Total ₹${res.totalDistributed} prize money credited to ${res.paidCount} player(s). Match "${liveResultsTournament.tournamentName}" marked as COMPLETED!`
      );
      setLiveResultsTournament(null);
      setActiveTab('completed');
      onRefreshTournaments();
      setTimeout(() => setSuccessBanner(null), 6000);
    } catch (err) {
      setWinnerSelectionWarning(`Error updating results & distributing prizes: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSubmittingKills(false);
    }
  };

  // In-App Match Delete Confirmation Execution
  const handleConfirmDelete = async () => {
    if (!tournamentToDelete) return;
    if (!canStaffAccessTournament(tournamentToDelete, isSuperAdmin, staffPermissions)) {
      setGlobalErrorBanner(`Permission restricted: Your account can only manage ${assignedFormatSummary} matches.`);
      setTournamentToDelete(null);
      return;
    }
    setIsDeleting(true);

    try {
      await deleteTournament(tournamentToDelete.id);
      setSuccessBanner(`Match "${tournamentToDelete.tournamentName}" was permanently deleted.`);
      setTournamentToDelete(null);
      onRefreshTournaments();
      setTimeout(() => setSuccessBanner(null), 4000);
    } catch (err) {
      setGlobalErrorBanner(`Failed to delete tournament: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsDeleting(false);
    }
  };

  // 4. Match Details (Players & Rules) Viewer Modal Actions & Real-Time Subscription
  useEffect(() => {
    if (!selectedTournamentForJoinedUsers) return;
    setIsLoadingJoinedUsers(true);
    const unsub = subscribeToJoinedUsersForTournament(
      selectedTournamentForJoinedUsers.id,
      (liveList) => {
        setJoinedUsersList(liveList);
        setIsLoadingJoinedUsers(false);
      }
    );
    return () => {
      unsub();
    };
  }, [selectedTournamentForJoinedUsers?.id]);

  const resetAddJoinedUserForm = () => {
    setAddUserPickerQuery('');
    setSelectedExistingUserId('');
    setAddPlayerName('');
    setAddFreeFireName('');
    setAddFreeFireUid('');
    setAddPlayerEmail('');
    setAddTeamName('');
    setAddSlotNumber('');
  };

  const handleOpenJoinedUsersModal = async (t: Tournament, initialTab: 'players' | 'rules' = 'players') => {
    setSelectedTournamentForJoinedUsers(t);
    setMatchDetailsTab(initialTab);
    setMatchRulesDraft(
      t.matchRules ||
        '1. No emulators or PC allowed. Mobile players only.\n2. Screen recording mandatory for proof.\n3. Room ID & Password released 15 mins before match.\n4. Toxic behavior or teaming results in instant ban.'
    );
    setRulesSaveSuccess(false);
    setJoinedSearchQuery('');
    setCopiedUid(null);
    setAllUidsCopied(false);
    setShowAddJoinedUserForm(false);
    setConfirmDeleteParticipantId(null);
    setDeletingParticipantId(null);
    setJoinedPlayersFeedback(null);
    resetAddJoinedUserForm();
    setIsLoadingJoinedUsers(true);
    try {
      const list = await fetchJoinedUsersForTournament(t.id);
      setJoinedUsersList(list);
    } catch (err) {
      console.error('Failed to load joined users:', err);
    } finally {
      setIsLoadingJoinedUsers(false);
    }
  };

  const handlePickExistingUserForMatch = (u: UserProfile) => {
    const ffName = (u.freeFireName || u.ffName || u.ign || u.fullName || u.userName || '').trim();
    const ffUid = (u.freeFireUid || u.ffUid || '').trim();
    setSelectedExistingUserId(u.uid);
    setAddPlayerName((u.fullName || u.userName || ffName || '').trim());
    setAddFreeFireName(ffName);
    setAddFreeFireUid(ffUid);
    setAddPlayerEmail((u.email || '').trim());
    setAddUserPickerQuery('');
    setJoinedPlayersFeedback(null);
  };

  const handleAddJoinedUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTournamentForJoinedUsers || isAddingJoinedUser) return;
    if (!canStaffAccessTournament(selectedTournamentForJoinedUsers, isSuperAdmin, staffPermissions)) {
      setJoinedPlayersFeedback({
        type: 'error',
        text: `Permission restricted: Your account can only manage ${assignedFormatSummary} matches.`
      });
      return;
    }

    const cleanName = (addPlayerName || addFreeFireName).trim();
    const cleanFfName = (addFreeFireName || addPlayerName).trim();
    const cleanFfUid = addFreeFireUid.trim();
    if (!cleanName || !cleanFfName) {
      setJoinedPlayersFeedback({ type: 'error', text: 'Please enter Player Name and Free Fire Name.' });
      return;
    }
    if (!cleanFfUid) {
      setJoinedPlayersFeedback({ type: 'error', text: 'Please enter Free Fire UID.' });
      return;
    }

    setIsAddingJoinedUser(true);
    setJoinedPlayersFeedback(null);
    try {
      const parsedSlot = addSlotNumber.trim() ? Number(addSlotNumber.trim()) : undefined;
      const result = await addParticipantToTournament(selectedTournamentForJoinedUsers, {
        userId: selectedExistingUserId || undefined,
        playerName: cleanName,
        freeFireName: cleanFfName,
        freeFireUid: cleanFfUid,
        email: addPlayerEmail.trim() || undefined,
        teamName: addTeamName.trim() || undefined,
        slotNumber: parsedSlot && !isNaN(parsedSlot) && parsedSlot > 0 ? parsedSlot : undefined
      });

      const refreshedList = await fetchJoinedUsersForTournament(selectedTournamentForJoinedUsers.id);
      setJoinedUsersList(refreshedList);
      setSelectedTournamentForJoinedUsers((prev) =>
        prev ? { ...prev, registeredCount: refreshedList.length || result.totalJoined } : null
      );
      resetAddJoinedUserForm();
      setShowAddJoinedUserForm(false);
      setJoinedPlayersFeedback({
        type: 'success',
        text: `Added "${cleanFfName}" (FF UID: ${cleanFfUid}) to Slot #${result.participant.slotNumber}.`
      });
      onRefreshTournaments();
      setTimeout(() => setJoinedPlayersFeedback((curr) => (curr?.type === 'success' ? null : curr)), 4500);
    } catch (err) {
      setJoinedPlayersFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : String(err)
      });
    } finally {
      setIsAddingJoinedUser(false);
    }
  };

  const handleConfirmDeleteJoinedUser = async (player: JoinedParticipant) => {
    if (!selectedTournamentForJoinedUsers || deletingParticipantId) return;
    if (!canStaffAccessTournament(selectedTournamentForJoinedUsers, isSuperAdmin, staffPermissions)) {
      setJoinedPlayersFeedback({
        type: 'error',
        text: `Permission restricted: Your account can only manage ${assignedFormatSummary} matches.`
      });
      setConfirmDeleteParticipantId(null);
      return;
    }

    const rowKey = player.id || player.userId;
    setDeletingParticipantId(rowKey);
    setJoinedPlayersFeedback(null);
    try {
      const { remainingCount } = await removeParticipantFromTournament(selectedTournamentForJoinedUsers.id, {
        id: player.id,
        userId: player.userId,
        playerName: player.playerName,
        freeFireName: player.freeFireName,
        freeFireUid: player.freeFireUid
      });
      const refreshedList = await fetchJoinedUsersForTournament(selectedTournamentForJoinedUsers.id);
      setJoinedUsersList(refreshedList);
      setSelectedTournamentForJoinedUsers((prev) =>
        prev ? { ...prev, registeredCount: refreshedList.length ?? remainingCount } : null
      );
      setConfirmDeleteParticipantId(null);
      setJoinedPlayersFeedback({
        type: 'success',
        text: `Removed "${player.freeFireName || player.playerName}" from this match.`
      });
      onRefreshTournaments();
      setTimeout(() => setJoinedPlayersFeedback((curr) => (curr?.type === 'success' ? null : curr)), 4500);
    } catch (err) {
      setJoinedPlayersFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : String(err)
      });
    } finally {
      setDeletingParticipantId(null);
    }
  };

  const handleSaveMatchRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTournamentForJoinedUsers) return;
    setIsSavingRules(true);
    setRulesSaveSuccess(false);
    try {
      await updateTournament(
        selectedTournamentForJoinedUsers.id,
        { matchRules: matchRulesDraft },
        `Updated match rules for ${selectedTournamentForJoinedUsers.tournamentName}`
      );
      setSelectedTournamentForJoinedUsers((prev) =>
        prev ? { ...prev, matchRules: matchRulesDraft } : null
      );
      setRulesSaveSuccess(true);
      onRefreshTournaments();
      setTimeout(() => setRulesSaveSuccess(false), 3500);
    } catch (err) {
      setGlobalErrorBanner(`Failed to save match rules: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSavingRules(false);
    }
  };

  const handleCopyUid = (uid: string) => {
    if (!uid || uid === '—') return;
    navigator.clipboard.writeText(uid);
    setCopiedUid(uid);
    setTimeout(() => setCopiedUid(null), 2500);
  };

  const handleCopyAllUids = () => {
    const validUids = joinedUsersList
      .map((p) => p.freeFireUid)
      .filter((u) => u && u !== '—');
    if (validUids.length === 0) return;
    navigator.clipboard.writeText(validUids.join(', '));
    setAllUidsCopied(true);
    setTimeout(() => setAllUidsCopied(false), 3000);
  };

  // Compute Independent Match Number Counter for each format
  const getNextMatchNumber = (fmt: string) => {
    if (!fmt) return 1;
    const fmtLower = fmt.toLowerCase().trim();
    const matching = tournaments.filter((t) => {
      const tFmt = (t.format || '').toLowerCase().trim();
      const tName = (t.tournamentName || '').toLowerCase().trim();
      return tFmt === fmtLower || tName.includes(fmtLower);
    });
    let maxNum = 0;
    matching.forEach((t) => {
      if (t.matchNumber && t.matchNumber > maxNum) maxNum = t.matchNumber;
      const m = (t.tournamentName || '').match(/#(\d+)/);
      if (m) {
        const parsed = parseInt(m[1], 10);
        if (!isNaN(parsed) && parsed > maxNum) maxNum = parsed;
      }
    });
    return maxNum + 1;
  };

  const buildMatchTitle = (
    fmt: string,
    num: number,
    opts?: { isFreeMatch?: boolean; isSundaySpecial?: boolean }
  ) => {
    const cleanFmt = formatDisplayName(fmt || 'BR Full Map Squads');
    if (opts?.isSundaySpecial) {
      return `Sunday Special ~ ${cleanFmt} ~ Match #${num}`;
    }
    if (opts?.isFreeMatch) {
      return `Free Match ~ ${cleanFmt} ~ Match #${num}`;
    }
    return `${cleanFmt} ~ Match #${num}`;
  };

  // Auto-Fill Form when Format Changes
  const handleFormatChange = (newFormat: string) => {
    const opt = MATCH_FORMAT_OPTIONS.find((f) => f.value === newFormat);
    const nextMatchNo = getNextMatchNumber(newFormat);
    const fmtLower = newFormat.toLowerCase();
    const isCs = fmtLower.includes('clash squad') || /^cs(\b|_|-)/.test(fmtLower);
    const isLw = fmtLower.includes('lone wolf');
    const isBooyah = opt ? opt.isBooyahOnly : (isCs || isLw);
    const isBr = (fmtLower.includes('br') || fmtLower.includes('full map')) && !isCs && !isLw;
    const defaultSlots = isBr ? 48 : (opt ? opt.defaultSlots : 48);

    setFormData((prev) => {
      const autoName = buildMatchTitle(newFormat, nextMatchNo, {
        isFreeMatch: prev.isFreeMatch,
        isSundaySpecial: prev.isSundaySpecial
      });
      const prevFmtLower = (prev.format || '').toLowerCase();
      const wasBooyahOnly =
        prevFmtLower.includes('clash squad') ||
        /^cs(\b|_|-)/.test(prevFmtLower) ||
        prevFmtLower.includes('lone wolf');
      const nextPerKill = isBooyah ? 0 : (prev.perKillReward || 25);
      const nextBooyahEnabled = isBooyah ? true : (wasBooyahOnly ? false : Boolean(prev.booyahPrizeEnabled));
      const safeFee = prev.isFreeMatch ? 0 : Math.max(0, Number(prev.entryFee) || 0);
      const nextCharge = isBooyah
        ? (safeFee === 0 ? 0 : Math.max(0, Number(prev.platformChargePerUser ?? 10) || 0))
        : (prev.platformChargePerUser ?? 10);
      const csMetrics = isBooyah
        ? calculateCsBooyahMetrics({
            entryFee: safeFee,
            totalSlots: defaultSlots,
            chargePerUser: nextCharge
          })
        : null;
      const nextBooyahPrize = isBooyah
        ? (csMetrics ? csMetrics.booyahPrizePerWinner : 80)
        : (nextBooyahEnabled ? Math.max(0, Number(prev.booyahPrize) || 0) : 0);
      return {
        ...prev,
        format: newFormat,
        matchNumber: nextMatchNo,
        tournamentName: autoName,
        totalSlots: defaultSlots,
        tournamentType: opt?.tournamentType || (isCs ? 'Clash Squad' : isLw ? '1v1' : 'Squad'),
        perKillReward: nextPerKill,
        booyahPrizeEnabled: nextBooyahEnabled,
        booyahPrize: nextBooyahPrize,
        platformChargePerUser: nextCharge,
        prizePool: isBooyah
          ? (csMetrics ? csMetrics.autoPrizePool : 0)
          : (nextPerKill * defaultSlots) + (nextBooyahEnabled ? nextBooyahPrize : 0),
        mode: opt?.group || (isCs ? 'CS' : isLw ? 'Lone Wolf' : 'Battle Royale')
      };
    });
  };

  // Re-generate title when Match Number, Format or Category changes
  const handleRegenerateTitle = () => {
    const fmt = formData.format || 'BR Full Map Squads';
    const num = formData.matchNumber || 1;
    setFormData((prev) => ({
      ...prev,
      tournamentName: buildMatchTitle(fmt, num, {
        isFreeMatch: prev.isFreeMatch,
        isSundaySpecial: prev.isSundaySpecial
      })
    }));
  };

  const handleOpenCreateForMode = (requestedMode: CreateContextMode = activeSectionTab) => {
    const isFreeCreate = requestedMode === 'Free Match';
    const isSundayCreate = requestedMode === 'Sunday Special';
    const baseMode: TournamentModeTab =
      requestedMode === 'BR' || requestedMode === 'CS' || requestedMode === 'Lone Wolf'
        ? (allowedModes.includes(requestedMode) ? requestedMode : (allowedModes[0] || 'BR'))
        : (allowedModes[0] || 'BR');

    const initialFormat = getDefaultFormatForMode(baseMode, allowedFormats);
    const opt = MATCH_FORMAT_OPTIONS.find((f) => f.value === initialFormat);
    const nextMatchNo = getNextMatchNumber(initialFormat);
    const autoName = buildMatchTitle(initialFormat, nextMatchNo, {
      isFreeMatch: isFreeCreate,
      isSundaySpecial: isSundayCreate
    });
    const isBooyah = baseMode !== 'BR';
    const defaultDate = isSundayCreate ? getNextSundayISTDateString() : getTodayISTDateString();

    if (isFreeCreate) {
      handleSelectSectionTab('Free Match');
      setCreateContextMode('Free Match');
    } else if (isSundayCreate) {
      handleSelectSectionTab('Sunday Special');
      setCreateContextMode('Sunday Special');
    } else {
      handleSelectSectionTab(baseMode);
      setCreateContextMode(baseMode);
    }

    const initialEntryFee = isFreeCreate ? 0 : 50;
    const initialSlots = opt?.defaultSlots || (baseMode === 'BR' ? 48 : 4);
    const initialChargePerUser = isBooyah ? (isFreeCreate ? 0 : 10) : 0;
    const initialCsMetrics = isBooyah
      ? calculateCsBooyahMetrics({
          entryFee: initialEntryFee,
          totalSlots: initialSlots,
          chargePerUser: initialChargePerUser,
          customPrizePool: isFreeCreate ? (isSundayCreate ? 400 : 200) : undefined
        })
      : null;

    setEditingTournament(null);
    setFormData({
      tournamentName: autoName,
      description: isSundayCreate
        ? 'Sunday Special Mega Tournament — Extra Booyah & Per-Kill Rewards!'
        : isFreeCreate
        ? 'Free Entry Match — Join with ₹0 Entry Fee & Win Real Prizes!'
        : '',
      posterUrl: '',
      gameName: 'Free Fire MAX',
      gameTitle: 'Free Fire MAX',
      format: initialFormat,
      mode: baseMode === 'CS' ? 'CS' : baseMode === 'Lone Wolf' ? 'Lone Wolf' : 'Battle Royale',
      mapName: 'Bermuda',
      tournamentType: opt?.tournamentType || (baseMode === 'CS' ? 'Clash Squad' : baseMode === 'Lone Wolf' ? '1v1' : 'Squad'),
      matchNumber: nextMatchNo,
      matchDate: defaultDate,
      matchTime: '19:00',
      registrationDeadline: `${defaultDate} 18:30`,
      entryFee: initialEntryFee,
      prizePool: isBooyah
        ? (initialCsMetrics ? initialCsMetrics.effectivePrizePool : 0)
        : (isFreeCreate ? 10 : isSundayCreate ? 30 : 25) * initialSlots,
      booyahPrizeEnabled: isBooyah,
      booyahPrize: isBooyah ? (initialCsMetrics ? initialCsMetrics.booyahPrizePerWinner : 0) : 0,
      platformChargePerUser: initialChargePerUser,
      perKillReward: isBooyah ? 0 : isFreeCreate ? 10 : isSundayCreate ? 30 : 25,
      totalSlots: initialSlots,
      tournamentStatus: 'Upcoming',
      roomId: '',
      roomPassword: '',
      matchRules: '1. No emulators or PC allowed. Mobile players only.\n2. Screen recording mandatory for proof.\n3. Room ID & Password released 15 mins before match.\n4. Toxic behavior or teaming results in instant ban.',
      isFreeMatch: isFreeCreate,
      isSundaySpecial: isSundayCreate,
      matchCategory: isSundayCreate ? 'sunday_special' : isFreeCreate ? 'free_match' : 'regular',
      specialTag: isSundayCreate ? 'SUNDAY SPECIAL' : isFreeCreate ? 'FREE MATCH' : ''
    });
    setErrorMsg(null);
    setIsCreateModalOpen(true);
  };

  // Trigger create modal when triggered externally from sidebar (BR Match Create / CS Match Create / Lone Wolf Create)
  useEffect(() => {
    if (!createRequestMode) return;
    handleOpenCreateForMode(createRequestMode.mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createRequestMode]);

  const handleOpenEdit = (t: Tournament) => {
    const rawFmt = t.format || (t.tournamentType === 'Clash Squad' ? 'CS 4vs4' : t.tournamentType === '1v1' ? 'Lone Wolf 1vs1' : 'BR Full Map Squads');
    const normalizedFmt = formatDisplayName(rawFmt);
    const fmtOpt = MATCH_FORMAT_OPTIONS.find((f) => f.value === normalizedFmt || f.value === rawFmt);
    const fmt = fmtOpt ? fmtOpt.value : normalizedFmt;
    const isBooyah = isBooyahPrizeMatch(t);
    const modeTab = getTournamentModeTab(t);
    if (!canStaffAccessTournament(t, isSuperAdmin, staffPermissions)) {
      setGlobalErrorBanner(`Permission restricted: Your staff account can only manage ${assignedFormatSummary} matches.`);
      return;
    }

    const isFree = isFreeMatchTournament(t);
    const isSunday = isSundaySpecialTournament(t);

    setCreateContextMode(
      activeSectionTab === 'Free Match'
        ? 'Free Match'
        : activeSectionTab === 'Sunday Special'
        ? 'Sunday Special'
        : modeTab
    );
    const editBooyahBreakdown = modeTab !== 'BR' ? getBooyahPayoutBreakdown(t) : null;
    const inferredChargePerUser =
      modeTab !== 'BR'
        ? t.platformChargePerUser !== undefined
          ? Math.max(0, Number(t.platformChargePerUser) || 0)
          : editBooyahBreakdown && Number(t.totalSlots) > 0
          ? Math.max(
              0,
              Math.round(((editBooyahBreakdown.prizePool - editBooyahBreakdown.totalPayout) / Number(t.totalSlots)) * 100) / 100
            )
          : 0
        : 0;

    setEditingTournament(t);
    setFormData({
      tournamentName: t.tournamentName,
      description: t.description || '',
      posterUrl: t.posterUrl || '',
      gameName: t.gameName || 'Free Fire MAX',
      gameTitle: t.gameTitle || t.gameName || 'Free Fire MAX',
      format: fmt,
      mode: modeTab === 'CS' ? 'CS' : modeTab === 'Lone Wolf' ? 'Lone Wolf' : 'Battle Royale',
      mapName: t.mapName || 'Bermuda',
      tournamentType: t.tournamentType,
      matchNumber: t.matchNumber || 1,
      matchDate: t.matchDate,
      matchTime: t.matchTime,
      registrationDeadline: t.registrationDeadline || `${t.matchDate} ${t.matchTime}`,
      entryFee: t.entryFee,
      prizePool: t.prizePool,
      booyahPrizeEnabled:
        modeTab !== 'BR'
          ? true
          : t.booyahPrizeEnabled !== undefined
            ? Boolean(t.booyahPrizeEnabled)
            : Number(t.booyahPrize || 0) > 0,
      booyahPrize:
        modeTab !== 'BR'
          ? (editBooyahBreakdown ? editBooyahBreakdown.perWinner : 0)
          : (t.booyahPrizeEnabled === false ? 0 : Number(t.booyahPrize || 0)),
      platformChargePerUser: inferredChargePerUser,
      perKillReward: isBooyah ? 0 : t.perKillReward,
      totalSlots: t.totalSlots,
      tournamentStatus: t.tournamentStatus || 'Upcoming',
      roomId: t.roomId || '',
      roomPassword: t.roomPassword || '',
      matchRules: t.matchRules || '',
      isFreeMatch: isFree,
      isSundaySpecial: isSunday,
      matchCategory: isSunday ? 'sunday_special' : isFree ? 'free_match' : 'regular',
      specialTag: t.specialTag || (isSunday ? 'SUNDAY SPECIAL' : isFree ? 'FREE MATCH' : '')
    });
    setErrorMsg(null);
    setIsCreateModalOpen(true);
  };

  // Focus & open exact match details when clicking a 15-minute upcoming match notification
  useEffect(() => {
    if (!focusTournamentId) return;
    const target = tournaments.find((t) => t.id === focusTournamentId);
    if (!target) return;

    const targetSection: TournamentSectionTab = isSundaySpecialTournament(target)
      ? 'Sunday Special'
      : isFreeMatchTournament(target)
      ? 'Free Match'
      : getTournamentModeTab(target);
    handleSelectSectionTab(targetSection);

    const statusNorm = String(target.tournamentStatus || 'Upcoming').toLowerCase();
    if (statusNorm === 'live') setActiveTab('live');
    else if (statusNorm === 'completed') setActiveTab('completed');
    else if (statusNorm === 'cancelled') setActiveTab('cancelled');
    else setActiveTab('upcoming');

    handleOpenEdit(target);
    if (onClearFocusTournament) onClearFocusTournament();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTournamentId, tournaments]);

  const handleOpenCancelModal = (t: Tournament) => {
    if (!canStaffAccessTournament(t, isSuperAdmin, staffPermissions)) {
      setGlobalErrorBanner(`Permission restricted: Your staff account can only manage ${assignedFormatSummary} matches.`);
      return;
    }
    setCancelError(null);
    setCancelReason('Insufficient players or schedule adjustment');
    setCancelRefundPlayers(true);
    setCancelNotifyPlayers(true);
    setCancellingTournament(t);
  };

  const handleConfirmCancelMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancellingTournament || isCancelling) return;
    if (!canStaffAccessTournament(cancellingTournament, isSuperAdmin, staffPermissions)) {
      setCancelError(`Permission restricted: Your staff account can only manage ${assignedFormatSummary} matches.`);
      return;
    }
    setIsCancelling(true);
    setCancelError(null);
    try {
      const res = await cancelTournament(cancellingTournament.id, {
        reason: cancelReason,
        refundJoinedPlayers: cancelRefundPlayers,
        notifyJoinedPlayers: cancelNotifyPlayers
      });
      setSuccessBanner(
        `Match "${cancellingTournament.tournamentName}" cancelled and moved to Cancelled tab (Refunded: ${res.refundedCount}, Notified: ${res.notifiedCount}).`
      );
      setCancellingTournament(null);
      setActiveTab('cancelled');
      onRefreshTournaments();
      setTimeout(() => setSuccessBanner(null), 5500);
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsCancelling(false);
    }
  };

  const handleOpenNotifyModal = async (t: Tournament) => {
    setNotifyError(null);
    setNotifyAudience('non_joined');
    setNotifyPriority('high');
    setNotifyTitle(`Slots Open: ${formatDisplayName(t.tournamentName)}`);
    setNotifyMessage(
      `${formatDisplayName(t.tournamentName)} (${t.mapName}) starts at ${t.matchTime} IST on ${t.matchDate}! Entry: ${t.entryFee === 0 ? 'FREE' : `₹${t.entryFee}`} · Prize: ₹${t.prizePool}. Join before slots fill up!`
    );
    setNotifyJoinedCount(t.registeredCount || 0);
    setNotifyingTournament(t);
    setIsLoadingNotifyCounts(true);
    try {
      const joinedList = await fetchJoinedUsersForTournament(t.id);
      const uniqueJoined = new Set(joinedList.map((p) => p.userId).filter(Boolean));
      setNotifyJoinedCount(uniqueJoined.size || t.registeredCount || 0);
    } catch {
      // keep registeredCount fallback
    } finally {
      setIsLoadingNotifyCounts(false);
    }
  };

  const handleAudiencePresetChange = (audience: 'non_joined' | 'joined' | 'all') => {
    setNotifyAudience(audience);
    if (!notifyingTournament) return;
    const tName = formatDisplayName(notifyingTournament.tournamentName);
    if (audience === 'joined') {
      setNotifyTitle(`Match Reminder: ${tName}`);
      setNotifyMessage(
        `Get ready! Your match ${tName} (${notifyingTournament.mapName}) starts at ${notifyingTournament.matchTime} IST. Keep notifications on for Room ID & Password 15 minutes before start.`
      );
    } else if (audience === 'non_joined') {
      setNotifyTitle(`Slots Open: ${tName}`);
      setNotifyMessage(
        `${tName} (${notifyingTournament.mapName}) starts at ${notifyingTournament.matchTime} IST on ${notifyingTournament.matchDate}! Entry: ${notifyingTournament.entryFee === 0 ? 'FREE' : `₹${notifyingTournament.entryFee}`} · Prize: ₹${notifyingTournament.prizePool}. Join now!`
      );
    } else {
      setNotifyTitle(`Match Update: ${tName}`);
      setNotifyMessage(
        `${tName} (${notifyingTournament.mapName}) — ${notifyingTournament.matchDate} at ${notifyingTournament.matchTime} IST. Entry: ${notifyingTournament.entryFee === 0 ? 'FREE' : `₹${notifyingTournament.entryFee}`} · Prize: ₹${notifyingTournament.prizePool}.`
      );
    }
  };

  const handleSendMatchNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notifyingTournament || isSendingNotify) return;
    setNotifyError(null);
    if (!notifyTitle.trim() || !notifyMessage.trim()) {
      setNotifyError('Notification title and message are required.');
      return;
    }

    setIsSendingNotify(true);
    try {
      const res = await sendMatchTargetedNotification({
        tournament: notifyingTournament,
        audience: notifyAudience,
        title: notifyTitle.trim(),
        message: notifyMessage.trim(),
        priority: notifyPriority
      });
      const audienceText =
        notifyAudience === 'non_joined'
          ? 'non-joined users'
          : notifyAudience === 'joined'
          ? 'joined players'
          : 'all users';
      setSuccessBanner(
        `Match notification sent to ${res.deliveredCount} ${audienceText} for "${formatDisplayName(notifyingTournament.tournamentName)}".`
      );
      setNotifyingTournament(null);
      setTimeout(() => setSuccessBanner(null), 5000);
    } catch (err) {
      setNotifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSendingNotify(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;

    if (!formData.tournamentName.trim()) {
      setErrorMsg('Tournament name is required.');
      return;
    }

    const isTargetAllowed = canStaffAccessTournament(
      {
        format: formData.format,
        mode: formData.mode,
        tournamentName: formData.tournamentName,
        tournamentType: formData.tournamentType,
        totalSlots: formData.totalSlots
      },
      isSuperAdmin,
      staffPermissions
    );
    if (!isTargetAllowed) {
      setErrorMsg(`Permission restricted: Your account is only authorized for ${assignedFormatSummary} matches.`);
      return;
    }

    setIsSaving(true);
    setErrorMsg(null);

    try {
      const { roomId: _omitRoomId, roomPassword: _omitRoomPassword, ...matchDetailsOnly } = formData;
      const rawEntryFee = Math.max(0, Number(matchDetailsOnly.entryFee) || 0);
      const safeEntryFee = matchDetailsOnly.isFreeMatch ? 0 : rawEntryFee;
      const finalIsFreeMatch = safeEntryFee === 0;
      const finalIsSundaySpecial = Boolean(matchDetailsOnly.isSundaySpecial);
      const finalMatchCategory: 'regular' | 'free_match' | 'sunday_special' =
        finalIsSundaySpecial ? 'sunday_special' : finalIsFreeMatch ? 'free_match' : 'regular';
      const trimmedTag = (matchDetailsOnly.specialTag || '').trim();
      const cleanedTag = !finalIsFreeMatch && trimmedTag.toUpperCase() === 'FREE MATCH' ? '' : trimmedTag;
      const finalSpecialTag =
        cleanedTag ||
        (finalIsSundaySpecial ? 'SUNDAY SPECIAL' : finalIsFreeMatch ? 'FREE MATCH' : '');

      const fmtSubmitLower = (matchDetailsOnly.format || '').toLowerCase();
      const isSubmitBooyahOnly =
        fmtSubmitLower.includes('clash squad') ||
        /^cs(\b|_|-)/.test(fmtSubmitLower.trim()) ||
        fmtSubmitLower.includes('lone wolf');
      const finalBooyahEnabled = isSubmitBooyahOnly ? true : Boolean(matchDetailsOnly.booyahPrizeEnabled);
      const finalBooyahPrize = finalBooyahEnabled
        ? Math.max(0, Number(matchDetailsOnly.booyahPrize) || 0)
        : 0;

      const { platformChargePerUser: rawChargePerUser, ...restMatchDetails } = matchDetailsOnly;

      const payloadToSave = {
        ...restMatchDetails,
        entryFee: safeEntryFee,
        booyahPrizeEnabled: finalBooyahEnabled,
        booyahPrize: finalBooyahPrize,
        ...(isSubmitBooyahOnly
          ? {
              booyahPrizeMode: 'per_winner' as const,
              platformChargePerUser: Math.max(0, Number(rawChargePerUser) || 0)
            }
          : {}),
        isFreeMatch: finalIsFreeMatch,
        isSundaySpecial: finalIsSundaySpecial,
        matchCategory: finalMatchCategory,
        specialTag: finalSpecialTag
      };

      if (editingTournament) {
        await updateTournament(editingTournament.id, payloadToSave, 'Edited tournament details');
        setSuccessBanner('Match Updated Successfully!');
      } else {
        await createTournament({
          ...payloadToSave,
          roomId: '',
          roomPassword: '',
          isRoomReleased: false,
          registeredCount: 0,
          createdBy: 'admin'
        });
        setSuccessBanner('Match Created Successfully! Set Room ID & Password anytime in Room Credentials Manager.');
      }
      setIsCreateModalOpen(false);
      setTimeout(() => setSuccessBanner(null), 4500);
      onRefreshTournaments();
    } catch (err) {
      console.error('Match create/update error:', err);
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Error / Success Notification Banners */}
      {globalErrorBanner && (
        <div className="p-4 rounded-xl bg-red-950/40 border border-red-500/40 text-red-300 flex items-center justify-between shadow-lg animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-5 h-5 text-red-400 shrink-0" />
            <span className="text-sm font-bold">{globalErrorBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setGlobalErrorBanner(null)}
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successBanner && (
        <div className="p-4 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 flex items-center justify-between shadow-lg animate-fadeIn">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span className="text-sm font-bold">{successBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessBanner(null)}
            className="p-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Primary Tabs: Game Modes + Free Match + Sunday Special + Quick Create Actions */}
      <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-3">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
          {ALL_TOURNAMENT_MODES.filter((mode) => allowedModes.includes(mode)).map((mode) => {
            const isSelected = activeSectionTab === mode;
            const stats = modeCounts[mode];
            const IconComp = mode === 'BR' ? Trophy : mode === 'CS' ? Swords : Flame;

            return (
              <button
                key={mode}
                type="button"
                onClick={() => handleSelectSectionTab(mode)}
                className={`px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between gap-2 ${
                  isSelected
                    ? mode === 'BR'
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50 shadow-[0_0_15px_rgba(16,185,129,0.18)]'
                      : mode === 'CS'
                      ? 'bg-purple-500/20 text-purple-300 border border-purple-500/50 shadow-[0_0_15px_rgba(168,85,247,0.18)]'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/50 shadow-[0_0_15px_rgba(245,158,11,0.18)]'
                    : 'bg-[#090c13]/80 text-slate-400 hover:text-white border border-slate-800/80 hover:border-slate-700'
                }`}
              >
                <span className="flex items-center gap-1.5 truncate">
                  <IconComp className="w-4 h-4 shrink-0" />
                  <span className="truncate">{mode}</span>
                </span>
                <span className="flex items-center gap-1 font-mono text-[10px] shrink-0">
                  {stats.live > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                      {stats.live}L
                    </span>
                  )}
                  <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
                    {stats.total}
                  </span>
                </span>
              </button>
            );
          })}

          {/* Free Match Tab */}
          <button
            type="button"
            onClick={() => handleSelectSectionTab('Free Match')}
            className={`px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between gap-2 ${
              activeSectionTab === 'Free Match'
                ? 'bg-teal-500/20 text-teal-300 border border-teal-500/50 shadow-[0_0_15px_rgba(20,184,166,0.2)]'
                : 'bg-[#090c13]/80 text-slate-400 hover:text-white border border-slate-800/80 hover:border-slate-700'
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              <Gift className="w-4 h-4 shrink-0 text-teal-400" />
              <span className="truncate">Free Match</span>
            </span>
            <span className="flex items-center gap-1 font-mono text-[10px] shrink-0">
              {specialCounts.freeLive > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                  {specialCounts.freeLive}L
                </span>
              )}
              <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
                {specialCounts.freeTotal}
              </span>
            </span>
          </button>

          {/* Sunday Special Tab */}
          <button
            type="button"
            onClick={() => handleSelectSectionTab('Sunday Special')}
            className={`px-3 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-between gap-2 ${
              activeSectionTab === 'Sunday Special'
                ? 'bg-orange-500/20 text-orange-300 border border-orange-500/50 shadow-[0_0_15px_rgba(249,115,22,0.22)]'
                : 'bg-[#090c13]/80 text-slate-400 hover:text-white border border-slate-800/80 hover:border-slate-700'
            }`}
          >
            <span className="flex items-center gap-1.5 truncate">
              <Sparkles className="w-4 h-4 shrink-0 text-orange-400" />
              <span className="truncate">Sunday Special</span>
            </span>
            <span className="flex items-center gap-1 font-mono text-[10px] shrink-0">
              {specialCounts.sundayLive > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/30">
                  {specialCounts.sundayLive}L
                </span>
              )}
              <span className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
                {specialCounts.sundayTotal}
              </span>
            </span>
          </button>
        </div>

        {/* Separate Quick Create Match Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
          <div className="flex flex-wrap items-center gap-1.5">
            {allowedModes.includes('BR') && (
              <button
                type="button"
                onClick={() => handleOpenCreateForMode('BR')}
                className={`px-3 py-2 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeSectionTab === 'BR'
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-[0_0_15px_rgba(16,185,129,0.3)]'
                    : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                }`}
              >
                <Plus className="w-3.5 h-3.5 stroke-[3]" />
                <span>BR Match Create</span>
              </button>
            )}

            {allowedModes.includes('CS') && (
              <button
                type="button"
                onClick={() => handleOpenCreateForMode('CS')}
                className={`px-3 py-2 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeSectionTab === 'CS'
                    ? 'bg-purple-500 hover:bg-purple-400 text-white shadow-[0_0_15px_rgba(168,85,247,0.35)]'
                    : 'bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 border border-purple-500/30'
                }`}
              >
                <Plus className="w-3.5 h-3.5 stroke-[3]" />
                <span>CS Match Create</span>
              </button>
            )}

            {allowedModes.includes('Lone Wolf') && (
              <button
                type="button"
                onClick={() => handleOpenCreateForMode('Lone Wolf')}
                className={`px-3 py-2 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer ${
                  activeSectionTab === 'Lone Wolf'
                    ? 'bg-amber-500 hover:bg-amber-400 text-black shadow-[0_0_15px_rgba(245,158,11,0.3)]'
                    : 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30'
                }`}
              >
                <Plus className="w-3.5 h-3.5 stroke-[3]" />
                <span>Lone Wolf Create</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleOpenCreateForMode('Free Match')}
              className={`px-3 py-2 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer ${
                activeSectionTab === 'Free Match'
                  ? 'bg-teal-500 hover:bg-teal-400 text-black shadow-[0_0_15px_rgba(20,184,166,0.3)]'
                  : 'bg-teal-500/10 hover:bg-teal-500/20 text-teal-300 border border-teal-500/30'
              }`}
            >
              <Gift className="w-3.5 h-3.5" />
              <span>Free Match Create</span>
            </button>

            <button
              type="button"
              onClick={() => handleOpenCreateForMode('Sunday Special')}
              className={`px-3 py-2 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer ${
                activeSectionTab === 'Sunday Special'
                  ? 'bg-orange-500 hover:bg-orange-400 text-black shadow-[0_0_15px_rgba(249,115,22,0.35)]'
                  : 'bg-orange-500/10 hover:bg-orange-500/20 text-orange-300 border border-orange-500/30'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Sunday Special Create</span>
            </button>
          </div>
          {isFormatScoped && (
            <span className="px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[11px] font-bold">
              Assigned Scope: {assignedFormatSummary}
            </span>
          )}
        </div>
      </div>

      {/* Status Lifecycle Tabs inside Selected Section Tab: Upcoming -> Live -> Completed */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#090c13] rounded-xl border border-slate-800">
          {/* Upcoming Tab */}
          <button
            onClick={() => setActiveTab('upcoming')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'upcoming'
                ? 'bg-purple-600 text-white shadow-[0_0_15px_rgba(147,51,234,0.3)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Trophy className="w-4 h-4" />
            <span>{activeSectionTab} Upcoming ({upcomingTournaments.length})</span>
          </button>

          {/* Live Tab with Pulsing Red Dot */}
          <button
            onClick={() => setActiveTab('live')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'live'
                ? 'bg-red-600 text-white shadow-[0_0_15px_rgba(239,68,68,0.4)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <span className="relative flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500"></span>
            </span>
            <span>{activeSectionTab} Live ({liveTournaments.length})</span>
          </button>

          {/* Completed Tab */}
          <button
            onClick={() => setActiveTab('completed')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'completed'
                ? 'bg-emerald-600 text-white shadow-[0_0_15px_rgba(16,185,129,0.3)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{activeSectionTab} Completed ({completedTournaments.length})</span>
          </button>

          {/* Cancelled Tab */}
          <button
            onClick={() => setActiveTab('cancelled')}
            className={`px-4 py-2 text-xs font-bold rounded-lg transition-all flex items-center gap-2 cursor-pointer ${
              activeTab === 'cancelled'
                ? 'bg-rose-600 text-white shadow-[0_0_15px_rgba(244,63,94,0.3)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <XCircle className="w-4 h-4" />
            <span>{activeSectionTab} Cancelled ({cancelledTournaments.length})</span>
          </button>

          {/* Today's Schedule Filter */}
          <button
            onClick={() => setActiveTab('today')}
            className={`px-3 py-2 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer ${
              activeTab === 'today'
                ? 'bg-slate-700 text-white shadow'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            <span>Today's ({todayTournaments.length})</span>
          </button>
        </div>

        {/* Mode Lifecycle Hint */}
        <div className="text-[11px] font-mono text-slate-400 flex items-center gap-1.5 shrink-0 flex-wrap">
          <span className="px-2 py-1 rounded-lg bg-[#090c13] border border-slate-800 text-purple-300">Upcoming</span>
          <span>→</span>
          <span className="px-2 py-1 rounded-lg bg-[#090c13] border border-slate-800 text-red-400">Live</span>
          <span>→</span>
          <span className="px-2 py-1 rounded-lg bg-[#090c13] border border-slate-800 text-emerald-400">Completed</span>
          <span>/</span>
          <span className="px-2 py-1 rounded-lg bg-[#090c13] border border-slate-800 text-rose-400">Cancelled</span>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        {/* Search Input */}
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search ${activeSectionTab} matches by name, map, format, or ID...`}
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
          />
        </div>

        {/* Date Filter (when Today's tab is selected) */}
        {activeTab === 'today' && (
          <div className="flex items-center gap-2">
            <label className="text-xs font-bold text-slate-400 uppercase tracking-wider shrink-0 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-emerald-400" />
              <span>Date:</span>
            </label>
            <input
              type="date"
              value={selectedDateFilter}
              onChange={(e) => setSelectedDateFilter(e.target.value)}
              className="px-3 py-1.5 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
            />
          </div>
        )}

        {/* Sub-Format / Mode Filter scoped to current Section Tab */}
        <div className="flex items-center gap-2">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
          >
            {(activeSectionTab === 'Free Match' || activeSectionTab === 'Sunday Special') && (
              <>
                <option value="all">All Game Modes</option>
                {allowedModes.includes('BR') && <option value="BR">BR Full Map</option>}
                {allowedModes.includes('CS') && <option value="CS">CS (Clash Squad)</option>}
                {allowedModes.includes('Lone Wolf') && <option value="Lone Wolf">Lone Wolf</option>}
              </>
            )}
            {activeSectionTab === 'BR' && (
              <>
                <option value="all">All Allowed BR Formats</option>
                {allowedFormats.includes('format_br_squad') && <option value="Squad">BR Full Map (Squad)</option>}
                {allowedFormats.includes('format_br_duo') && <option value="Duo">BR Full Map (Duo)</option>}
                {allowedFormats.includes('format_br_solo') && <option value="Solo">BR Full Map (Solo)</option>}
              </>
            )}
            {activeSectionTab === 'CS' && (
              <>
                <option value="all">All Allowed CS Formats</option>
                {allowedFormats.includes('format_cs_1v1') && <option value="1vs1">CS 1vs1 (1 Winner)</option>}
                {allowedFormats.includes('format_cs_2v2') && <option value="2vs2">CS 2vs2 (2 Winners)</option>}
                {allowedFormats.includes('format_cs_4v4') && <option value="4vs4">CS 4vs4 (4 Winners)</option>}
              </>
            )}
            {activeSectionTab === 'Lone Wolf' && (
              <>
                <option value="all">All Allowed Lone Wolf Formats</option>
                {allowedFormats.includes('format_lw_1v1') && <option value="1vs1">Lone Wolf 1vs1 (1 Winner)</option>}
                {allowedFormats.includes('format_lw_2v2') && <option value="2vs2">Lone Wolf 2vs2 (2 Winners)</option>}
              </>
            )}
          </select>
        </div>
      </div>

      {/* Tournaments Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredTournaments.length === 0 ? (
          <div className="col-span-full py-16 text-center text-xs text-slate-500 bg-[#0f131c] rounded-2xl border border-slate-800">
            {activeTab === 'live'
              ? `No live ${activeSectionTab} matches right now. Provide Room ID & Password to make an upcoming ${activeSectionTab} match LIVE.`
              : activeTab === 'completed'
              ? `No completed ${activeSectionTab} match records found.`
              : activeTab === 'cancelled'
              ? `No cancelled ${activeSectionTab} matches found.`
              : activeTab === 'today'
              ? `No ${activeSectionTab} matches scheduled for ${selectedDateFilter}.`
              : `No upcoming ${activeSectionTab} matches found. Click "${
                  activeSectionTab === 'Free Match'
                    ? 'Free Match Create'
                    : activeSectionTab === 'Sunday Special'
                    ? 'Sunday Special Create'
                    : activeSectionTab === 'Lone Wolf'
                    ? 'Lone Wolf Create'
                    : `${activeSectionTab} Match Create`
                }" to add one.`}
          </div>
        ) : (
          filteredTournaments.map((t) => {
            const stLower = (t.tournamentStatus || '').toLowerCase();
            const isCancelled = stLower === 'cancelled';
            const isCompleted = stLower === 'completed';
            const isLive = !isCancelled && !isCompleted && (t.tournamentStatus === 'Live' || Boolean(t.isRoomReleased));
            const isOpen = !isCancelled && !isCompleted && t.tournamentStatus === 'Registration Open';
            const isFull = !isCancelled && !isCompleted && t.tournamentStatus === 'Full';
            const isFreeBadge = isFreeMatchTournament(t);
            const isSundayBadge = isSundaySpecialTournament(t);

            return (
              <div 
                key={t.id}
                className={`rounded-2xl bg-[#0f131c] border transition-all flex flex-col justify-between overflow-hidden group shadow-lg ${
                  isCancelled
                    ? 'border-rose-500/35 bg-[#120b10]'
                    : isLive 
                    ? 'border-red-500/40 shadow-[0_0_20px_rgba(239,68,68,0.15)] ring-1 ring-red-500/20' 
                    : isCompleted
                    ? 'border-emerald-500/30'
                    : isSundayBadge
                    ? 'border-orange-500/35 hover:border-orange-400/60'
                    : isFreeBadge
                    ? 'border-teal-500/35 hover:border-teal-400/60'
                    : 'border-slate-800 hover:border-slate-700'
                }`}
              >
                {/* Header Strip */}
                <div className="p-4 border-b border-slate-800/80 bg-[#090c13]/70">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-purple-400 font-mono truncate">
                      {formatDisplayName(t.format || t.tournamentType)} · {t.gameName || 'Free Fire MAX'}
                    </span>
                    <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded-md tracking-wider flex items-center gap-1 shrink-0 ${
                      isCancelled ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' :
                      isLive ? 'bg-red-500/20 text-red-400 border border-red-500/30' :
                      isOpen ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' :
                      isFull ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30' :
                      isCompleted ? 'bg-slate-800 text-slate-400' :
                      'bg-slate-800/60 text-slate-400'
                    }`}>
                      {isLive && (
                        <span className="h-1.5 w-1.5 rounded-full bg-red-400 animate-pulse" />
                      )}
                      <span>{isCancelled ? 'CANCELLED' : isLive ? 'LIVE' : t.tournamentStatus}</span>
                    </span>
                  </div>

                  {(isFreeBadge || isSundayBadge) && (
                    <div className="flex flex-wrap items-center gap-1.5 mb-1.5">
                      {isSundayBadge && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-orange-500/20 text-orange-300 border border-orange-500/40 text-[9px] font-extrabold uppercase tracking-wider">
                          <Sparkles className="w-2.5 h-2.5" />
                          <span>{t.specialTag || 'SUNDAY SPECIAL'}</span>
                        </span>
                      )}
                      {isFreeBadge && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-500/20 text-teal-300 border border-teal-500/40 text-[9px] font-extrabold uppercase tracking-wider">
                          <Gift className="w-2.5 h-2.5" />
                          <span>FREE MATCH</span>
                        </span>
                      )}
                    </div>
                  )}

                  <h3 className="text-sm font-bold text-white tracking-wide line-clamp-1 group-hover:text-emerald-400 transition-colors">
                    {formatDisplayName(t.tournamentName)}
                  </h3>

                  <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-2">
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-emerald-400" />
                      {t.mapName}
                    </span>
                    <span>·</span>
                    <span className="flex items-center gap-1 font-mono">
                      <Clock className="w-3 h-3 text-slate-400" />
                      {t.matchDate} at {t.matchTime} IST
                    </span>
                  </div>

                  {/* Room Credentials Status Badge */}
                  {isCancelled ? (
                    <div className="mt-2.5 p-2 rounded-xl bg-rose-950/30 border border-rose-500/30 text-[11px] text-rose-300">
                      <strong>Reason:</strong> {t.cancellationReason || 'Match cancelled by Admin'}
                    </div>
                  ) : t.roomId && t.isRoomReleased ? (
                    <div className="mt-2.5 p-2 rounded-xl bg-purple-950/30 border border-purple-500/30 flex items-center justify-between text-xs font-mono">
                      <span className="text-purple-300">Room: <strong className="text-white">{t.roomId}</strong></span>
                      <span className="text-purple-300">Pass: <strong className="text-white">{t.roomPassword || '—'}</strong></span>
                      <span className="text-[10px] uppercase font-bold text-emerald-400">Released</span>
                    </div>
                  ) : (
                    <div className="mt-2.5 space-y-1">
                      <MatchCountdown matchDate={t.matchDate} matchTime={t.matchTime} status={t.tournamentStatus} />
                      <div className="text-[10px] text-amber-300/90 font-mono leading-snug">
                        Room ID & Password will be published 15 minutes before match start ({t.matchDate} {t.matchTime} IST).
                      </div>
                    </div>
                  )}
                </div>

                {/* Body Metrics */}
                <div className="p-4 space-y-3">
                  {(() => {
                    const isBooyah = isBooyahPrizeMatch(t);
                    const booyahBreakdown = getBooyahPayoutBreakdown(t);
                    const winnerTeamSize = booyahBreakdown.winnerCount;
                    const perWinnerVal = booyahBreakdown.perWinner;
                    const totalBooyahPayout = booyahBreakdown.totalPayout;
                    const hasBrBooyah = !isBooyah && Boolean(t.booyahPrizeEnabled) && Number(t.booyahPrize || 0) > 0;
                    return (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-3 gap-2 py-2 px-3 rounded-xl bg-[#090c13] border border-slate-800/80 text-center">
                          <div>
                            <div className="text-[10px] uppercase font-bold text-slate-500">Entry Fee</div>
                            <div className="text-xs font-bold text-slate-200 mt-0.5 font-mono">
                              {t.entryFee === 0 ? 'FREE' : `₹${t.entryFee}`}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] uppercase font-bold text-slate-500">
                              Prize Pool
                            </div>
                            <div className="text-xs font-bold text-emerald-400 mt-0.5 font-mono">
                              ₹{t.prizePool}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] uppercase font-bold text-slate-500">
                              {isBooyah ? 'Booyah Prize' : 'Per Kill'}
                            </div>
                            <div className="text-xs font-bold text-amber-400 mt-0.5 font-mono">
                              {isBooyah ? (winnerTeamSize > 1 ? `₹${perWinnerVal} each` : `₹${perWinnerVal}`) : `₹${t.perKillReward}`}
                            </div>
                          </div>
                        </div>
                        {isBooyah && (
                          <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px]">
                            <span className="text-amber-300 font-bold flex items-center gap-1.5">
                              <Crown className="w-3.5 h-3.5 text-amber-400" />
                              {winnerTeamSize} Winner{winnerTeamSize > 1 ? 's' : ''} · ₹{perWinnerVal} / user
                            </span>
                            <span className="font-mono font-bold text-emerald-300">Payout ₹{totalBooyahPayout}</span>
                          </div>
                        )}
                        {hasBrBooyah && (
                          <div className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[11px]">
                            <span className="text-amber-300 font-bold flex items-center gap-1.5">
                              <Crown className="w-3.5 h-3.5 text-amber-400" />
                              Booyah Prize Enabled
                            </span>
                            <span className="font-mono font-bold text-amber-200">₹{t.booyahPrize}</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Slots Progress & Match Details (Players + Rules) Buttons */}
                  <div>
                    <div className="flex items-center justify-between text-[11px] mb-1">
                      <span className="text-slate-400 flex items-center gap-1">
                        <Users className="w-3 h-3 text-slate-500" />
                        <span>Joined: <strong className="text-white">{t.registeredCount}</strong> · Available: <strong className="text-emerald-400">{Math.max(0, (t.totalSlots || 48) - (t.registeredCount || 0))}</strong></span>
                      </span>
                      <span className="font-mono font-bold text-white">
                        {t.registeredCount} / {t.totalSlots}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                      <div 
                        className="h-full bg-emerald-500 rounded-full transition-all"
                        style={{ width: `${Math.min(100, (t.registeredCount / t.totalSlots) * 100)}%` }}
                      />
                    </div>

                    {/* Dedicated Buttons for Match Details: Tab 1 (Players) & Tab 2 (Rules) */}
                    <div className="mt-2.5 grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleOpenJoinedUsersModal(t, 'players')}
                        className="py-1.5 px-2.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/30 rounded-lg text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Users className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">Players</span>
                        </span>
                        <span className="font-mono font-bold bg-blue-500/25 px-1.5 py-0.5 rounded text-[10px]">
                          {t.registeredCount}/{t.totalSlots}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenJoinedUsersModal(t, 'rules')}
                        className="py-1.5 px-2.5 bg-purple-500/10 hover:bg-purple-500/20 text-purple-300 border border-purple-500/30 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <BookOpen className="w-3.5 h-3.5 shrink-0" />
                        <span>Match Rules</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Card Action Footer */}
                <div className="p-3 border-t border-slate-800/80 bg-[#090c13]/50 flex flex-col gap-2">
                  {isCompleted ? (
                    /* Completed Match: Strictly locked against modifications. ONLY DELETE BUTTON allowed */
                    <div className="flex items-center justify-between p-1 bg-slate-900/60 border border-slate-800 rounded-xl">
                      <div className="flex items-center gap-1.5 text-xs text-slate-400 font-semibold px-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                        <span>Completed Match (Locked)</span>
                      </div>
                      <button
                        onClick={() => setTournamentToDelete(t)}
                        className="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-white border border-red-500/30 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm"
                        title="Permanently Delete Completed Match"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  ) : isCancelled ? (
                    /* Cancelled Match: Locked + Delete Button */
                    <div className="flex items-center justify-between p-1 bg-rose-950/20 border border-rose-500/30 rounded-xl">
                      <div className="flex items-center gap-1.5 text-xs text-rose-300 font-semibold px-2">
                        <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                        <span>Cancelled Match</span>
                      </div>
                      <button
                        onClick={() => setTournamentToDelete(t)}
                        className="px-3 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-white border border-red-500/30 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-sm"
                        title="Permanently Delete Cancelled Match"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      {/* Primary Tab-Specific Action Buttons */}
                      {isLive ? (
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleOpenLiveResults(t)}
                            className="flex-1 px-3 py-2 bg-gradient-to-r from-red-600 to-amber-600 hover:from-red-500 hover:to-amber-500 text-white font-bold text-xs rounded-xl shadow-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Crosshair className="w-4 h-4" />
                            <span>Update Kills & Pay Wallet</span>
                          </button>
                          <button
                            onClick={() => handleOpenRoomModal(t)}
                            className="px-3 py-2 bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/30 rounded-xl text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                            title="Edit Room ID & Password"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Room</span>
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleOpenRoomModal(t)}
                            className="flex-1 px-3 py-2 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <KeyRound className="w-4 h-4 shrink-0" />
                            <span>Set Room ID & Pass (Go LIVE)</span>
                          </button>
                          {canGoLiveWithoutRoom(t) && (
                            <button
                              type="button"
                              disabled={settingLiveWithoutRoomId === t.id}
                              onClick={() => handleGoLiveWithoutRoom(t)}
                              className="px-3 py-2 bg-gradient-to-r from-red-600 to-orange-600 hover:from-red-500 hover:to-orange-500 text-white font-bold text-xs rounded-xl shadow-md transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0 disabled:opacity-50"
                              title="Go LIVE directly without Room ID & Password (Free Match / Sunday Special only)"
                            >
                              {settingLiveWithoutRoomId === t.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Flame className="w-3.5 h-3.5" />
                              )}
                              <span>{settingLiveWithoutRoomId === t.id ? 'Going LIVE...' : 'Go LIVE'}</span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Secondary Management Row: Edit, Notify (Joined / Non-Joined), Cancel Match, Delete */}
                      <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-slate-800/40 flex-wrap">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(t)}
                            className="px-2 py-1 text-slate-300 hover:text-white bg-slate-800/70 hover:bg-slate-800 rounded-lg text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                            title="Edit Match"
                          >
                            <Edit className="w-3 h-3" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenNotifyModal(t)}
                            className="px-2 py-1 text-sky-300 hover:text-white bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 rounded-lg text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                            title="Send Notification to Non-Joined or Joined Players"
                          >
                            <Bell className="w-3 h-3" />
                            <span>Notify</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleOpenCancelModal(t)}
                            className="px-2 py-1 text-amber-300 hover:text-white bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                            title="Cancel Match & Move to Cancelled Tab"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>Cancel</span>
                          </button>
                        </div>

                        {/* Delete Match Button (Triggers In-App Modal) */}
                        <button
                          type="button"
                          onClick={() => setTournamentToDelete(t)}
                          className="px-2 py-1 text-red-400 hover:text-white hover:bg-red-500/20 border border-red-500/30 rounded-lg text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                          title="Permanently Delete Match"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* ======================================================== */}
      {/* 1. IN-APP MATCH DELETE CONFIRMATION MODAL ("Notice")    */}
      {/* ======================================================== */}
      {tournamentToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0f131c] border border-red-500/40 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-start gap-3">
              <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-2xl text-red-400 shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Permanently Delete Match?</h3>
                <p className="text-xs text-slate-400 mt-0.5">Kya aap is match ko delete karna chahte hain?</p>
              </div>
            </div>

            {/* Target Match Details Box */}
            <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-2 text-xs">
              <div className="font-bold text-white text-sm">
                {tournamentToDelete.tournamentName}
              </div>
              <div className="flex items-center gap-2 text-slate-400 font-mono text-[11px]">
                <span>ID: {tournamentToDelete.id}</span>
                <span>·</span>
                <span>{tournamentToDelete.matchDate} at {tournamentToDelete.matchTime}</span>
              </div>
              <div className="flex items-center gap-3 text-slate-300 font-mono pt-1 border-t border-slate-800">
                <span>Entry: ₹{tournamentToDelete.entryFee}</span>
                <span>Prize: ₹{tournamentToDelete.prizePool}</span>
                <span>Slots: {tournamentToDelete.registeredCount}/{tournamentToDelete.totalSlots}</span>
              </div>
            </div>

            {/* Notice / Warning Box */}
            <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/30 text-xs text-amber-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <strong>Notice:</strong> Yeh match Firestore database se permanently delete ho jayega. Registered players ka account aur wallet balance safe rahega.
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setTournamentToDelete(null)}
                disabled={isDeleting}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-xl shadow-lg transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Deleting Match...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-4 h-4" />
                    <span>Yes, Delete Match</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 2. SET ROOM ID & PASS MODAL (AUTOMATICALLY SETS LIVE)    */}
      {/* ======================================================== */}
      {roomModalTournament && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0f131c] border border-purple-500/40 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-purple-500/10 border border-purple-500/30 rounded-xl text-purple-400">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Set Room ID & Password</h3>
                  <p className="text-xs text-slate-400 truncate max-w-[220px]">
                    {roomModalTournament.tournamentName}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setRoomModalTournament(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Dynamic Match Start Time & Security Notice */}
            <div className="p-3 bg-amber-950/30 border border-amber-500/30 rounded-xl text-xs text-amber-300 space-y-1">
              <div className="font-bold flex items-center gap-1.5 text-amber-400">
                <Clock className="w-4 h-4 shrink-0" />
                <span>Before Release (Player View):</span>
              </div>
              <p className="font-mono text-[11px] text-amber-200">
                "Room ID & Password will be published 15 minutes before match start ({roomModalTournament.matchDate} {roomModalTournament.matchTime} IST)."
              </p>
              <p className="text-[11px] text-slate-400 pt-1">
                When you click <strong>Release & Set LIVE</strong>, the match becomes Live and only joined players can access room credentials.
              </p>
            </div>

            {roomModalError && (
              <div className="p-3 bg-red-950/40 border border-red-500/40 rounded-xl text-xs text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{roomModalError}</span>
              </div>
            )}

            <form onSubmit={handleSaveRoomAndSetLive} className="space-y-4">
              {canGoLiveWithoutRoom(roomModalTournament) && (
                <div className="p-2.5 rounded-xl bg-teal-500/10 border border-teal-500/30 text-[11px] text-teal-300">
                  <strong>{isSundaySpecialTournament(roomModalTournament) ? 'Sunday Special' : 'Free Match'}:</strong>{' '}
                  Room ID &amp; Password are optional. You can leave both blank and click <strong>Go LIVE (No Room)</strong>, or enter credentials now.
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Custom Room ID {canGoLiveWithoutRoom(roomModalTournament) ? '(Optional)' : '*'}
                </label>
                <input
                  type="text"
                  value={roomModalRoomId}
                  onChange={(e) => setRoomModalRoomId(e.target.value)}
                  placeholder="e.g. 7492019"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-sm font-mono font-bold text-white focus:outline-none focus:border-purple-500"
                  required={!canGoLiveWithoutRoom(roomModalTournament)}
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Room Password {canGoLiveWithoutRoom(roomModalTournament) ? '(Optional)' : '*'}
                </label>
                <div className="relative">
                  <input
                    type={showRoomPass ? 'text' : 'password'}
                    value={roomModalPassword}
                    onChange={(e) => setRoomModalPassword(e.target.value)}
                    placeholder="e.g. 1234 or battle"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-sm font-mono font-bold text-white focus:outline-none focus:border-purple-500 pr-10"
                    required={!canGoLiveWithoutRoom(roomModalTournament)}
                  />
                  <button
                    type="button"
                    onClick={() => setShowRoomPass(!showRoomPass)}
                    className="absolute inset-y-0 right-3 flex items-center text-slate-500 hover:text-slate-300"
                  >
                    {showRoomPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRoomModalTournament(null)}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSavingRoom}
                  onClick={handleSaveRoomDraft}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-purple-300 border border-purple-500/30 text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Draft (Keep Hidden)</span>
                </button>
                <button
                  type="submit"
                  disabled={isSavingRoom}
                  className="px-4 py-2 bg-gradient-to-r from-red-600 to-purple-600 hover:from-red-500 hover:to-purple-500 text-white font-bold text-xs rounded-xl shadow-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingRoom ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Setting LIVE...</span>
                    </>
                  ) : (
                    <>
                      <Flame className="w-4 h-4" />
                      <span>
                        {canGoLiveWithoutRoom(roomModalTournament) && !roomModalRoomId.trim() && !roomModalPassword.trim()
                          ? 'Go LIVE (No Room)'
                          : 'Release & Set LIVE'}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 3. LIVE MATCH JOINED USERS & KILL UPDATER MODAL          */}
      {/* ======================================================== */}
      {liveResultsTournament && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0f131c] border border-amber-500/40 rounded-2xl max-w-4xl w-full p-6 space-y-5 shadow-2xl max-h-[92vh] overflow-y-auto">
            {/* Header */}
            {(() => {
              const modeLabel = getTournamentModeTab(liveResultsTournament);
              const isClashOrLone = isBooyahPrizeMatch(liveResultsTournament);
              const booyahBreakdown = getBooyahPayoutBreakdown(liveResultsTournament);
              const booyahPrizeVal = booyahBreakdown.totalPayout;
              const teamWinnerLimit = booyahBreakdown.winnerCount;
              const perWinnerShare = booyahBreakdown.perWinner;
              const selectedWinnersCount = livePlayers.filter(
                (p) => p.rank === 1 && (p.positionPrize || 0) > 0
              ).length;

              return (
                <>
                  {/* Header */}
                  <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                    <div className="flex items-center gap-3">
                      <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-2xl text-amber-400">
                        {isClashOrLone ? <Crown className="w-6 h-6 text-amber-400" /> : <Crosshair className="w-6 h-6" />}
                      </div>
                      <div>
                        <h3 className="text-base font-bold text-white flex items-center gap-2">
                          <span>{isClashOrLone ? `${modeLabel} Winner & Prize Distributor` : 'Joined Players & Kill Updater'}</span>
                          <span className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${
                            isClashOrLone ? 'bg-amber-500/20 text-amber-400 border-amber-500/30' : 'bg-red-500/20 text-red-400 border-red-500/30'
                          }`}>
                            {isClashOrLone ? `${modeLabel} ${teamWinnerLimit}V${teamWinnerLimit} PRIZE MODE` : 'LIVE MATCH'}
                          </span>
                        </h3>
                        <p className="text-xs text-slate-400">
                          {formatDisplayName(liveResultsTournament.tournamentName)} · {isClashOrLone ? (
                            <>Pool: <strong className="text-emerald-400">₹{booyahBreakdown.prizePool}</strong> · Booyah: <strong className="text-amber-400">₹{perWinnerShare}</strong> each · {teamWinnerLimit} Winner{teamWinnerLimit > 1 ? 's' : ''} (Total Payout: <strong className="text-emerald-400">₹{booyahPrizeVal}</strong>)</>
                          ) : (
                            <>Per Kill: <strong className="text-amber-400">₹{liveResultsTournament.perKillReward}</strong> · Pool: <strong className="text-emerald-400">₹{liveResultsTournament.prizePool}</strong></>
                          )}
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={() => setLiveResultsTournament(null)}
                      className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Mode Information Callout */}
                  {isClashOrLone && (
                    <div className="p-3 bg-amber-950/20 border border-amber-500/30 rounded-xl text-xs text-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <Crown className="w-4 h-4 text-amber-400 shrink-0" />
                        <div>
                          {teamWinnerLimit === 1 ? (
                            <>
                              <strong>{modeLabel} 1vs1 Mode (1 Winner):</strong> Select <strong>1 Winner</strong> below. Booyah prize <strong className="text-emerald-400">₹{perWinnerShare}</strong> goes to their winning wallet.
                            </>
                          ) : (
                            <>
                              <strong>{modeLabel} {teamWinnerLimit}vs{teamWinnerLimit} Mode ({teamWinnerLimit} Winners):</strong> Select <strong>{teamWinnerLimit} Winning Team Players</strong> below. Each winner gets <strong className="text-emerald-400">₹{perWinnerShare}</strong> (<strong className="text-emerald-400">₹{perWinnerShare} × {teamWinnerLimit} = ₹{booyahPrizeVal}</strong> total payout)!
                            </>
                          )}
                        </div>
                      </div>
                      <div className={`px-2.5 py-1 rounded-lg font-mono font-bold text-[11px] shrink-0 border ${
                        selectedWinnersCount === teamWinnerLimit
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : 'bg-slate-900 text-amber-300 border-amber-500/30'
                      }`}>
                        Winners: {selectedWinnersCount} / {teamWinnerLimit}
                      </div>
                    </div>
                  )}

                  {winnerSelectionWarning && (
                    <div className="p-3 bg-red-950/40 border border-red-500/40 rounded-xl text-xs text-red-300 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                        <span>{winnerSelectionWarning}</span>
                      </div>
                      <button type="button" onClick={() => setWinnerSelectionWarning(null)} className="text-red-300 hover:text-white font-bold px-2">
                        ✕
                      </button>
                    </div>
                  )}

                  {/* Quick Add Player (if a player joined offline or was registered manually) */}
                  <form onSubmit={handleAddManualPlayer} className="p-3 bg-[#090c13] border border-slate-800 rounded-xl flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                      <UserPlus className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Add Participant:</span>
                    </span>
                    <input
                      type="text"
                      placeholder="Free Fire IGN / Player Name"
                      value={newPlayerIgn}
                      onChange={(e) => setNewPlayerIgn(e.target.value)}
                      className="px-3 py-1.5 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 flex-1 min-w-[160px]"
                    />
                    <input
                      type="text"
                      placeholder="Free Fire UID (optional)"
                      value={newPlayerGameUid}
                      onChange={(e) => setNewPlayerGameUid(e.target.value)}
                      className="px-3 py-1.5 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 w-40"
                    />
                    <button
                      type="submit"
                      className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-lg transition-colors cursor-pointer"
                    >
                      + Add Player
                    </button>
                  </form>

                  {/* Players Table */}
                  {isLoadingPlayers ? (
                    <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                      <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                      <span>Loading joined tournament players...</span>
                    </div>
                  ) : livePlayers.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500 bg-[#090c13] rounded-xl border border-slate-800 space-y-2">
                      <p>No joined players found for this match yet.</p>
                      <p className="text-slate-400">Use the form above to add participants manually, or ensure players join from the User App.</p>
                    </div>
                  ) : (
                    <div className="border border-slate-800 rounded-xl overflow-hidden bg-[#090c13]">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 bg-[#0f131c] text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                            <th className="py-3 px-4">Player / Free Fire IGN</th>
                            {isClashOrLone ? (
                              <>
                                <th className="py-3 px-4 text-center">Booyah Winner Selection ({teamWinnerLimit} Max)</th>
                                <th className="py-3 px-4 text-right">Winner Share (₹)</th>
                              </>
                            ) : (
                              <>
                                <th className="py-3 px-4">Kills</th>
                                <th className="py-3 px-4">Rank / Position</th>
                                <th className="py-3 px-4 text-right">Position Reward</th>
                              </>
                            )}
                            <th className="py-3 px-4 text-right">Calculated Payout</th>
                            <th className="py-3 px-4 text-center">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60 font-mono">
                          {livePlayers.map((player) => {
                            const perKill = isClashOrLone ? 0 : (player.perKillReward || liveResultsTournament.perKillReward || 20);
                            const killPrize = (player.kills || 0) * perKill;
                            const totalPrize = isClashOrLone ? (player.positionPrize || 0) : (killPrize + (player.positionPrize || 0));
                            const isBooyahWinner = player.rank === 1 && (player.positionPrize || 0) > 0;

                            return (
                              <tr key={player.userId} className={`transition-colors ${isBooyahWinner ? 'bg-amber-500/10' : 'hover:bg-slate-800/30'}`}>
                                {/* Name & FF UID */}
                                <td className="py-3 px-4 font-sans">
                                  <div className="font-bold text-white flex items-center gap-1.5">
                                    {isBooyahWinner && <Crown className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                                    <span>{player.freeFireName}</span>
                                  </div>
                                  <div className="text-[11px] text-slate-400 font-mono">
                                    FF UID: {player.freeFireUid}
                                  </div>
                                </td>

                                {isClashOrLone ? (
                                  <>
                                    {/* Booyah Winner Selector Button (Single for 1v1, Multi-Select for 2v2 / 4v4 with Auto Split) */}
                                    <td className="py-3 px-4 text-center">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setWinnerSelectionWarning(null);
                                          if (teamWinnerLimit === 1) {
                                            // 1vs1: Single winner gets full prize
                                            setLivePlayers((prev) =>
                                              prev.map((p) => {
                                                if (p.userId === player.userId) {
                                                  return {
                                                    ...p,
                                                    rank: 1,
                                                    positionPrize: perWinnerShare,
                                                    finalPrize: perWinnerShare,
                                                    kills: 0,
                                                    perKillReward: 0
                                                  };
                                                }
                                                return {
                                                  ...p,
                                                  rank: 2,
                                                  positionPrize: 0,
                                                  finalPrize: 0,
                                                  kills: 0,
                                                  perKillReward: 0
                                                };
                                              })
                                            );
                                          } else {
                                            // 2vs2 / 4vs4: Toggle up to teamWinnerLimit winners, each gets perWinnerShare
                                            setLivePlayers((prev) => {
                                              const currentlyWinner = player.rank === 1 && (player.positionPrize || 0) > 0;
                                              const currentWinnerCount = prev.filter(
                                                (p) => p.rank === 1 && (p.positionPrize || 0) > 0
                                              ).length;

                                              if (!currentlyWinner && currentWinnerCount >= teamWinnerLimit) {
                                                setWinnerSelectionWarning(
                                                  `${modeLabel} ${teamWinnerLimit}vs${teamWinnerLimit} allows maximum ${teamWinnerLimit} winners (₹${perWinnerShare} each). Deselect an existing winner first.`
                                                );
                                                return prev;
                                              }

                                              return prev.map((p) => {
                                                if (p.userId !== player.userId) return p;
                                                if (currentlyWinner) {
                                                  return {
                                                    ...p,
                                                    rank: 2,
                                                    positionPrize: 0,
                                                    finalPrize: 0,
                                                    kills: 0,
                                                    perKillReward: 0
                                                  };
                                                }
                                                return {
                                                  ...p,
                                                  rank: 1,
                                                  positionPrize: perWinnerShare,
                                                  finalPrize: perWinnerShare,
                                                  kills: 0,
                                                  perKillReward: 0
                                                };
                                              });
                                            });
                                          }
                                        }}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 mx-auto cursor-pointer ${
                                          isBooyahWinner 
                                            ? 'bg-amber-500 text-black shadow-[0_0_12px_rgba(245,158,11,0.4)]' 
                                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                                        }`}
                                      >
                                        <Crown className="w-3.5 h-3.5" />
                                        <span>
                                          {isBooyahWinner
                                            ? teamWinnerLimit > 1
                                              ? `★ Winner (₹${player.positionPrize})`
                                              : '★ Booyah Winner (#1)'
                                            : teamWinnerLimit > 1
                                            ? `Select Winner (+₹${perWinnerShare})`
                                            : 'Set as Winner'}
                                        </span>
                                      </button>
                                    </td>

                                    {/* Booyah Prize Amount */}
                                    <td className="py-3 px-4 text-right">
                                      <div className="flex items-center justify-end gap-1 font-bold text-white">
                                        <span className="text-slate-500">₹</span>
                                        <input
                                          type="number"
                                          min={0}
                                          value={player.positionPrize || 0}
                                          onChange={(e) => {
                                            const val = Number(e.target.value);
                                            handlePlayerRankChange(player.userId, val > 0 ? 1 : 2, val);
                                          }}
                                          className="w-20 px-2 py-1 bg-[#0f131c] border border-slate-700 rounded-lg text-xs font-bold text-white text-right focus:outline-none focus:border-amber-500"
                                        />
                                      </div>
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    {/* Kills input with + / - steppers */}
                                    <td className="py-3 px-4">
                                      <div className="flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => handlePlayerKillChange(player.userId, -1)}
                                          className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold flex items-center justify-center cursor-pointer"
                                        >
                                          -
                                        </button>
                                        <span className="w-8 text-center font-bold text-amber-400 text-sm">
                                          {player.kills}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handlePlayerKillChange(player.userId, 1)}
                                          className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 text-white font-bold flex items-center justify-center cursor-pointer"
                                        >
                                          +
                                        </button>
                                        <span className="text-[10px] text-slate-500 font-sans ml-1">
                                          (₹{killPrize})
                                        </span>
                                      </div>
                                    </td>

                                    {/* Rank Select */}
                                    <td className="py-3 px-4">
                                      <select
                                        value={player.rank || 1}
                                        onChange={(e) => {
                                          const newRank = Number(e.target.value);
                                          let suggestedPrize = player.positionPrize || 0;
                                          if (newRank === 1) suggestedPrize = 500;
                                          else if (newRank === 2) suggestedPrize = 300;
                                          else if (newRank === 3) suggestedPrize = 150;
                                          handlePlayerRankChange(player.userId, newRank, suggestedPrize);
                                        }}
                                        className="px-2 py-1 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-slate-200 cursor-pointer focus:outline-none"
                                      >
                                        <option value={1}>#1 (Booyah / Winner)</option>
                                        <option value={2}>#2 (Runner-Up)</option>
                                        <option value={3}>#3 (3rd Place)</option>
                                        <option value={4}>#4</option>
                                        <option value={5}>#5</option>
                                        <option value={6}>#6</option>
                                        <option value={7}>#7</option>
                                        <option value={8}>#8</option>
                                        <option value={9}>#9</option>
                                        <option value={10}>#10</option>
                                      </select>
                                    </td>

                                    {/* Rank Reward Input */}
                                    <td className="py-3 px-4 text-right">
                                      <div className="flex items-center justify-end gap-1">
                                        <span className="text-slate-500">₹</span>
                                        <input
                                          type="number"
                                          min={0}
                                          value={player.positionPrize || 0}
                                          onChange={(e) => {
                                            handlePlayerRankChange(player.userId, player.rank || 1, Number(e.target.value));
                                          }}
                                          className="w-20 px-2 py-1 bg-[#0f131c] border border-slate-700 rounded-lg text-xs font-bold text-white text-right focus:outline-none focus:border-emerald-500"
                                        />
                                      </div>
                                    </td>
                                  </>
                                )}

                                {/* Calculated Total Prize */}
                                <td className="py-3 px-4 text-right">
                                  <span className={`px-2.5 py-1 rounded-lg text-xs font-bold border ${
                                    isBooyahWinner
                                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 font-bold'
                                      : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                                  }`}>
                                    ₹{totalPrize}
                                  </span>
                                </td>

                                {/* Payout Status */}
                                <td className="py-3 px-4 text-center">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                                    player.payoutStatus === 'Paid'
                                      ? 'bg-emerald-500/20 text-emerald-400'
                                      : 'bg-amber-500/20 text-amber-400'
                                  }`}>
                                    {player.payoutStatus || 'Unpaid'}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Bottom Summary Bar & Complete Action */}
                  <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-4 text-xs font-mono">
                      <div>
                        <span className="text-slate-400">Total Players: </span>
                        <strong className="text-white text-sm">{livePlayers.length}</strong>
                      </div>
                      {!isClashOrLone && (
                        <div>
                          <span className="text-slate-400">Total Kills: </span>
                          <strong className="text-amber-400 text-sm">
                            {livePlayers.reduce((sum, p) => sum + (p.kills || 0), 0)}
                          </strong>
                        </div>
                      )}
                      <div>
                        <span className="text-slate-400">Total Wallet Payout: </span>
                        <strong className="text-emerald-400 text-sm">
                          ₹{livePlayers.reduce((sum, p) => sum + (p.finalPrize || 0), 0)}
                        </strong>
                      </div>
                    </div>

                    {/* Submit & Move to Completed Button */}
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setLiveResultsTournament(null)}
                        className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={isSubmittingKills || livePlayers.length === 0}
                        onClick={handleSubmitKillsAndCompleteMatch}
                        className="px-5 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-black font-bold text-xs rounded-xl shadow-[0_0_15px_rgba(16,185,129,0.3)] transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        {isSubmittingKills ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Crediting Wallets & Completing...</span>
                          </>
                        ) : (
                          <>
                            <Coins className="w-4 h-4" />
                            <span>{isClashOrLone ? 'Pay Booyah Prize (Mark Completed)' : 'Update Kills & Pay Wallet (Mark Completed)'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 4. CREATE / EDIT TOURNAMENT MODAL                        */}
      {/* ======================================================== */}
      {isCreateModalOpen && (() => {
        const isSpecialContext = createContextMode === 'Free Match' || createContextMode === 'Sunday Special';
        const modalModeLabel = createContextMode;
        const modalBaseMode: TournamentModeTab =
          createContextMode === 'BR' || createContextMode === 'CS' || createContextMode === 'Lone Wolf'
            ? createContextMode
            : (allowedModes[0] || 'BR');
        const modalDefaultFormat = getDefaultFormatForMode(modalBaseMode, allowedFormats);
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <div className={`p-2 rounded-xl border ${
                  formData.isSundaySpecial
                    ? 'bg-orange-500/15 text-orange-400 border-orange-500/30'
                    : formData.isFreeMatch
                    ? 'bg-teal-500/15 text-teal-400 border-teal-500/30'
                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                }`}>
                  {formData.isSundaySpecial ? (
                    <Sparkles className="w-5 h-5" />
                  ) : formData.isFreeMatch ? (
                    <Gift className="w-5 h-5" />
                  ) : (
                    <Trophy className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {editingTournament ? `Edit ${modalModeLabel} Match` : `Create New ${modalModeLabel} Match`}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Saves directly to Firestore with 100% Android User App compatibility
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsCreateModalOpen(false);
                }}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 bg-red-950/40 border border-red-500/30 rounded-xl text-xs text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Special Category Flags: Free Match & Sunday Special */}
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-teal-500/5 border border-teal-500/25 cursor-pointer hover:border-teal-400/50 transition-colors">
                  <div className="flex items-center gap-2">
                    <Gift className="w-4 h-4 text-teal-400 shrink-0" />
                    <div>
                      <div className="text-xs font-bold text-teal-300">Free Match (₹0 Entry)</div>
                      <div className="text-[10px] text-slate-400">Shows in Free Match section</div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={formData.isFreeMatch}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setFormData((prev) => {
                        const fmtL = (prev.format || '').toLowerCase();
                        const isPrevBooyah =
                          fmtL.includes('clash squad') ||
                          /^cs(\b|_|-)/.test(fmtL.trim()) ||
                          fmtL.includes('lone wolf');
                        const nextFee = checked ? 0 : (prev.entryFee === 0 ? 50 : prev.entryFee);
                        const nextCharge = isPrevBooyah
                          ? checked
                            ? 0
                            : (prev.platformChargePerUser || 10)
                          : prev.platformChargePerUser;
                        const nextMetrics = isPrevBooyah
                          ? calculateCsBooyahMetrics({
                              entryFee: nextFee,
                              totalSlots: Math.max(0, Number(prev.totalSlots) || 0),
                              chargePerUser: nextCharge,
                              customPrizePool: checked ? Math.max(0, Number(prev.prizePool) || 0) : undefined
                            })
                          : null;
                        return {
                          ...prev,
                          isFreeMatch: checked,
                          entryFee: nextFee,
                          ...(isPrevBooyah && nextMetrics
                            ? {
                                platformChargePerUser: nextCharge,
                                prizePool: nextMetrics.effectivePrizePool,
                                booyahPrize: nextMetrics.booyahPrizePerWinner,
                                perKillReward: 0
                              }
                            : {}),
                          matchCategory: prev.isSundaySpecial ? 'sunday_special' : checked ? 'free_match' : 'regular',
                          specialTag: prev.isSundaySpecial ? 'SUNDAY SPECIAL' : checked ? 'FREE MATCH' : '',
                          tournamentName: buildMatchTitle(prev.format, prev.matchNumber || 1, {
                            isFreeMatch: checked,
                            isSundaySpecial: prev.isSundaySpecial
                          })
                        };
                      });
                    }}
                    className="w-4 h-4 accent-teal-500 rounded cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-orange-500/5 border border-orange-500/25 cursor-pointer hover:border-orange-400/50 transition-colors">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-orange-400 shrink-0" />
                    <div>
                      <div className="text-xs font-bold text-orange-300">Sunday Special</div>
                      <div className="text-[10px] text-slate-400">Next Sunday featured match</div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={formData.isSundaySpecial}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      const nextSun = getNextSundayISTDateString();
                      setFormData((prev) => ({
                        ...prev,
                        isSundaySpecial: checked,
                        matchDate: checked && !editingTournament ? nextSun : prev.matchDate,
                        matchCategory: checked ? 'sunday_special' : prev.isFreeMatch ? 'free_match' : 'regular',
                        specialTag: checked ? 'SUNDAY SPECIAL' : prev.isFreeMatch ? 'FREE MATCH' : '',
                        tournamentName: buildMatchTitle(prev.format, prev.matchNumber || 1, {
                          isFreeMatch: prev.isFreeMatch,
                          isSundaySpecial: checked
                        })
                      }));
                    }}
                    className="w-4 h-4 accent-orange-500 rounded cursor-pointer"
                  />
                </label>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                    Tournament Title / Match Name *
                  </label>
                  <button
                    type="button"
                    onClick={handleRegenerateTitle}
                    className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <Zap className="w-3 h-3" />
                    <span>Auto-Fill Name</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={formData.tournamentName}
                  onChange={(e) => setFormData({ ...formData, tournamentName: e.target.value })}
                  placeholder="e.g. BR Full Map Squads ~ Match #1"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 font-medium"
                  required
                />
              </div>

              {/* Format / VS Type & Independent Match Number */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                {/* VS Type Dropdown */}
                <div className="sm:col-span-6">
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1 flex items-center justify-between">
                    <span>Format / VS Type *</span>
                    <span className="text-[10px] text-amber-400 font-mono">
                      {isSpecialContext ? 'All Allowed Formats' : `${createContextMode} Formats Only`}
                    </span>
                  </label>
                  <select
                    value={formData.format || modalDefaultFormat}
                    onChange={(e) => handleFormatChange(e.target.value)}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs font-semibold text-emerald-400 focus:outline-none focus:border-emerald-500 cursor-pointer"
                  >
                    {(isSpecialContext
                      ? allowedFormats.some((f) => f.startsWith('format_br_'))
                      : createContextMode === 'BR' && allowedFormats.some((f) => f.startsWith('format_br_'))) && (
                      <optgroup label="BR (48 Slots - Per Kill + Rank Reward)">
                        {allowedFormats.includes('format_br_solo') && (
                          <option value="BR Full Map Solo">BR Full Map Solo</option>
                        )}
                        {allowedFormats.includes('format_br_duo') && (
                          <option value="BR Full Map Duos">BR Full Map Duos</option>
                        )}
                        {allowedFormats.includes('format_br_squad') && (
                          <option value="BR Full Map Squads">BR Full Map Squads</option>
                        )}
                      </optgroup>
                    )}
                    {(isSpecialContext
                      ? allowedFormats.some((f) => f.startsWith('format_cs_'))
                      : createContextMode === 'CS' && allowedFormats.some((f) => f.startsWith('format_cs_'))) && (
                      <optgroup label="CS (Booyah Prize Only - 1v1 / 2v2 / 4v4 Team Split)">
                        {allowedFormats.includes('format_cs_1v1') && (
                          <option value="CS 1vs1">CS 1vs1 (1 Winner)</option>
                        )}
                        {allowedFormats.includes('format_cs_2v2') && (
                          <option value="CS 2vs2">CS 2vs2 (2 Winners - 50/50 Split)</option>
                        )}
                        {allowedFormats.includes('format_cs_4v4') && (
                          <option value="CS 4vs4">CS 4vs4 (4 Winners - Squad Split)</option>
                        )}
                      </optgroup>
                    )}
                    {(isSpecialContext
                      ? allowedFormats.some((f) => f.startsWith('format_lw_'))
                      : createContextMode === 'Lone Wolf' && allowedFormats.some((f) => f.startsWith('format_lw_'))) && (
                      <optgroup label="Lone Wolf (Booyah Prize Only - No Per Kill)">
                        {allowedFormats.includes('format_lw_1v1') && (
                          <option value="Lone Wolf 1vs1">Lone Wolf 1vs1 (1 Winner)</option>
                        )}
                        {allowedFormats.includes('format_lw_2v2') && (
                          <option value="Lone Wolf 2vs2">Lone Wolf 2vs2 (2 Winners - 50/50 Split)</option>
                        )}
                      </optgroup>
                    )}
                  </select>
                </div>

                {/* Match Number with Counter */}
                <div className="sm:col-span-6">
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                      Match Counter (#)
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const fmt = formData.format || 'BR Full Map Squads';
                        const nextNum = getNextMatchNumber(fmt);
                        setFormData((prev) => ({
                          ...prev,
                          matchNumber: nextNum,
                          tournamentName: buildMatchTitle(fmt, nextNum, {
                            isFreeMatch: prev.isFreeMatch,
                            isSundaySpecial: prev.isSundaySpecial
                          })
                        }));
                      }}
                      className="text-[10px] text-emerald-400 hover:text-emerald-300 flex items-center gap-0.5 cursor-pointer"
                    >
                      <Zap className="w-2.5 h-2.5" />
                      <span>Next # Counter</span>
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-slate-500 font-mono text-xs">#</span>
                    <input
                      type="number"
                      min="1"
                      value={formData.matchNumber || 1}
                      onChange={(e) => {
                        const num = Math.max(1, Number(e.target.value));
                        setFormData((prev) => ({
                          ...prev,
                          matchNumber: num,
                          tournamentName: buildMatchTitle(prev.format || 'BR Full Map Squads', num, {
                            isFreeMatch: prev.isFreeMatch,
                            isSundaySpecial: prev.isSundaySpecial
                          })
                        }));
                      }}
                      className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-mono font-bold"
                    />
                  </div>
                </div>
              </div>

              {/* Game Title & Map Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Game Title
                  </label>
                  <select
                    value={formData.gameName}
                    onChange={(e) => setFormData({ ...formData, gameName: e.target.value, gameTitle: e.target.value })}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
                  >
                    <option value="Free Fire MAX">Free Fire MAX</option>
                    <option value="Free Fire Classic">Free Fire Classic</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Map Name
                  </label>
                  <select
                    value={formData.mapName}
                    onChange={(e) => setFormData({ ...formData, mapName: e.target.value })}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
                  >
                    <option value="Bermuda">Bermuda</option>
                    <option value="Purgatory">Purgatory</option>
                    <option value="Kalahari">Kalahari</option>
                    <option value="Alpine">Alpine</option>
                    <option value="Nexterra">Nexterra</option>
                  </select>
                </div>
              </div>

              {/* Date & Time */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Match Date (YYYY-MM-DD)
                  </label>
                  <input
                    type="date"
                    value={formData.matchDate}
                    onChange={(e) => setFormData({ ...formData, matchDate: e.target.value })}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Match Time (IST 24-hr)
                  </label>
                  <input
                    type="time"
                    value={formData.matchTime}
                    onChange={(e) => setFormData({ ...formData, matchTime: e.target.value })}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                    required
                  />
                </div>
              </div>

              {/* Dynamic Rewards & Slots */}
              {(() => {
                const fmtLower = (formData.format || '').toLowerCase();
                const isCs = fmtLower.includes('clash squad') || /^cs(\b|_|-)/.test(fmtLower.trim());
                const isLw = fmtLower.includes('lone wolf');
                const isBooyahMode = isCs || isLw;
                const slotsVal = Math.max(0, Number(formData.totalSlots) || 0);
                const teamWinners = isBooyahMode
                  ? slotsVal >= 2
                    ? Math.max(1, Math.floor(slotsVal / 2))
                    : getWinnerTeamSize({
                        format: formData.format,
                        tournamentName: formData.tournamentName,
                        tournamentType: formData.tournamentType,
                        totalSlots: formData.totalSlots,
                        mode: formData.mode
                      })
                  : 1;
                const entryFeeVal = Math.max(0, Number(formData.entryFee) || 0);
                const chargePerUserVal = Math.max(0, Number(formData.platformChargePerUser) || 0);
                const csMetrics = calculateCsBooyahMetrics({
                  entryFee: entryFeeVal,
                  totalSlots: slotsVal,
                  winnerCount: teamWinners,
                  chargePerUser: chargePerUserVal,
                  customPrizePool: Math.max(0, Number(formData.prizePool) || 0)
                });
                const currentBooyahPerWinner = Math.max(0, Number(formData.booyahPrize) || 0);
                const currentTotalPayout = Math.round(currentBooyahPerWinner * teamWinners * 100) / 100;
                const isCustomCsPrizePool = csMetrics.effectivePrizePool !== csMetrics.autoPrizePool;
                const isCustomCsBooyah = currentBooyahPerWinner !== csMetrics.booyahPrizePerWinner;

                return (
                  <div className="space-y-3">
                    <div className={isBooyahMode ? 'grid grid-cols-2 sm:grid-cols-3 gap-3' : 'grid grid-cols-2 sm:grid-cols-4 gap-3'}>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                          Entry Fee (₹) {formData.isFreeMatch || Number(formData.entryFee) === 0 ? '· FREE' : '· PAID'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          placeholder="0"
                          value={formData.entryFee === 0 ? '' : formData.entryFee}
                          onChange={(e) => {
                            const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                            const isFree = val === 0;
                            setFormData((prev) => {
                              const currentCharge = Math.max(0, Number(prev.platformChargePerUser ?? 10) || 0);
                              const nextSlots = Math.max(0, Number(prev.totalSlots) || 0);
                              const nextMetrics = isBooyahMode
                                ? calculateCsBooyahMetrics({
                                    entryFee: val,
                                    totalSlots: nextSlots,
                                    chargePerUser: isFree ? 0 : currentCharge
                                  })
                                : null;
                              return {
                                ...prev,
                                entryFee: val,
                                isFreeMatch: isFree,
                                ...(isBooyahMode && nextMetrics
                                  ? {
                                      prizePool: nextMetrics.autoPrizePool,
                                      booyahPrize: nextMetrics.booyahPrizePerWinner,
                                      perKillReward: 0
                                    }
                                  : {}),
                                matchCategory: prev.isSundaySpecial ? 'sunday_special' : isFree ? 'free_match' : 'regular',
                                specialTag: prev.isSundaySpecial
                                  ? 'SUNDAY SPECIAL'
                                  : isFree
                                  ? 'FREE MATCH'
                                  : prev.specialTag?.toUpperCase() === 'FREE MATCH'
                                  ? ''
                                  : prev.specialTag
                              };
                            });
                          }}
                          className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                        />
                      </div>

                      {/* CS & Lone Wolf Calculator Fields vs BR Fields */}
                      {isBooyahMode ? (
                        <>
                          <div>
                            <label className="block text-[11px] font-bold text-emerald-400 uppercase tracking-wider mb-1">
                              Prize Pool (₹)
                            </label>
                            <input
                              type="number"
                              min="0"
                              placeholder="0"
                              value={formData.prizePool === 0 ? '' : formData.prizePool}
                              onChange={(e) => {
                                const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                                setFormData((prev) => {
                                  const nextSlots = Math.max(0, Number(prev.totalSlots) || 0);
                                  const nextCharge = Math.max(0, Number(prev.platformChargePerUser) || 0);
                                  const nextMetrics = calculateCsBooyahMetrics({
                                    entryFee: Math.max(0, Number(prev.entryFee) || 0),
                                    totalSlots: nextSlots,
                                    chargePerUser: nextCharge,
                                    customPrizePool: val
                                  });
                                  return {
                                    ...prev,
                                    prizePool: val,
                                    booyahPrize: nextMetrics.booyahPrizePerWinner,
                                    perKillReward: 0
                                  };
                                });
                              }}
                              className="w-full px-3 py-2 bg-[#090c13] border border-emerald-500/40 rounded-xl text-xs text-emerald-300 focus:outline-none focus:border-emerald-400 font-mono font-bold"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-bold text-rose-400 uppercase tracking-wider mb-1">
                              Charge / User (₹)
                            </label>
                            <input
                              type="number"
                              min="0"
                              placeholder="0"
                              value={formData.platformChargePerUser === 0 ? '' : formData.platformChargePerUser}
                              onChange={(e) => {
                                const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                                setFormData((prev) => {
                                  const nextSlots = Math.max(0, Number(prev.totalSlots) || 0);
                                  const currentPool = Math.max(0, Number(prev.prizePool) || 0);
                                  const nextMetrics = calculateCsBooyahMetrics({
                                    entryFee: Math.max(0, Number(prev.entryFee) || 0),
                                    totalSlots: nextSlots,
                                    chargePerUser: val,
                                    customPrizePool: currentPool
                                  });
                                  return {
                                    ...prev,
                                    platformChargePerUser: val,
                                    booyahPrize: nextMetrics.booyahPrizePerWinner,
                                    perKillReward: 0
                                  };
                                });
                              }}
                              className="w-full px-3 py-2 bg-[#090c13] border border-rose-500/40 rounded-xl text-xs text-rose-300 focus:outline-none focus:border-rose-400 font-mono font-bold"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-bold text-amber-400 uppercase tracking-wider mb-1 flex items-center gap-1">
                              <Crown className="w-3.5 h-3.5" />
                              <span>Booyah Prize (₹)</span>
                            </label>
                            <input
                              type="number"
                              min="0"
                              placeholder="0"
                              value={formData.booyahPrize === 0 ? '' : formData.booyahPrize}
                              onChange={(e) => {
                                const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                                setFormData((prev) => ({
                                  ...prev,
                                  booyahPrize: val,
                                  perKillReward: 0
                                }));
                              }}
                              className="w-full px-3 py-2 bg-[#090c13] border border-amber-500/40 rounded-xl text-xs text-amber-300 focus:outline-none focus:border-amber-400 font-mono font-bold"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                              Per Kill Reward
                            </label>
                            <div className="w-full px-3 py-2 bg-slate-900/60 border border-slate-800 rounded-xl text-xs text-slate-500 font-mono font-semibold">
                              ₹0 (Disabled)
                            </div>
                          </div>
                        </>
                      ) : (
                        <>
                          <div>
                            <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                              Prize Pool (₹)
                            </label>
                            <input
                              type="number"
                              min="0"
                              placeholder="0"
                              value={formData.prizePool === 0 ? '' : formData.prizePool}
                              onChange={(e) => {
                                const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                                setFormData((prev) => ({ ...prev, prizePool: val }));
                              }}
                              className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                            />
                          </div>

                          <div>
                            <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                              Per Kill (₹)
                            </label>
                            <input
                              type="number"
                              min="0"
                              placeholder="0"
                              value={formData.perKillReward === 0 ? '' : formData.perKillReward}
                              onChange={(e) => {
                                const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                                setFormData((prev) => {
                                  const brBooyah = prev.booyahPrizeEnabled ? Math.max(0, Number(prev.booyahPrize) || 0) : 0;
                                  return {
                                    ...prev,
                                    perKillReward: val,
                                    prizePool: (val * Math.max(0, Number(prev.totalSlots) || 0)) + brBooyah
                                  };
                                });
                              }}
                              className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                            />
                          </div>
                        </>
                      )}

                      <div>
                        <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                          Total Slots
                        </label>
                        <input
                          type="number"
                          min="2"
                          max="100"
                          placeholder={isBooyahMode ? '8' : '48'}
                          value={formData.totalSlots === 0 ? '' : formData.totalSlots}
                          onChange={(e) => {
                            const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                            setFormData((prev) => {
                              if (isBooyahMode) {
                                const nextMetrics = calculateCsBooyahMetrics({
                                  entryFee: prev.isFreeMatch ? 0 : Math.max(0, Number(prev.entryFee) || 0),
                                  totalSlots: val,
                                  chargePerUser: Math.max(0, Number(prev.platformChargePerUser) || 0)
                                });
                                return {
                                  ...prev,
                                  totalSlots: val,
                                  prizePool: nextMetrics.autoPrizePool,
                                  booyahPrize: nextMetrics.booyahPrizePerWinner,
                                  perKillReward: 0
                                };
                              }
                              const brBooyah = prev.booyahPrizeEnabled ? Math.max(0, Number(prev.booyahPrize) || 0) : 0;
                              return {
                                ...prev,
                                totalSlots: val,
                                prizePool: (Math.max(0, Number(prev.perKillReward) || 0) * val) + brBooyah
                              };
                            });
                          }}
                          className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                        />
                      </div>
                    </div>

                    {/* BR Match Booyah Prize Enable / Disable Toggle */}
                    {!isBooyahMode && (
                      <div className={`p-3 rounded-xl border transition-colors ${
                        formData.booyahPrizeEnabled
                          ? 'bg-amber-500/10 border-amber-500/35'
                          : 'bg-[#090c13] border-slate-800'
                      }`}>
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <Crown className={`w-4 h-4 shrink-0 ${formData.booyahPrizeEnabled ? 'text-amber-400' : 'text-slate-500'}`} />
                            <div>
                              <div className="text-xs font-bold text-white flex items-center gap-2">
                                <span>Booyah Prize (BR Match)</span>
                                <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${
                                  formData.booyahPrizeEnabled
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-slate-800 text-slate-400'
                                }`}>
                                  {formData.booyahPrizeEnabled ? 'Enabled' : 'Disabled'}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-400 mt-0.5">
                                {formData.booyahPrizeEnabled
                                  ? 'Winner will receive this Booyah Prize in addition to Per-Kill rewards.'
                                  : 'Disabled — Only Per-Kill reward will apply for this BR match.'}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={Boolean(formData.booyahPrizeEnabled)}
                            onClick={() => {
                              setFormData((prev) => {
                                const nextEnabled = !prev.booyahPrizeEnabled;
                                const nextBooyah = nextEnabled ? (Number(prev.booyahPrize) > 0 ? Number(prev.booyahPrize) : 100) : 0;
                                const baseKillsPrize = Math.max(0, Number(prev.perKillReward) || 0) * Math.max(0, Number(prev.totalSlots) || 0);
                                return {
                                  ...prev,
                                  booyahPrizeEnabled: nextEnabled,
                                  booyahPrize: nextBooyah,
                                  prizePool: baseKillsPrize + nextBooyah
                                };
                              });
                            }}
                            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                              formData.booyahPrizeEnabled ? 'bg-amber-500' : 'bg-slate-700'
                            }`}
                          >
                            <span
                              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                                formData.booyahPrizeEnabled ? 'translate-x-6' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>

                        {formData.booyahPrizeEnabled && (
                          <div className="mt-3 pt-3 border-t border-amber-500/20">
                            <label className="block text-[11px] font-bold text-amber-400 uppercase tracking-wider mb-1">
                              Booyah Prize Amount (₹)
                            </label>
                            <input
                              type="number"
                              min="0"
                              placeholder="100"
                              value={formData.booyahPrize === 0 ? '' : formData.booyahPrize}
                              onChange={(e) => {
                                const val = e.target.value === '' ? 0 : Math.max(0, Number(e.target.value) || 0);
                                setFormData((prev) => {
                                  const baseKillsPrize = Math.max(0, Number(prev.perKillReward) || 0) * Math.max(0, Number(prev.totalSlots) || 0);
                                  return {
                                    ...prev,
                                    booyahPrize: val,
                                    prizePool: baseKillsPrize + val
                                  };
                                });
                              }}
                              className="w-full sm:w-48 px-3 py-2 bg-[#090c13] border border-amber-500/40 rounded-xl text-xs text-amber-300 focus:outline-none focus:border-amber-400 font-mono font-bold"
                            />
                          </div>
                        )}
                      </div>
                    )}

                    {!isBooyahMode && (
                      (() => {
                        const perKillVal = Math.max(0, Number(formData.perKillReward) || 0);
                        const slotsVal = Math.max(0, Number(formData.totalSlots) || 0);
                        const brBooyahVal = formData.booyahPrizeEnabled ? Math.max(0, Number(formData.booyahPrize) || 0) : 0;
                        const autoPrize = (perKillVal * slotsVal) + brBooyahVal;
                        const isCustomPrize = Number(formData.prizePool || 0) !== autoPrize;
                        return (
                          <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[11px] text-emerald-300 flex flex-wrap items-center justify-between gap-2">
                            <span>
                              Auto Prize Pool: <strong className="font-mono text-white">₹{perKillVal}</strong> ×{' '}
                              <strong className="font-mono text-white">{slotsVal} Slots</strong>
                              {formData.booyahPrizeEnabled && (
                                <>
                                  {' '}+ <strong className="font-mono text-amber-300">₹{brBooyahVal} Booyah</strong>
                                </>
                              )}{' '}
                              = <strong className="font-mono text-emerald-300">₹{autoPrize}</strong>
                              {isCustomPrize ? (
                                <span className="text-amber-300 ml-1.5">
                                  (Custom edited: ₹{Number(formData.prizePool || 0)})
                                </span>
                              ) : (
                                <span className="text-slate-400 ml-1.5">(Editable anytime)</span>
                              )}
                            </span>
                            {isCustomPrize && (
                              <button
                                type="button"
                                onClick={() => setFormData((prev) => ({ ...prev, prizePool: autoPrize }))}
                                className="px-2 py-0.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-[10px] font-bold text-emerald-200 cursor-pointer"
                              >
                                Reset to ₹{autoPrize}
                              </button>
                            )}
                          </div>
                        );
                      })()
                    )}

                    {isBooyahMode && (
                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Crown className="w-4 h-4 text-amber-400 shrink-0" />
                            <span>
                              <strong className="text-white">{formatDisplayName(formData.format)} Calculator:</strong>{' '}
                              Prize Pool = <strong className="font-mono text-white">₹{entryFeeVal}</strong> ×{' '}
                              <strong className="font-mono text-white">{slotsVal} Slots</strong> ={' '}
                              <strong className="font-mono text-emerald-300">₹{csMetrics.autoPrizePool}</strong>
                              {isCustomCsPrizePool && (
                                <span className="text-amber-300 ml-1.5">
                                  (Custom: ₹{csMetrics.effectivePrizePool})
                                </span>
                              )}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {isCustomCsPrizePool && (
                              <button
                                type="button"
                                onClick={() => {
                                  const resetMetrics = calculateCsBooyahMetrics({
                                    entryFee: entryFeeVal,
                                    totalSlots: slotsVal,
                                    winnerCount: teamWinners,
                                    chargePerUser: chargePerUserVal
                                  });
                                  setFormData((prev) => ({
                                    ...prev,
                                    prizePool: resetMetrics.autoPrizePool,
                                    booyahPrize: resetMetrics.booyahPrizePerWinner
                                  }));
                                }}
                                className="px-2 py-0.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-[10px] font-bold text-emerald-200 cursor-pointer"
                              >
                                Reset Pool ₹{csMetrics.autoPrizePool}
                              </button>
                            )}
                            {isCustomCsBooyah && (
                              <button
                                type="button"
                                onClick={() =>
                                  setFormData((prev) => ({
                                    ...prev,
                                    booyahPrize: csMetrics.booyahPrizePerWinner
                                  }))
                                }
                                className="px-2 py-0.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/30 text-[10px] font-bold text-amber-200 cursor-pointer"
                              >
                                Reset Booyah ₹{csMetrics.booyahPrizePerWinner}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1.5 border-t border-amber-500/20 font-mono text-[11px]">
                          <div className="px-2.5 py-1.5 rounded-lg bg-[#090c13]/80 border border-slate-800">
                            <div className="text-[10px] font-sans text-slate-400">Winners ({teamWinners})</div>
                            <div className="font-bold text-white">
                              ₹{csMetrics.effectivePrizePool} / {teamWinners} = ₹{csMetrics.grossPerWinner}
                            </div>
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg bg-[#090c13]/80 border border-slate-800">
                            <div className="text-[10px] font-sans text-slate-400">Total Charge</div>
                            <div className="font-bold text-rose-300">
                              -₹{chargePerUserVal} × {slotsVal} = -₹{csMetrics.totalCharge}
                            </div>
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg bg-[#090c13]/80 border border-amber-500/30">
                            <div className="text-[10px] font-sans text-amber-300">Booyah Prize / Winner</div>
                            <div className="font-bold text-amber-300">
                              ₹{currentBooyahPerWinner} each
                            </div>
                          </div>
                          <div className="px-2.5 py-1.5 rounded-lg bg-[#090c13]/80 border border-emerald-500/30">
                            <div className="text-[10px] font-sans text-emerald-300">Total Winner Payout</div>
                            <div className="font-bold text-emerald-300">
                              {teamWinners} × ₹{currentBooyahPerWinner} = ₹{currentTotalPayout}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Room credentials are managed exclusively inside Room Credentials Manager */}

              {/* Submit Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setIsCreateModalOpen(false);
                  }}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] flex items-center gap-2 cursor-pointer disabled:opacity-60"
                >
                  <Trophy className="w-4 h-4 fill-black" />
                  <span>{isSaving ? 'Publishing to Firestore...' : editingTournament ? 'Save Match Changes' : 'Publish Tournament'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}

      {/* ======================================================== */}
      {/* 5. MATCH DETAILS MODAL (TAB 1: PLAYERS | TAB 2: RULES)    */}
      {/* ======================================================== */}
      {selectedTournamentForJoinedUsers && (() => {
        const totalSlotsCount = selectedTournamentForJoinedUsers.totalSlots || 48;
        const totalJoinedCount = isLoadingJoinedUsers
          ? Math.max(joinedUsersList.length, selectedTournamentForJoinedUsers.registeredCount || 0)
          : joinedUsersList.length;
        const availableSlotsCount = Math.max(0, totalSlotsCount - totalJoinedCount);
        const joinedUserIdsSet = new Set(joinedUsersList.map((p) => p.userId));
        const joinedFfUidsSet = new Set(
          joinedUsersList
            .map((p) => (p.freeFireUid || '').trim().toLowerCase())
            .filter((u) => u && u !== '—')
        );
        const pickerQ = addUserPickerQuery.trim().toLowerCase();
        const pickerCandidates = pickerQ
          ? users
              .filter((u) => {
                const full = (u.fullName || u.userName || '').toLowerCase();
                const ffN = (u.freeFireName || u.ffName || u.ign || '').toLowerCase();
                const ffU = (u.freeFireUid || u.ffUid || '').toLowerCase();
                const em = (u.email || '').toLowerCase();
                const ph = (u.phone || '').toLowerCase();
                const idStr = (u.uid || '').toLowerCase();
                return (
                  full.includes(pickerQ) ||
                  ffN.includes(pickerQ) ||
                  ffU.includes(pickerQ) ||
                  em.includes(pickerQ) ||
                  ph.includes(pickerQ) ||
                  idStr.includes(pickerQ)
                );
              })
              .slice(0, 8)
          : users.slice(0, 8);

        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-5xl w-full p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto flex flex-col">
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-4 border-b border-slate-800">
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="p-2 rounded-xl bg-purple-500/10 text-purple-400 border border-purple-500/20">
                    <Users className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <span>Match Details — Players & Rules</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        Live Sync Active
                      </span>
                    </h3>
                    <p className="text-xs text-slate-400">
                      Match: <strong className="text-white">{selectedTournamentForJoinedUsers.tournamentName}</strong>
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[11px] text-slate-400 pt-1 flex-wrap font-mono">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    Format: {selectedTournamentForJoinedUsers.format || selectedTournamentForJoinedUsers.tournamentType}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    Map: {selectedTournamentForJoinedUsers.mapName}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                    Schedule: {selectedTournamentForJoinedUsers.matchDate} @ {selectedTournamentForJoinedUsers.matchTime} IST
                  </span>
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-bold">
                    Entry: ₹{selectedTournamentForJoinedUsers.entryFee}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedTournamentForJoinedUsers(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Two Tabs Switcher: TAB 1: Players | TAB 2: Rules */}
            <div className="flex items-center justify-between flex-wrap gap-3 bg-[#090c13] p-1.5 rounded-xl border border-slate-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMatchDetailsTab('players')}
                  className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                    matchDetailsTab === 'players'
                      ? 'bg-blue-600 text-white shadow-md'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Users className="w-4 h-4" />
                  <span>TAB 1: Players ({totalJoinedCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMatchDetailsTab('rules')}
                  className={`px-4 py-2 rounded-lg text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                    matchDetailsTab === 'rules'
                      ? 'bg-purple-600 text-white shadow-md'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <BookOpen className="w-4 h-4" />
                  <span>TAB 2: Rules</span>
                </button>
              </div>

              {/* Real-Time Slot Summary Pills */}
              <div className="flex items-center gap-2 text-xs font-mono pr-2 flex-wrap">
                <span className="px-2.5 py-1 rounded-lg bg-blue-500/15 text-blue-300 border border-blue-500/30">
                  Total Users: <strong>{totalJoinedCount}</strong>
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Available Slots: <strong>{availableSlotsCount}</strong> / {totalSlotsCount}
                </span>
              </div>
            </div>

            {matchDetailsTab === 'players' ? (
              <>
                {/* Feedback Banner for Add / Delete Player */}
                {joinedPlayersFeedback && (
                  <div
                    className={`p-3 rounded-xl text-xs font-semibold flex items-center justify-between gap-2 border ${
                      joinedPlayersFeedback.type === 'success'
                        ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                        : 'bg-red-950/40 border-red-500/40 text-red-300'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      {joinedPlayersFeedback.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                      )}
                      <span>{joinedPlayersFeedback.text}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setJoinedPlayersFeedback(null)}
                      className="p-1 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Action Bar: Search, Add User, Copy All UIDs & Refresh */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Search by Player Name, Free Fire Name, Free Fire UID, Team, or User ID..."
                      value={joinedSearchQuery}
                      onChange={(e) => setJoinedSearchQuery(e.target.value)}
                      className="w-full pl-9 pr-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
                    />
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddJoinedUserForm((prev) => !prev);
                        setJoinedPlayersFeedback(null);
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer border ${
                        showAddJoinedUserForm
                          ? 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500/40 shadow-sm'
                      }`}
                    >
                      {showAddJoinedUserForm ? (
                        <>
                          <X className="w-3.5 h-3.5" />
                          <span>Close Add User</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Add New User</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyAllUids}
                      disabled={joinedUsersList.length === 0}
                      className="px-3 py-2 bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/40 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                    >
                      {allUidsCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-400">All UIDs Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy All Free Fire UIDs</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleOpenJoinedUsersModal(selectedTournamentForJoinedUsers, 'players')}
                      disabled={isLoadingJoinedUsers}
                      className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs transition-colors cursor-pointer"
                      title="Refresh Joined List"
                    >
                      <Loader2 className={`w-4 h-4 ${isLoadingJoinedUsers ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                {/* Inline Add New User Panel */}
                {showAddJoinedUserForm && (
                  <form
                    onSubmit={handleAddJoinedUserSubmit}
                    className="p-4 rounded-xl bg-[#090c13] border border-emerald-500/35 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <h4 className="text-xs font-bold text-emerald-400 flex items-center gap-1.5">
                          <UserPlus className="w-4 h-4" />
                          <span>Add New User to Match ({availableSlotsCount} slots left)</span>
                        </h4>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Pick an existing registered player below or enter player details manually.
                        </p>
                      </div>
                      {selectedExistingUserId && (
                        <button
                          type="button"
                          onClick={resetAddJoinedUserForm}
                          className="text-[11px] text-amber-300 hover:text-amber-200 underline cursor-pointer"
                        >
                          Clear Selected User
                        </button>
                      )}
                    </div>

                    {/* Registered Users Quick Picker */}
                    {users.length > 0 && (
                      <div className="space-y-1.5">
                        <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                          Quick Select Registered User (Optional)
                        </label>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            placeholder="Search registered users by Name, Free Fire Name, Free Fire UID, Email, or Phone..."
                            value={addUserPickerQuery}
                            onChange={(e) => setAddUserPickerQuery(e.target.value)}
                            className="w-full pl-8 pr-3 py-1.5 bg-[#0f131c] border border-slate-800 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        {pickerCandidates.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-36 overflow-y-auto pt-1">
                            {pickerCandidates.map((u) => {
                              const ffName = u.freeFireName || u.ffName || u.ign || u.fullName || 'Player';
                              const ffUid = u.freeFireUid || u.ffUid || '—';
                              const alreadyJoined =
                                joinedUserIdsSet.has(u.uid) ||
                                (ffUid !== '—' && joinedFfUidsSet.has(ffUid.trim().toLowerCase()));
                              const isPicked = selectedExistingUserId === u.uid;
                              return (
                                <button
                                  key={u.uid}
                                  type="button"
                                  disabled={alreadyJoined}
                                  onClick={() => handlePickExistingUserForMatch(u)}
                                  className={`text-left px-2.5 py-1.5 rounded-lg border text-[11px] transition-colors flex items-center justify-between gap-2 ${
                                    alreadyJoined
                                      ? 'bg-slate-900/50 border-slate-800 text-slate-500 cursor-not-allowed opacity-60'
                                      : isPicked
                                      ? 'bg-emerald-500/20 border-emerald-400 text-white cursor-pointer'
                                      : 'bg-[#0f131c] border-slate-800 hover:border-emerald-500/50 text-slate-200 cursor-pointer'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="font-bold truncate">{u.fullName || ffName}</div>
                                    <div className="text-[10px] text-slate-400 font-mono truncate">
                                      IGN: {ffName} · UID: {ffUid}
                                    </div>
                                  </div>
                                  {alreadyJoined ? (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 text-[9px] font-bold uppercase shrink-0">
                                      Joined
                                    </span>
                                  ) : isPicked ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                  ) : (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[9px] font-bold uppercase shrink-0">
                                      Select
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Manual / Editable Player Fields */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                          Player Name *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. Rahul Gaming"
                          value={addPlayerName}
                          onChange={(e) => setAddPlayerName(e.target.value)}
                          className="w-full px-3 py-1.5 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                          Free Fire Name (IGN) *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. MOIN_FF"
                          value={addFreeFireName}
                          onChange={(e) => setAddFreeFireName(e.target.value)}
                          className="w-full px-3 py-1.5 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                          Free Fire UID *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. 1234567890"
                          value={addFreeFireUid}
                          onChange={(e) => setAddFreeFireUid(e.target.value)}
                          className="w-full px-3 py-1.5 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                          Team Name (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder="Solo / Team Name"
                          value={addTeamName}
                          onChange={(e) => setAddTeamName(e.target.value)}
                          className="w-full px-3 py-1.5 bg-[#0f131c] border border-slate-800 rounded-lg text-xs text-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                          Slot Number (Auto if empty)
                        </label>
                        <input
                          type="number"
                          min="1"
                          max={totalSlotsCount}
                          placeholder="Auto next free slot"
                          value={addSlotNumber}
                          onChange={(e) => setAddSlotNumber(e.target.value)}
                          className="w-full px-3 py-1.5 bg-[#0f131c] border border-slate-800 rounded-lg text-xs text-white font-mono focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddJoinedUserForm(false);
                            resetAddJoinedUserForm();
                          }}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={isAddingJoinedUser || availableSlotsCount <= 0}
                          className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          {isAddingJoinedUser ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>Adding...</span>
                            </>
                          ) : (
                            <>
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Add to Match</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Participants Table */}
                {isLoadingJoinedUsers ? (
                  <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-purple-400" />
                    <span>Fetching verified registered players from Firestore...</span>
                  </div>
                ) : (() => {
                  const q = joinedSearchQuery.toLowerCase().trim();
                  const filtered = joinedUsersList.filter((p) => {
                    if (!q) return true;
                    return (
                      (p.freeFireName || '').toLowerCase().includes(q) ||
                      (p.playerName || '').toLowerCase().includes(q) ||
                      (p.freeFireUid || '').toLowerCase().includes(q) ||
                      (p.teamName || '').toLowerCase().includes(q) ||
                      (p.userId || '').toLowerCase().includes(q) ||
                      (p.email || '').toLowerCase().includes(q)
                    );
                  });

                  if (joinedUsersList.length === 0) {
                    return (
                      <div className="p-10 text-center text-xs text-slate-400 bg-[#090c13] rounded-xl border border-slate-800 space-y-3">
                        <Users className="w-8 h-8 text-slate-600 mx-auto" />
                        <p className="font-semibold text-white">No users have joined this match yet</p>
                        <p className="text-slate-500 max-w-md mx-auto">
                          Players joining from the User App appear here automatically in real time, or you can manually add a user right here.
                        </p>
                        {!showAddJoinedUserForm && (
                          <button
                            type="button"
                            onClick={() => setShowAddJoinedUserForm(true)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>Add First User</span>
                          </button>
                        )}
                      </div>
                    );
                  }

                  if (filtered.length === 0) {
                    return (
                      <div className="p-8 text-center text-xs text-slate-400 bg-[#090c13] rounded-xl border border-slate-800">
                        No registered players match your search "{joinedSearchQuery}".
                      </div>
                    );
                  }

                  return (
                    <div className="border border-slate-800 rounded-xl overflow-x-auto bg-[#090c13]">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 bg-[#0f131c] text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                            <th className="py-3 px-3 text-center">Slot</th>
                            <th className="py-3 px-4">Player Name</th>
                            <th className="py-3 px-4">Free Fire Name</th>
                            <th className="py-3 px-4">Free Fire UID</th>
                            <th className="py-3 px-4">Team Info</th>
                            <th className="py-3 px-4">Join Time</th>
                            <th className="py-3 px-4 text-right">Entry Status</th>
                            <th className="py-3 px-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60 font-mono">
                          {filtered.map((player, idx) => {
                            const rowKey = player.id || player.userId || String(idx);
                            const isCopied = copiedUid === player.freeFireUid;
                            const entryFeeVal = player.entryFee ?? selectedTournamentForJoinedUsers.entryFee ?? 0;
                            const isConfirmingDelete = confirmDeleteParticipantId === rowKey;
                            const isDeletingRow = deletingParticipantId === rowKey;
                            return (
                              <tr key={rowKey} className="hover:bg-slate-800/20 transition-colors">
                                {/* Selected Slot */}
                                <td className="py-3 px-3 text-center text-emerald-400 font-bold">
                                  Slot #{player.slotNumber || idx + 1}
                                </td>

                                {/* Player Name & UID */}
                                <td className="py-3 px-4 font-sans">
                                  <div className="font-bold text-white text-xs">
                                    {player.playerName || player.freeFireName || 'Player'}
                                  </div>
                                  <div className="text-[10px] text-slate-500 font-mono truncate max-w-[140px]" title={player.userId}>
                                    UID: {player.userId}
                                  </div>
                                </td>

                                {/* Free Fire Name */}
                                <td className="py-3 px-4 font-sans">
                                  <span className="font-bold text-amber-300 text-xs">
                                    {player.freeFireName || player.playerName || '—'}
                                  </span>
                                </td>

                                {/* Free Fire UID with Copy Button */}
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-bold text-slate-200 font-mono text-xs">
                                      {player.freeFireUid || '—'}
                                    </span>
                                    {player.freeFireUid && player.freeFireUid !== '—' && (
                                      <button
                                        type="button"
                                        onClick={() => handleCopyUid(player.freeFireUid)}
                                        className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors cursor-pointer"
                                        title="Copy Free Fire UID"
                                      >
                                        {isCopied ? (
                                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                                        ) : (
                                          <Copy className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    )}
                                  </div>
                                </td>

                                {/* Team Information */}
                                <td className="py-3 px-4 font-sans text-xs">
                                  {player.teamName ? (
                                    <span className="px-2 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30 font-semibold">
                                      {player.teamName}
                                    </span>
                                  ) : (
                                    <span className="text-slate-500">Solo / Individual</span>
                                  )}
                                </td>

                                {/* Join Date / Time */}
                                <td className="py-3 px-4 text-slate-400 text-[11px]">
                                  {player.joinedAt ? formatISTDateTime(player.joinedAt) : 'Recently Joined'}
                                </td>

                                {/* Payment / Entry Status */}
                                <td className="py-3 px-4 text-right font-sans">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <span className="font-mono font-bold text-emerald-400 text-xs">
                                      {entryFeeVal === 0 ? 'FREE' : `Paid ₹${entryFeeVal}`}
                                    </span>
                                    <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                                      {player.status || 'Confirmed'}
                                    </span>
                                  </div>
                                </td>

                                {/* Delete / Remove Action */}
                                <td className="py-3 px-3 text-right font-sans">
                                  {isConfirmingDelete ? (
                                    <div className="flex items-center justify-end gap-1">
                                      <button
                                        type="button"
                                        disabled={isDeletingRow}
                                        onClick={() => handleConfirmDeleteJoinedUser(player)}
                                        className="px-2 py-1 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                                      >
                                        {isDeletingRow ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <Trash2 className="w-3 h-3" />
                                        )}
                                        <span>Confirm</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isDeletingRow}
                                        onClick={() => setConfirmDeleteParticipantId(null)}
                                        className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[10px] font-semibold cursor-pointer"
                                      >
                                        Cancel
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteParticipantId(rowKey)}
                                      disabled={Boolean(deletingParticipantId)}
                                      className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/25 text-red-400 border border-red-500/30 transition-colors cursor-pointer disabled:opacity-40"
                                      title="Delete / Remove player from match"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </>
            ) : (
              /* TAB 2: RULES EDITOR */
              <form onSubmit={handleSaveMatchRules} className="space-y-4">
                <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-white flex items-center gap-2">
                        <BookOpen className="w-4 h-4 text-purple-400" />
                        <span>Match Rules & Regulations</span>
                      </h4>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Create or edit the rules for this match. Saving immediately updates the User App in real time.
                      </p>
                    </div>
                  </div>

                  {rulesSaveSuccess && (
                    <div className="p-3 rounded-xl bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-300 font-semibold flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>Match rules updated and synced to User App in real time!</span>
                    </div>
                  )}

                  <textarea
                    rows={8}
                    value={matchRulesDraft}
                    onChange={(e) => setMatchRulesDraft(e.target.value)}
                    placeholder="Enter match rules (1 per line)..."
                    className="w-full p-3.5 bg-[#0f131c] border border-slate-700 rounded-xl text-xs text-white font-sans leading-relaxed focus:outline-none focus:border-purple-500"
                    required
                  />

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="submit"
                      disabled={isSavingRules}
                      className="px-5 py-2.5 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl shadow-lg transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      {isSavingRules ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Saving Rules...</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4" />
                          <span>Save & Sync Rules to User App</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Modal Footer */}
            <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
              <span className="font-mono">
                Total Joined: <strong className="text-white">{totalJoinedCount}</strong> · Available Slots: <strong className="text-emerald-400">{availableSlotsCount}</strong>
              </span>
              <button
                type="button"
                onClick={() => setSelectedTournamentForJoinedUsers(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* ======================================================== */}
      {/* 6. CANCEL MATCH CONFIRMATION MODAL                       */}
      {/* ======================================================== */}
      {cancellingTournament && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
          <div className="bg-[#0f131c] border border-rose-500/40 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-rose-500/15 border border-rose-500/30 rounded-xl text-rose-400">
                  <XCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Cancel Match?</h3>
                  <p className="text-xs text-slate-400 truncate max-w-[260px]">
                    {formatDisplayName(cancellingTournament.tournamentName)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCancellingTournament(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {cancelError && (
              <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-xs text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{cancelError}</span>
              </div>
            )}

            <form onSubmit={handleConfirmCancelMatch} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  Cancellation Reason *
                </label>
                <textarea
                  rows={3}
                  required
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Enter reason for cancelling this match..."
                  className="w-full p-3 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="space-y-2 p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <label className="flex items-center gap-2.5 cursor-pointer text-slate-200 font-semibold">
                  <input
                    type="checkbox"
                    checked={cancelRefundPlayers}
                    onChange={(e) => setCancelRefundPlayers(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 rounded cursor-pointer"
                  />
                  <span>
                    Auto-refund Entry Fee (₹{cancellingTournament.entryFee}) to joined players' Main Wallet
                  </span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer text-slate-200 font-semibold">
                  <input
                    type="checkbox"
                    checked={cancelNotifyPlayers}
                    onChange={(e) => setCancelNotifyPlayers(e.target.checked)}
                    className="w-4 h-4 accent-sky-500 rounded cursor-pointer"
                  />
                  <span>Send Cancellation Notification to joined players</span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setCancellingTournament(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={isCancelling}
                  className="px-5 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl font-bold cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  <XCircle className="w-4 h-4" />
                  <span>{isCancelling ? 'Cancelling...' : 'Confirm Cancel Match'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ======================================================== */}
      {/* 7. MATCH-SCOPED NOTIFICATION MODAL (JOINED vs NON-JOINED)*/}
      {/* ======================================================== */}
      {notifyingTournament && (() => {
        const totalUsersCount = users.length;
        const joinedCount = notifyJoinedCount;
        const nonJoinedCount = Math.max(0, totalUsersCount - joinedCount);

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
            <div className="bg-[#0f131c] border border-sky-500/40 rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-sky-500/15 border border-sky-500/30 rounded-xl text-sky-400">
                    <Bell className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-white">Send Match Notification</h3>
                    <p className="text-xs text-slate-400 truncate max-w-[300px]">
                      {formatDisplayName(notifyingTournament.tournamentName)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setNotifyingTournament(null)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {notifyError && (
                <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-xs text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{notifyError}</span>
                </div>
              )}

              <form onSubmit={handleSendMatchNotification} className="space-y-4 text-xs">
                {/* Live Audience Counts */}
                <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-[#090c13] border border-slate-800 text-center font-mono">
                  <div>
                    <div className="text-[10px] text-slate-500 uppercase">Total Users</div>
                    <div className="text-sm font-bold text-white">{totalUsersCount}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-400 uppercase">Joined</div>
                    <div className="text-sm font-bold text-emerald-400">
                      {isLoadingNotifyCounts ? '...' : joinedCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-sky-400 uppercase">Non-Joined</div>
                    <div className="text-sm font-bold text-sky-400">
                      {isLoadingNotifyCounts ? '...' : nonJoinedCount}
                    </div>
                  </div>
                </div>

                {/* Target Audience Selector */}
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Select Audience *
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handleAudiencePresetChange('non_joined')}
                      className={`p-2.5 rounded-xl border font-bold text-center transition-all cursor-pointer ${
                        notifyAudience === 'non_joined'
                          ? 'bg-sky-500/20 border-sky-500 text-sky-300 shadow'
                          : 'bg-[#090c13] border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      Non-Joined Only
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAudiencePresetChange('joined')}
                      className={`p-2.5 rounded-xl border font-bold text-center transition-all cursor-pointer ${
                        notifyAudience === 'joined'
                          ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300 shadow'
                          : 'bg-[#090c13] border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      Joined Only
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAudiencePresetChange('all')}
                      className={`p-2.5 rounded-xl border font-bold text-center transition-all cursor-pointer ${
                        notifyAudience === 'all'
                          ? 'bg-purple-500/20 border-purple-500 text-purple-300 shadow'
                          : 'bg-[#090c13] border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      All Users
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                      Notification Title *
                    </label>
                    <input
                      type="text"
                      required
                      value={notifyTitle}
                      onChange={(e) => setNotifyTitle(e.target.value)}
                      className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                      Priority
                    </label>
                    <select
                      value={notifyPriority}
                      onChange={(e) => setNotifyPriority(e.target.value as any)}
                      className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500"
                    >
                      <option value="normal">Normal</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Message *
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={notifyMessage}
                    onChange={(e) => setNotifyMessage(e.target.value)}
                    className="w-full p-3 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => setNotifyingTournament(null)}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={isSendingNotify}
                    className="px-5 py-2 bg-sky-500 hover:bg-sky-400 text-black rounded-xl font-bold cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isSendingNotify ? 'Sending...' : 'Send Notification'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
