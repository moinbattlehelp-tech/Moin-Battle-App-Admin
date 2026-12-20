import React, { useState, useEffect, useCallback } from 'react';
import { AdminAuthProvider, useAdminAuth } from './context/AdminAuthContext';
import { buildAdminApiHeaders } from './services/adminSessionClient';
import { AdminLoginPage } from './components/auth/AdminLoginPage';
import { AdminSidebar, AdminTab } from './components/layout/AdminSidebar';
import { AdminHeader } from './components/layout/AdminHeader';
import { DashboardOverview } from './components/dashboard/DashboardOverview';
import { UserManagement } from './components/users/UserManagement';
import { TournamentManagement } from './components/tournaments/TournamentManagement';
import { SlideBannerManager } from './components/tournaments/SlideBannerManager';
import { RoomCredentialsManager } from './components/rooms/RoomCredentialsManager';
import { PrizeManagement } from './components/prizes/PrizeManagement';
import { PaymentGatewayManagement } from './components/payments/PaymentGatewayManagement';
import { WalletLedger } from './components/wallet/WalletLedger';
import { DepositManagement } from './components/deposits/DepositManagement';
import { WithdrawalManagement } from './components/withdrawals/WithdrawalManagement';
import { LeaderboardManagement } from './components/leaderboard/LeaderboardManagement';
import { NotificationManagement } from './components/notifications/NotificationManagement';
import { SupportManagement } from './components/support/SupportManagement';
import { ReportsView } from './components/reports/ReportsView';
import { AuditLogsView } from './components/audit/AuditLogsView';
import { AppSettingsView } from './components/settings/AppSettingsView';
import { RoleManagement } from './components/roles/RoleManagement';
import { ContentManagement } from './components/content/ContentManagement';
import { PromoCodeManagement } from './components/promocodes/PromoCodeManagement';
import { ResultsManagement } from './components/results/ResultsManagement';
import { AdMobManagement } from './components/admob/AdMobManagement';
import { PrivacyManagement } from './components/privacy/PrivacyManagement';
import { subscribeToDataRequests } from './services/privacyService';
import { canAccessTab } from './components/layout/AdminSidebar';
import {
  getAllowedTournamentModes,
  getAllowedRoomModes,
  TournamentSectionTab,
  CreateContextMode,
  RoomModeTab
} from './utils/tournamentUtils';

import { 
  fetchUsersList, 
  fetchTournaments, 
  fetchTransactions, 
  fetchDeposits, 
  fetchWithdrawals, 
  fetchPaymentOrders, 
  fetchResults, 
  fetchLeaderboard, 
  fetchAnnouncements, 
  fetchAppSettings, 
  fetchSupportTickets, 
  fetchAuditLogs,
  fetchSlideBanners,
  fetchAllWallets,
  fetchRecentRegistrations,
  seedInitialEsportsData,
  subscribeToUsers,
  subscribeToDeposits,
  subscribeToWithdrawals,
  subscribeToResults,
  subscribeToTournaments,
  subscribeToLeaderboard,
  subscribeToAnnouncements,
  subscribeToSupportTickets,
  subscribeToSlideBanners,
  subscribeToAdminNotifications,
  markAdminNotificationRead,
  persistAdminAlertOnce,
  formatUserFacingError
} from './services/adminService';
import { isTestFinancialRequest } from './utils/leaderboardUtils';
import { getTournamentModeTab, isFreeMatchTournament, isSundaySpecialTournament } from './utils/tournamentUtils';

import { 
  UserProfile, 
  Tournament, 
  Transaction, 
  DepositRequest, 
  WithdrawalRequest, 
  PaymentOrder, 
  TournamentResult, 
  LeaderboardEntry, 
  Announcement, 
  AppSettings, 
  SupportTicket, 
  AuditLog, 
  AdminUser,
  SlideBanner,
  Wallet,
  JoinedParticipant,
  AdminNotificationAlert
} from './types';
import { getDocs, collection } from 'firebase/firestore';
import { auth, db } from './firebase/config';
import { Loader2, ShieldAlert, Bell, X } from 'lucide-react';
import { MoinBattleLogo } from './components/common/MoinBattleLogo';
import { ErrorBoundary } from './components/common/ErrorBoundary';

