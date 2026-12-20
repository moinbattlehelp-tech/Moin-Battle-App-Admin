import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { 
  Users, 
  Trophy, 
  Wallet as WalletIcon, 
  ArrowDownLeft, 
  ArrowUpRight, 
  TrendingUp, 
  Award,
  CheckCircle,
  CheckCircle2,
  Gamepad2,
  BellRing,
  Clock,
  Sparkles,
  Send,
  X,
  Phone,
  AlertCircle,
  UserCheck,
  UserPlus,
  UserX,
  Check,
  RefreshCw,
  Plus,
  Minus
} from 'lucide-react';
import { 
  UserProfile, 
  Tournament, 
  Transaction, 
  DepositRequest, 
  WithdrawalRequest,
  PaymentOrder,
  Wallet,
  JoinedParticipant,
  isCreditTransaction
} from '../../types';
import { AdminTab } from '../layout/AdminSidebar';
import {
  sendInactiveWinBackNotification,
  fetchSupplementalUserActivity,
  subscribeToLiveUsersAndWallets,
  SupplementalUserActivityData,
  formatUserFacingError
} from '../../services/adminService';
import { isTestFinancialRequest, isTestOrDummyRecord } from '../../utils/leaderboardUtils';

interface WinBackReasonPreset {
  key: string;
  label: string;
  badge: string;
  title: string;
  message: string;
  targetScreen: string;
}

const WIN_BACK_REASON_PRESETS: WinBackReasonPreset[] = [
  {
    key: 'free_match_open',
    label: '1. Free Match Entry Open (₹0)',
    badge: '₹0 Free Entry',
    title: 'FREE Match Live Hai! ₹0 Entry Mein Cash Jeeto',
    message:
      'Aapko 30 din se MOIN BATTLE par nahi dekha! Aaj FREE Free Fire match live hai — ₹0 entry fee ke sath Booyah & Per-Kill cash jeeto. Abhi join karo!',
    targetScreen: 'TOURNAMENTS'
  },
  {
    key: 'welcome_back_bonus',
    label: '2. Welcome Back Reward & Promo',
    badge: 'Comeback Offer',
    title: 'Welcome Back! Special Comeback Promo Ready Hai',
    message:
      'MOIN BATTLE par aapka wapas swagat hai! App open karo aur naye tournaments + special comeback promo code rewards ka fayda uthao.',
    targetScreen: 'WALLET'
  },
  {
    key: 'sunday_special_mega',
    label: '3. Sunday Special Mega Prize Pool',
    badge: 'Mega Prize',
    title: 'Sunday Special Mega Tournament — Bada Prize Pool!',
    message:
      'Is Sunday MOIN BATTLE par bada Free Fire tournament live ho raha hai! High Booyah aur Per-Kill reward ke sath apna slot abhi book karo.',
    targetScreen: 'TOURNAMENTS'
  },
  {
    key: 'fast_upi_payouts',
    label: '4. Fast Instant UPI Withdrawals',
    badge: 'Fast UPI',
    title: 'Jeeto Aur Instant UPI Withdrawal Pao!',
    message:
      'MOIN BATTLE par ab aur bhi fast UPI payouts aur daily matches chal rahe hain. Wapas aao, apna match khelo aur winnings seedhe UPI mein lo!',
    targetScreen: 'WALLET'
  },
  {
    key: 'squad_daily_matches',
    label: '5. Squad Yaad Kar Rahi Hai (Daily BR/CS)',
    badge: 'Daily Rooms',
    title: 'Aapki Squad Yaad Kar Rahi Hai — Daily Rooms Live!',
    message:
      '30 din ho gaye aapke last match ko! BR, Clash Squad aur Lone Wolf ke naye rooms har roz live ho rahe hain. App open karo aur phir se Booyah maaro!',
    targetScreen: 'HOME'
  }
];

function parseAnyTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return val < 1e12 ? val * 1000 : val;
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, any>;
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000 + Math.floor((Number(obj.nanoseconds) || 0) / 1e6);
    }
    if (typeof obj._seconds === 'number') {
      return obj._seconds * 1000 + Math.floor((Number(obj._nanoseconds) || 0) / 1e6);
    }
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      return n < 1e12 ? n * 1000 : n;
    }
    // Support DD-MM-YYYY or DD/MM/YYYY date strings (IST midnight)
    const dmy = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (dmy) {
      const day = Number(dmy[1]);
      const month = Number(dmy[2]) - 1;
      const year = Number(dmy[3]);
      if (month >= 0 && month <= 11 && day >= 1 && day <= 31) {
        const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
        return Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS;
      }
    }
    const ms = Date.parse(trimmed);
    return Number.isNaN(ms) ? 0 : ms;
  }
  return 0;
}

