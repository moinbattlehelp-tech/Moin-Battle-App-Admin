import React, { useState, useMemo, useEffect, useRef } from 'react';
import { 
  ArrowDownLeft, 
  Search, 
  CheckCircle2, 
  XCircle, 
  Clock, 
  Image as ImageIcon, 
  Eye, 
  X, 
  Check, 
  Copy,
  ExternalLink,
  RefreshCw,
  FileCode,
  Gamepad2,
  Mail,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  AlertCircle,
  AlertTriangle,
  Calendar,
  Coins,
  QrCode,
  Upload,
  Loader2,
  Trash2,
  ChevronLeft,
  ChevronRight
} from 'lucide-react';
import { ActivePaymentGateway, DepositRequest, ManualUpiSettings, UserProfile } from '../../types';
import {
  approveDepositRequest,
  rejectDepositRequest,
  subscribeToDeposits,
  fetchManualUpiSettings,
  saveManualUpiSettings,
  switchActivePaymentGateway,
  subscribeToPaymentGatewayState,
  resolveDepositScreenshotUrl,
  formatUserFacingError
} from '../../services/adminService';
import { processSafeQrUpload } from '../../utils/qrUploadUtils';
import { isTestFinancialRequest } from '../../utils/leaderboardUtils';
import { buildAccountAuditContext, auditUserAccount, auditFinancialRequest } from '../../utils/accountAuditUtils';
import { formatISTDateTime } from '../../utils/dateUtils';

interface DepositManagementProps {
  deposits: DepositRequest[];
  users?: UserProfile[];
  onRefreshDeposits: () => void;
  isRefreshing?: boolean;
}

const DEPOSIT_PAGE_SIZE = 20;

