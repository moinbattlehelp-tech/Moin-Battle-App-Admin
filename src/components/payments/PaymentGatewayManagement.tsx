import React, { useState, useEffect, useMemo } from 'react';
import {
  QrCode,
  Zap,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Loader2,
  Save,
  Copy,
  Check,
  Eye,
  EyeOff,
  Search,
  IndianRupee,
  Clock,
  XCircle,
  KeyRound,
  Link2,
  Activity,
  X,
  ExternalLink,
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Lock
} from 'lucide-react';
import {
  ActivePaymentGateway,
  DepositRequest,
  LumoupiSettings,
  PaymentOrder,
  UserProfile
} from '../../types';
import {
  fetchPaymentGatewayState,
  subscribeToPaymentGatewayState,
  switchActivePaymentGateway,
  formatUserFacingError
} from '../../services/adminService';
import {
  DEFAULT_LUMOUPI_SETTINGS,
  fetchLumoupiSettings,
  saveLumoupiSettings,
  testLumoupiConnection,
  verifyLumoupiOrderViaApi,
  subscribeToPaymentOrders
} from '../../services/lumoupiClientService';
import { ManualUpiGatewaySettings } from './ManualUpiGatewaySettings';
import { formatISTDateTime } from '../../utils/dateUtils';
import { isTestFinancialRequest } from '../../utils/leaderboardUtils';

interface PaymentGatewayManagementProps {
  deposits: DepositRequest[];
  payments: PaymentOrder[];
  users: UserProfile[];
  onRefreshData?: () => void;
  onNavigateDeposits?: () => void;
}

type LumoupiTxnFilter = 'all' | 'pending' | 'successful' | 'failed';

function sanitizePositiveIntInput(raw: string): string {
  const digitsOnly = raw.replace(/[^\d]/g, '');
  if (!digitsOnly) return '';
  return digitsOnly.replace(/^0+/, '');
}