function getISTTodayBounds(): { todayStartMs: number; todayDateStr: string } {
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const nowIst = new Date(Date.now() + IST_OFFSET_MS);
  const year = nowIst.getUTCFullYear();
  const month = nowIst.getUTCMonth();
  const day = nowIst.getUTCDate();
  const todayStartMs = Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS;
  const mm = String(month + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return { todayStartMs, todayDateStr: `${year}-${mm}-${dd}` };
}

interface UserActivitySnapshot {
  user: UserProfile;
  uid: string;
  mobile: string;
  lastActivityMs: number;
  source: string;
  registeredAtMs: number;
  registeredSource: string;
  isOnlineNow: boolean;
  daysInactive: number | null;
}

interface DashboardOverviewProps {
  users: UserProfile[];
  tournaments: Tournament[];
  transactions: Transaction[];
  deposits: DepositRequest[];
  withdrawals: WithdrawalRequest[];
  payments: PaymentOrder[];
  walletsMap?: Record<string, Wallet>;
  recentRegistrations?: JoinedParticipant[];
  onNavigate: (tab: AdminTab) => void;
  onOpenCreateTournament: () => void;
}

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  users,
  tournaments,
  transactions,
  deposits,
  withdrawals,
  payments = [],
  walletsMap = {},
  recentRegistrations = [],
  onNavigate,
  onOpenCreateTournament
}) => {
  const [dateFilter, setDateFilter] = useState<'today' | '7days' | '30days' | 'all'>('today');

  // Real-time live user & wallet snapshots + Firebase Auth / FCM / auxiliary app activity
  const [liveUsersByUid, setLiveUsersByUid] = useState<Record<string, Record<string, any>>>({});
  const [liveWalletsByUid, setLiveWalletsByUid] = useState<Record<string, Record<string, any>>>({});
  const [supplementalActivity, setSupplementalActivity] = useState<SupplementalUserActivityData>({
    authUsers: [],
    activityByUid: {},
    authAvailable: false
  });
  const [isRefreshingActivity, setIsRefreshingActivity] = useState(false);
  const [clockTick, setClockTick] = useState<number>(() => Date.now());

  // Activity Modals State (Online Today / Registered Today / 30-Day Active / 30-Day Inactive Win-Back)
  const [activityListModal, setActivityListModal] = useState<'today' | 'registeredToday' | 'active30' | null>(null);
  const [winBackModalOpen, setWinBackModalOpen] = useState(false);
  const [selectedReasonKey, setSelectedReasonKey] = useState<string>(WIN_BACK_REASON_PRESETS[0].key);
  const [winBackTitle, setWinBackTitle] = useState<string>(WIN_BACK_REASON_PRESETS[0].title);
  const [winBackMessage, setWinBackMessage] = useState<string>(WIN_BACK_REASON_PRESETS[0].message);
  const [winBackPriority, setWinBackPriority] = useState<'normal' | 'high' | 'urgent'>('high');
  const [selectedInactiveUids, setSelectedInactiveUids] = useState<string[]>([]);
  const [showInactivePicker, setShowInactivePicker] = useState(false);
  const [isSendingWinBack, setIsSendingWinBack] = useState(false);
  const [winBackFeedback, setWinBackFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Real-time Firestore listener for users & wallets so online activity updates instantly
  useEffect(() => {
    const unsub = subscribeToLiveUsersAndWallets(
      (usersMap) => {
        setLiveUsersByUid(usersMap);
        setClockTick(Date.now());
      },
      (walletsLive) => {
        setLiveWalletsByUid(walletsLive);
        setClockTick(Date.now());
      }
    );
    const interval = setInterval(() => setClockTick(Date.now()), 60000);
    return () => {
      unsub();
      clearInterval(interval);
    };
  }, []);

  const refreshLiveActivity = useCallback(async () => {
    setIsRefreshingActivity(true);
    try {
      const uids = users.map((u) => String(u.uid || u.id || '').trim()).filter(Boolean);
      const data = await fetchSupplementalUserActivity(uids);
      setSupplementalActivity(data);
      setClockTick(Date.now());
    } catch {
      // Non-fatal
    } finally {
      setIsRefreshingActivity(false);
    }
  }, [users]);

  useEffect(() => {
    refreshLiveActivity();
  }, [refreshLiveActivity]);

  // IST Today timestamp boundaries (auto-updates with clockTick)
  const { todayStartMs, todayDateStr } = useMemo(() => getISTTodayBounds(), [clockTick]);
  const nowMs = clockTick;
  const thirtyDaysAgoMs = nowMs - 30 * 24 * 60 * 60 * 1000;

  const getFilterThreshold = () => {
    if (dateFilter === 'today') return todayStartMs;
    if (dateFilter === '7days') return nowMs - 7 * 24 * 60 * 60 * 1000;
    if (dateFilter === '30days') return thirtyDaysAgoMs;
    return 0; // all time
  };

  const threshold = getFilterThreshold();
  const filteredTxns = transactions.filter(t => parseAnyTimestampMs(t.timestamp) >= threshold);

  // ═══════════════════════════════════════════════════════════════════════
  // 1. TODAY'S LIVE OPERATIONAL METRICS (Real Firestore + Firebase Auth Activity)
  // ═══════════════════════════════════════════════════════════════════════

  // Compute each user's genuine latest online / activity timestamp across profile, Auth, FCM, wallets & ledger
  const userActivitySnapshots = useMemo<UserActivitySnapshot[]>(() => {
    const ledgerLatestMap = new Map<string, { ms: number; source: string }>();
    const bump = (uid: string | undefined, ms: number, source: string) => {
      const cleanUid = String(uid || '').trim();
      if (!cleanUid || ms <= 0) return;
      const prev = ledgerLatestMap.get(cleanUid);
      if (!prev || ms > prev.ms) {
        ledgerLatestMap.set(cleanUid, { ms, source });
      }
    };

    transactions.forEach((t) => bump(t.userId, parseAnyTimestampMs(t.timestamp), 'Wallet Ledger'));
    deposits.forEach((d) => {
      const ms = Math.max(
        parseAnyTimestampMs(d.createdAt),
        parseAnyTimestampMs(d.reviewedAt),
        parseAnyTimestampMs(d.timestampMillis)
      );
      bump(d.userId, ms, 'Deposit Request');
    });
    withdrawals.forEach((w) => {
      const ms = Math.max(parseAnyTimestampMs(w.createdAt), parseAnyTimestampMs(w.reviewedAt));
      bump(w.userId, ms, 'Withdrawal Request');
    });
    payments.forEach((p) => {
      const ms = Math.max(
        parseAnyTimestampMs(p.createdAt),
        parseAnyTimestampMs(p.updatedAt),
        parseAnyTimestampMs(p.verifiedAt)
      );
      bump(p.userId, ms, 'Payment Activity');
    });
    recentRegistrations.forEach((r) => {
      bump(r.userId, parseAnyTimestampMs(r.joinedAt), 'Match Joined');
    });

    // Wallet sync timestamps (walletsMap + live wallets onSnapshot)
    const combinedWallets: Record<string, Record<string, any>> = {
      ...(walletsMap as Record<string, Record<string, any>>),
      ...liveWalletsByUid
    };
    Object.entries(combinedWallets).forEach(([wUid, wData]) => {
      if (!wData) return;
      const uid = String(wData.userId || wUid || '').trim();
      const ms = Math.max(
        parseAnyTimestampMs(wData.updatedAt),
        parseAnyTimestampMs(wData.updated_at),
        parseAnyTimestampMs(wData.lastUpdated),
        parseAnyTimestampMs(wData.lastActiveAt),
        parseAnyTimestampMs(wData.lastSyncedAt)
      );
      bump(uid, ms, 'App Wallet Sync');
    });

    // Supplemental server/client activity (fcmTokens, profiles, spins, promo redemptions, support tickets)
    Object.entries(supplementalActivity.activityByUid || {}).forEach(([uid, rec]) => {
      if (rec && rec.ms > 0) {
        bump(uid, rec.ms, rec.source || 'App Activity');
      }
    });

    // Firebase Auth metadata (lastRefreshTime updates automatically on every Android app launch!)
    const authUserByUid = new Map<string, SupplementalUserActivityData['authUsers'][number]>();
    (supplementalActivity.authUsers || []).forEach((au) => {
      if (!au?.uid) return;
      authUserByUid.set(au.uid, au);
      bump(au.uid, parseAnyTimestampMs(au.lastRefreshTime), 'App Opened');
      bump(au.uid, parseAnyTimestampMs(au.lastSignInTime), 'App Login');
    });

    const DAY_MS = 24 * 60 * 60 * 1000;
    const adminEmailsSet = new Set(['moinbattlehelp@gmail.com', 'allgaming95110@gmail.com']);
    const adminUidsSet = new Set(['I0ZkTa5p4cgCTzpOV1tOyHLdVm82', 'gVAbMBMPTDTVBdcCNOSxNnsNe']);

    // Merge prop users + any newly created live Firestore user docs + non-admin active Firebase Auth users
    const mergedUsersList: UserProfile[] = [];
    const seenUids = new Set<string>();

    const isExcludedAdmin = (uid: string, email?: string, rawObj?: Record<string, any>) => {
      if (adminUidsSet.has(uid)) return true;
      if (email && adminEmailsSet.has(email.toLowerCase())) return true;
      if (rawObj?.isAdmin === true || rawObj?.isSuperAdmin === true) return true;
      if (rawObj?.role === 'admin' || rawObj?.role === 'super_admin') return true;
      return false;
    };

    for (const u of users) {
      const uid = String(u.uid || u.id || '').trim();
      if (!uid || seenUids.has(uid)) continue;
      const liveDoc = liveUsersByUid[uid];
      const merged = liveDoc ? ({ ...u, ...liveDoc, id: u.id || uid, uid } as UserProfile) : u;
      if (
        isExcludedAdmin(uid, merged.email, merged as unknown as Record<string, any>) ||
        isTestOrDummyRecord(merged as unknown as Record<string, unknown>)
      ) {
        continue;
      }
      seenUids.add(uid);
      mergedUsersList.push(merged);
    }

    // Add any new live user documents that arrived after initial load
    Object.entries(liveUsersByUid).forEach(([uid, liveDoc]) => {
      if (!uid || seenUids.has(uid)) return;
      const email = String(liveDoc.email || liveDoc.userEmail || '').trim();
      if (isExcludedAdmin(uid, email, liveDoc) || isTestOrDummyRecord(liveDoc)) return;
      seenUids.add(uid);
      mergedUsersList.push({
        ...liveDoc,
        id: liveDoc.id || uid,
        uid,
        fullName: String(liveDoc.fullName || liveDoc.name || liveDoc.userName || liveDoc.displayName || liveDoc.freeFireName || 'Player'),
        email,
        freeFireName: String(liveDoc.freeFireName || liveDoc.ffName || liveDoc.ign || ''),
        freeFireUid: String(liveDoc.freeFireUid || liveDoc.ffUid || ''),
        accountStatus: liveDoc.accountStatus || 'active',
        kycStatus: liveDoc.kycStatus || 'not_submitted',
        totalMatches: Number(liveDoc.totalMatches || 0),
        createdAt: liveDoc.createdAt || '',
        updatedAt: liveDoc.updatedAt || ''
      } as UserProfile);
    });

    // Add any non-admin Firebase Auth users who came online even if their Firestore `users` doc isn't created yet
    authUserByUid.forEach((au, uid) => {
      if (!uid || seenUids.has(uid)) return;
      if (isExcludedAdmin(uid, au.email) || isTestOrDummyRecord({ uid, email: au.email, fullName: au.displayName })) return;
      seenUids.add(uid);
      mergedUsersList.push({
        id: uid,
        uid,
        fullName: au.displayName || (au.email ? au.email.split('@')[0] : 'Player'),
        email: au.email || '',
        phone: au.phoneNumber || undefined,
        freeFireName: '',
        freeFireUid: '',
        accountStatus: 'active',
        kycStatus: 'not_submitted',
        totalMatches: 0,
        createdAt: au.creationTime || '',
        updatedAt: au.lastRefreshTime || au.lastSignInTime || ''
      } as UserProfile);
    });

    const todaySlashStr = todayDateStr.split('-').reverse().join('/');
    const todayDashDmyStr = todayDateStr.split('-').reverse().join('-');

    return mergedUsersList.map((u) => {
      const raw = u as any;
      const uid = String(u.uid || u.id || '').trim();
      const authInfo = authUserByUid.get(uid);
      const mobile = String(
        u.phone || raw.phoneNumber || raw.mobile || raw.mobileNumber || raw.whatsapp || authInfo?.phoneNumber || ''
      ).trim();

      const profileChecks: Array<{ val: unknown; source: string }> = [
        { val: raw.lastOnlineAt, source: 'App Online' },
        { val: raw.last_online_at, source: 'App Online' },
        { val: raw.lastOnline, source: 'App Online' },
        { val: raw.last_online, source: 'App Online' },
        { val: raw.onlineAt, source: 'App Online' },
        { val: raw.lastSeenAt, source: 'App Seen' },
        { val: raw.last_seen_at, source: 'App Seen' },
        { val: raw.lastSeen, source: 'App Seen' },
        { val: raw.last_seen, source: 'App Seen' },
        { val: raw.lastActiveAt, source: 'App Active' },
        { val: raw.last_active_at, source: 'App Active' },
        { val: raw.lastActive, source: 'App Active' },
        { val: raw.last_active, source: 'App Active' },
        { val: raw.lastActivityAt, source: 'App Active' },
        { val: raw.last_activity_at, source: 'App Active' },
        { val: raw.lastActivity, source: 'App Active' },
        { val: raw.last_activity, source: 'App Active' },
        { val: raw.lastLoginAt, source: 'App Login' },
        { val: raw.last_login_at, source: 'App Login' },
        { val: raw.lastLogin, source: 'App Login' },
        { val: raw.last_login, source: 'App Login' },
        { val: raw.loginAt, source: 'App Login' },
        { val: raw.lastSignInTime, source: 'App Login' },
        { val: raw.last_sign_in_time, source: 'App Login' },
        { val: raw.lastSignInAt, source: 'App Login' },
        { val: raw.lastOpenedAt, source: 'App Opened' },
        { val: raw.last_opened_at, source: 'App Opened' },
        { val: raw.lastOpened, source: 'App Opened' },
        { val: raw.lastAppOpen, source: 'App Opened' },
        { val: raw.last_app_open, source: 'App Opened' },
        { val: raw.lastHeartbeat, source: 'App Online' },
        { val: raw.last_heartbeat, source: 'App Online' },
        { val: raw.lastPing, source: 'App Online' },
        { val: raw.fcmTokenUpdatedAt, source: 'App Device Sync' },
        { val: raw.fcm_token_updated_at, source: 'App Device Sync' },
        { val: raw.tokenUpdatedAt, source: 'App Device Sync' },
        { val: raw.presence?.lastSeen, source: 'App Online' },
        { val: raw.presence?.lastOnline, source: 'App Online' },
        { val: raw.presence?.updatedAt, source: 'App Online' },
        { val: raw.activity?.lastActive, source: 'App Active' },
        { val: raw.activity?.lastLogin, source: 'App Login' },
        { val: u.updatedAt, source: 'Profile Updated' },
        { val: raw.updated_at, source: 'Profile Updated' },
        { val: u.createdAt, source: 'Registered' },
        { val: raw.created_at, source: 'Registered' }
      ];

      let bestMs = 0;
      let bestSource = 'No recent activity';
      profileChecks.forEach((item) => {
        const ms = parseAnyTimestampMs(item.val);
        if (ms > bestMs) {
          bestMs = ms;
          bestSource = item.source;
        }
      });

      // Check date-string indicators matching today (IST)
      const dateStrFields = [
        raw.lastActiveDate,
        raw.last_active_date,
        raw.lastOnlineDate,
        raw.last_online_date,
        raw.lastLoginDate,
        raw.last_login_date,
        raw.activeDate
      ];
      for (const ds of dateStrFields) {
        if (typeof ds === 'string') {
          const cleanDs = ds.trim();
          if (
            (cleanDs === todayDateStr || cleanDs === todaySlashStr || cleanDs === todayDashDmyStr) &&
            bestMs < todayStartMs
          ) {
            bestMs = todayStartMs + 1000;
            bestSource = 'App Online Today';
          }
        }
      }

      const ledgerHit = ledgerLatestMap.get(uid);
      if (ledgerHit && ledgerHit.ms > bestMs) {
        bestMs = ledgerHit.ms;
        bestSource = ledgerHit.source;
      }

      const statusStr = String(raw.onlineStatus || raw.presenceStatus || raw.presence?.state || '').toLowerCase();
      const isOnlineNow = Boolean(
        raw.isOnline === true ||
          raw.online === true ||
          raw.is_online === true ||
          raw.presence?.online === true ||
          statusStr === 'online'
      );
      if (isOnlineNow && bestMs < todayStartMs) {
        bestMs = nowMs;
        bestSource = 'Online Now';
      }

      const registrationCandidates: Array<{ val: unknown; source: string }> = [
        { val: u.createdAt, source: 'Registered' },
        { val: raw.created_at, source: 'Registered' },
        { val: raw.registeredAt, source: 'Registered' },
        { val: raw.registered_at, source: 'Registered' },
        { val: raw.joinedAt, source: 'Registered' },
        { val: raw.joined_at, source: 'Registered' },
        { val: raw.signupAt, source: 'Registered' },
        { val: raw.signUpAt, source: 'Registered' },
        { val: authInfo?.creationTime, source: 'App Account' }
      ];
      let registeredAtMs = 0;
      let registeredSource = 'Registered';
      registrationCandidates.forEach((item) => {
        const ms = parseAnyTimestampMs(item.val);
        if (ms > 0 && (registeredAtMs === 0 || ms < registeredAtMs)) {
          registeredAtMs = ms;
          registeredSource = item.source;
        }
      });

      const daysInactive =
        bestMs > 0 ? Math.max(0, Math.floor((nowMs - bestMs) / DAY_MS)) : null;

      return {
        user: u,
        uid,
        mobile,
        lastActivityMs: bestMs,
        source: bestSource,
        registeredAtMs,
        registeredSource,
        isOnlineNow,
        daysInactive
      };
    });
  }, [
    users,
    liveUsersByUid,
    liveWalletsByUid,
    walletsMap,
    transactions,
    deposits,
    withdrawals,
    payments,
    recentRegistrations,
    supplementalActivity,
    todayStartMs,
    todayDateStr,
    nowMs
  ]);

  // A0. Today's Newly Registered Users (IST today)
  const todayRegisteredUsers = useMemo(() => {
    return userActivitySnapshots
      .filter((s) => s.uid && s.registeredAtMs >= todayStartMs)
      .sort((a, b) => b.registeredAtMs - a.registeredAtMs);
  }, [userActivitySnapshots, todayStartMs]);

  // A1. Today's Online / Active Users (IST today)
  const todayOnlineUsers = useMemo(() => {
    return userActivitySnapshots
      .filter((s) => s.uid && (s.isOnlineNow || s.lastActivityMs >= todayStartMs))
      .sort((a, b) => b.lastActivityMs - a.lastActivityMs);
  }, [userActivitySnapshots, todayStartMs]);

  // A2. 30-Day Active Users (came online within the last 30 days)
  const active30DaysUsers = useMemo(() => {
    return userActivitySnapshots
      .filter((s) => s.uid && (s.isOnlineNow || s.lastActivityMs >= thirtyDaysAgoMs))
      .sort((a, b) => b.lastActivityMs - a.lastActivityMs);
  }, [userActivitySnapshots, thirtyDaysAgoMs]);

  // A3. 30-Day Inactive Users (non-blocked users absent for 30+ days)
  const inactive30DaysUsers = useMemo(() => {
    return userActivitySnapshots
      .filter(
        (s) =>
          s.uid &&
          s.user.accountStatus !== 'blocked' &&
          !s.isOnlineNow &&
          s.lastActivityMs < thirtyDaysAgoMs
      )
      .sort((a, b) => a.lastActivityMs - b.lastActivityMs);
  }, [userActivitySnapshots, thirtyDaysAgoMs]);

  const todayActiveUsersCount = todayOnlineUsers.length;

  const handleOpenWinBackModal = () => {
    const defaultPreset = WIN_BACK_REASON_PRESETS[0];
    setSelectedReasonKey(defaultPreset.key);
    setWinBackTitle(defaultPreset.title);
    setWinBackMessage(defaultPreset.message);
    setWinBackPriority('high');
    setSelectedInactiveUids(inactive30DaysUsers.map((s) => s.uid));
    setShowInactivePicker(false);
    setWinBackFeedback(null);
    setWinBackModalOpen(true);
  };

  const handleSelectWinBackPreset = (preset: WinBackReasonPreset) => {
    setSelectedReasonKey(preset.key);
    setWinBackTitle(preset.title);
    setWinBackMessage(preset.message);
  };

  const handleToggleInactiveUid = (uid: string) => {
    setSelectedInactiveUids((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSendWinBackNotification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedInactiveUids.length === 0) {
      setWinBackFeedback({
        type: 'error',
        text: 'Select at least one 30-day inactive player to send the comeback notification.'
      });
      return;
    }

    const activePreset =
      WIN_BACK_REASON_PRESETS.find((p) => p.key === selectedReasonKey) ||
      WIN_BACK_REASON_PRESETS[0];

    setIsSendingWinBack(true);
    setWinBackFeedback(null);
    try {
      const res = await sendInactiveWinBackNotification({
        userIds: selectedInactiveUids,
        title: winBackTitle,
        message: winBackMessage,
        reasonKey: activePreset.key,
        reasonLabel: activePreset.label,
        priority: winBackPriority,
        targetScreen: activePreset.targetScreen
      });
      setWinBackFeedback({
        type: 'success',
        text: `Comeback notification sent to ${res.totalTargets} inactive users! In-App Firestore delivered: ${res.firestoreCreated}, FCM Push sent: ${res.fcmResult.sentCount}${
          res.fcmResult.failedCount > 0 ? `, failed: ${res.fcmResult.failedCount}` : ''
        }.`
      });
    } catch (err) {
      setWinBackFeedback({
        type: 'error',
        text: `Failed to send comeback notification: ${formatUserFacingError(err)}`
      });
    } finally {
      setIsSendingWinBack(false);
    }
  };

  // B. Today Created Matches
  const todayCreatedMatches = useMemo(() => {
    return tournaments.filter(t => {
      const c = t.createdAt ? new Date(t.createdAt).getTime() : 0;
      const matchDate = t.matchDate || '';
      return c >= todayStartMs || matchDate === todayDateStr;
    });
  }, [tournaments, todayStartMs, todayDateStr]);

  // C. Today Completed Matches
  const todayCompletedMatches = useMemo(() => {
    return tournaments.filter(t => {
      const isCompleted = t.tournamentStatus === 'Completed' || t.status === 'completed';
      if (!isCompleted) return false;
      const up = t.updatedAt ? new Date(t.updatedAt).getTime() : 0;
      const c = t.createdAt ? new Date(t.createdAt).getTime() : 0;
      const matchDate = t.matchDate || '';
      return up >= todayStartMs || c >= todayStartMs || matchDate === todayDateStr;
    });
  }, [tournaments, todayStartMs, todayDateStr]);

  // D. Today Deposits (volume & count)
  const todayApprovedDeposits = useMemo(() => {
    return deposits.filter(d => {
      const isApp = d.status === 'approved' || d.rawStatus === 'approved';
      const time = new Date(d.reviewedAt || d.createdAt || 0).getTime() || d.timestampMillis || 0;
      return isApp && time >= todayStartMs;
    });
  }, [deposits, todayStartMs]);
  const todayDepositsVolume = todayApprovedDeposits.reduce((acc, d) => acc + (Number(d.amount) || 0), 0);
  const todayDepositsCount = todayApprovedDeposits.length;

  // E. Today Payouts / Withdrawals (volume & count)
  const todayPaidWithdrawals = useMemo(() => {
    return withdrawals.filter(w => {
      const isPaid = w.status === 'paid';
      const time = new Date(w.reviewedAt || w.createdAt || 0).getTime();
      return isPaid && time >= todayStartMs;
    });
  }, [withdrawals, todayStartMs]);
  const todayWithdrawalsVolume = todayPaidWithdrawals.reduce((acc, w) => acc + (Number(w.amount) || 0), 0);
  const todayWithdrawalsCount = todayPaidWithdrawals.length;

  // F. Today Revenue and Cashflow
  const todayTxns = useMemo(() => {
    return transactions.filter(t => new Date(t.timestamp).getTime() >= todayStartMs);
  }, [transactions, todayStartMs]);

  const todayEntryFees = useMemo(() => {
    return todayTxns
      .filter(t => t.transactionType === 'Entry Fee' && t.status === 'successful')
      .reduce((sum, t) => sum + t.amount, 0);
  }, [todayTxns]);

  const todayPrizes = useMemo(() => {
    return todayTxns
      .filter(t => (t.transactionType === 'Prize Reward' || t.transactionType === 'Kill Reward') && t.status === 'successful')
      .reduce((sum, t) => sum + t.amount, 0);
  }, [todayTxns]);

  const todayRefunds = useMemo(() => {
    return todayTxns
      .filter(t => (t.transactionType === 'Deposit Refund' || t.transactionType === 'Withdrawal Refund') && t.status === 'successful')
      .reduce((sum, t) => sum + t.amount, 0);
  }, [todayTxns]);

  const todayNetRevenue = Math.max(0, todayEntryFees - todayPrizes - todayRefunds);

  // ═══════════════════════════════════════════════════════════════════════
  // 2. CORE PLATFORM & FINANCIAL STATS
  // ═══════════════════════════════════════════════════════════════════════
  const totalUsers = users.length;
  const activeUsers = users.filter(u => u.accountStatus === 'active').length;
  const blockedUsers = users.filter(u => u.accountStatus === 'blocked').length;

  const totalTournaments = tournaments.length;
  const liveTournaments = tournaments.filter(t => t.tournamentStatus === 'Live').length;
  const upcomingTournaments = tournaments.filter(t => t.tournamentStatus === 'Upcoming' || t.tournamentStatus === 'Registration Open').length;
  const completedTournaments = tournaments.filter(t => t.tournamentStatus === 'Completed' || t.status === 'completed').length;

  // Total Wallet Balance across all player wallets in Firestore
  const walletTotals = useMemo(() => {
    let main = 0;
    let winning = 0;
    let bonus = 0;
    Object.values(walletsMap).forEach((w) => {
      main += Number(w.mainBalance) || 0;
      winning += Number(w.winningBalance) || 0;
      bonus += Number(w.bonusBalance) || 0;
    });
    return {
      main,
      winning,
      bonus,
      total: main + winning + bonus
    };
  }, [walletsMap]);

  // Entry fees in current filter
  const totalEntryFees = filteredTxns
    .filter(t => t.transactionType === 'Entry Fee' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  // Deposits in current filter (from transactions or approved deposit requests)
  const totalDepositsFromTxns = filteredTxns
    .filter(t => t.transactionType === 'Deposit' && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  const totalApprovedDepositsVolume = deposits
    .filter(d => {
      const isApp = d.status === 'approved' || d.rawStatus === 'approved';
      const time = new Date(d.reviewedAt || d.createdAt || 0).getTime() || d.timestampMillis || 0;
      return isApp && (threshold === 0 || time >= threshold);
    })
    .reduce((sum, d) => sum + (Number(d.amount) || 0), 0);

  const totalDeposits = Math.max(totalDepositsFromTxns, totalApprovedDepositsVolume);

  // Prizes in current filter
  const totalPrizes = filteredTxns
    .filter(t => (t.transactionType === 'Prize Reward' || t.transactionType === 'Kill Reward') && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  // Withdrawals Paid in current filter
  const totalWithdrawalsPaid = withdrawals
    .filter(w => {
      if (w.status !== 'paid') return false;
      const time = new Date(w.reviewedAt || w.createdAt || 0).getTime();
      return threshold === 0 || time >= threshold;
    })
    .reduce((sum, w) => sum + (Number(w.amount) || 0), 0);

  // Refunds in current filter
  const totalRefunds = filteredTxns
    .filter(t => (t.transactionType === 'Deposit Refund' || t.transactionType === 'Withdrawal Refund') && t.status === 'successful')
    .reduce((sum, t) => sum + t.amount, 0);

  // Net Revenue
  const platformRevenue = Math.max(0, totalEntryFees - totalPrizes - totalRefunds);

  // Manual UPI Deposit Statistics (Pending, Approved, Rejected, Total Approved Amount — excluding test users)
  const realDeposits = useMemo(() => deposits.filter((d) => !isTestFinancialRequest(d)), [deposits]);
  const realWithdrawals = useMemo(() => withdrawals.filter((w) => !isTestFinancialRequest(w)), [withdrawals]);
  const pendingDeposits = realDeposits.filter(d => d.status === 'pending');
  const approvedDeposits = realDeposits.filter(d => d.status === 'approved' || d.rawStatus === 'approved');
  const rejectedDeposits = realDeposits.filter(d => d.status === 'rejected' || d.rawStatus === 'rejected');
  const totalApprovedManualUpiAmount = approvedDeposits.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
  const pendingWithdrawals = realWithdrawals.filter(w => w.status === 'pending' || w.status === 'processing');

  return (
    <div className="space-y-6">
      {/* ─────────────────────────────────────────────────────────────────
          TODAY'S OPERATIONS / आज का लाइव सारांश
         ───────────────────────────────────────────────────────────────── */}
      <div className="p-5 rounded-2xl bg-gradient-to-br from-[#0f1422] via-[#0b0e17] to-[#121829] border border-emerald-500/30 relative overflow-hidden shadow-2xl">
        <div className="absolute top-0 right-0 w-80 h-40 bg-emerald-500/10 blur-3xl pointer-events-none" />
        
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <div className="relative flex items-center justify-center">
              <span className="w-3 h-3 rounded-full bg-emerald-500 animate-ping absolute opacity-75" />
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 relative" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white tracking-wide flex items-center gap-2">
                <span>TODAY'S LIVE OPERATIONS</span>
                <span className="text-xs font-normal text-emerald-400/90 font-mono">/ आज का लाइव सारांश</span>
              </h2>
              <p className="text-[11px] text-slate-400">
                Real-time active players, today's new registrations, matches, deposits & payouts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold rounded-xl font-mono">
              Live: {new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
            </span>
            <button
              onClick={() => setDateFilter('today')}
              className={`px-3 py-1 text-xs font-bold rounded-xl border transition-all cursor-pointer ${
                dateFilter === 'today'
                  ? 'bg-emerald-500 text-black border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.4)]'
                  : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white'
              }`}
            >
              Today View Active
            </button>
          </div>
        </div>

        {/* 7 Key Today Metric Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          {/* 1. Today's Active Users (Online Today) */}
          <div 
            onClick={() => setActivityListModal('today')}
            className="p-3.5 rounded-xl bg-[#080b12]/90 border border-emerald-500/20 hover:border-emerald-500/50 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Today's Active Users</span>
              <Users className="w-3.5 h-3.5 text-emerald-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-2xl font-black text-white font-mono tabular-nums">
              {todayActiveUsersCount}
            </div>
            <div className="text-[10px] text-emerald-300/80 mt-0.5 truncate">
              Aaj online aaye · View list
            </div>
          </div>

          {/* 2. Today Register */}
          <div 
            onClick={() => setActivityListModal('registeredToday')}
            className="p-3.5 rounded-xl bg-[#080b12]/90 border border-teal-500/20 hover:border-teal-500/50 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-teal-400">Today Register</span>
              <UserPlus className="w-3.5 h-3.5 text-teal-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-2xl font-black text-teal-300 font-mono tabular-nums">
              {todayRegisteredUsers.length}
            </div>
            <div className="text-[10px] text-teal-300/80 mt-0.5 truncate">
              Aaj register kiye · View list
            </div>
          </div>

          {/* 2. Today Created Matches */}
          <div 
            onClick={() => onNavigate('tournaments')}
            className="p-3.5 rounded-xl bg-[#080b12]/90 border border-blue-500/20 hover:border-blue-500/50 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-blue-400">Created Matches</span>
              <Trophy className="w-3.5 h-3.5 text-blue-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-2xl font-black text-blue-300 font-mono tabular-nums">
              {todayCreatedMatches.length}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5 truncate">
              Scheduled today
            </div>
          </div>

          {/* 3. Today Completed Matches */}
          <div 
            onClick={() => onNavigate('tournaments')}
            className="p-3.5 rounded-xl bg-[#080b12]/90 border border-purple-500/20 hover:border-purple-500/50 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-purple-400">Completed Today</span>
              <CheckCircle className="w-3.5 h-3.5 text-purple-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-2xl font-black text-purple-300 font-mono tabular-nums">
              {todayCompletedMatches.length}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5 truncate">
              Finalized matches
            </div>
          </div>

          {/* 4. Today Deposits */}
          <div 
            onClick={() => onNavigate('deposits')}
            className="p-3.5 rounded-xl bg-[#080b12]/90 border border-cyan-500/20 hover:border-cyan-500/50 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-400">Today Deposits</span>
              <ArrowDownLeft className="w-3.5 h-3.5 text-cyan-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-xl sm:text-2xl font-black text-cyan-300 font-mono tabular-nums">
              ₹{todayDepositsVolume.toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {todayDepositsCount} deposits approved
            </div>
          </div>

          {/* 5. Today Payouts */}
          <div 
            onClick={() => onNavigate('withdrawals')}
            className="p-3.5 rounded-xl bg-[#080b12]/90 border border-amber-500/20 hover:border-amber-500/50 transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400">Today Payouts</span>
              <ArrowUpRight className="w-3.5 h-3.5 text-amber-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-xl sm:text-2xl font-black text-amber-300 font-mono tabular-nums">
              ₹{todayWithdrawalsVolume.toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              {todayWithdrawalsCount} paid withdrawals
            </div>
          </div>

          {/* 6. Today Net Margin / Commission */}
          <div className="p-3.5 rounded-xl bg-[#080b12]/90 border border-emerald-500/20">
            <div className="flex items-center justify-between text-slate-400 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Today Net Profit</span>
              <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="text-xl sm:text-2xl font-black text-emerald-300 font-mono tabular-nums">
              ₹{todayNetRevenue.toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              Fees ₹{todayEntryFees} − Prizes ₹{todayPrizes}
            </div>
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────
          30-DAY USER ACTIVITY & COMEBACK NOTIFICATION PANEL
         ───────────────────────────────────────────────────────────────── */}
      <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-amber-400" />
              <span>Player Activity &amp; 30-Day Win-Back Retention</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Track users who came online today, 30-day active users, and bring back 30+ day inactive players with 5 auto-suggested comeback notifications
            </p>
          </div>

          <button
            type="button"
            onClick={handleOpenWinBackModal}
            className="px-4 py-2.5 bg-amber-500 hover:bg-amber-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_20px_rgba(245,158,11,0.25)] flex items-center justify-center gap-2 cursor-pointer shrink-0"
          >
            <BellRing className="w-4 h-4" />
            <span>Send 30-Day Comeback Notification ({inactive30DaysUsers.length})</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Online Today */}
          <button
            type="button"
            onClick={() => setActivityListModal('today')}
            className="p-4 rounded-xl bg-[#090c13] border border-emerald-500/25 hover:border-emerald-500/60 text-left transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                Today Online Users
              </span>
              <UserCheck className="w-4 h-4 text-emerald-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-2xl font-black text-white font-mono tabular-nums mt-1">
              {todayOnlineUsers.length}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Aaj app par online aaye users · Click to view
            </div>
          </button>

          {/* 30-Day Active Users */}
          <button
            type="button"
            onClick={() => setActivityListModal('active30')}
            className="p-4 rounded-xl bg-[#090c13] border border-sky-500/25 hover:border-sky-500/60 text-left transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                30-Day Active Users
              </span>
              <Users className="w-4 h-4 text-sky-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-2xl font-black text-sky-300 font-mono tabular-nums mt-1">
              {active30DaysUsers.length}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              Active in last 30 days · Click to inspect
            </div>
          </button>

          {/* 30-Day Inactive Users */}
          <button
            type="button"
            onClick={handleOpenWinBackModal}
            className="p-4 rounded-xl bg-[#090c13] border border-amber-500/30 hover:border-amber-500/60 text-left transition-all cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                30-Day Inactive Users
              </span>
              <UserX className="w-4 h-4 text-amber-400 group-hover:scale-110 transition-transform" />
            </div>
            <div className="text-2xl font-black text-amber-300 font-mono tabular-nums mt-1">
              {inactive30DaysUsers.length}
            </div>
            <div className="text-[11px] text-amber-300/80 mt-0.5">
              30+ din se offline · Click to notify &amp; win back
            </div>
          </button>
        </div>
      </div>

      {/* Top Bar with Date Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-[#0f131c] border border-slate-800">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <span>Financial & Ledger Analytics</span>
            <span className="text-xs px-2 py-0.5 rounded-md bg-slate-800 text-slate-300 font-normal">
              Filter: {dateFilter === 'today' ? 'Today Only' : dateFilter === '7days' ? 'Last 7 Days' : dateFilter === '30days' ? 'Last 30 Days' : 'All Time'}
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Verified ledger transactions from Firebase Firestore (moinbattle)
          </p>
        </div>

        {/* Date Filter Tabs */}
        <div className="flex items-center gap-1 p-1 bg-[#090c13] rounded-xl border border-slate-800">
          {(['today', '7days', '30days', 'all'] as const).map((filter) => (
            <button
              key={filter}
              onClick={() => setDateFilter(filter)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                dateFilter === filter
                  ? 'bg-emerald-500 text-black shadow-sm font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {filter === 'today' ? 'Today (आज)' : filter === '7days' ? 'Last 7 Days' : filter === '30days' ? 'Last 30 Days' : 'All Time'}
            </button>
          ))}
        </div>
      </div>

      {/* Primary Financial Metric Strip (5 Cards: Net Revenue, Total Deposits, Total Withdrawals, Total Wallet Balance, Rewards Distributed) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {/* 1. Platform Revenue */}
        <div className="p-4 rounded-2xl bg-[#0f1422] border border-emerald-500/30 relative overflow-hidden group">
          <div className="absolute top-0 right-0 w-28 h-28 bg-emerald-500/10 blur-2xl rounded-full pointer-events-none" />
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">Net Revenue</span>
            <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-white font-mono tabular-nums tracking-tight">
            ₹{platformRevenue.toLocaleString('en-IN')}
          </div>
          <div className="mt-1.5 text-[11px] text-slate-400">
            Collections ₹{totalEntryFees.toLocaleString('en-IN')}
          </div>
        </div>

        {/* 2. Total Deposits */}
        <div
          onClick={() => onNavigate('deposits')}
          className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 hover:border-blue-500/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Deposits</span>
            <div className="p-1.5 rounded-lg bg-blue-500/10 text-blue-400">
              <ArrowDownLeft className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-blue-300 font-mono tabular-nums tracking-tight">
            ₹{totalDeposits.toLocaleString('en-IN')}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            Approved Manual UPI Volume
          </p>
        </div>

        {/* 3. Total Withdrawals */}
        <div
          onClick={() => onNavigate('withdrawals')}
          className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 hover:border-purple-500/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Withdrawals</span>
            <div className="p-1.5 rounded-lg bg-purple-500/10 text-purple-400">
              <ArrowUpRight className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-purple-300 font-mono tabular-nums tracking-tight">
            ₹{totalWithdrawalsPaid.toLocaleString('en-IN')}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            Paid user bank &amp; UPI payouts
          </p>
        </div>

        {/* 4. Total Wallet Balance */}
        <div
          onClick={() => onNavigate('wallets')}
          className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 hover:border-emerald-500/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Wallet Balance</span>
            <div className="p-1.5 rounded-lg bg-emerald-500/10 text-emerald-400">
              <WalletIcon className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-emerald-300 font-mono tabular-nums tracking-tight">
            ₹{walletTotals.total.toLocaleString('en-IN')}
          </div>
          <p className="mt-1.5 text-[10px] text-slate-400 font-mono truncate">
            M: ₹{walletTotals.main} · W: ₹{walletTotals.winning} · B: ₹{walletTotals.bonus}
          </p>
        </div>

        {/* 5. Total Rewards Distributed */}
        <div
          onClick={() => onNavigate('prizes')}
          className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 hover:border-amber-500/40 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-slate-400 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Rewards Paid</span>
            <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400">
              <Award className="w-4 h-4" />
            </div>
          </div>
          <div className="text-2xl font-extrabold text-amber-300 font-mono tabular-nums tracking-tight">
            ₹{totalPrizes.toLocaleString('en-IN')}
          </div>
          <p className="mt-1.5 text-[11px] text-slate-400">
            Verified Rank &amp; Kill bounties
          </p>
        </div>
      </div>

      {/* Operational Stats Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {/* Total Players */}
        <div 
          onClick={() => onNavigate('users')}
          className="p-4 rounded-xl bg-[#0c0f17] border border-slate-800/80 hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-400 font-medium">Total Players</div>
          <div className="text-xl font-bold text-white font-mono tabular-nums mt-1">
            {totalUsers}
          </div>
          <div className="text-[10px] text-slate-500 mt-1 flex items-center gap-1">
            <span>{activeUsers} Active</span>
            <span>·</span>
            <span className="text-red-400">{blockedUsers} Blocked</span>
          </div>
        </div>

        {/* Total Tournaments */}
        <div 
          onClick={() => onNavigate('tournaments')}
          className="p-4 rounded-xl bg-[#0c0f17] border border-slate-800/80 hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-400 font-medium">Total Tournaments</div>
          <div className="text-xl font-bold text-white font-mono tabular-nums mt-1">
            {totalTournaments}
          </div>
          <div className="text-[10px] text-emerald-400 mt-1">
            {upcomingTournaments} Open / Upcoming
          </div>
        </div>

        {/* Live Matches */}
        <div 
          onClick={() => onNavigate('tournaments')}
          className="p-4 rounded-xl bg-[#0c0f17] border border-slate-800/80 hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-400 font-medium">Live Matches</div>
          <div className="text-xl font-bold text-emerald-400 font-mono tabular-nums mt-1">
            {liveTournaments}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            In progress now
          </div>
        </div>

        {/* Completed Matches */}
        <div 
          onClick={() => onNavigate('tournaments')}
          className="p-4 rounded-xl bg-[#0c0f17] border border-slate-800/80 hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-400 font-medium">Completed Matches</div>
          <div className="text-xl font-bold text-slate-300 font-mono tabular-nums mt-1">
            {completedTournaments}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            Archived records
          </div>
        </div>

        {/* Pending Deposit Requests */}
        <div 
          onClick={() => onNavigate('deposits')}
          className={`p-4 rounded-xl border transition-colors cursor-pointer ${
            pendingDeposits.length > 0 
              ? 'bg-amber-950/20 border-amber-500/40 text-amber-200' 
              : 'bg-[#0c0f17] border-slate-800/80'
          }`}
        >
          <div className="text-xs font-medium text-slate-400">Pending Deposit Requests</div>
          <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${pendingDeposits.length > 0 ? 'text-amber-400' : 'text-white'}`}>
            {pendingDeposits.length}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            Requires UTR review
          </div>
        </div>

        {/* Pending Withdrawal Requests */}
        <div 
          onClick={() => onNavigate('withdrawals')}
          className={`p-4 rounded-xl border transition-colors cursor-pointer ${
            pendingWithdrawals.length > 0 
              ? 'bg-purple-950/20 border-purple-500/40 text-purple-200' 
              : 'bg-[#0c0f17] border-slate-800/80'
          }`}
        >
          <div className="text-xs font-medium text-slate-400">Pending Withdrawal Requests</div>
          <div className={`text-xl font-bold font-mono tabular-nums mt-1 ${pendingWithdrawals.length > 0 ? 'text-purple-400' : 'text-white'}`}>
            {pendingWithdrawals.length}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            Winning payouts
          </div>
        </div>
      </div>

      {/* Manual UPI Payment Statistics */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-white">
              Manual UPI Payment Statistics
            </span>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
              MANUAL UPI PAYMENT · ACTIVE
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('deposits')}
            className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 cursor-pointer"
          >
            Manage Deposits →
          </button>
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div
            onClick={() => onNavigate('deposits')}
            className="p-3.5 rounded-xl bg-amber-950/20 border border-amber-500/30 hover:border-amber-500/60 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">Pending Deposits</div>
            <div className="text-2xl font-extrabold text-amber-300 font-mono tabular-nums mt-1">
              {pendingDeposits.length}
            </div>
            <div className="text-[10px] text-amber-400/80 mt-0.5">Awaiting Manual UPI UTR check</div>
          </div>

          <div
            onClick={() => onNavigate('deposits')}
            className="p-3.5 rounded-xl bg-emerald-950/20 border border-emerald-500/30 hover:border-emerald-500/60 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">Approved Deposits</div>
            <div className="text-2xl font-extrabold text-emerald-300 font-mono tabular-nums mt-1">
              {approvedDeposits.length}
            </div>
            <div className="text-[10px] text-emerald-400/80 mt-0.5">Verified &amp; credited to wallets</div>
          </div>

          <div
            onClick={() => onNavigate('deposits')}
            className="p-3.5 rounded-xl bg-red-950/20 border border-red-500/30 hover:border-red-500/60 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-red-400">Rejected Deposits</div>
            <div className="text-2xl font-extrabold text-red-300 font-mono tabular-nums mt-1">
              {rejectedDeposits.length}
            </div>
            <div className="text-[10px] text-red-400/80 mt-0.5">Declined without wallet credit</div>
          </div>

          <div
            onClick={() => onNavigate('deposits')}
            className="p-3.5 rounded-xl bg-blue-950/20 border border-blue-500/30 hover:border-blue-500/60 transition-colors cursor-pointer"
          >
            <div className="text-[11px] font-bold uppercase tracking-wider text-blue-400">Total Approved Amount</div>
            <div className="text-2xl font-extrabold text-blue-300 font-mono tabular-nums mt-1">
              ₹{totalApprovedManualUpiAmount.toLocaleString('en-IN')}
            </div>
            <div className="text-[10px] text-blue-400/80 mt-0.5">Cumulative Manual UPI volume</div>
          </div>
        </div>
      </div>

      {/* Quick Action Navigation Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <button
          onClick={onOpenCreateTournament}
          className="p-3 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 rounded-xl text-left transition-all cursor-pointer group"
        >
          <div className="text-[10px] font-bold uppercase text-emerald-400">Match Ops</div>
          <div className="text-xs font-bold text-white group-hover:text-emerald-300 mt-0.5">
            + Create Tournament
          </div>
        </button>

        <button
          onClick={() => onNavigate('rooms')}
          className="p-3 bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 rounded-xl text-left transition-all cursor-pointer group"
        >
          <div className="text-[10px] font-bold uppercase text-purple-400">Credentials</div>
          <div className="text-xs font-bold text-white group-hover:text-purple-300 mt-0.5">
            Room ID Manager
          </div>
        </button>

        <button
          onClick={() => onNavigate('prizes')}
          className="p-3 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 rounded-xl text-left transition-all cursor-pointer group"
        >
          <div className="text-[10px] font-bold uppercase text-amber-400">Bounties</div>
          <div className="text-xs font-bold text-white group-hover:text-amber-300 mt-0.5">
            Prize Management
          </div>
        </button>

        <button
          onClick={() => onNavigate('deposits')}
          className="p-3 bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 rounded-xl text-left transition-all cursor-pointer group"
        >
          <div className="text-[10px] font-bold uppercase text-blue-400">Deposits</div>
          <div className="text-xs font-bold text-white group-hover:text-blue-300 mt-0.5">
            Verify UPI Deposits
          </div>
        </button>

        <button
          onClick={() => onNavigate('manual_upi')}
          className="p-3 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 rounded-xl text-left transition-all cursor-pointer group"
        >
          <div className="text-[10px] font-bold uppercase text-emerald-400">Payments</div>
          <div className="text-xs font-bold text-white group-hover:text-emerald-300 mt-0.5">
            Manual UPI Gateway
          </div>
        </button>
      </div>

      {/* Three Column Split: Active Tournaments, Recent Registrations, and Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Col 1: Active Tournaments */}
        <div className="space-y-4">
          <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 h-full flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h3 className="text-sm font-bold text-white">Active Esports Tournaments</h3>
                <p className="text-xs text-slate-400">Open for player registrations</p>
              </div>
              <button
                onClick={() => onNavigate('tournaments')}
                className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
              >
                View all ({tournaments.length})
              </button>
            </div>

            {tournaments.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No tournaments found. Click "+ Create Tournament" to publish your first match.
              </div>
            ) : (
              <div className="space-y-2.5 flex-1 overflow-y-auto max-h-[420px]">
                {tournaments.slice(0, 6).map((t) => (
                  <div 
                    key={t.id}
                    className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80 flex items-center justify-between gap-3 hover:border-slate-700 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">{t.tournamentName}</span>
                        <span className={`px-1.5 py-0.5 text-[9px] font-bold rounded ${
                          t.tournamentStatus === 'Registration Open' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                          t.tournamentStatus === 'Live' ? 'bg-red-500/10 text-red-400 border border-red-500/20 animate-pulse' :
                          'bg-slate-800 text-slate-300'
                        }`}>
                          {t.tournamentStatus}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-1 flex items-center gap-1.5">
                        <span>{t.tournamentType}</span>
                        <span>·</span>
                        <span>{t.mapName}</span>
                        <span>·</span>
                        <span>{t.matchDate}</span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold text-emerald-400 font-mono tabular-nums">
                        ₹{t.prizePool}
                      </div>
                      <div className="text-[10px] text-slate-500 font-mono">
                        {t.registeredCount}/{t.totalSlots} Slots
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Col 2: Recent Registrations */}
        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-white">Recent Registrations</h3>
              <p className="text-xs text-slate-400">Latest tournament participant joins &amp; new players</p>
            </div>
            <button
              onClick={() => onNavigate('tournaments')}
              className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
            >
              Matches
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2.5 max-h-[420px]">
            {recentRegistrations.length > 0 ? (
              recentRegistrations.slice(0, 7).map((reg) => {
                const match = tournaments.find((t) => t.id === reg.tournamentId);
                return (
                  <div
                    key={reg.id}
                    className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate flex items-center gap-1.5">
                        <Gamepad2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span>{reg.freeFireName || reg.userName || 'Player'}</span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">
                        {match ? match.tournamentName : `Match ID: ${reg.tournamentId}`}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono text-[10px] font-bold">
                        Slot #{reg.slotNumber || 1}
                      </span>
                      <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                        {reg.joinedAt ? new Date(reg.joinedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : 'Joined'}
                      </div>
                    </div>
                  </div>
                );
              })
            ) : users.length > 0 ? (
              users.slice(0, 7).map((u) => (
                <div
                  key={u.uid}
                  onClick={() => onNavigate('users')}
                  className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80 flex items-center justify-between gap-3 text-xs cursor-pointer hover:border-slate-700"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate flex items-center gap-1.5">
                      <Gamepad2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>{u.freeFireName || u.fullName || 'Player'}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 font-mono truncate mt-0.5">
                      FF UID: {u.freeFireUid || '—'} · {u.email}
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono shrink-0">
                    {u.createdAt ? new Date(u.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : 'Player'}
                  </div>
                </div>
              ))
            ) : (
              <div className="py-12 text-center text-xs text-slate-500">
                No tournament or player registrations recorded yet.
              </div>
            )}
          </div>
        </div>

        {/* Col 3: Recent Transactions Ledger Feed */}
        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-white">Recent Transactions</h3>
              <p className="text-xs text-slate-400">Verified balance transactions</p>
            </div>
            <button
              onClick={() => onNavigate('wallets')}
              className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
            >
              Full Ledger
            </button>
          </div>

          <div className="flex-1 overflow-y-auto space-y-2.5 max-h-[420px]">
            {filteredTxns.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No ledger transactions recorded in this date range.
              </div>
            ) : (
              filteredTxns.slice(0, 7).map((txn) => {
                const isCredit = isCreditTransaction(txn);
                return (
                  <div
                    key={txn.id}
                    className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 border ${
                          isCredit
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                            : 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                        }`}
                      >
                        {isCredit ? (
                          <Plus className="w-3 h-3 stroke-[2.5]" />
                        ) : (
                          <Minus className="w-3 h-3 stroke-[2.5]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-200 truncate">
                          {txn.reference || txn.transactionType}
                        </div>
                        <div className="text-[10px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                          <span className="font-mono text-slate-400 uppercase">{txn.walletType} balance</span>
                          <span>·</span>
                          <span>{new Date(txn.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                      </div>
                    </div>
                    <div className={`font-mono font-bold tabular-nums shrink-0 inline-flex items-center gap-0.5 ${isCredit ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {isCredit ? (
                        <Plus className="w-3 h-3 stroke-[3]" />
                      ) : (
                        <Minus className="w-3 h-3 stroke-[3]" />
                      )}
                      <span>₹{Math.abs(Number(txn.amount || 0)).toLocaleString('en-IN')}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────────
          TODAY'S ONLINE / REGISTERED TODAY / 30-DAY ACTIVE USERS INSPECTOR MODAL
         ───────────────────────────────────────────────────────────────── */}
      {activityListModal && (() => {
        const isRegisteredView = activityListModal === 'registeredToday';
        const modalUsers = isRegisteredView
          ? todayRegisteredUsers
          : activityListModal === 'today'
          ? todayOnlineUsers
          : active30DaysUsers;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => setActivityListModal(null)}
          >
            <div
              className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[82vh] flex flex-col shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    {isRegisteredView ? (
                      <UserPlus className="w-4 h-4 text-teal-400" />
                    ) : (
                      <UserCheck className="w-4 h-4 text-emerald-400" />
                    )}
                    <span>
                      {isRegisteredView
                        ? `Today Register Users (${todayRegisteredUsers.length})`
                        : activityListModal === 'today'
                        ? `Today's Online Users (${todayOnlineUsers.length})`
                        : `30-Day Active Users (${active30DaysUsers.length})`}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isRegisteredView
                      ? 'Players who registered a new account today (IST)'
                      : activityListModal === 'today'
                      ? 'Players who opened the app, logged in, joined a match, or transacted today (IST)'
                      : 'Players who were active on MOIN BATTLE during the last 30 days'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={refreshLiveActivity}
                    disabled={isRefreshingActivity}
                    className="px-2.5 py-1.5 text-[11px] font-bold text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Sync latest user activity"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingActivity ? 'animate-spin' : ''}`} />
                    <span>{isRefreshingActivity ? 'Syncing...' : 'Refresh'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActivityListModal(null)}
                    className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-4 overflow-y-auto flex-1 space-y-2">
                {modalUsers.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    {isRegisteredView
                      ? 'No new players have registered yet today (IST).'
                      : activityListModal === 'today'
                      ? 'No players have recorded online activity yet today (IST).'
                      : 'No players have recorded activity in the last 30 days.'}
                  </div>
                ) : (
                  modalUsers.map((item) => {
                    const displayMs = isRegisteredView ? item.registeredAtMs : item.lastActivityMs;
                    const displayBadge = isRegisteredView ? item.registeredSource : item.source;
                    return (
                      <div
                        key={item.uid}
                        className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-white flex items-center gap-2">
                            <span className="truncate">
                              {item.user.fullName || item.user.userName || item.user.freeFireName || 'Player'}
                            </span>
                            {item.user.freeFireName && (
                              <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded">
                                {item.user.freeFireName}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            <span>{item.user.email || item.uid}</span>
                            {item.mobile && (
                              <span className="text-sky-300 flex items-center gap-1">
                                <Phone className="w-3 h-3" />
                                {item.mobile}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <span
                            className={`inline-block px-2 py-0.5 rounded border text-[10px] font-bold ${
                              isRegisteredView
                                ? 'bg-teal-500/10 text-teal-300 border-teal-500/25'
                                : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                            }`}
                          >
                            {displayBadge}
                          </span>
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            {displayMs > 0
                              ? new Date(displayMs).toLocaleString('en-IN', {
                                  timeZone: 'Asia/Kolkata',
                                  day: 'numeric',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit'
                                })
                              : isRegisteredView
                              ? 'Today'
                              : 'Online'}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="p-4 border-t border-slate-800 flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => {
                    setActivityListModal(null);
                    onNavigate('users');
                  }}
                  className="text-xs font-bold text-emerald-400 hover:text-emerald-300 cursor-pointer"
                >
                  Open Full User Directory →
                </button>
                <button
                  type="button"
                  onClick={() => setActivityListModal(null)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold rounded-xl cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ─────────────────────────────────────────────────────────────────
          30-DAY INACTIVE USERS COMEBACK NOTIFICATION MODAL (5 AUTO REASONS)
         ───────────────────────────────────────────────────────────────── */}
      {winBackModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => !isSendingWinBack && setWinBackModalOpen(false)}
        >
          <div
            className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
                  <BellRing className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    30-Day Inactive Users Comeback Notification
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Pick one of the 5 auto-suggested win-back reasons below to bring 30+ day inactive users back to MOIN BATTLE
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isSendingWinBack}
                onClick={() => setWinBackModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSendWinBackNotification} className="p-5 overflow-y-auto flex-1 space-y-5">
              {winBackFeedback && (
                <div
                  className={`p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                    winBackFeedback.type === 'success'
                      ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                      : 'bg-red-950/40 border-red-500/40 text-red-300'
                  }`}
                >
                  {winBackFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  )}
                  <span>{winBackFeedback.text}</span>
                </div>
              )}

              {/* Target Audience Summary & Optional User Picker */}
              <div className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <span className="text-slate-400">Target Audience: </span>
                    <span className="font-bold text-amber-300 font-mono">
                      {selectedInactiveUids.length} / {inactive30DaysUsers.length}
                    </span>
                    <span className="text-slate-400"> inactive users (30+ days offline)</span>
                  </div>
                  {inactive30DaysUsers.length > 0 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedInactiveUids(
                            selectedInactiveUids.length === inactive30DaysUsers.length
                              ? []
                              : inactive30DaysUsers.map((u) => u.uid)
                          )
                        }
                        className="text-[11px] font-bold text-slate-300 hover:text-white cursor-pointer"
                      >
                        {selectedInactiveUids.length === inactive30DaysUsers.length
                          ? 'Deselect All'
                          : 'Select All'}
                      </button>
                      <span className="text-slate-700">|</span>
                      <button
                        type="button"
                        onClick={() => setShowInactivePicker((v) => !v)}
                        className="text-[11px] font-bold text-amber-400 hover:text-amber-300 cursor-pointer"
                      >
                        {showInactivePicker ? 'Hide User List' : 'View / Select Users'}
                      </button>
                    </div>
                  )}
                </div>

                {inactive30DaysUsers.length === 0 && (
                  <p className="text-[11px] text-emerald-400">
                    Great news — all active players have been online within the last 30 days!
                  </p>
                )}

                {showInactivePicker && inactive30DaysUsers.length > 0 && (
                  <div className="max-h-40 overflow-y-auto divide-y divide-slate-800/70 border border-slate-800 rounded-lg bg-[#0c1018]">
                    {inactive30DaysUsers.map((item) => {
                      const checked = selectedInactiveUids.includes(item.uid);
                      return (
                        <label
                          key={item.uid}
                          className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-slate-800/30 cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleInactiveUid(item.uid)}
                              className="w-3.5 h-3.5 rounded text-amber-500 bg-[#090c13] border-slate-700 cursor-pointer"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-white truncate">
                                {item.user.fullName || item.user.freeFireName || 'Player'}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono truncate">
                                {item.mobile || item.user.email || item.uid}
                              </div>
                            </div>
                          </div>
                          <span className="text-[10px] font-mono text-amber-400 shrink-0">
                            {item.daysInactive !== null ? `${item.daysInactive}d offline` : '30+d offline'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 5 Auto-Suggested Comeback Reasons */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <span>5 Auto-Suggested Comeback Reasons (Click to Auto-Fill)</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {WIN_BACK_REASON_PRESETS.map((preset) => {
                    const isSelected = selectedReasonKey === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => handleSelectWinBackPreset(preset)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-amber-500/15 border-amber-400/70 text-white'
                            : 'bg-[#090c13] border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold leading-snug">{preset.label}</span>
                          {isSelected ? (
                            <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          ) : (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 shrink-0">
                              {preset.badge}
                            </span>
                          )}
                        </div>
                        <p className="text-[10px] text-slate-400 mt-1 line-clamp-1">
                          {preset.title}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Editable Title, Message & Priority */}
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                      Notification Title
                    </label>
                    <input
                      type="text"
                      value={winBackTitle}
                      onChange={(e) => setWinBackTitle(e.target.value)}
                      required
                      className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                      Priority
                    </label>
                    <select
                      value={winBackPriority}
                      onChange={(e) => setWinBackPriority(e.target.value as 'normal' | 'high' | 'urgent')}
                      className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-amber-500"
                    >
                      <option value="high">High (Recommended)</option>
                      <option value="urgent">Urgent</option>
                      <option value="normal">Normal</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Notification Message (Editable)
                  </label>
                  <textarea
                    rows={3}
                    value={winBackMessage}
                    onChange={(e) => setWinBackMessage(e.target.value)}
                    required
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  disabled={isSendingWinBack}
                  onClick={() => setWinBackModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={isSendingWinBack || selectedInactiveUids.length === 0}
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-black text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {isSendingWinBack
                      ? 'Sending Push & In-App Notification...'
                      : `Send Comeback Push (${selectedInactiveUids.length})`}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