const AdminPanelApp: React.FC = () => {
  const { currentUser, adminProfile, isLoading, isAdmin, isSuperAdmin, isTwoStepVerified, hasPermission, logout } = useAdminAuth();
  const [currentTab, setCurrentTab] = useState<AdminTab>('dashboard');
  const [isOpenMobile, setIsOpenMobile] = useState(false);

  // Real-time new deposit notification alert
  const [newDepositToast, setNewDepositToast] = useState<{
    id: string;
    userName: string;
    amount: number;
    utrNumber: string;
  } | null>(null);
  const knownDepositIdsRef = React.useRef<Set<string>>(new Set());
  const isInitialDepositsRef = React.useRef<boolean>(true);

  // Core Data States
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [deposits, setDeposits] = useState<DepositRequest[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [payments, setPayments] = useState<PaymentOrder[]>([]);
  const [results, setResults] = useState<TournamentResult[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [adminsList, setAdminsList] = useState<AdminUser[]>([]);
  const [slideBanners, setSlideBanners] = useState<SlideBanner[]>([]);
  const [walletsMap, setWalletsMap] = useState<Record<string, Wallet>>({});
  const [recentRegistrations, setRecentRegistrations] = useState<JoinedParticipant[]>([]);
  const [pendingPrivacyRequestsCount, setPendingPrivacyRequestsCount] = useState<number>(0);
  const [adminAlerts, setAdminAlerts] = useState<AdminNotificationAlert[]>([]);
  const [serverMatchAlerts, setServerMatchAlerts] = useState<AdminNotificationAlert[]>([]);
  const [authUids, setAuthUids] = useState<string[] | null>(null);
  const [focusTournamentId, setFocusTournamentId] = useState<string | null>(null);
  const [focusTicketId, setFocusTicketId] = useState<string | null>(null);
  const knownSupportSignaturesRef = React.useRef<Map<string, string>>(new Map());
  const isInitialSupportRef = React.useRef<boolean>(true);
  const [appSettings, setAppSettings] = useState<AppSettings>({
    appName: 'MOIN BATTLE',
    logoUrl: '',
    primaryColor: '#00e676',
    secondaryColor: '#8b5cf6',
    minDeposit: 50,
    minWithdrawal: 100,
    supportEmail: 'support@moinbattle.com',
    supportTelegram: 'https://t.me/moinbattle',
    supportInstagram: 'https://instagram.com/moinbattle',
    appVersion: '2.4.0',
    maintenanceMode: false,
    updatedBy: 'system',
    updatedAt: new Date().toISOString()
  });

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [seedConfirmOpen, setSeedConfirmOpen] = useState(false);
  const [seedBanner, setSeedBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [globalSyncError, setGlobalSyncError] = useState<string | null>(null);

  const allowedModes = React.useMemo(
    () => getAllowedTournamentModes(isSuperAdmin, adminProfile?.permissions || []),
    [isSuperAdmin, adminProfile?.permissions]
  );
  const allowedRoomModes = React.useMemo(
    () => getAllowedRoomModes(isSuperAdmin, adminProfile?.permissions || []),
    [isSuperAdmin, adminProfile?.permissions]
  );

  // Modals controlled across components
  const [isCreateTournamentOpen, setIsCreateTournamentOpen] = useState(false);
  const [tournamentModeTab, setTournamentModeTab] = useState<TournamentSectionTab>('BR');
  const [roomModeTab, setRoomModeTab] = useState<RoomModeTab>('BR');
  const [createMatchRequest, setCreateMatchRequest] = useState<{ mode: CreateContextMode; timestamp: number } | null>(null);
  const [walletAdjustmentOpen, setWalletAdjustmentOpen] = useState(false);
  const [adjustTargetUser, setAdjustTargetUser] = useState<{ id: string; email: string }>({ id: '', email: '' });
  const [filterTournamentForResults, setFilterTournamentForResults] = useState<string>('all');

  useEffect(() => {
    if (
      tournamentModeTab !== 'Free Match' &&
      tournamentModeTab !== 'Sunday Special' &&
      !allowedModes.includes(tournamentModeTab)
    ) {
      setTournamentModeTab(allowedModes[0] || 'BR');
    }
    if (
      roomModeTab !== 'Free Match' &&
      roomModeTab !== 'Sunday Special' &&
      !allowedRoomModes.includes(roomModeTab)
    ) {
      setRoomModeTab(allowedRoomModes[0] || 'BR');
    }
  }, [allowedModes, allowedRoomModes, tournamentModeTab, roomModeTab]);

  const USERS_READ_PERMS = React.useMemo(
    () => [
      'all',
      'manage_users', 'view_users', 'users',
      'view_dashboard', 'dashboard',
      'view_reports', 'manage_reports', 'reports',
      'manage_wallets', 'wallets', 'view_ledger',
      'manage_deposits', 'deposits',
      'manage_withdrawals', 'withdrawals',
      'manage_manual_upi',
      'manage_support', 'support',
      'manage_results',
      'manage_leaderboard', 'leaderboard',
      'manage_announcements', 'announcements',
      'manage_promocodes', 'promocodes',
      'manage_tournaments', 'tournaments',
      'privacy_view', 'privacy_process', 'privacy_export', 'privacy_delete'
    ],
    []
  );
  const TRANSACTIONS_READ_PERMS = React.useMemo(
    () => [
      'all',
      'manage_wallets', 'wallets', 'view_ledger',
      'manage_users', 'view_users', 'users',
      'view_dashboard', 'dashboard',
      'view_reports', 'manage_reports', 'reports',
      'manage_deposits', 'deposits',
      'manage_withdrawals', 'withdrawals'
    ],
    []
  );
  const canReadUsers = isSuperAdmin || USERS_READ_PERMS.some((p) => hasPermission(p));
  const canReadTransactions = isSuperAdmin || TRANSACTIONS_READ_PERMS.some((p) => hasPermission(p));

  // Master Data Refresh
  const refreshAllData = useCallback(async () => {
    if (!currentUser || !isAdmin || !isTwoStepVerified || !auth.currentUser) return;
    setIsRefreshing(true);
    try {
      const [
        u,
        t,
        tx,
        dep,
        wd,
        pay,
        res,
        lb,
        ann,
        sett,
        sup,
        aud,
        ban,
        wal,
        regs
      ] = await Promise.allSettled([
        canReadUsers ? fetchUsersList() : Promise.resolve<UserProfile[]>([]),
        fetchTournaments(),
        canReadTransactions ? fetchTransactions() : Promise.resolve<Transaction[]>([]),
        fetchDeposits(),
        fetchWithdrawals(),
        fetchPaymentOrders(),
        fetchResults(),
        fetchLeaderboard(),
        fetchAnnouncements(),
        fetchAppSettings(),
        fetchSupportTickets(),
        fetchAuditLogs(),
        fetchSlideBanners(),
        fetchAllWallets(),
        fetchRecentRegistrations(120)
      ]);

      // Avoid showing false sync warnings if the user signed out while reads were in flight
      if (!auth.currentUser) return;

      const failedModules: string[] = [];
      const trackResult = <T,>(
        res: PromiseSettledResult<T>,
        label: string,
        onSuccess: (val: T) => void
      ) => {
        if (res.status === 'fulfilled') {
          onSuccess(res.value);
        } else {
          failedModules.push(`${label}: ${formatUserFacingError(res.reason)}`);
        }
      };

      trackResult(u, 'Users', (val) => setUsers(val || []));
      trackResult(t, 'Tournaments', (val) => setTournaments(val || []));
      trackResult(tx, 'Transactions', (val) => setTransactions(val || []));
      trackResult(dep, 'Deposits', (val) => setDeposits(val || []));
      trackResult(wd, 'Withdrawals', (val) => setWithdrawals(val || []));
      trackResult(pay, 'Payments', (val) => setPayments(val || []));
      trackResult(res, 'Match Results', (val) => setResults(val || []));
      trackResult(lb, 'Leaderboard', (val) => setLeaderboard(val || []));
      trackResult(ann, 'Announcements', (val) => setAnnouncements(val || []));
      trackResult(sett, 'App Settings', (val) => {
        if (val) setAppSettings(val);
      });
      trackResult(sup, 'Support Tickets', (val) => setSupportTickets(val || []));
      trackResult(aud, 'Audit Logs', (val) => setAuditLogs(val || []));
      trackResult(ban, 'Banners', (val) => setSlideBanners(val || []));
      trackResult(wal, 'Wallets', (val) => setWalletsMap(val || {}));
      trackResult(regs, 'Registrations', (val) => setRecentRegistrations(val || []));

      if (failedModules.length > 0) {
        setGlobalSyncError(`Firestore sync warning — ${failedModules.slice(0, 2).join(' | ')}`);
      } else {
        setGlobalSyncError(null);
      }

      // Admins list is Super Admin only per Firestore Security Rules (allow list: if isDesignatedAdmin())
      if (isSuperAdmin) {
        try {
          const snap = await getDocs(collection(db, 'admins'));
          setAdminsList(snap.docs.map(d => {
            const data = d.data();
            return {
              uid: d.id || data.uid,
              email: data.email || '',
              name: data.name || data.displayName || data.fullName || (data.email ? data.email.split('@')[0] : 'Admin Staff'),
              role: data.role || 'tournament_manager',
              permissions: Array.isArray(data.permissions) ? data.permissions : ['all'],
              createdAt: data.createdAt || new Date().toISOString(),
              ...data,
            } as AdminUser;
          }));
        } catch (e) {
          console.warn('Admins list read error:', e);
        }
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [currentUser, isAdmin, isSuperAdmin, isTwoStepVerified, canReadUsers, canReadTransactions]);

  useEffect(() => {
    if (!currentUser || !isAdmin || !isTwoStepVerified) return;
    refreshAllData();

    // Live Firestore onSnapshot synchronization for Android User App deposits
    const unsubscribeDeposits = subscribeToDeposits(
      (liveDeposits) => {
        setDeposits(liveDeposits);

        if (isInitialDepositsRef.current) {
          knownDepositIdsRef.current = new Set(liveDeposits.map(d => d.id));
          isInitialDepositsRef.current = false;
        } else {
          // Check for newly submitted pending deposits (excluding test users)
          const newPending = liveDeposits.find(
            (d) =>
              d.status === 'pending' &&
              !isTestFinancialRequest(d) &&
              !knownDepositIdsRef.current.has(d.id)
          );
          if (newPending) {
            setNewDepositToast({
              id: newPending.id,
              userName: newPending.userName || newPending.freeFireName || newPending.userEmail || newPending.userId,
              amount: newPending.amount,
              utrNumber: newPending.utrNumber
            });
          }
          liveDeposits.forEach(d => knownDepositIdsRef.current.add(d.id));
        }
      },
      (error) => {
        console.warn('Real-time deposits sync error:', error);
        setGlobalSyncError(`Real-time deposits sync error: ${formatUserFacingError(error)}`);
      }
    );

    // Live Firestore onSnapshot synchronization for Withdrawals
    const unsubscribeWithdrawals = subscribeToWithdrawals(
      (liveWithdrawals) => {
        setWithdrawals(liveWithdrawals);
      },
      (error) => {
        console.warn('Real-time withdrawals sync error:', error);
        setGlobalSyncError(`Real-time withdrawals sync error: ${formatUserFacingError(error)}`);
      }
    );

    // Live Firestore onSnapshot synchronization for Match Results
    const unsubscribeResults = subscribeToResults(
      (liveResults) => {
        setResults(liveResults);
      },
      (error) => {
        console.warn('Real-time results sync error:', error);
      }
    );

    // Live Firestore onSnapshot synchronization for Tournaments (both Admin Web and User App / Console)
    const unsubscribeTournaments = subscribeToTournaments(
      (liveTournaments) => {
        setTournaments(liveTournaments);
      },
      (error) => {
        console.warn('Real-time tournaments sync error:', error);
      }
    );

    // Live Firestore onSnapshot synchronization for Leaderboard
    const unsubscribeLeaderboard = subscribeToLeaderboard(
      (liveLb) => {
        setLeaderboard(liveLb);
      },
      (error) => {
        console.warn('Real-time leaderboard sync error:', error);
      }
    );

    // Live Firestore onSnapshot synchronization for Broadcast Announcements
    const unsubscribeAnnouncements = subscribeToAnnouncements(
      (liveAnnouncements) => {
        setAnnouncements(liveAnnouncements);
      },
      (error) => {
        console.warn('Real-time announcements sync error:', error);
      }
    );

    // Live Firestore onSnapshot synchronization for Customer Support Tickets + live Admin notifications
    const unsubscribeSupportTickets = subscribeToSupportTickets(
      (liveTickets) => {
        setSupportTickets(liveTickets);
        if (isInitialSupportRef.current) {
          const map = new Map<string, string>();
          liveTickets.forEach((t) => {
            map.set(t.id, `${t.replies?.length || 0}:${t.lastMessageAt || t.updatedAt || ''}:${t.status}`);
          });
          knownSupportSignaturesRef.current = map;
          isInitialSupportRef.current = false;
        } else {
          for (const t of liveTickets) {
            const sig = `${t.replies?.length || 0}:${t.lastMessageAt || t.updatedAt || ''}:${t.status}`;
            const prevSig = knownSupportSignaturesRef.current.get(t.id);
            if (!prevSig) {
              // Brand-new player support ticket
              if (t.status !== 'closed') {
                const safeTid = t.id.replace(/[^a-zA-Z0-9_-]/g, '_');
                void persistAdminAlertOnce({
                  id: `admin_support_new_${safeTid}`,
                  type: 'support_ticket',
                  title: 'New Support Ticket',
                  message: `${t.userName || t.userEmail || 'Player'}: "${t.subject}"`,
                  ticketId: t.id,
                  userId: t.userId,
                  userName: t.userName || t.userEmail,
                  read: false,
                  createdAt: t.createdAt || new Date().toISOString(),
                  source: 'firestore'
                });
              }
            } else if (prevSig !== sig && t.lastSender === 'user' && t.status !== 'closed') {
              const safeTid = t.id.replace(/[^a-zA-Z0-9_-]/g, '_');
              const msgIdx = t.replies?.length || 1;
              void persistAdminAlertOnce({
                id: `admin_support_msg_${safeTid}_${msgIdx}`,
                type: 'support_message',
                title: 'New Player Support Message',
                message: `${t.userName || t.userEmail || 'Player'} replied in "${t.subject}"`,
                ticketId: t.id,
                userId: t.userId,
                userName: t.userName || t.userEmail,
                read: false,
                createdAt: t.lastMessageAt || new Date().toISOString(),
                source: 'firestore'
              });
            }
            knownSupportSignaturesRef.current.set(t.id, sig);
          }
        }
      },
      (error) => {
        console.warn('Real-time support tickets sync error:', error);
      }
    );

    // Live Firestore onSnapshot for persisted Admin Notifications (15-min match alerts & support alerts)
    const unsubscribeAdminNotifs = subscribeToAdminNotifications(
      (liveAlerts) => {
        setAdminAlerts(liveAlerts);
      },
      () => {
        // Non-fatal
      }
    );

    // Live Firestore onSnapshot synchronization for Slide Banners
    const unsubscribeSlideBanners = subscribeToSlideBanners(
      (liveBanners) => {
        setSlideBanners(liveBanners);
      },
      (error) => {
        console.warn('Real-time slide banners sync error:', error);
      }
    );

    // Live Firestore onSnapshot synchronization for Real Players (users collection) — permission-scoped
    const unsubscribeUsers = canReadUsers
      ? subscribeToUsers(
          (liveUsers) => {
            setUsers((prev) => {
              const prevById = new Map<string, UserProfile>();
              prev.forEach((p) => {
                const key = p.uid || p.id;
                if (key) prevById.set(key, p);
              });
              return (liveUsers || []).map((lu) => {
                const key = lu.uid || lu.id || '';
                const existing = key ? prevById.get(key) : undefined;
                if (!existing) return lu;
                return {
                  ...existing,
                  ...lu,
                  freeFireName: lu.freeFireName || existing.freeFireName,
                  ffName: lu.ffName || existing.ffName,
                  freeFireUid: lu.freeFireUid || existing.freeFireUid,
                  ffUid: lu.ffUid || existing.ffUid,
                  phone: lu.phone || existing.phone,
                  email: lu.email || existing.email
                };
              });
            });
          },
          (error) => {
            console.warn('Real-time users sync error:', error);
          }
        )
      : () => {};

    // Live Firestore onSnapshot synchronization for DPDP Pending Data Requests badge
    const unsubscribeDataRequests = subscribeToDataRequests(
      (liveReqs) => {
        setPendingPrivacyRequestsCount(liveReqs.filter((r) => r.status === 'pending').length);
      },
      () => {
        // Non-fatal if staff lacks privacy_view permission
      }
    );

    // Poll server-side 15-minute upcoming match scheduler & persist newly triggered alerts once into Firestore
    let cancelledAlerts = false;
    const syncServerMatchAlerts = async () => {
      try {
        const token = await currentUser.getIdToken();
        const resp = await fetch('/api/admin/match-alerts', {
          credentials: 'include',
          headers: buildAdminApiHeaders(token)
        });
        if (!resp.ok || cancelledAlerts) return;
        const json = await resp.json();
        const alerts: AdminNotificationAlert[] = Array.isArray(json?.alerts) ? json.alerts : [];
        if (!cancelledAlerts) {
          setServerMatchAlerts(alerts);
          alerts.forEach((a) => {
            void persistAdminAlertOnce(a);
          });
        }
      } catch {
        // Non-fatal
      }
    };
    void syncServerMatchAlerts();
    const matchAlertPoll = setInterval(() => {
      void syncServerMatchAlerts();
    }, 120_000);

    // Load Firebase Auth UIDs once for evidence-based User Audit verification
    (async () => {
      try {
        const token = await currentUser.getIdToken();
        const resp = await fetch('/api/admin/users-activity', {
          credentials: 'include',
          headers: buildAdminApiHeaders(token)
        });
        if (!resp.ok || cancelledAlerts) return;
        const json = await resp.json();
        if (json?.authAvailable && Array.isArray(json.authUsers)) {
          setAuthUids(json.authUsers.map((u: any) => String(u.uid || '')).filter(Boolean));
        }
      } catch {
        // Non-fatal
      }
    })();

    return () => {
      cancelledAlerts = true;
      clearInterval(matchAlertPoll);
      unsubscribeUsers();
      unsubscribeDeposits();
      unsubscribeWithdrawals();
      unsubscribeResults();
      unsubscribeTournaments();
      unsubscribeLeaderboard();
      unsubscribeAnnouncements();
      unsubscribeSupportTickets();
      unsubscribeAdminNotifs();
      unsubscribeSlideBanners();
      unsubscribeDataRequests();
    };
  }, [currentUser, isAdmin, isTwoStepVerified, refreshAllData]);

  // Strict RBAC Tab Enforcement: ensure user only accesses permitted tabs
  useEffect(() => {
    if (!isAdmin) return;
    const isAllowed = canAccessTab(currentTab, isSuperAdmin, hasPermission, adminProfile?.role, currentUser?.email);
    if (!isAllowed) {
      const allTabs: AdminTab[] = [
        'dashboard', 'tournaments', 'rooms', 'prizes', 'leaderboard', 'results',
        'deposits', 'withdrawals', 'wallets', 'promocodes', 'manual_upi',
        'users', 'support', 'privacy', 'banners', 'content_support', 'content_social', 'content_legal', 'admob', 'announcements',
        'reports', 'audit', 'settings', 'roles'
      ];
      const firstAllowed = allTabs.find(t => canAccessTab(t, isSuperAdmin, hasPermission, adminProfile?.role, currentUser?.email));
      if (firstAllowed && firstAllowed !== currentTab) {
        setCurrentTab(firstAllowed);
      }
    }
  }, [isAdmin, currentTab, isSuperAdmin, hasPermission, adminProfile, currentUser]);

  // Seed sample data helper
  const handleSeedData = () => {
    setSeedConfirmOpen(true);
  };

  const executeSeedData = async () => {
    setSeedConfirmOpen(false);
    setIsSeeding(true);
    setSeedBanner(null);
    try {
      await seedInitialEsportsData();
      await refreshAllData();
      setSeedBanner({ type: 'success', text: 'Initial sample esports tournaments and player profiles seeded successfully!' });
      setTimeout(() => setSeedBanner(null), 5000);
    } catch (err) {
      setSeedBanner({ type: 'error', text: `Seeding error: ${formatUserFacingError(err)}` });
    } finally {
      setIsSeeding(false);
    }
  };

  // Quick navigation handlers
  const handleCreateMatchByMode = (mode: CreateContextMode) => {
    const safeMode: CreateContextMode =
      mode === 'Sunday Special' || mode === 'Free Match'
        ? mode
        : allowedModes.includes(mode)
        ? mode
        : (allowedModes[0] || 'BR');
    setTournamentModeTab(safeMode);
    setCurrentTab('tournaments');
    setCreateMatchRequest({ mode: safeMode, timestamp: Date.now() });
  };

  const handleOpenRoomForTourn = (_tournamentId: string, mode?: RoomModeTab) => {
    if (mode === 'Free Match' || mode === 'Sunday Special') {
      setRoomModeTab(mode);
    } else if (mode && allowedRoomModes.includes(mode)) {
      setRoomModeTab(mode);
    } else if (
      roomModeTab !== 'Free Match' &&
      roomModeTab !== 'Sunday Special' &&
      !allowedRoomModes.includes(roomModeTab)
    ) {
      setRoomModeTab(allowedRoomModes[0] || 'BR');
    }
    setCurrentTab('rooms');
  };

  const handleOpenResultsForTourn = (tournamentId: string) => {
    setFilterTournamentForResults(tournamentId);
    setCurrentTab('prizes');
  };

  const handleOpenWalletAdjustmentForUser = (userId: string, email: string) => {
    setAdjustTargetUser({ id: userId, email });
    setCurrentTab('wallets');
    setWalletAdjustmentOpen(true);
  };

  const userByIdMap = React.useMemo(() => {
    const map = new Map<string, UserProfile>();
    users.forEach((u) => {
      const uid = String(u.uid || u.id || '').trim();
      if (uid) map.set(uid, u);
    });
    return map;
  }, [users]);

  // Merge Firestore persisted adminNotifications with live server 15-min match alerts (deduped by deterministic ID)
  const mergedAdminAlerts = React.useMemo(() => {
    const byId = new Map<string, AdminNotificationAlert>();
    for (const a of serverMatchAlerts) {
      byId.set(a.id, a);
    }
    // Firestore persisted state wins for `read` status across refreshes/sessions
    for (const a of adminAlerts) {
      byId.set(a.id, a);
    }
    return Array.from(byId.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [adminAlerts, serverMatchAlerts]);

  const handleSelectAdminAlert = async (alert: AdminNotificationAlert) => {
    void markAdminNotificationRead(alert.id);
    setServerMatchAlerts((prev) =>
      prev.map((a) => (a.id === alert.id ? { ...a, read: true } : a))
    );
    if (alert.type === 'match_15min' && alert.tournamentId) {
      const target = tournaments.find((t) => t.id === alert.tournamentId);
      if (target) {
        const modeTab: TournamentSectionTab = isSundaySpecialTournament(target)
          ? 'Sunday Special'
          : isFreeMatchTournament(target)
          ? 'Free Match'
          : getTournamentModeTab(target);
        setTournamentModeTab(modeTab);
      }
      setCurrentTab('tournaments');
      setFocusTournamentId(alert.tournamentId);
    } else if ((alert.type === 'support_ticket' || alert.type === 'support_message') && alert.ticketId) {
      setCurrentTab('support');
      setFocusTicketId(alert.ticketId);
    }
  };

  const handleMarkAllAlertsRead = () => {
    const unread = mergedAdminAlerts.filter((a) => !a.read);
    setServerMatchAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    unread.forEach((a) => {
      void markAdminNotificationRead(a.id);
    });
  };

  // Pending counts for sidebar badges (excluding test user financial requests)
  const pendingCounts = {
    deposits: deposits.filter((d) => d.status === 'pending' && !isTestFinancialRequest(d, userByIdMap)).length,
    withdrawals: withdrawals.filter(
      (w) => (w.status === 'pending' || w.status === 'processing') && !isTestFinancialRequest(w, userByIdMap)
    ).length,
    tickets: supportTickets.filter((s) => s.status === 'open' || s.status === 'in_progress').length,
    privacyRequests: pendingPrivacyRequestsCount,
  };

  // 1. Loading state
  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#080a0f] flex flex-col items-center justify-center text-slate-400 space-y-3">
        <MoinBattleLogo logoUrl={appSettings.logoUrl} size="lg" className="animate-pulse" />
        <div className="flex items-center gap-2 text-xs font-semibold tracking-wide">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
          <span>Verifying Administrator Authorization...</span>
        </div>
      </div>
    );
  }

  // 2. Unauthenticated, Unauthorized, or 2-Step Verification Pending -> Login & 2-Step Verification Page
  if (!currentUser || !isAdmin || !isTwoStepVerified) {
    return <AdminLoginPage />;
  }

  // 4. Authenticated Admin Dashboard Layout
  return (
    <div className="min-h-screen bg-[#080a0f] text-slate-100 flex overflow-x-hidden">
      {/* Fixed Left Sidebar */}
      <AdminSidebar
        currentTab={currentTab}
        onSelectTab={setCurrentTab}
        onCreateMatchByMode={handleCreateMatchByMode}
        activeTournamentMode={tournamentModeTab}
        onOpenRoomManagerByMode={(mode) => handleOpenRoomForTourn('', mode)}
        activeRoomMode={roomModeTab}
        isOpenMobile={isOpenMobile}
        onCloseMobile={() => setIsOpenMobile(false)}
        pendingCounts={pendingCounts}
        logoUrl={appSettings.logoUrl}
      />

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 max-w-full">
        {/* Top Header */}
        <AdminHeader
          currentTab={currentTab}
          onOpenMobileSidebar={() => setIsOpenMobile(true)}
          onRefreshData={refreshAllData}
          isRefreshing={isRefreshing}
          onSeedData={handleSeedData}
          isSeeding={isSeeding}
          logoUrl={appSettings.logoUrl}
          adminAlerts={mergedAdminAlerts}
          onSelectAdminAlert={handleSelectAdminAlert}
          onMarkAllAlertsRead={handleMarkAllAlertsRead}
        />

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto min-w-0">
          {globalSyncError && (
            <div className="mb-4 p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert className="w-4 h-4 text-red-400 shrink-0" />
                <span className="break-words">{globalSyncError}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={refreshAllData}
                  className="px-2.5 py-1 bg-red-500/20 hover:bg-red-500/30 rounded-lg font-bold cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setGlobalSyncError(null)}
                  className="p-1 text-red-300 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
          {currentTab === 'dashboard' && (
            <DashboardOverview
              users={users}
              tournaments={tournaments}
              transactions={transactions}
              deposits={deposits}
              withdrawals={withdrawals}
              payments={payments}
              walletsMap={walletsMap}
              recentRegistrations={recentRegistrations}
              onNavigate={setCurrentTab}
              onOpenCreateTournament={() => handleCreateMatchByMode(tournamentModeTab)}
            />
          )}

          {currentTab === 'users' && (
            <UserManagement
              users={users}
              tournaments={tournaments}
              transactions={transactions}
              deposits={deposits}
              authUids={authUids}
              registrations={recentRegistrations}
              onRefreshUsers={refreshAllData}
              onOpenWalletAdjustment={handleOpenWalletAdjustmentForUser}
            />
          )}

          {currentTab === 'tournaments' && (
            <TournamentManagement
              tournaments={tournaments}
              users={users}
              onRefreshTournaments={refreshAllData}
              onOpenRoomManager={handleOpenRoomForTourn}
              onOpenResults={handleOpenResultsForTourn}
              isCreateModalOpen={isCreateTournamentOpen}
              setIsCreateModalOpen={setIsCreateTournamentOpen}
              activeModeTab={tournamentModeTab}
              onModeTabChange={setTournamentModeTab}
              createRequestMode={createMatchRequest}
              focusTournamentId={focusTournamentId}
              onClearFocusTournament={() => setFocusTournamentId(null)}
            />
          )}

          {currentTab === 'rooms' && (
            <RoomCredentialsManager
              tournaments={tournaments}
              onRefreshTournaments={refreshAllData}
              initialModeTab={roomModeTab}
              onModeTabChange={setRoomModeTab}
            />
          )}

          {currentTab === 'prizes' && (
            <PrizeManagement
              tournaments={tournaments}
              onRefreshTournaments={refreshAllData}
              selectedTournamentId={filterTournamentForResults}
            />
          )}

          {currentTab === 'results' && (
            <ResultsManagement
              results={results}
              tournaments={tournaments}
              users={users}
              onRefreshResults={refreshAllData}
              selectedTournamentId={filterTournamentForResults}
            />
          )}

          {currentTab === 'wallets' && (
            <WalletLedger
              transactions={transactions}
              users={users}
              walletsMap={walletsMap}
              onRefreshTransactions={refreshAllData}
              adjustmentModalOpen={walletAdjustmentOpen}
              setAdjustmentModalOpen={setWalletAdjustmentOpen}
              prefilledUserId={adjustTargetUser.id}
              prefilledUserEmail={adjustTargetUser.email}
              onClearPrefilledUser={() => setAdjustTargetUser({ id: '', email: '' })}
            />
          )}

          {currentTab === 'promocodes' && (
            <PromoCodeManagement
              users={users}
              onRefreshAll={refreshAllData}
            />
          )}

          {currentTab === 'manual_upi' && (
            <PaymentGatewayManagement
              deposits={deposits}
              payments={payments}
              users={users}
              onRefreshData={refreshAllData}
              onNavigateDeposits={() => setCurrentTab('deposits')}
            />
          )}

          {currentTab === 'deposits' && (
            <DepositManagement
              deposits={deposits}
              users={users}
              onRefreshDeposits={refreshAllData}
              isRefreshing={isRefreshing}
            />
          )}

          {currentTab === 'withdrawals' && (
            <WithdrawalManagement
              withdrawals={withdrawals}
              users={users}
              onRefreshWithdrawals={refreshAllData}
              minWithdrawalLimit={appSettings.minWithdrawal || 100}
            />
          )}

          {currentTab === 'leaderboard' && (
            <LeaderboardManagement
              entries={leaderboard}
              results={results}
              users={users}
              onRefreshLeaderboard={refreshAllData}
            />
          )}

          {currentTab === 'announcements' && (
            <NotificationManagement
              announcements={announcements}
              users={users}
              tournaments={tournaments}
              onRefreshAnnouncements={refreshAllData}
            />
          )}

          {currentTab === 'support' && (
            <SupportManagement
              tickets={supportTickets}
              users={users}
              focusTicketId={focusTicketId}
              onClearFocusTicket={() => setFocusTicketId(null)}
              onRefreshTickets={refreshAllData}
            />
          )}

          {currentTab === 'privacy' && (
            <PrivacyManagement
              users={users}
              onRefreshAll={refreshAllData}
            />
          )}

          {currentTab === 'banners' && (
            <SlideBannerManager
              banners={slideBanners}
              tournaments={tournaments}
              onRefreshBanners={refreshAllData}
            />
          )}

          {(currentTab === 'content_support' ||
            currentTab === 'content_social' ||
            currentTab === 'content_legal') && (
            <ContentManagement
              section={
                currentTab === 'content_support'
                  ? 'support'
                  : currentTab === 'content_social'
                    ? 'social'
                    : 'legal'
              }
              onRefreshAll={refreshAllData}
            />
          )}

          {currentTab === 'admob' && (
            <AdMobManagement />
          )}

          {currentTab === 'reports' && (
            <ReportsView
              transactions={transactions}
              users={users}
              tournaments={tournaments}
              withdrawals={withdrawals}
              payments={payments}
            />
          )}

          {currentTab === 'audit' && (
            <AuditLogsView
              logs={auditLogs}
              onRefreshLogs={refreshAllData}
            />
          )}

          {currentTab === 'settings' && (
            <AppSettingsView
              settings={appSettings}
              onRefreshSettings={refreshAllData}
            />
          )}

          {currentTab === 'roles' && (
            <RoleManagement
              currentAdmins={adminsList}
              onRefreshAdmins={refreshAllData}
            />
          )}
        </main>
      </div>

      {/* Real-time New Deposit Toast Alert */}
      {newDepositToast && (
        <div className="fixed bottom-6 right-6 z-50 max-w-sm w-full bg-[#0f1422] border-2 border-emerald-500/80 rounded-2xl p-4 shadow-[0_0_30px_rgba(16,185,129,0.35)] animate-bounce-short">
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-emerald-500/20 text-emerald-400 rounded-xl shrink-0">
                <Bell className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <div className="text-xs font-black text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                  <span>🔔 New Deposit Received</span>
                </div>
                <div className="text-xs text-white font-bold mt-1">
                  User: <span className="text-slate-200">{newDepositToast.userName}</span>
                </div>
                <div className="text-xs text-slate-300 font-mono mt-0.5">
                  Amount: <span className="text-emerald-400 font-bold">₹{newDepositToast.amount}</span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono">
                  UTR: {newDepositToast.utrNumber}
                </div>
              </div>
            </div>
            <button 
              onClick={() => setNewDepositToast(null)}
              className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="mt-3.5 flex items-center justify-end gap-2 pt-2 border-t border-slate-800/80">
            <button
              onClick={() => setNewDepositToast(null)}
              className="px-3 py-1.5 text-xs text-slate-400 hover:text-white rounded-lg transition-colors cursor-pointer"
            >
              Dismiss
            </button>
            <button
              onClick={() => {
                setCurrentTab('deposits');
                setNewDepositToast(null);
              }}
              className="px-4 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer"
            >
              Review
            </button>
          </div>
        </div>
      )}
      {/* Seed Banner Feedback */}
      {seedBanner && (
        <div className={`fixed top-20 right-6 z-50 max-w-md px-4 py-3 rounded-xl border text-xs font-semibold shadow-2xl flex items-center justify-between gap-3 ${
          seedBanner.type === 'success'
            ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-300'
            : 'bg-red-950/95 border-red-500/50 text-red-300'
        }`}>
          <span>{seedBanner.text}</span>
          <button onClick={() => setSeedBanner(null)} className="p-1 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Seed Confirmation Modal */}
      {seedConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-sm font-bold text-white">Seed Sample Esports Data?</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              This will populate initial Free Fire tournaments and platform configuration without creating any test or dummy user accounts.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSeedConfirmOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeSeedData}
                className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold rounded-xl cursor-pointer"
              >
                Proceed & Seed
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <AdminAuthProvider>
        <AdminPanelApp />
      </AdminAuthProvider>
    </ErrorBoundary>
  );
}