function getOrderNormalizedStatus(order: PaymentOrder): 'pending' | 'successful' | 'failed' {
  const raw = String(order.orderStatus || order.rawStatus || order.status || 'PENDING').toUpperCase();
  if (
    order.creditedToWallet === true ||
    ['SUCCESS', 'SUCCESSFUL', 'CAPTURED', 'PAID', 'VERIFIED', 'COMPLETED', 'RECONCILED'].includes(raw)
  ) {
    return 'successful';
  }
  if (['FAILED', 'FAILURE', 'CANCELLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'REFUNDED'].includes(raw)) {
    return 'failed';
  }
  return 'pending';
}

function isLumoupiOrder(order: PaymentOrder): boolean {
  const provider = String(order.provider || '').toUpperCase();
  const method = String(order.paymentMethod || '').toUpperCase();
  const gw = String(order.gatewayName || '').toUpperCase();
  return provider.includes('LUMOUPI') || method.includes('LUMOUPI') || gw.includes('LUMOUPI');
}

export const PaymentGatewayManagement: React.FC<PaymentGatewayManagementProps> = ({
  deposits,
  payments,
  users,
  onRefreshData,
  onNavigateDeposits
}) => {
  const [activeGateway, setActiveGateway] = useState<ActivePaymentGateway>('manual_upi');
  const [gatewayUpdatedAt, setGatewayUpdatedAt] = useState<string | undefined>(undefined);
  const [gatewayUpdatedBy, setGatewayUpdatedBy] = useState<string | undefined>(undefined);
  const [isSwitchingGateway, setIsSwitchingGateway] = useState(false);
  const [pendingSwitchTarget, setPendingSwitchTarget] = useState<ActivePaymentGateway | null>(null);
  const [gatewayBanner, setGatewayBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Expanded config cards state (show both cards side-by-side in overview + allow switching/expanding full settings)
  const [expandedCard, setExpandedCard] = useState<'both' | 'manual_upi' | 'lumoupi'>('both');

  // Lumoupi configuration state
  const [lumoupiConfig, setLumoupiConfig] = useState<LumoupiSettings>(DEFAULT_LUMOUPI_SETTINGS);
  const [merchantIdInput, setMerchantIdInput] = useState('');
  const [publicKeyInput, setPublicKeyInput] = useState('');
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [showSecretInput, setShowSecretInput] = useState(false);
  const [redirectUrlInput, setRedirectUrlInput] = useState('');
  const [lumoupiMinInput, setLumoupiMinInput] = useState('50');
  const [lumoupiMaxInput, setLumoupiMaxInput] = useState('50000');
  const [isLoadingLumoupi, setIsLoadingLumoupi] = useState(true);
  const [isSavingLumoupi, setIsSavingLumoupi] = useState(false);
  const [isTestingLumoupi, setIsTestingLumoupi] = useState(false);
  const [lumoupiFeedback, setLumoupiFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Live Lumoupi transactions state
  const [livePaymentOrders, setLivePaymentOrders] = useState<PaymentOrder[]>(payments || []);
  const [txnFilter, setTxnFilter] = useState<LumoupiTxnFilter>('all');
  const [txnSearch, setTxnSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<PaymentOrder | null>(null);
  const [verifyUtrInput, setVerifyUtrInput] = useState('');
  const [isVerifyingOrder, setIsVerifyingOrder] = useState(false);
  const [verifyOrderResult, setVerifyOrderResult] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  const userByIdMap = useMemo(() => {
    const map = new Map<string, UserProfile>();
    users.forEach((u) => {
      const key = String(u.uid || u.id || '').trim();
      if (key) map.set(key, u);
    });
    return map;
  }, [users]);

  const webhookUrl = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}/api/webhooks/lumoupi`;
    }
    return '/api/webhooks/lumoupi';
  }, []);

  const loadLumoupiConfig = async () => {
    setIsLoadingLumoupi(true);
    try {
      const cfg = await fetchLumoupiSettings();
      setLumoupiConfig(cfg);
      setMerchantIdInput(cfg.merchantId || '');
      setPublicKeyInput(cfg.publicKey || '');
      setSecretKeyInput('');
      setRedirectUrlInput(cfg.redirectUrl || '');
      setLumoupiMinInput(String(cfg.minDeposit || 50));
      setLumoupiMaxInput(String(cfg.maxDeposit || 50000));
    } catch (err) {
      setLumoupiFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'Failed to load Lumoupi configuration.'
      });
    } finally {
      setIsLoadingLumoupi(false);
    }
  };

  useEffect(() => {
    setLivePaymentOrders(payments || []);
  }, [payments]);

  useEffect(() => {
    loadLumoupiConfig();
    fetchPaymentGatewayState()
      .then((state) => {
        setActiveGateway(state.activePaymentGateway);
        setGatewayUpdatedAt(state.updatedAt);
        setGatewayUpdatedBy(state.updatedBy);
      })
      .catch(() => {});

    const unsubGateway = subscribeToPaymentGatewayState((state) => {
      setActiveGateway(state.activePaymentGateway);
      setGatewayUpdatedAt(state.updatedAt);
      setGatewayUpdatedBy(state.updatedBy);
      setLumoupiConfig((prev) => ({
        ...prev,
        enabled: state.activePaymentGateway === 'lumoupi',
        lumoupiEnabled: state.activePaymentGateway === 'lumoupi',
        activePaymentGateway: state.activePaymentGateway
      }));
    });

    const unsubOrders = subscribeToPaymentOrders(
      (orders) => {
        setLivePaymentOrders(orders);
        setSelectedOrder((prev) => {
          if (!prev) return null;
          return orders.find((o) => o.orderId === prev.orderId || o.id === prev.id) || prev;
        });
      },
      () => {
        // Non-fatal; fallback to prop payments
      }
    );

    return () => {
      unsubGateway();
      unsubOrders();
    };
  }, []);

  // Combined Dashboard Statistics (Manual UPI deposits + Lumoupi UPI orders)
  const dashboardStats = useMemo(() => {
    const realManualDeposits = deposits.filter((d) => !isTestFinancialRequest(d, userByIdMap));
    const lumoupiOrders = livePaymentOrders.filter((o) => isLumoupiOrder(o));

    let manualSuccessCount = 0;
    let manualSuccessAmount = 0;
    let manualPendingCount = 0;
    let manualFailedCount = 0;

    for (const d of realManualDeposits) {
      const amt = Number(d.amount || 0) || 0;
      if (d.status === 'approved') {
        manualSuccessCount += 1;
        manualSuccessAmount += amt;
      } else if (d.status === 'pending') {
        manualPendingCount += 1;
      } else if (d.status === 'rejected') {
        manualFailedCount += 1;
      }
    }

    let lumoupiSuccessCount = 0;
    let lumoupiSuccessAmount = 0;
    let lumoupiPendingCount = 0;
    let lumoupiFailedCount = 0;

    for (const o of lumoupiOrders) {
      const amt = Number(o.amount || 0) || 0;
      const st = getOrderNormalizedStatus(o);
      if (st === 'successful') {
        lumoupiSuccessCount += 1;
        lumoupiSuccessAmount += amt;
      } else if (st === 'pending') {
        lumoupiPendingCount += 1;
      } else {
        lumoupiFailedCount += 1;
      }
    }

    return {
      totalDeposits: realManualDeposits.length + lumoupiOrders.length,
      successfulDeposits: manualSuccessCount + lumoupiSuccessCount,
      pendingDeposits: manualPendingCount + lumoupiPendingCount,
      failedDeposits: manualFailedCount + lumoupiFailedCount,
      manualUpiCount: realManualDeposits.length,
      manualUpiCollection: manualSuccessAmount,
      lumoupiCount: lumoupiOrders.length,
      lumoupiCollection: lumoupiSuccessAmount,
      totalCollection: manualSuccessAmount + lumoupiSuccessAmount
    };
  }, [deposits, livePaymentOrders, userByIdMap]);

  // Filtered Lumoupi Transactions for table
  const filteredLumoupiOrders = useMemo(() => {
    const query = txnSearch.trim().toLowerCase();
    return livePaymentOrders
      .filter((o) => isLumoupiOrder(o))
      .filter((o) => {
        const st = getOrderNormalizedStatus(o);
        if (txnFilter !== 'all' && st !== txnFilter) return false;
        if (!query) return true;
        const user = userByIdMap.get(o.userId);
        const displayName = (
          o.userName ||
          o.freeFireName ||
          user?.fullName ||
          user?.freeFireName ||
          o.userEmail ||
          ''
        ).toLowerCase();
        return (
          String(o.orderId || '').toLowerCase().includes(query) ||
          String(o.userId || '').toLowerCase().includes(query) ||
          String(o.internalTxnId || '').toLowerCase().includes(query) ||
          String(o.utrNumber || o.providerReferenceId || '').toLowerCase().includes(query) ||
          displayName.includes(query)
        );
      });
  }, [livePaymentOrders, txnFilter, txnSearch, userByIdMap]);

  const requestGatewaySwitch = (target: ActivePaymentGateway) => {
    if (isSwitchingGateway) return;
    if (target === activeGateway) return;
    setGatewayBanner(null);
    setPendingSwitchTarget(target);
  };

  const confirmGatewaySwitch = async () => {
    if (!pendingSwitchTarget || isSwitchingGateway) return;
    const target = pendingSwitchTarget;
    setPendingSwitchTarget(null);
    setIsSwitchingGateway(true);
    setGatewayBanner(null);

    try {
      const result = await switchActivePaymentGateway(target);
      setActiveGateway(result.activePaymentGateway);
      setGatewayUpdatedAt(result.updatedAt);
      setGatewayUpdatedBy(result.updatedBy);
      const label =
        result.activePaymentGateway === 'lumoupi'
          ? 'Lumoupi UPI'
          : result.activePaymentGateway === 'manual_upi'
          ? 'Manual UPI'
          : 'Disabled (Paused)';
      setGatewayBanner({
        type: 'success',
        text: `Active Payment Gateway switched to ${label}. Synchronized in real time with the User App; existing pending transactions retain their original gateway.`
      });
      setTimeout(() => setGatewayBanner(null), 6000);
      if (onRefreshData) onRefreshData();
    } catch (err) {
      setGatewayBanner({
        type: 'error',
        text: formatUserFacingError(err) || 'Failed to switch active payment gateway.'
      });
    } finally {
      setIsSwitchingGateway(false);
    }
  };

  const handleSaveLumoupiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingLumoupi || isTestingLumoupi) return;
    setLumoupiFeedback(null);

    const trimmedPublic = publicKeyInput.trim();
    const trimmedSecret = secretKeyInput.trim();
    const minVal = Number(lumoupiMinInput);
    const maxVal = Number(lumoupiMaxInput);

    if (!trimmedPublic) {
      setLumoupiFeedback({ type: 'error', text: 'Lumoupi Public Key / API Key is required.' });
      return;
    }
    if (!trimmedSecret && !lumoupiConfig.hasSecretKey) {
      setLumoupiFeedback({ type: 'error', text: 'Lumoupi Secret Key is required.' });
      return;
    }
    if (!Number.isInteger(minVal) || minVal < 1) {
      setLumoupiFeedback({ type: 'error', text: 'Minimum Deposit must be a positive whole number.' });
      return;
    }
    if (!Number.isInteger(maxVal) || maxVal < minVal) {
      setLumoupiFeedback({
        type: 'error',
        text: 'Maximum Deposit must be greater than or equal to Minimum Deposit.'
      });
      return;
    }

    setIsSavingLumoupi(true);
    try {
      const saved = await saveLumoupiSettings({
        merchantId: merchantIdInput.trim(),
        publicKey: trimmedPublic,
        ...(trimmedSecret ? { secretKey: trimmedSecret } : {}),
        redirectUrl: redirectUrlInput.trim(),
        minDeposit: minVal,
        maxDeposit: maxVal
      });
      setLumoupiConfig(saved);
      setSecretKeyInput('');
      setLumoupiFeedback({
        type: 'success',
        text: 'Lumoupi UPI configuration saved securely. Secret Key is stored on the backend only and never exposed to the User App.'
      });
      setTimeout(() => setLumoupiFeedback(null), 6000);
      if (onRefreshData) onRefreshData();
    } catch (err) {
      setLumoupiFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'Failed to save Lumoupi UPI configuration.'
      });
    } finally {
      setIsSavingLumoupi(false);
    }
  };

  const handleTestLumoupiConnection = async () => {
    if (isTestingLumoupi || isSavingLumoupi) return;
    setLumoupiFeedback(null);
    setIsTestingLumoupi(true);
    try {
      const res = await testLumoupiConnection({
        publicKey: publicKeyInput.trim() || undefined,
        secretKey: secretKeyInput.trim() || undefined
      });
      setLumoupiConfig((prev) => ({
        ...prev,
        connectionStatus: res.connectionStatus,
        connectionMessage: res.message,
        lastTestedAt: res.lastTestedAt
      }));
      setLumoupiFeedback({
        type: res.connected ? 'success' : 'error',
        text: res.message
      });
    } catch (err) {
      setLumoupiFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'Lumoupi API connection test failed.'
      });
    } finally {
      setIsTestingLumoupi(false);
    }
  };

  const handleVerifyOrder = async () => {
    if (!selectedOrder || isVerifyingOrder) return;
    setIsVerifyingOrder(true);
    setVerifyOrderResult(null);
    try {
      const res = await verifyLumoupiOrderViaApi({
        orderId: selectedOrder.orderId,
        utr: verifyUtrInput.trim() || undefined
      });
      setVerifyOrderResult({
        type: res.paymentStatus === 'SUCCESS' ? 'success' : res.paymentStatus === 'FAILED' ? 'error' : 'info',
        text: res.message
      });
      if (onRefreshData) onRefreshData();
    } catch (err) {
      setVerifyOrderResult({
        type: 'error',
        text: formatUserFacingError(err) || 'Failed to verify payment with Lumoupi API.'
      });
    } finally {
      setIsVerifyingOrder(false);
    }
  };

  const handleCopyWebhook = () => {
    navigator.clipboard.writeText(webhookUrl);
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2000);
  };

  const isManualActive = activeGateway === 'manual_upi';
  const isLumoupiActive = activeGateway === 'lumoupi';
  const lumoupiReady = Boolean(lumoupiConfig.publicKey && lumoupiConfig.hasSecretKey);

  return (
    <div className="space-y-6">
      {/* 1. DASHBOARD STATISTICS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-slate-800">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Deposits</div>
          <div className="text-xl font-black text-white mt-1 tabular-nums">{dashboardStats.totalDeposits}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">All Gateways</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-emerald-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Successful</div>
          <div className="text-xl font-black text-emerald-300 mt-1 tabular-nums">
            {dashboardStats.successfulDeposits}
          </div>
          <div className="text-[10px] text-emerald-500/80 mt-0.5">Verified &amp; Credited</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-amber-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">Pending</div>
          <div className="text-xl font-black text-amber-300 mt-1 tabular-nums">
            {dashboardStats.pendingDeposits}
          </div>
          <div className="text-[10px] text-amber-500/80 mt-0.5">Awaiting Confirmation</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-red-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-red-400">Failed</div>
          <div className="text-xl font-black text-red-300 mt-1 tabular-nums">
            {dashboardStats.failedDeposits}
          </div>
          <div className="text-[10px] text-red-500/80 mt-0.5">Rejected / Failed</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-slate-800">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-300">Manual UPI</div>
          <div className="text-xl font-black text-white mt-1 tabular-nums">
            {dashboardStats.manualUpiCount}
          </div>
          <div className="text-[10px] font-mono text-emerald-400 mt-0.5">
            ₹{dashboardStats.manualUpiCollection.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-indigo-500/30">
          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-400">Lumoupi UPI</div>
          <div className="text-xl font-black text-indigo-300 mt-1 tabular-nums">
            {dashboardStats.lumoupiCount}
          </div>
          <div className="text-[10px] font-mono text-indigo-300/90 mt-0.5">
            ₹{dashboardStats.lumoupiCollection.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-gradient-to-br from-emerald-950/60 to-[#0f131c] border border-emerald-500/40 col-span-2 sm:col-span-2 lg:col-span-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">Total Collection</div>
          <div className="text-lg font-black text-white mt-1 font-mono tabular-nums truncate">
            ₹{dashboardStats.totalCollection.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] text-emerald-400 mt-0.5">Combined Verified</div>
        </div>
      </div>

      {/* 2. ACTIVE PAYMENT GATEWAY SELECTOR */}
      <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 shrink-0">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
                <span>Active Payment Gateway</span>
                <span
                  className={`px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider rounded border ${
                    isLumoupiActive
                      ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40'
                      : isManualActive
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                  }`}
                >
                  {isLumoupiActive
                    ? 'LUMOUPI UPI ACTIVE'
                    : isManualActive
                    ? 'MANUAL UPI ACTIVE'
                    : 'ALL GATEWAYS PAUSED'}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Only one payment gateway is active at a time. Switching syncs in real time with the User App while
                existing pending transactions retain their original gateway.
              </p>
            </div>
          </div>
          {gatewayUpdatedAt && (
            <div className="text-[10px] text-slate-500 font-mono shrink-0">
              Synced: {formatISTDateTime(gatewayUpdatedAt)}
              {gatewayUpdatedBy ? ` · ${gatewayUpdatedBy}` : ''}
            </div>
          )}
        </div>

        {gatewayBanner && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              gatewayBanner.type === 'success'
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                : 'bg-red-950/40 border-red-500/40 text-red-300'
            }`}
          >
            {gatewayBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{gatewayBanner.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Option A: Manual UPI */}
          <button
            type="button"
            disabled={isSwitchingGateway}
            onClick={() => requestGatewaySwitch('manual_upi')}
            className={`text-left p-4 rounded-2xl border transition-all cursor-pointer disabled:opacity-60 ${
              isManualActive
                ? 'bg-emerald-950/25 border-emerald-500/60 shadow-[0_0_20px_rgba(16,185,129,0.12)]'
                : 'bg-[#090c13] border-slate-800 hover:border-slate-600'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`p-2.5 rounded-xl border ${
                    isManualActive
                      ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400'
                      : 'bg-slate-800/80 border-slate-700 text-slate-400'
                  }`}
                >
                  <QrCode className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-white flex items-center gap-2">
                    <span>A. Manual UPI</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                      Existing
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    User App displays QR Code / UPI ID with UTR &amp; screenshot submission
                  </div>
                </div>
              </div>
              <div
                className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                  isManualActive ? 'border-emerald-400 bg-emerald-500/20' : 'border-slate-600'
                }`}
              >
                {isManualActive && <div className="w-2.5 h-2.5 rounded-full bg-emerald-400" />}
              </div>
            </div>
          </button>

          {/* Option B: Lumoupi UPI */}
          <button
            type="button"
            disabled={isSwitchingGateway}
            onClick={() => requestGatewaySwitch('lumoupi')}
            className={`text-left p-4 rounded-2xl border transition-all cursor-pointer disabled:opacity-60 ${
              isLumoupiActive
                ? 'bg-indigo-950/30 border-indigo-500/60 shadow-[0_0_20px_rgba(99,102,241,0.15)]'
                : 'bg-[#090c13] border-slate-800 hover:border-slate-600'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`p-2.5 rounded-xl border ${
                    isLumoupiActive
                      ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-400'
                      : 'bg-slate-800/80 border-slate-700 text-slate-400'
                  }`}
                >
                  <Zap className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-bold text-white flex items-center gap-2">
                    <span>B. Lumoupi UPI</span>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                      Automated UPI
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    User App initiates automated Lumoupi UPI checkout with API &amp; HMAC webhook verification
                  </div>
                </div>
              </div>
              <div
                className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                  isLumoupiActive ? 'border-indigo-400 bg-indigo-500/20' : 'border-slate-600'
                }`}
              >
                {isLumoupiActive && <div className="w-2.5 h-2.5 rounded-full bg-indigo-400" />}
              </div>
            </div>
          </button>
        </div>
      </div>

      {/* 3. GATEWAY CONFIGURATION CARDS (A: Manual UPI & B: Lumoupi UPI) */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Payment Gateway Configuration
        </h3>
        <div className="flex items-center gap-1.5 bg-[#0f131c] border border-slate-800 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setExpandedCard('both')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
              expandedCard === 'both'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Both Gateways
          </button>
          <button
            type="button"
            onClick={() => setExpandedCard('lumoupi')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
              expandedCard === 'lumoupi'
                ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Lumoupi UPI
          </button>
          <button
            type="button"
            onClick={() => setExpandedCard('manual_upi')}
            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
              expandedCard === 'manual_upi'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Manual UPI
          </button>
        </div>
      </div>

      <div className="space-y-6">
        {/* CARD B: LUMOUPI UPI GATEWAY CONFIGURATION */}
        {(expandedCard === 'both' || expandedCard === 'lumoupi') && (
          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f131c] border border-indigo-500/30 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="flex items-start gap-3">
                <div
                  className={`p-2.5 rounded-xl border shrink-0 ${
                    isLumoupiActive
                      ? 'bg-indigo-500/20 border-indigo-500/40 text-indigo-400'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  <Zap className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>Lumoupi UPI Gateway</span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider rounded border ${
                        isLumoupiActive
                          ? 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isLumoupiActive ? 'bg-indigo-400 animate-pulse' : 'bg-slate-500'
                        }`}
                      />
                      {isLumoupiActive ? 'ACTIVE' : 'DISABLED'}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${
                        lumoupiConfig.connectionStatus === 'connected'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : lumoupiConfig.connectionStatus === 'error'
                          ? 'bg-red-500/15 text-red-300 border-red-500/30'
                          : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                      }`}
                    >
                      <Activity className="w-3 h-3" />
                      {lumoupiConfig.connectionStatus === 'connected'
                        ? 'API Connected'
                        : lumoupiConfig.connectionStatus === 'error'
                        ? 'Connection Error'
                        : 'Not Tested'}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Official API Base:{' '}
                    <span className="font-mono text-indigo-300">https://lumoupi.online/api/v1</span> · Credentials stored
                    securely on backend (<span className="font-mono text-slate-300">paymentSettingsSecrets/lumoupi</span>)
                  </p>
                </div>
              </div>

              {/* Enable / Disable Lumoupi Switch */}
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-bold text-slate-300">
                  {isLumoupiActive ? 'Enabled' : 'Disabled'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isLumoupiActive}
                  disabled={isSwitchingGateway || isSavingLumoupi}
                  onClick={() => requestGatewaySwitch(isLumoupiActive ? 'none' : 'lumoupi')}
                  className={`w-14 h-7 flex items-center rounded-full p-1 transition-colors cursor-pointer disabled:opacity-50 ${
                    isLumoupiActive ? 'bg-indigo-500 justify-end' : 'bg-slate-700 justify-start'
                  }`}
                >
                  <div className="w-5 h-5 bg-white rounded-full shadow-md" />
                </button>
              </div>
            </div>

            {lumoupiFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                  lumoupiFeedback.type === 'success'
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                    : 'bg-red-950/40 border-red-500/40 text-red-300'
                }`}
              >
                {lumoupiFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{lumoupiFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handleSaveLumoupiConfig} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Merchant ID (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. MOIN_MERCHANT_01"
                    value={merchantIdInput}
                    onChange={(e) => setMerchantIdInput(e.target.value)}
                    disabled={isLoadingLumoupi}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Public Key / API Key *
                  </label>
                  <input
                    type="text"
                    placeholder="pk_live_xxxxxxxxxxxxxxxx"
                    value={publicKeyInput}
                    onChange={(e) => setPublicKeyInput(e.target.value)}
                    disabled={isLoadingLumoupi}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-indigo-300 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
                    <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Secret Key (Backend-Only) *</span>
                    </label>
                    {lumoupiConfig.hasSecretKey && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                        <Lock className="w-3 h-3" />
                        <span>Configured: {lumoupiConfig.secretKeyMasked || 'sk_••••••••'}</span>
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showSecretInput ? 'text' : 'password'}
                      placeholder={
                        lumoupiConfig.hasSecretKey
                          ? 'Leave blank to keep existing backend Secret Key, or enter new sk_live_...'
                          : 'sk_live_xxxxxxxxxxxxxxxx'
                      }
                      value={secretKeyInput}
                      onChange={(e) => setSecretKeyInput(e.target.value)}
                      disabled={isLoadingLumoupi}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSecretInput((v) => !v)}
                      title={showSecretInput ? 'Hide secret' : 'Show secret'}
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showSecretInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Stored only in admin-protected backend storage for <span className="font-mono">POST /api/v1/pay</span>{' '}
                    and <span className="font-mono">X-Lumoupi-Signature</span> HMAC-SHA256 webhook verification.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Minimum Deposit Amount (₹) *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="e.g. 50"
                    value={lumoupiMinInput}
                    onChange={(e) => setLumoupiMinInput(sanitizePositiveIntInput(e.target.value))}
                    disabled={isLoadingLumoupi}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Maximum Deposit Amount (₹) *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="e.g. 50000"
                    value={lumoupiMaxInput}
                    onChange={(e) => setLumoupiMaxInput(sanitizePositiveIntInput(e.target.value))}
                    disabled={isLoadingLumoupi}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Redirect URL (Optional, HTTPS)
                  </label>
                  <input
                    type="url"
                    placeholder="https://moinbattle.web.app/deposit-success"
                    value={redirectUrlInput}
                    onChange={(e) => setRedirectUrlInput(e.target.value)}
                    disabled={isLoadingLumoupi}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-slate-200 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-slate-400" />
                    <span>Webhook Callback URL (Configure in Lumoupi Dashboard)</span>
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      readOnly
                      value={webhookUrl}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-800 rounded-xl text-xs font-mono text-emerald-400"
                    />
                    <button
                      type="button"
                      onClick={handleCopyWebhook}
                      title="Copy Webhook URL"
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-emerald-400 cursor-pointer"
                    >
                      {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 font-mono">
                    Cloud Function (asia-south1): https://asia-south1-moinbattle.cloudfunctions.net/lumoupiWebhook
                  </p>
                </div>
              </div>

              {lumoupiConfig.connectionMessage && (
                <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 text-[11px] text-slate-300 flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-mono">{lumoupiConfig.connectionMessage}</span>
                  {lumoupiConfig.lastTestedAt && (
                    <span className="text-[10px] text-slate-500 font-mono">
                      Tested: {formatISTDateTime(lumoupiConfig.lastTestedAt)}
                    </span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleTestLumoupiConnection}
                  disabled={isTestingLumoupi || isSavingLumoupi || isLoadingLumoupi}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isTestingLumoupi ? (
                    <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
                  ) : (
                    <Activity className="w-4 h-4 text-indigo-400" />
                  )}
                  <span>{isTestingLumoupi ? 'Testing Lumoupi API...' : 'Test API Connection'}</span>
                </button>

                <button
                  type="submit"
                  disabled={isSavingLumoupi || isTestingLumoupi || isLoadingLumoupi}
                  className="px-5 py-2.5 bg-indigo-500 hover:bg-indigo-400 text-white rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
                >
                  {isSavingLumoupi ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{isSavingLumoupi ? 'Saving Configuration...' : 'Save Configuration'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* CARD A: MANUAL UPI GATEWAY (EXISTING - FULLY PRESERVED) */}
        {(expandedCard === 'both' || expandedCard === 'manual_upi') && (
          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-emerald-400" />
                  <span>Manual UPI Configuration (Existing Gateway)</span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  All existing Manual UPI ID, QR code management, deposit limits, and instructions remain preserved.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  setExpandedCard((prev) => (prev === 'manual_upi' ? 'both' : 'manual_upi'))
                }
                className="text-[11px] text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                {expandedCard === 'manual_upi' ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    <span>Show All</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    <span>Focus</span>
                  </>
                )}
              </button>
            </div>
            <ManualUpiGatewaySettings
              onRefreshData={onRefreshData}
              onNavigateDeposits={onNavigateDeposits}
            />
          </div>
        )}
      </div>

      {/* 4. LUMOUPI TRANSACTION MANAGEMENT TABLE */}
      <div className="p-5 sm:p-6 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <IndianRupee className="w-4 h-4 text-indigo-400" />
              <span>Lumoupi Transaction Management</span>
              <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-[10px] font-mono font-bold">
                {filteredLumoupiOrders.length} Records
              </span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Real-time Lumoupi UPI payment orders. Unverified orders can only be credited via official Lumoupi API or
              HMAC-verified webhook confirmation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Search by User ID and Order ID */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search User ID or Order ID..."
                value={txnSearch}
                onChange={(e) => setTxnSearch(e.target.value)}
                className="pl-8 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 w-56 sm:w-64"
              />
            </div>

            {onRefreshData && (
              <button
                type="button"
                onClick={onRefreshData}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-indigo-400" />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </div>

        {/* Status Filters: All, Pending, Successful, Failed */}
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'pending', label: 'Pending' },
              { id: 'successful', label: 'Successful' },
              { id: 'failed', label: 'Failed' }
            ] as { id: LumoupiTxnFilter; label: string }[]
          ).map((f) => {
            const active = txnFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setTxnFilter(f.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/50'
                    : 'bg-[#090c13] text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* Transactions Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left border-collapse min-w-[900px]">
            <thead>
              <tr className="bg-[#090c13] border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <th className="py-3 px-4">Transaction ID</th>
                <th className="py-3 px-4">User Name</th>
                <th className="py-3 px-4">User ID</th>
                <th className="py-3 px-4">Order ID</th>
                <th className="py-3 px-4">Amount</th>
                <th className="py-3 px-4">Gateway Name</th>
                <th className="py-3 px-4">Payment Status</th>
                <th className="py-3 px-4">Date and Time</th>
                <th className="py-3 px-4 text-right">View Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs">
              {filteredLumoupiOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    No Lumoupi UPI transactions match your current filter or search.
                  </td>
                </tr>
              ) : (
                filteredLumoupiOrders.map((order) => {
                  const user = userByIdMap.get(order.userId);
                  const displayName =
                    order.userName ||
                    order.freeFireName ||
                    user?.fullName ||
                    user?.freeFireName ||
                    order.userEmail ||
                    'Unknown Player';
                  const st = getOrderNormalizedStatus(order);

                  return (
                    <tr key={order.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-200">
                        {order.internalTxnId || order.id}
                      </td>
                      <td className="py-3 px-4 font-semibold text-white">{displayName}</td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-400">{order.userId || '—'}</td>
                      <td className="py-3 px-4 font-mono text-[11px] font-bold text-indigo-300">{order.orderId}</td>
                      <td className="py-3 px-4 font-mono font-bold text-emerald-400">
                        ₹{Number(order.amount || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[10px] font-bold">
                          <Zap className="w-3 h-3" />
                          <span>{order.gatewayName || 'Lumoupi UPI'}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {st === 'successful' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold uppercase">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Successful</span>
                          </span>
                        ) : st === 'failed' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-red-300 text-[10px] font-bold uppercase">
                            <XCircle className="w-3 h-3" />
                            <span>Failed</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-bold uppercase">
                            <Clock className="w-3 h-3" />
                            <span>Pending</span>
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[11px] text-slate-400 font-mono whitespace-nowrap">
                        {order.createdAt ? formatISTDateTime(order.createdAt) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedOrder(order);
                            setVerifyUtrInput(order.utrNumber || '');
                            setVerifyOrderResult(null);
                          }}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-indigo-500/20 border border-slate-700 hover:border-indigo-500/40 text-slate-200 hover:text-indigo-200 rounded-lg text-[11px] font-bold cursor-pointer"
                        >
                          View Details
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CONFIRMATION MODAL FOR ACTIVE GATEWAY SWITCHING */}
      {pendingSwitchTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-700 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
                  <ArrowRightLeft className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-bold text-white">Confirm Payment Gateway Switch</h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingSwitchTarget(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
              <p>
                Switch the active deposit gateway to{' '}
                <span className="font-bold text-white">
                  {pendingSwitchTarget === 'lumoupi'
                    ? 'Lumoupi UPI'
                    : pendingSwitchTarget === 'manual_upi'
                    ? 'Manual UPI'
                    : 'Paused (Both Disabled)'}
                </span>
                ?
              </p>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 space-y-1.5 text-[11px] text-slate-400">
                <div>• Only one payment gateway remains active at a time.</div>
                <div>• The User App updates immediately in real time via Firestore.</div>
                <div>• All existing pending deposits and orders keep their original gateway.</div>
              </div>
              {pendingSwitchTarget === 'lumoupi' && !lumoupiReady && (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-300 text-[11px] font-semibold flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Warning: Lumoupi Public Key or Secret Key is not saved yet. Save your credentials and test the
                    connection before sending live traffic to Lumoupi UPI.
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingSwitchTarget(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmGatewaySwitch}
                className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold rounded-xl cursor-pointer"
              >
                Confirm Switch
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LUMOUPI TRANSACTION DETAILS & OFFICIAL API VERIFICATION MODAL */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-700 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Zap className="w-4 h-4 text-indigo-400" />
                  <span>Lumoupi Transaction Details</span>
                </h3>
                <div className="text-[11px] font-mono text-indigo-300 mt-0.5">{selectedOrder.orderId}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedOrder(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Transaction ID</div>
                <div className="font-mono text-slate-200 mt-1 break-all">
                  {selectedOrder.internalTxnId || selectedOrder.id}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Amount</div>
                <div className="font-mono text-base font-black text-emerald-400 mt-1">
                  ₹{Number(selectedOrder.amount || 0).toLocaleString('en-IN')}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">User Name</div>
                <div className="text-white font-semibold mt-1">
                  {selectedOrder.userName ||
                    selectedOrder.freeFireName ||
                    userByIdMap.get(selectedOrder.userId)?.fullName ||
                    '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">User ID</div>
                <div className="font-mono text-slate-300 mt-1 break-all">{selectedOrder.userId || '—'}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Gateway</div>
                <div className="text-indigo-300 font-bold mt-1">
                  {selectedOrder.gatewayName || 'Lumoupi UPI'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Status / Wallet Credit</div>
                <div className="text-slate-200 font-bold mt-1">
                  {getOrderNormalizedStatus(selectedOrder).toUpperCase()} ·{' '}
                  {selectedOrder.creditedToWallet ? 'Credited' : 'Not Credited'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">UTR / Reference</div>
                <div className="font-mono text-slate-200 mt-1">
                  {selectedOrder.utrNumber || selectedOrder.providerReferenceId || '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Webhook / Signature</div>
                <div className="font-mono text-slate-300 mt-1">
                  Sig: {selectedOrder.signatureVerified ? 'Verified' : 'No'} · Hook:{' '}
                  {selectedOrder.webhookProcessed ? 'Yes' : 'No'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 col-span-2">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Timestamps &amp; Source</div>
                <div className="font-mono text-[11px] text-slate-300 mt-1 space-y-0.5">
                  <div>Created: {selectedOrder.createdAt ? formatISTDateTime(selectedOrder.createdAt) : '—'}</div>
                  {selectedOrder.verifiedAt && (
                    <div>Verified: {formatISTDateTime(selectedOrder.verifiedAt)}</div>
                  )}
                  {selectedOrder.verificationSource && (
                    <div>Source: {selectedOrder.verificationSource}</div>
                  )}
                </div>
              </div>
            </div>

            {selectedOrder.paymentUrl && getOrderNormalizedStatus(selectedOrder) === 'pending' && (
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 flex items-center justify-between gap-2 text-xs">
                <span className="font-mono text-slate-400 truncate">{selectedOrder.paymentUrl}</span>
                <a
                  href={selectedOrder.paymentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-400 hover:text-indigo-300 flex items-center gap-1 shrink-0 font-bold"
                >
                  <span>Checkout</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {/* Secure Verification Box — NEVER allows manual unverified approval */}
            <div className="p-4 rounded-xl bg-indigo-950/20 border border-indigo-500/30 space-y-3">
              <div className="flex items-start gap-2 text-[11px] text-indigo-200">
                <ShieldCheck className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                <span>
                  <strong>Payment Security Enforced:</strong> Admins cannot manually mark unverified Lumoupi orders as
                  successful. Click below to verify status directly against the official Lumoupi API (
                  <span className="font-mono">GET /api/v1/status</span>).
                </span>
              </div>

              {!selectedOrder.creditedToWallet && (
                <div className="space-y-2">
                  <input
                    type="text"
                    placeholder="Optional 12-digit UTR for /api/v1/verify"
                    value={verifyUtrInput}
                    onChange={(e) => setVerifyUtrInput(e.target.value)}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-indigo-500"
                  />
                  <button
                    type="button"
                    disabled={isVerifyingOrder}
                    onClick={handleVerifyOrder}
                    className="w-full py-2.5 bg-indigo-500 hover:bg-indigo-400 text-white rounded-xl text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                  >
                    {isVerifyingOrder ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-4 h-4" />
                    )}
                    <span>
                      {isVerifyingOrder
                        ? 'Verifying with Lumoupi API...'
                        : 'Verify Payment via Official Lumoupi API'}
                    </span>
                  </button>
                </div>
              )}

              {verifyOrderResult && (
                <div
                  className={`p-3 rounded-xl border text-xs font-semibold ${
                    verifyOrderResult.type === 'success'
                      ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-300'
                      : verifyOrderResult.type === 'error'
                      ? 'bg-red-950/50 border-red-500/40 text-red-300'
                      : 'bg-amber-950/50 border-amber-500/40 text-amber-300'
                  }`}
                >
                  {verifyOrderResult.text}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