export const DepositManagement: React.FC<DepositManagementProps> = ({
  deposits: parentDeposits,
  users = [],
  onRefreshDeposits,
  isRefreshing = false
}) => {
  // Local real-time state
  const [localDeposits, setLocalDeposits] = useState<DepositRequest[]>(parentDeposits || []);
  const [isLoading, setIsLoading] = useState<boolean>(parentDeposits.length === 0);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Filter Tabs: pending, approved, rejected, all + Queue filter (genuine vs flagged/test)
  const [statusTab, setStatusTab] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [queueFilter, setQueueFilter] = useState<'genuine' | 'flagged'>('genuine');

  // Date Filters: today, yesterday, 7days, 30days, custom, all
  const [dateFilter, setDateFilter] = useState<'today' | 'yesterday' | '7days' | '30days' | 'custom' | 'all'>('all');
  const [customDate, setCustomDate] = useState<string>('');

  // Search & Sorting & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'pending_first' | 'newest' | 'oldest' | 'amount_high' | 'amount_low'>('pending_first');
  const [currentPage, setCurrentPage] = useState(1);

  // Modals state & Storage screenshot URL resolution cache
  const [viewingDeposit, setViewingDeposit] = useState<DepositRequest | null>(null);
  const [selectedScreenshot, setSelectedScreenshot] = useState<string | null>(null);
  const [resolvedScreenshots, setResolvedScreenshots] = useState<Record<string, string>>({});
  const [brokenScreenshots, setBrokenScreenshots] = useState<Record<string, boolean>>({});
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [rawDocTarget, setRawDocTarget] = useState<DepositRequest | null>(null);

  // Approve Modal state
  const [approvingDeposit, setApprovingDeposit] = useState<DepositRequest | null>(null);
  const [approvalRemark, setApprovalRemark] = useState('');

  // Reject Modal state
  const [rejectingDeposit, setRejectingDeposit] = useState<DepositRequest | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Manual UPI Settings Modal
  const [isUpiSettingsOpen, setIsUpiSettingsOpen] = useState(false);
  const [activeGateway, setActiveGateway] = useState<ActivePaymentGateway>('manual_upi');
  const [upiSettings, setUpiSettings] = useState<ManualUpiSettings>({
    upiId: 'md5510@ptyes',
    upiName: 'MOIN BATTLE ESPORTS',
    accountName: 'MOIN BATTLE ESPORTS',
    qrCodeUrl: '',
    paymentInstructions: 'Scan the QR code or pay to the UPI ID (md5510@ptyes). After successful payment, enter the 12-digit UTR/Reference number and upload screenshot.',
    supportEmail: 'moinbattlehelp@gmail.com',
    minDeposit: 50,
    maxDeposit: 10000,
    enabled: true,
    enableManualDeposit: true,
    activePaymentGateway: 'manual_upi'
  });
  const [minDepositInput, setMinDepositInput] = useState<string>('50');
  const [maxDepositInput, setMaxDepositInput] = useState<string>('10000');
  const [isSavingUpi, setIsSavingUpi] = useState(false);
  const [isSwitchingGateway, setIsSwitchingGateway] = useState(false);
  const [isUploadingModalQr, setIsUploadingModalQr] = useState(false);
  const [upiSaveMessage, setUpiSaveMessage] = useState<string | null>(null);
  const [upiError, setUpiError] = useState<string | null>(null);
  const modalQrInputRef = useRef<HTMLInputElement | null>(null);

  // Clipboard feedback state
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Load Manual UPI settings & subscribe to real-time activePaymentGateway
  useEffect(() => {
    fetchManualUpiSettings().then((s) => {
      if (s) {
        const resolved: ActivePaymentGateway =
          s.activePaymentGateway || (s.enableManualDeposit ? 'manual_upi' : 'none');
        const resolvedAccountName = s.accountName || s.upiName || 'MOIN BATTLE ESPORTS';
        const resolvedMin = Math.trunc(Number(s.minDeposit || 50));
        const resolvedMax = Math.trunc(Number(s.maxDeposit || 10000));
        setActiveGateway(resolved);
        setMinDepositInput(resolvedMin > 0 ? String(resolvedMin) : '');
        setMaxDepositInput(resolvedMax > 0 ? String(resolvedMax) : '');
        setUpiSettings({
          ...s,
          upiName: resolvedAccountName,
          accountName: resolvedAccountName,
          supportEmail: s.supportEmail || 'moinbattlehelp@gmail.com',
          minDeposit: resolvedMin,
          maxDeposit: resolvedMax,
          enabled: resolved === 'manual_upi',
          enableManualDeposit: resolved === 'manual_upi',
          activePaymentGateway: resolved
        });
      }
    });
    const unsub = subscribeToPaymentGatewayState((state) => {
      setActiveGateway(state.activePaymentGateway);
      setUpiSettings((prev) => ({
        ...prev,
        enabled: state.manualUpiEnabled,
        enableManualDeposit: state.manualUpiEnabled,
        activePaymentGateway: state.activePaymentGateway
      }));
    });
    return () => unsub();
  }, []);

  // Direct Firestore real-time listener using onSnapshot
  useEffect(() => {
    setIsLoading(true);
    setSyncError(null);

    const unsubscribe = subscribeToDeposits(
      (liveData) => {
        setLocalDeposits(liveData);
        setIsLoading(false);
        setSyncError(null);
      },
      (error) => {
        console.warn('[DepositManagement] Firestore real-time sync warning:', error);
        setSyncError(formatUserFacingError(error));
        setIsLoading(false);
      }
    );

    return () => {
      unsubscribe();
    };
  }, []);

  // Merge parent deposits if updated from outside
  useEffect(() => {
    if (parentDeposits && parentDeposits.length > 0 && localDeposits.length === 0) {
      setLocalDeposits(parentDeposits);
      setIsLoading(false);
    }
  }, [parentDeposits]);

  const userById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    (users || []).forEach((u) => {
      const uid = String(u.uid || u.id || '').trim();
      if (uid) map.set(uid, u);
    });
    return map;
  }, [users]);

  const rawAllDeposits = useMemo(
    () => (localDeposits.length > 0 ? localDeposits : parentDeposits) || [],
    [localDeposits, parentDeposits]
  );

  // Evidence-based audit context separating genuine vs flagged/test requests (never deleting data)
  const { genuineDeposits, flaggedDeposits, auditReasonsByDepId } = useMemo(() => {
    const ctx = buildAccountAuditContext(users, rawAllDeposits);
    const auditByUserId = new Map<string, ReturnType<typeof auditUserAccount>>();
    for (const u of users) {
      const uid = String(u.uid || u.id || '').trim();
      if (uid) auditByUserId.set(uid, auditUserAccount(u, ctx));
    }
    const genuine: DepositRequest[] = [];
    const flagged: DepositRequest[] = [];
    const reasonsMap = new Map<string, string[]>();
    for (const d of rawAllDeposits) {
      const audit = auditFinancialRequest(d, userById, auditByUserId);
      const isFlagged = audit.isTestOrProbe || isTestFinancialRequest(d, userById);
      if (isFlagged) {
        flagged.push(d);
        reasonsMap.set(d.id, audit.reasons.length ? audit.reasons : ['Test / probe signature']);
      } else {
        genuine.push(d);
      }
    }
    return { genuineDeposits: genuine, flaggedDeposits: flagged, auditReasonsByDepId: reasonsMap };
  }, [rawAllDeposits, users, userById]);

  const activeDeposits = queueFilter === 'flagged' ? flaggedDeposits : genuineDeposits;

  // Automatically resolve gs:// or Storage object paths into signed HTTPS download URLs
  useEffect(() => {
    let cancelled = false;
    const candidates = rawAllDeposits.filter((d) => {
      const candidate = d.screenshotUrl || d.screenshotStoragePath || '';
      if (!candidate || resolvedScreenshots[d.id]) return false;
      return candidate.startsWith('gs://') || (!/^https?:\/\//i.test(candidate) && !candidate.startsWith('data:'));
    });
    if (candidates.length === 0) return;

    Promise.all(
      candidates.slice(0, 30).map(async (d) => {
        const resolved = await resolveDepositScreenshotUrl(d.screenshotUrl || d.screenshotStoragePath);
        return { id: d.id, url: resolved };
      })
    ).then((pairs) => {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const p of pairs) {
        if (p.url) next[p.id] = p.url;
      }
      if (Object.keys(next).length > 0) {
        setResolvedScreenshots((prev) => ({ ...prev, ...next }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [rawAllDeposits]);

  const getEffectiveScreenshotUrl = (dep: DepositRequest): string => {
    return resolvedScreenshots[dep.id] || dep.screenshotUrl || '';
  };

  const handleCopy = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Rejection Presets requested by user
  const rejectionPresets = [
    'Payment not received',
    'Invalid UTR',
    'Wrong amount',
    'Duplicate UTR',
    'Payment could not be verified'
  ];

  // Duplicate UTR Map calculation for duplicate protection
  const duplicateUtrMap = useMemo(() => {
    const map = new Map<string, DepositRequest[]>();
    activeDeposits.forEach((d) => {
      const cleanUtr = d.utrNumber?.trim().toLowerCase();
      if (cleanUtr && cleanUtr !== '—' && cleanUtr !== 'manual' && cleanUtr !== 'pending' && cleanUtr.length >= 4) {
        const existing = map.get(cleanUtr) || [];
        existing.push(d);
        map.set(cleanUtr, existing);
      }
    });
    return map;
  }, [activeDeposits]);

  // Statistics calculation
  const stats = useMemo(() => {
    let pendingCount = 0;
    let pendingVolume = 0;
    let approvedCount = 0;
    let approvedVolume = 0;
    let rejectedCount = 0;
    let rejectedVolume = 0;
    let totalVolume = 0;

    activeDeposits.forEach((d) => {
      const amt = Number(d.amount) || 0;
      totalVolume += amt;
      if (d.status === 'pending') {
        pendingCount++;
        pendingVolume += amt;
      } else if (d.status === 'approved') {
        approvedCount++;
        approvedVolume += amt;
      } else if (d.status === 'rejected') {
        rejectedCount++;
        rejectedVolume += amt;
      }
    });

    return {
      totalCount: activeDeposits.length,
      totalVolume,
      pendingCount,
      pendingVolume,
      approvedCount,
      approvedVolume,
      rejectedCount,
      rejectedVolume
    };
  }, [activeDeposits]);

  // Date Filtering boundaries
  const dateThreshold = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfYesterday = startOfToday - 24 * 60 * 60 * 1000;
    const endOfYesterday = startOfToday - 1;

    return {
      todayStart: startOfToday,
      yesterdayStart: startOfYesterday,
      yesterdayEnd: endOfYesterday,
      sevenDaysAgo: now.getTime() - 7 * 24 * 60 * 60 * 1000,
      thirtyDaysAgo: now.getTime() - 30 * 24 * 60 * 60 * 1000
    };
  }, []);

  // Filtered & Sorted deposits
  const filteredDeposits = useMemo(() => {
    const list = activeDeposits.filter((d) => {
      // 1. Status Filter Tab
      if (statusTab !== 'all' && d.status !== statusTab) {
        return false;
      }

      // 2. Date Filter
      const time = d.timestampMillis || new Date(d.createdAt).getTime();
      if (dateFilter === 'today') {
        if (time < dateThreshold.todayStart) return false;
      } else if (dateFilter === 'yesterday') {
        if (time < dateThreshold.yesterdayStart || time > dateThreshold.yesterdayEnd) return false;
      } else if (dateFilter === '7days') {
        if (time < dateThreshold.sevenDaysAgo) return false;
      } else if (dateFilter === '30days') {
        if (time < dateThreshold.thirtyDaysAgo) return false;
      } else if (dateFilter === 'custom' && customDate) {
        const itemDateStr = new Date(time).toISOString().split('T')[0];
        if (itemDateStr !== customDate) return false;
      }

      // 3. Search Query (null-safe)
      const q = searchQuery.toLowerCase().trim();
      if (q) {
        const matchesSearch =
          String(d.utrNumber || '').toLowerCase().includes(q) ||
          String(d.userId || '').toLowerCase().includes(q) ||
          String(d.userEmail || '').toLowerCase().includes(q) ||
          String(d.userName || '').toLowerCase().includes(q) ||
          String(d.userPhone || '').toLowerCase().includes(q) ||
          String(d.freeFireName || '').toLowerCase().includes(q) ||
          String(d.freeFireUid || '').toLowerCase().includes(q) ||
          String(d.requestId || d.id || '').toLowerCase().includes(q) ||
          String(d.amount ?? '').includes(q);

        if (!matchesSearch) return false;
      }

      return true;
    });

    // Sorting: "pending_first" puts pending requests at top, sorted newest first!
    return list.sort((a, b) => {
      const aTime = a.timestampMillis || new Date(a.createdAt).getTime() || 0;
      const bTime = b.timestampMillis || new Date(b.createdAt).getTime() || 0;
      if (sortBy === 'pending_first') {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (a.status !== 'pending' && b.status === 'pending') return 1;
        return bTime - aTime;
      }
      if (sortBy === 'newest') return bTime - aTime;
      if (sortBy === 'oldest') return aTime - bTime;
      if (sortBy === 'amount_high') return (Number(b.amount) || 0) - (Number(a.amount) || 0);
      if (sortBy === 'amount_low') return (Number(a.amount) || 0) - (Number(b.amount) || 0);
      return 0;
    });
  }, [activeDeposits, statusTab, dateFilter, customDate, searchQuery, sortBy, dateThreshold]);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusTab, dateFilter, customDate, searchQuery, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredDeposits.length / DEPOSIT_PAGE_SIZE));
  const paginatedDeposits = useMemo(() => {
    const start = (currentPage - 1) * DEPOSIT_PAGE_SIZE;
    return filteredDeposits.slice(start, start + DEPOSIT_PAGE_SIZE);
  }, [filteredDeposits, currentPage]);

  // Check if a deposit has duplicate UTR
  const getDuplicateInfo = (dep: DepositRequest) => {
    const cleanUtr = dep.utrNumber?.trim().toLowerCase();
    if (!cleanUtr || cleanUtr === '—' || cleanUtr.length < 4) return null;
    const matches = duplicateUtrMap.get(cleanUtr) || [];
    const others = matches.filter((m) => m.id !== dep.id);
    if (others.length === 0) return null;
    return {
      count: matches.length,
      hasApprovedDuplicate: others.some((o) => o.status === 'approved' || o.balanceCredited === true),
      otherIds: others.map((o) => o.requestId || o.id)
    };
  };

  // Approve action (double-credit protected)
  const handleConfirmApprove = async () => {
    if (!approvingDeposit || isProcessing) return;

    if (approvingDeposit.balanceCredited === true || approvingDeposit.status !== 'pending') {
      setActionError('Deposit has already been processed.');
      return;
    }

    const targetId = approvingDeposit.id;
    const creditedAmount = approvingDeposit.amount;
    const cleanRemark = approvalRemark.trim();

    setIsProcessing(true);
    setActionError(null);
    try {
      await approveDepositRequest(targetId, cleanRemark || undefined);
      const nowIso = new Date().toISOString();
      setLocalDeposits((prev) =>
        (prev || parentDeposits).map((d) =>
          d.id === targetId
            ? {
                ...d,
                status: 'approved',
                approvalStatus: 'APPROVED',
                balanceCredited: true,
                adminRemark: cleanRemark || 'Approved by Admin',
                approvedAt: nowIso,
                processedAt: nowIso,
                updatedAt: nowIso
              }
            : d
        )
      );
      setApprovingDeposit(null);
      setApprovalRemark('');
      if (viewingDeposit?.id === targetId) {
        setViewingDeposit(null);
      }
      setActionSuccess(`Deposit approved and ₹${creditedAmount} credited to the user's wallet.`);
      setTimeout(() => setActionSuccess(null), 4000);
      void onRefreshDeposits();
    } catch (err) {
      console.error('Approve deposit error:', err);
      setActionError(formatUserFacingError(err));
    } finally {
      setIsProcessing(false);
    }
  };

  // Reject action
  const handleConfirmReject = async () => {
    if (!rejectingDeposit || isProcessing) return;
    const cleanReason = rejectionReason.trim();
    if (!cleanReason) {
      setActionError('Mandatory rejection reason required.');
      return;
    }

    const targetId = rejectingDeposit.id;
    const rejectedUtr = rejectingDeposit.utrNumber;

    setIsProcessing(true);
    setActionError(null);
    try {
      await rejectDepositRequest(targetId, cleanReason);
      const nowIso = new Date().toISOString();
      setLocalDeposits((prev) =>
        (prev || parentDeposits).map((d) =>
          d.id === targetId
            ? {
                ...d,
                status: 'rejected',
                approvalStatus: 'REJECTED',
                balanceCredited: false,
                rejectionReason: cleanReason,
                adminRemark: cleanReason,
                rejectedAt: nowIso,
                processedAt: nowIso,
                updatedAt: nowIso
              }
            : d
        )
      );
      setRejectingDeposit(null);
      if (viewingDeposit?.id === targetId) {
        setViewingDeposit(null);
      }
      setRejectionReason('');
      setSelectedPreset(null);
      setActionSuccess(`Deposit rejected (UTR: ${rejectedUtr}). User notified with rejection reason.`);
      setTimeout(() => setActionSuccess(null), 4000);
      void onRefreshDeposits();
    } catch (err) {
      console.error('Reject deposit error:', err);
      setActionError(formatUserFacingError(err));
    } finally {
      setIsProcessing(false);
    }
  };

  // Toggle Manual UPI Gateway ON / OFF
  const handleToggleManualUpiModal = async () => {
    if (isSwitchingGateway || isSavingUpi) return;
    setUpiError(null);
    setUpiSaveMessage(null);
    const nextGateway: ActivePaymentGateway = activeGateway === 'manual_upi' ? 'none' : 'manual_upi';
    setIsSwitchingGateway(true);
    try {
      const result = await switchActivePaymentGateway(nextGateway);
      setActiveGateway(result.activePaymentGateway);
      setUpiSettings((prev) => ({
        ...prev,
        enabled: result.manualUpiEnabled,
        enableManualDeposit: result.manualUpiEnabled,
        activePaymentGateway: result.activePaymentGateway
      }));
      setUpiSaveMessage(
        result.activePaymentGateway === 'manual_upi'
          ? 'MANUAL UPI PAYMENT is now ACTIVE.'
          : 'Manual UPI Payment Gateway turned OFF.'
      );
      setTimeout(() => setUpiSaveMessage(null), 4000);
    } catch (err) {
      setUpiError(formatUserFacingError(err));
    } finally {
      setIsSwitchingGateway(false);
    }
  };

  const handleModalQrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUpiError(null);
    setUpiSaveMessage(null);
    setIsUploadingModalQr(true);
    try {
      const httpsUrl = await processSafeQrUpload(file, {
        upiId: upiSettings.upiId,
        accountName: upiSettings.accountName || upiSettings.merchantName || upiSettings.upiName
      });
      setUpiSettings((prev) => ({
        ...prev,
        qrCodeUrl: httpsUrl,
        qrImageUrl: httpsUrl,
        upiQrUrl: httpsUrl
      }));
      setUpiSaveMessage('QR code image uploaded and verified as HTTPS URL. Click Save Settings to publish.');
      setTimeout(() => setUpiSaveMessage(null), 4000);
    } catch (err) {
      setUpiError(err instanceof Error ? err.message : 'Invalid QR code image file.');
    } finally {
      setIsUploadingModalQr(false);
      if (modalQrInputRef.current) modalQrInputRef.current.value = '';
    }
  };

  // Save Manual UPI settings
  const handleSaveUpiSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploadingModalQr || isSavingUpi) return;
    setIsSavingUpi(true);
    setUpiError(null);
    setUpiSaveMessage(null);
    try {
      const accountName = (
        upiSettings.accountName ||
        upiSettings.merchantName ||
        upiSettings.upiName ||
        ''
      ).trim();
      const supportEmail = (
        upiSettings.supportEmail ||
        upiSettings.supportContact ||
        'moinbattlehelp@gmail.com'
      ).trim();
      const instructions = (
        upiSettings.paymentInstructions ||
        upiSettings.instructions ||
        ''
      ).trim();
      const parsedMin = Number(minDepositInput);
      const parsedMax = Number(maxDepositInput);
      if (!minDepositInput || !Number.isInteger(parsedMin) || parsedMin < 1) {
        throw new Error('Minimum Deposit must be a positive whole number (at least ₹1).');
      }
      if (!maxDepositInput || !Number.isInteger(parsedMax) || parsedMax < 1) {
        throw new Error('Maximum Deposit must be a positive whole number (at least ₹1).');
      }
      if (parsedMin > parsedMax) {
        throw new Error(`Minimum Deposit (₹${parsedMin}) cannot be greater than Maximum Deposit (₹${parsedMax}).`);
      }

      await saveManualUpiSettings({
        ...upiSettings,
        upiName: accountName,
        accountName,
        merchantName: accountName,
        paymentInstructions: instructions,
        instructions,
        supportEmail,
        supportContact: supportEmail,
        minDeposit: parsedMin,
        maxDeposit: parsedMax,
        enabled: activeGateway === 'manual_upi',
        enableManualDeposit: activeGateway === 'manual_upi',
        manualUpiEnabled: activeGateway === 'manual_upi'
      });
      const reloaded = await fetchManualUpiSettings(true);
      const resolvedName = reloaded.merchantName || reloaded.accountName || reloaded.upiName;
      const reloadedMin = Math.trunc(Number(reloaded.minDeposit));
      const reloadedMax = Math.trunc(Number(reloaded.maxDeposit));
      const reloadedGateway = reloaded.activePaymentGateway || activeGateway;
      setActiveGateway(reloadedGateway);
      setMinDepositInput(String(reloadedMin));
      setMaxDepositInput(String(reloadedMax));
      setUpiSettings((prev) => ({
        ...prev,
        ...reloaded,
        upiName: resolvedName,
        accountName: resolvedName,
        merchantName: resolvedName,
        minDeposit: reloadedMin,
        maxDeposit: reloadedMax,
        enabled: reloadedGateway === 'manual_upi',
        enableManualDeposit: reloadedGateway === 'manual_upi',
        manualUpiEnabled: reloadedGateway === 'manual_upi',
        activePaymentGateway: reloadedGateway
      }));
      setUpiSaveMessage(
        `Verified & saved Manual UPI settings (Min: ₹${reloadedMin} · Max: ₹${reloadedMax}) to paymentSettings/manualUpi & appSettings/global.`
      );
      setTimeout(() => setUpiSaveMessage(null), 4000);
    } catch (err) {
      setUpiError(formatUserFacingError(err));
    } finally {
      setIsSavingUpi(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner & Header */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span>💰 Manual UPI Deposit Management</span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  Real-time onSnapshot
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 font-sans">
                Review player payment slips, verify UTR with bank account, and securely credit Main Balance
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => {
              setUpiError(null);
              setUpiSaveMessage(null);
              setIsUpiSettingsOpen(true);
            }}
            className="px-3.5 py-2 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
          >
            <QrCode className="w-4 h-4 text-indigo-400" />
            <span>Manual UPI Settings</span>
          </button>

          <button
            onClick={() => onRefreshDeposits()}
            disabled={isRefreshing || isLoading}
            className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
            title="Refresh from Firestore"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-slate-400 ${isRefreshing || isLoading ? 'animate-spin text-emerald-400' : ''}`} />
            <span>{isRefreshing || isLoading ? 'Syncing...' : 'Sync Now'}</span>
          </button>
        </div>
      </div>

      {/* Action Success Toast Banner */}
      {actionSuccess && (
        <div className="p-4 rounded-2xl bg-emerald-950/40 border border-emerald-500/40 text-xs text-emerald-300 font-semibold flex items-center justify-between gap-3 shadow-lg animate-fadeIn">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{actionSuccess}</span>
          </div>
          <button onClick={() => setActionSuccess(null)} className="p-1 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sync Error Notice if any */}
      {syncError && (
        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>Error connecting to Firestore deposits: {syncError}</span>
          </div>
          <button
            onClick={() => onRefreshDeposits()}
            className="px-2.5 py-1 bg-red-500/20 hover:bg-red-500/30 text-red-200 rounded-lg text-xs font-bold cursor-pointer transition-colors"
          >
            Retry
          </button>
        </div>
      )}

      {/* Metric Cards Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {/* Pending Review */}
        <div 
          onClick={() => setStatusTab('pending')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer ${
            statusTab === 'pending' 
              ? 'border-amber-500 bg-amber-500/15 shadow-[0_0_15px_rgba(245,158,11,0.2)]' 
              : 'border-amber-500/30 hover:border-amber-500/60 bg-gradient-to-br from-amber-500/5 to-transparent'
          }`}
        >
          <div className="text-[11px] font-medium text-amber-400 uppercase tracking-wider flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-bold">
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span>Pending Review</span>
            </span>
            <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/20 text-amber-300 font-bold">
              Action Required
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-amber-300 mt-2 font-mono tabular-nums">
            ₹{stats.pendingVolume.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-amber-400/80 mt-1 font-medium">
            {stats.pendingCount} deposits awaiting verification
          </div>
        </div>

        {/* Approved & Credited */}
        <div 
          onClick={() => setStatusTab('approved')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer ${
            statusTab === 'approved' 
              ? 'border-emerald-500 bg-emerald-500/15 shadow-[0_0_15px_rgba(16,185,129,0.2)]' 
              : 'border-emerald-500/30 hover:border-emerald-500/60 bg-gradient-to-br from-emerald-500/5 to-transparent'
          }`}
        >
          <div className="text-[11px] font-medium text-emerald-400 uppercase tracking-wider flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-bold">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Approved & Credited</span>
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-emerald-300 mt-2 font-mono tabular-nums">
            ₹{stats.approvedVolume.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-emerald-400/80 mt-1 font-medium">
            {stats.approvedCount} verified deposits
          </div>
        </div>

        {/* Rejected */}
        <div 
          onClick={() => setStatusTab('rejected')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer ${
            statusTab === 'rejected' 
              ? 'border-red-500 bg-red-500/15 shadow-[0_0_15px_rgba(239,68,68,0.2)]' 
              : 'border-red-500/30 hover:border-red-500/60 bg-gradient-to-br from-red-500/5 to-transparent'
          }`}
        >
          <div className="text-[11px] font-medium text-red-400 uppercase tracking-wider flex items-center justify-between">
            <span className="flex items-center gap-1.5 font-bold">
              <XCircle className="w-3.5 h-3.5 text-red-400" />
              <span>Rejected</span>
            </span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-red-300 mt-2 font-mono tabular-nums">
            ₹{stats.rejectedVolume.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-red-400/80 mt-1 font-medium">
            {stats.rejectedCount} rejected requests
          </div>
        </div>

        {/* Total Records */}
        <div 
          onClick={() => setStatusTab('all')}
          className={`p-4 rounded-2xl bg-[#0f131c] border transition-all cursor-pointer ${
            statusTab === 'all' ? 'border-purple-500/50 bg-purple-500/10' : 'border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>All Deposits</span>
            <span className="text-[10px] text-slate-500 font-mono">View All</span>
          </div>
          <div className="text-xl sm:text-2xl font-black text-white mt-2 font-mono tabular-nums">
            ₹{stats.totalVolume.toLocaleString('en-IN')}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {stats.totalCount} total submissions
          </div>
        </div>
      </div>

      {/* Filter Tabs, Date Range, Search & Sort Bar */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-3.5">
        {/* Row 1: Status Tabs & Date Filter Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Status Tabs */}
          <div className="flex items-center gap-1.5 p-1 bg-[#090c13] border border-slate-800 rounded-xl overflow-x-auto">
            <button
              onClick={() => setStatusTab('pending')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                statusTab === 'pending'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 shadow-sm font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span>Pending</span>
              <span className="px-1.5 py-0.2 bg-amber-500/30 text-amber-200 text-[10px] rounded-full font-mono font-bold">
                {stats.pendingCount}
              </span>
            </button>

            <button
              onClick={() => setStatusTab('approved')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                statusTab === 'approved'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 shadow-sm font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              <span>Approved</span>
              <span className="px-1.5 py-0.2 bg-emerald-500/30 text-emerald-200 text-[10px] rounded-full font-mono font-bold">
                {stats.approvedCount}
              </span>
            </button>

            <button
              onClick={() => setStatusTab('rejected')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                statusTab === 'rejected'
                  ? 'bg-red-500/20 text-red-300 border border-red-500/40 shadow-sm font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <XCircle className="w-3.5 h-3.5 text-red-400" />
              <span>Rejected</span>
              <span className="px-1.5 py-0.2 bg-red-500/30 text-red-200 text-[10px] rounded-full font-mono font-bold">
                {stats.rejectedCount}
              </span>
            </button>

            <button
              onClick={() => setStatusTab('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                statusTab === 'all'
                  ? 'bg-slate-800 text-white border border-slate-700 shadow-sm font-bold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>All</span>
              <span className="px-1.5 py-0.2 bg-slate-700 text-slate-200 text-[10px] rounded-full font-mono font-bold">
                {stats.totalCount}
              </span>
            </button>
          </div>

          {/* Genuine vs Flagged/Test Queue Toggle (never deletes records) */}
          <div className="flex items-center gap-1 p-1 bg-[#090c13] border border-slate-800 rounded-xl">
            <button
              type="button"
              onClick={() => setQueueFilter('genuine')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                queueFilter === 'genuine'
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Genuine ({genuineDeposits.length})
            </button>
            <button
              type="button"
              onClick={() => setQueueFilter('flagged')}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                queueFilter === 'flagged'
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Flagged / Test ({flaggedDeposits.length})
            </button>
          </div>

          {/* Date Filters: Today, Yesterday, Last 7 Days, Last 30 Days, Custom */}
          <div className="flex items-center gap-1 p-1 bg-[#090c13] border border-slate-800 rounded-xl overflow-x-auto">
            {(['all', 'today', 'yesterday', '7days', '30days', 'custom'] as const).map((df) => (
              <button
                key={df}
                onClick={() => setDateFilter(df)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  dateFilter === df
                    ? 'bg-emerald-500 text-black font-bold shadow-sm'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {df === 'all' ? 'All Dates' : df === 'today' ? 'Today' : df === 'yesterday' ? 'Yesterday' : df === '7days' ? 'Last 7 Days' : df === '30days' ? 'Last 30 Days' : 'Custom Date'}
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Custom Date Picker (if active) + Search bar + Sort Dropdown */}
        <div className="flex flex-col sm:flex-row items-center gap-3">
          {dateFilter === 'custom' && (
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Calendar className="w-4 h-4 text-emerald-400 shrink-0" />
              <input
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="px-3 py-1.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          )}

          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by User Name, Free Fire UID, UTR number, or Deposit ID..."
              className="w-full pl-10 pr-10 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute inset-y-0 right-3 my-auto p-1 text-slate-500 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
            <span className="text-[11px] text-slate-500 font-medium">Sort:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500 cursor-pointer"
            >
              <option value="pending_first">Pending First (सबसे ऊपर)</option>
              <option value="newest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="amount_high">Highest Amount (₹)</option>
              <option value="amount_low">Lowest Amount (₹)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Table: Pending at Top, with User, FF Name, UID, Amount, UTR, Screenshot, Date, Status, Actions */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/80 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">User / Deposit ID</th>
                <th className="py-3.5 px-4">Free Fire Name</th>
                <th className="py-3.5 px-4">Free Fire UID</th>
                <th className="py-3.5 px-4">Amount</th>
                <th className="py-3.5 px-4">UTR</th>
                <th className="py-3.5 px-4">Screenshot</th>
                <th className="py-3.5 px-4">Payment Method</th>
                <th className="py-3.5 px-4">Status</th>
                <th className="py-3.5 px-4">Created Date</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {isLoading && activeDeposits.length === 0 ? (
                [1, 2, 3, 4].map((i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={10} className="py-6 px-4 bg-slate-900/20"></td>
                  </tr>
                ))
              ) : filteredDeposits.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-16 text-center text-slate-400 font-sans">
                    <div className="max-w-md mx-auto space-y-3">
                      <div className="w-12 h-12 rounded-2xl bg-slate-800/80 border border-slate-700 mx-auto flex items-center justify-center text-slate-500">
                        <ArrowDownLeft className="w-6 h-6" />
                      </div>
                      <div className="text-sm font-bold text-white">
                        {searchQuery ? 'No matching deposits found' : 'No deposits in this view'}
                      </div>
                      <p className="text-xs text-slate-500">
                        {searchQuery 
                          ? `No records found for "${searchQuery}". Clear your search query.`
                          : 'When players submit Manual UPI deposits in the user app, they appear here instantly.'}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                paginatedDeposits.map((dep) => {
                  const isPending = dep.status === 'pending';
                  const isApproved = dep.status === 'approved';
                  const isRejected = dep.status === 'rejected';
                  const duplicate = getDuplicateInfo(dep);

                  return (
                    <tr 
                      key={dep.id} 
                      className={`transition-colors ${
                        isPending 
                          ? 'bg-amber-500/[0.03] hover:bg-amber-500/[0.08]' 
                          : 'hover:bg-slate-800/30'
                      }`}
                    >
                      {/* Column 1: Transaction ID & User */}
                      <td className="py-3.5 px-4 font-sans">
                        <div className="text-[10px] font-mono text-emerald-400 font-bold truncate max-w-[165px]" title={dep.transactionId || dep.requestId || dep.id}>
                          Txn: #{dep.transactionId || dep.requestId || dep.id}
                        </div>
                        <div className="font-semibold text-white text-xs truncate max-w-[165px]">
                          {dep.userName || dep.userEmail || dep.userId}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono truncate max-w-[165px]" title={dep.userId}>
                          UID: {dep.userId}
                        </div>
                      </td>

                      {/* Column 2: Free Fire Name */}
                      <td className="py-3.5 px-4 font-sans">
                        {dep.freeFireName ? (
                          <div className="font-bold text-amber-300 text-xs flex items-center gap-1">
                            <Gamepad2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                            <span className="truncate max-w-[130px]">{dep.freeFireName}</span>
                          </div>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      {/* Column 3: Free Fire UID */}
                      <td className="py-3.5 px-4 font-mono">
                        {dep.freeFireUid ? (
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-slate-200">{dep.freeFireUid}</span>
                            <button
                              onClick={() => handleCopy(dep.freeFireUid!, `ff_${dep.id}`)}
                              title="Copy UID"
                              className="text-slate-500 hover:text-white"
                            >
                              {copiedKey === `ff_${dep.id}` ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-600">—</span>
                        )}
                      </td>

                      {/* Column 4: Amount */}
                      <td className="py-3.5 px-4 font-mono font-bold text-emerald-400 text-sm tabular-nums">
                        ₹{dep.amount.toLocaleString('en-IN')}
                      </td>

                      {/* Column 5: UTR */}
                      <td className="py-3.5 px-4 font-mono">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-white bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                            {dep.utrNumber}
                          </span>
                          <button
                            onClick={() => handleCopy(dep.utrNumber, `utr_${dep.id}`)}
                            title="Copy UTR"
                            className="text-slate-500 hover:text-white"
                          >
                            {copiedKey === `utr_${dep.id}` ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                        {/* Duplicate Warning Badge */}
                        {duplicate && (
                          <div className="mt-1 flex items-center gap-1 text-[10px] text-rose-400 bg-rose-500/10 px-1.5 py-0.5 rounded border border-rose-500/30 w-fit">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>Duplicate UTR ({duplicate.count})</span>
                          </div>
                        )}
                      </td>

                      {/* Column 6: Screenshot */}
                      <td className="py-3.5 px-4 font-sans">
                        {(() => {
                          const effectiveUrl = getEffectiveScreenshotUrl(dep);
                          const isBroken = brokenScreenshots[dep.id];
                          if (!effectiveUrl) {
                            return <span className="text-slate-600 font-mono text-[10px]">No image</span>;
                          }
                          if (isBroken) {
                            return (
                              <button
                                type="button"
                                onClick={() => setViewingDeposit(dep)}
                                className="text-[10px] text-amber-400 hover:text-amber-300 underline cursor-pointer"
                                title="Image blocked or expired — click to inspect URL"
                              >
                                Proof URL (Check Storage)
                              </button>
                            );
                          }
                          return (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedScreenshot(effectiveUrl);
                                  setZoomLevel(1);
                                }}
                                className="w-10 h-10 rounded-lg bg-slate-900 border border-slate-800 overflow-hidden hover:border-emerald-500/50 transition-all cursor-pointer shrink-0 relative group"
                                title="Click to zoom screenshot"
                              >
                                <img
                                  src={effectiveUrl}
                                  alt="Payment proof"
                                  className="w-full h-full object-cover group-hover:scale-110 transition-transform"
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={() => setBrokenScreenshots((prev) => ({ ...prev, [dep.id]: true }))}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedScreenshot(effectiveUrl);
                                  setZoomLevel(1);
                                }}
                                className="text-[11px] text-slate-400 hover:text-white underline cursor-pointer"
                              >
                                View
                              </button>
                            </div>
                          );
                        })()}
                        {queueFilter === 'flagged' && auditReasonsByDepId.get(dep.id)?.length ? (
                          <div className="mt-1 text-[9px] text-amber-300 font-mono truncate max-w-[140px]" title={auditReasonsByDepId.get(dep.id)!.join('; ')}>
                            ⚑ {auditReasonsByDepId.get(dep.id)![0]}
                          </div>
                        ) : null}
                      </td>

                      {/* Column 7: Payment Method */}
                      <td className="py-3.5 px-4 font-sans">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
                          <QrCode className="w-3 h-3 text-emerald-400" />
                          <span>{dep.paymentMethod || 'MANUAL UPI'}</span>
                        </span>
                      </td>

                      {/* Column 8: Status & Admin Remark */}
                      <td className="py-3.5 px-4 font-sans">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          isApproved 
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30' 
                            : isRejected 
                            ? 'bg-red-500/10 text-red-400 border border-red-500/30' 
                            : 'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                        }`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${
                            isApproved ? 'bg-emerald-400' : isRejected ? 'bg-red-400' : 'bg-amber-400 animate-pulse'
                          }`}></span>
                          <span>
                            {isApproved ? 'APPROVED' : isRejected ? 'REJECTED' : 'PENDING'}
                          </span>
                        </span>
                        {dep.balanceCredited && (
                          <div className="text-[10px] text-emerald-400/90 mt-1 font-mono">
                            Credited
                          </div>
                        )}
                        {(dep.adminRemark || dep.rejectionReason) && (
                          <div
                            className={`text-[10px] truncate max-w-[165px] mt-0.5 ${
                              isRejected ? 'text-red-400/90' : 'text-slate-400'
                            }`}
                            title={dep.adminRemark || dep.rejectionReason}
                          >
                            {dep.adminRemark || dep.rejectionReason}
                          </div>
                        )}
                      </td>

                      {/* Column 9: Created Date */}
                      <td className="py-3.5 px-4 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                        <div>{formatISTDateTime(dep.createdAt || dep.timestampMillis)}</div>
                        {dep.creditedAt || dep.processedAt ? (
                          <div className="text-[10px] text-emerald-400/80 mt-0.5">
                            <span>{isApproved ? 'Credited: ' : 'Updated: '}</span>
                            {formatISTDateTime(dep.creditedAt || dep.processedAt)}
                          </div>
                        ) : null}
                      </td>

                      {/* Column 10: Actions [ View ] [ Approve ] [ Reject ] */}
                      <td className="py-3.5 px-4 text-right font-sans">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* [ View ] Button */}
                          <button
                            type="button"
                            onClick={() => setViewingDeposit(dep)}
                            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                            title="View Full Deposit Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>View</span>
                          </button>

                          {/* [ Approve ] & [ Reject ] Buttons if pending */}
                          {isPending && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setApprovingDeposit(dep);
                                  setApprovalRemark('');
                                  setActionError(null);
                                }}
                                disabled={isProcessing}
                                className="px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-lg transition-colors cursor-pointer shadow-sm disabled:opacity-50"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingDeposit(dep);
                                  setRejectionReason('');
                                  setSelectedPreset(null);
                                  setActionError(null);
                                }}
                                disabled={isProcessing}
                                className="px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 font-bold text-xs rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </>
                          )}

                          {/* Raw JSON inspector */}
                          <button
                            type="button"
                            onClick={() => setRawDocTarget(dep)}
                            className="p-1 text-slate-600 hover:text-slate-400 cursor-pointer"
                            title="Inspect Raw Firestore JSON"
                          >
                            <FileCode className="w-3.5 h-3.5" />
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

        {/* Pagination Bar */}
        {filteredDeposits.length > DEPOSIT_PAGE_SIZE && (
          <div className="px-4 py-3 border-t border-slate-800 bg-[#090c13]/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Showing {(currentPage - 1) * DEPOSIT_PAGE_SIZE + 1}–
              {Math.min(currentPage * DEPOSIT_PAGE_SIZE, filteredDeposits.length)} of {filteredDeposits.length} deposits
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

      {/* ─────────────────────────────────────────────────────────────────
          DEPOSIT DETAILS MODAL ([ View ] Par Complete Information)
         ───────────────────────────────────────────────────────────────── */}
      {viewingDeposit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-2xl p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                  <Coins className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2">
                    <span>Deposit Information & Proof</span>
                    <span className={`px-2 py-0.5 text-[10px] font-bold rounded uppercase ${
                      viewingDeposit.status === 'approved' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/30' :
                      viewingDeposit.status === 'rejected' ? 'bg-red-500/10 text-red-400 border border-red-500/30' :
                      'bg-amber-500/10 text-amber-400 border border-amber-500/30'
                    }`}>
                      {viewingDeposit.status}
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400 font-mono">
                    Ref ID: {viewingDeposit.requestId || viewingDeposit.id}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setViewingDeposit(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Duplicate UTR Warning inside Details */}
            {(() => {
              const dup = getDuplicateInfo(viewingDeposit);
              if (dup) {
                return (
                  <div className="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-xs text-rose-300 flex items-start gap-2.5">
                    <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                    <div>
                      <strong className="font-bold">Duplicate UTR Detected!</strong>
                      <p className="text-[11px] text-rose-300/90 mt-0.5">
                        This UTR ({viewingDeposit.utrNumber}) has been submitted {dup.count} times.
                        {dup.hasApprovedDuplicate && ' WARNING: An approved deposit already exists with this UTR!'}
                      </p>
                    </div>
                  </div>
                );
              }
              return null;
            })()}

            {/* Information Grid: Deposit ID, Payment Method, User Details, Amount, UTR, Date/Time, Status, Remark */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-[#090c13] border border-slate-800 text-xs">
              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Deposit ID</span>
                <span className="font-mono font-bold text-emerald-400 text-xs break-all">
                  {viewingDeposit.id}
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Payment Method</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-bold uppercase text-[11px] mt-0.5">
                  <QrCode className="w-3 h-3" />
                  <span>{viewingDeposit.paymentMethod || 'MANUAL UPI'}</span>
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">User Name</span>
                <span className="font-semibold text-white text-sm">
                  {viewingDeposit.userName || viewingDeposit.userEmail || viewingDeposit.userId}
                </span>
                {viewingDeposit.userEmail && viewingDeposit.userEmail !== '—' && (
                  <span className="text-[11px] text-slate-400 block">{viewingDeposit.userEmail}</span>
                )}
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Deposit Amount</span>
                <span className="font-bold text-emerald-400 text-lg font-mono">
                  ₹{viewingDeposit.amount.toLocaleString('en-IN')}
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Free Fire Name</span>
                <span className="font-bold text-amber-300 flex items-center gap-1 mt-0.5">
                  <Gamepad2 className="w-3.5 h-3.5 text-amber-400" />
                  <span>{viewingDeposit.freeFireName || 'Not specified'}</span>
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Free Fire UID</span>
                <span className="font-mono font-bold text-slate-200 mt-0.5 block">
                  {viewingDeposit.freeFireUid || 'Not specified'}
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">User ID</span>
                <span className="font-mono text-slate-300 text-[11px] break-all">
                  {viewingDeposit.userId}
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">UTR / Reference Number</span>
                <span className="font-mono font-bold text-white text-sm bg-slate-900 px-2 py-0.5 rounded border border-slate-800 inline-block mt-0.5">
                  {viewingDeposit.utrNumber || viewingDeposit.providerReferenceId}
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Created Date &amp; Time</span>
                <span className="font-mono text-slate-300 text-xs">
                  {new Date(viewingDeposit.createdAt).toLocaleString()}
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Credited / Processed Time</span>
                <span className="font-mono text-slate-300 text-xs">
                  {viewingDeposit.creditedAt || viewingDeposit.verifiedAt || viewingDeposit.processedAt
                    ? new Date((viewingDeposit.creditedAt || viewingDeposit.verifiedAt || viewingDeposit.processedAt)!).toLocaleString()
                    : 'Pending'}
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Status &amp; Wallet Credit</span>
                <span className="font-bold text-white uppercase text-xs">
                  {viewingDeposit.status.toUpperCase()} {viewingDeposit.balanceCredited ? '· BALANCE CREDITED' : ''}
                </span>
              </div>

              <div>
                <span className="text-slate-500 text-[11px] uppercase tracking-wider block">Admin Remark</span>
                <span className="text-slate-200 text-xs">
                  {viewingDeposit.adminRemark || viewingDeposit.rejectionReason || '—'}
                </span>
              </div>
            </div>

            {/* Payment Screenshot Large Preview */}
            <div>
              <span className="text-xs font-bold text-slate-300 uppercase tracking-wider block mb-2">
                Payment Screenshot Proof
              </span>
              {(() => {
                const effectiveUrl = getEffectiveScreenshotUrl(viewingDeposit);
                if (!effectiveUrl) {
                  return (
                    <div className="p-8 text-center bg-[#090c13] border border-slate-800 rounded-xl text-slate-500 text-xs">
                      No payment screenshot uploaded with this request.
                    </div>
                  );
                }
                if (brokenScreenshots[viewingDeposit.id]) {
                  return (
                    <div className="p-5 bg-amber-950/30 border border-amber-500/40 rounded-xl text-xs text-amber-200 space-y-2">
                      <div className="font-bold flex items-center gap-1.5">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>Screenshot could not be rendered directly in browser</span>
                      </div>
                      <p className="text-[11px] text-amber-200/80">
                        Verify Firebase Storage read rules for deposit screenshots or open the raw proof link below.
                      </p>
                      {/^https?:\/\//i.test(effectiveUrl) && (
                        <a
                          href={effectiveUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-400 hover:underline font-mono text-[11px] break-all"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span>Open Original Screenshot URL</span>
                        </a>
                      )}
                    </div>
                  );
                }
                return (
                  <div className="relative rounded-xl overflow-hidden bg-black/60 border border-slate-800 flex items-center justify-center p-2 max-h-[350px]">
                    <img
                      src={effectiveUrl}
                      alt="Payment screenshot"
                      className="max-h-[330px] object-contain rounded-lg"
                      referrerPolicy="no-referrer"
                      onError={() => setBrokenScreenshots((prev) => ({ ...prev, [viewingDeposit.id]: true }))}
                    />
                    <div className="absolute top-3 right-3 flex items-center gap-1.5 bg-black/70 p-1 rounded-lg backdrop-blur-sm">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedScreenshot(effectiveUrl);
                          setZoomLevel(1);
                        }}
                        className="px-2.5 py-1 text-xs text-white hover:text-emerald-400 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                        <span>Full Zoom</span>
                      </button>
                      {/^https?:\/\//i.test(effectiveUrl) && (
                        <a
                          href={effectiveUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="p-1 text-slate-400 hover:text-white"
                          title="Open in new tab"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Review Notes / Rejection Reason if any */}
            {viewingDeposit.rejectionReason && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                <span className="font-bold">Rejection Reason:</span> {viewingDeposit.rejectionReason}
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex items-center justify-between pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setViewingDeposit(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
              >
                Close
              </button>

              {viewingDeposit.status === 'pending' && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRejectingDeposit(viewingDeposit);
                      setRejectionReason('');
                      setSelectedPreset(null);
                    }}
                    className="px-4 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 font-bold text-xs rounded-xl transition-colors cursor-pointer"
                  >
                    Reject Deposit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setApprovingDeposit(viewingDeposit);
                    }}
                    className="px-5 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl shadow-lg transition-colors cursor-pointer"
                  >
                    Approve Deposit
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────
          APPROVE CONFIRMATION MODAL (Are you sure payment received?)
         ───────────────────────────────────────────────────────────────── */}
      {approvingDeposit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-emerald-500/30 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                <span>Confirm Deposit Approval</span>
              </h3>
              <button
                onClick={() => setApprovingDeposit(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Main Prompt */}
            <p className="text-sm font-semibold text-white">
              Are you sure you want to approve this deposit and credit ₹{approvingDeposit.amount.toLocaleString('en-IN')} to the user&apos;s wallet?
            </p>

            {/* Details Box */}
            <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-800/60">
                <span className="text-slate-400">Amount:</span>
                <span className="font-bold text-emerald-400 text-base font-mono">₹{approvingDeposit.amount}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-800/60">
                <span className="text-slate-400">UTR:</span>
                <span className="font-bold text-white font-mono">{approvingDeposit.utrNumber}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-800/60">
                <span className="text-slate-400">User:</span>
                <span className="font-semibold text-white truncate max-w-[200px]">
                  {approvingDeposit.userName || approvingDeposit.userEmail || approvingDeposit.userId}
                </span>
              </div>
              {approvingDeposit.freeFireUid && (
                <div className="flex justify-between py-1">
                  <span className="text-slate-400">Free Fire UID:</span>
                  <span className="font-bold text-amber-300 font-mono">{approvingDeposit.freeFireUid}</span>
                </div>
              )}
            </div>

            {/* Duplicate UTR Check Warning */}
            {(() => {
              const dup = getDuplicateInfo(approvingDeposit);
              if (dup) {
                return (
                  <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/50 text-xs text-rose-300 space-y-1">
                    <div className="font-bold flex items-center gap-1.5 text-rose-400">
                      <AlertTriangle className="w-4 h-4" />
                      <span>Duplicate UTR detected.</span>
                    </div>
                    <p className="text-[11px] leading-relaxed">
                      Same UTR has already been submitted in {dup.count} requests. Verify your bank statement before approving!
                    </p>
                  </div>
                );
              }
              return null;
            })()}

            {/* Optional Admin Remark on Approval */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Admin Remark (Optional)
              </label>
              <input
                type="text"
                value={approvalRemark}
                onChange={(e) => setApprovalRemark(e.target.value)}
                placeholder="e.g. Verified UTR in bank statement"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            {/* Error notice if double credit or failure */}
            {actionError && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                {actionError}
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setApprovingDeposit(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmApprove}
                disabled={isProcessing}
                className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl shadow-[0_0_15px_rgba(16,185,129,0.3)] transition-all cursor-pointer disabled:opacity-50"
              >
                {isProcessing ? 'Adding Balance...' : 'Confirm & Add Balance'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────
          REJECT MODAL (Mandatory Reason + Quick Presets)
         ───────────────────────────────────────────────────────────────── */}
      {rejectingDeposit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-red-500/30 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <XCircle className="w-5 h-5 text-red-400" />
                <span>Reject UPI Deposit</span>
              </h3>
              <button
                onClick={() => setRejectingDeposit(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {actionError && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                {actionError}
              </div>
            )}

            <div className="text-xs text-slate-400">
              Rejecting request for <span className="text-white font-bold font-mono">₹{rejectingDeposit.amount}</span> (UTR: <span className="text-white font-mono">{rejectingDeposit.utrNumber}</span>).
            </div>

            {/* Quick Preset Buttons requested by user */}
            <div>
              <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">
                Quick Rejection Presets (क्लिक करें):
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 mb-3">
                {rejectionPresets.map((preset) => {
                  const isSel = selectedPreset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setSelectedPreset(preset);
                        setRejectionReason(preset);
                      }}
                      className={`p-2 rounded-xl text-xs font-semibold border transition-all text-left cursor-pointer ${
                        isSel
                          ? 'bg-red-500/20 border-red-500/50 text-white'
                          : 'bg-[#090c13] border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Mandatory Reason Input */}
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Mandatory Rejection Reason *
              </label>
              <textarea
                rows={3}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Enter exact reason that will be displayed in the User App..."
                className="w-full p-3 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-red-500 font-sans"
                required
              />
              <p className="text-[10px] text-slate-500 mt-1">
                The user will see this reason in their deposit history and notifications.
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setRejectingDeposit(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReject}
                disabled={isProcessing || !rejectionReason.trim()}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white font-bold text-xs rounded-xl shadow-[0_0_15px_rgba(239,68,68,0.3)] transition-all cursor-pointer disabled:opacity-50"
              >
                {isProcessing ? 'Rejecting...' : 'Confirm Reject'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────────
          SETTINGS → PAYMENT SETTINGS → MANUAL UPI MODAL
         ───────────────────────────────────────────────────────────────── */}
      {isUpiSettingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <QrCode className="w-5 h-5 text-indigo-400" />
                <h3 className="text-base font-bold text-white">Manual UPI Payment Settings</h3>
              </div>
              <button
                onClick={() => setIsUpiSettingsOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {upiSaveMessage && (
              <div className="p-3 bg-emerald-950/40 border border-emerald-500/40 rounded-xl text-xs text-emerald-300 font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{upiSaveMessage}</span>
              </div>
            )}

            {upiError && (
              <div className="p-3 bg-red-950/40 border border-red-500/40 rounded-xl text-xs text-red-200 font-semibold flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{upiError}</span>
              </div>
            )}

            <form onSubmit={handleSaveUpiSettings} className="space-y-4 text-xs">
              {/* Gateway Enabled ON/OFF Toggle */}
              <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-[#090c13] border border-slate-800">
                <div>
                  <div className="font-bold text-white flex items-center gap-2">
                    <span>MANUAL UPI PAYMENT</span>
                    <span
                      className={`px-1.5 py-0.5 text-[9px] font-bold uppercase rounded border ${
                        activeGateway === 'manual_upi'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      {activeGateway === 'manual_upi' ? 'ACTIVE' : 'OFF'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Toggle Manual UPI deposits ON or OFF across the platform.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={activeGateway === 'manual_upi'}
                  disabled={isSwitchingGateway}
                  onClick={handleToggleManualUpiModal}
                  className={`w-12 h-6 flex items-center rounded-full p-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                    activeGateway === 'manual_upi' ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start'
                  }`}
                >
                  <div className="w-4 h-4 bg-white rounded-full shadow-md" />
                </button>
              </div>

              {/* UPI ID */}
              <div>
                <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1">
                  UPI ID *
                </label>
                <input
                  type="text"
                  value={upiSettings.upiId}
                  onChange={(e) => setUpiSettings({ ...upiSettings, upiId: e.target.value })}
                  placeholder="e.g. md5510@ptyes"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl font-mono text-white focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>

              {/* Account Name */}
              <div>
                <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Account Name *
                </label>
                <input
                  type="text"
                  value={upiSettings.accountName ?? upiSettings.upiName}
                  onChange={(e) =>
                    setUpiSettings({ ...upiSettings, upiName: e.target.value, accountName: e.target.value })
                  }
                  placeholder="e.g. MOIN BATTLE ESPORTS"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>

              {/* QR Code Upload / URL */}
              <div className="space-y-2">
                <label className="block font-bold text-slate-300 uppercase tracking-wider">
                  QR Code (Upload PNG/JPG/WEBP or HTTPS URL)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={modalQrInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                    onChange={handleModalQrUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isUploadingModalQr}
                    onClick={() => modalQrInputRef.current?.click()}
                    className="px-3 py-1.5 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 rounded-xl font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isUploadingModalQr ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    <span>{isUploadingModalQr ? 'Validating...' : 'Upload QR'}</span>
                  </button>
                  {upiSettings.qrCodeUrl && (
                    <button
                      type="button"
                      onClick={() => setUpiSettings({ ...upiSettings, qrCodeUrl: '' })}
                      className="px-2.5 py-1.5 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-xl font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Clear</span>
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={upiSettings.qrCodeUrl}
                  onChange={(e) =>
                    setUpiSettings({
                      ...upiSettings,
                      qrCodeUrl: e.target.value,
                      qrImageUrl: e.target.value,
                      upiQrUrl: e.target.value
                    })
                  }
                  placeholder="https://... (HTTPS QR download URL)"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl font-mono text-white focus:outline-none focus:border-emerald-500"
                />
                {upiSettings.qrCodeUrl && (
                  <div className="mt-2 p-2 bg-[#090c13] border border-slate-800 rounded-xl flex items-center justify-center">
                    <img
                      src={upiSettings.qrCodeUrl}
                      alt="QR Code preview"
                      className="w-28 h-28 object-contain rounded bg-white p-1"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                )}
              </div>

              {/* Payment Instructions */}
              <div>
                <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Payment Instructions
                </label>
                <textarea
                  rows={3}
                  value={upiSettings.paymentInstructions}
                  onChange={(e) => setUpiSettings({ ...upiSettings, paymentInstructions: e.target.value })}
                  placeholder="Instructions displayed to users on the deposit screen..."
                  className="w-full p-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Support Email */}
              <div>
                <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1 flex items-center gap-1">
                  <Mail className="w-3 h-3 text-slate-400" />
                  <span>Support Email</span>
                </label>
                <input
                  type="email"
                  value={upiSettings.supportEmail || ''}
                  onChange={(e) => setUpiSettings({ ...upiSettings, supportEmail: e.target.value })}
                  placeholder="moinbattlehelp@gmail.com"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              {/* Minimum & Maximum Limits */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Minimum Deposit (₹)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="e.g. 20, 50, 100"
                    value={minDepositInput}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/[^\d]/g, '').replace(/^0+/, '');
                      setMinDepositInput(clean);
                      setUpiSettings({ ...upiSettings, minDeposit: clean ? Number(clean) : 0 });
                    }}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl font-mono text-white focus:outline-none focus:border-emerald-500"
                    required
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Maximum Deposit (₹)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    placeholder="e.g. 10000"
                    value={maxDepositInput}
                    onChange={(e) => {
                      const clean = e.target.value.replace(/[^\d]/g, '').replace(/^0+/, '');
                      setMaxDepositInput(clean);
                      setUpiSettings({ ...upiSettings, maxDeposit: clean ? Number(clean) : 0 });
                    }}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl font-mono text-white focus:outline-none focus:border-emerald-500"
                    required
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsUpiSettingsOpen(false)}
                  className="px-4 py-2 text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingUpi || isUploadingModalQr}
                  className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSavingUpi ? 'Saving...' : 'Save Settings'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Screenshot Zoom Modal */}
      {selectedScreenshot && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-2xl w-full p-5 shadow-2xl relative flex flex-col">
            <div className="w-full flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-emerald-400" />
                <span className="text-xs font-bold text-white uppercase tracking-wider">Payment Proof Verification</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setZoomLevel((z) => Math.min(z + 0.25, 3))}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                  title="Zoom In"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setZoomLevel((z) => Math.max(z - 0.25, 0.5))}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setZoomLevel(1)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                  title="Reset Zoom"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                {/^https?:\/\//i.test(String(selectedScreenshot || '').trim()) && (
                  <a
                    href={String(selectedScreenshot).trim()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                    title="Open in New Tab"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                )}
                <button
                  onClick={() => setSelectedScreenshot(null)}
                  className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="overflow-auto max-h-[70vh] flex items-center justify-center p-2 rounded-xl bg-black/60 border border-slate-800/80">
              <img
                src={selectedScreenshot}
                alt="Payment screenshot proof"
                style={{ transform: `scale(${zoomLevel})`, transformOrigin: 'center center' }}
                className="max-h-[65vh] object-contain transition-transform duration-150 rounded-lg"
                referrerPolicy="no-referrer"
              />
            </div>
          </div>
        </div>
      )}

      {/* Raw Firestore Document Inspector Modal */}
      {rawDocTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-xl w-full p-5 shadow-2xl flex flex-col space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <FileCode className="w-4 h-4 text-purple-400" />
                <span className="text-xs font-bold text-white uppercase tracking-wider">
                  Raw Firestore Document: <code className="text-emerald-400 font-mono">{rawDocTarget.id}</code>
                </span>
              </div>
              <button
                onClick={() => setRawDocTarget(null)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-[#090c13] border border-slate-800 rounded-xl overflow-auto max-h-[50vh]">
              <pre className="text-[11px] text-emerald-300 font-mono whitespace-pre-wrap break-all">
                {JSON.stringify(rawDocTarget.raw || rawDocTarget, null, 2)}
              </pre>
            </div>

            <div className="flex items-center justify-end pt-2 border-t border-slate-800">
              <button
                onClick={() => setRawDocTarget(null)}
                className="px-4 py-1.5 bg-purple-600 hover:bg-purple-500 text-white font-bold text-xs rounded-xl cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
