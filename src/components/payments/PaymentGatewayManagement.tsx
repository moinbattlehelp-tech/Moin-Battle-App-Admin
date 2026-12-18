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
  Lock,
  CreditCard,
  Landmark,
  Wallet
} from 'lucide-react';
import {
  ActivePaymentGateway,
  CashfreeSettings,
  DepositRequest,
  LumoupiSettings,
  PaymentGatewayConnectionStatus,
  PaymentGatewayEnvironment,
  PaymentOrder,
  PayuSettings,
  RazorpaySettings,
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
import {
  DEFAULT_PAYU_SETTINGS,
  DEFAULT_RAZORPAY_SETTINGS,
  DEFAULT_CASHFREE_SETTINGS,
  fetchPayuSettings,
  savePayuSettings,
  testPayuConnection,
  fetchRazorpaySettings,
  saveRazorpaySettings,
  testRazorpayConnection,
  fetchCashfreeSettings,
  saveCashfreeSettings,
  testCashfreeConnection,
  verifyGatewayOrderViaApi
} from '../../services/paymentGatewaysClientService';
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

type TxnStatusFilter = 'all' | 'pending' | 'successful' | 'failed';
type GatewayCardFocus = 'all' | 'manual_upi' | 'lumoupi' | 'payu' | 'razorpay' | 'cashfree';
type UnifiedGatewayKey = 'manual_upi' | 'lumoupi' | 'payu' | 'razorpay' | 'cashfree';

interface UnifiedGatewayTransactionRow {
  rowKey: string;
  source: 'paymentOrder' | 'manualDeposit';
  gatewayKey: UnifiedGatewayKey;
  gatewayLabel: string;
  transactionId: string;
  orderId: string;
  userId: string;
  userName: string;
  userEmail?: string;
  amount: number;
  normalizedStatus: 'pending' | 'successful' | 'failed';
  rawStatus: string;
  createdAt: string;
  utrNumber?: string;
  providerReferenceId?: string;
  screenshotUrl?: string;
  creditedToWallet: boolean;
  signatureVerified: boolean;
  webhookProcessed: boolean;
  verificationSource?: string;
  verifiedAt?: string;
  paymentUrl?: string;
  failureReason?: string;
  paymentOrder?: PaymentOrder;
  depositRequest?: DepositRequest;
}

const GATEWAY_META: Record<
  UnifiedGatewayKey,
  {
    label: string;
    shortLabel: string;
    badgeBg: string;
    badgeText: string;
    badgeBorder: string;
    activeCardBg: string;
    activeBorder: string;
    dotColor: string;
    subtitle: string;
    providerCode: 'MANUAL_UPI' | 'LUMOUPI' | 'PAYU' | 'RAZORPAY' | 'CASHFREE';
  }
> = {
  manual_upi: {
    label: 'Manual UPI',
    shortLabel: 'Manual UPI',
    badgeBg: 'bg-emerald-500/15',
    badgeText: 'text-emerald-300',
    badgeBorder: 'border-emerald-500/35',
    activeCardBg: 'bg-emerald-950/25',
    activeBorder: 'border-emerald-500/60 shadow-[0_0_20px_rgba(16,185,129,0.12)]',
    dotColor: 'bg-emerald-400',
    subtitle: 'QR Code & UPI ID with UTR and screenshot submission',
    providerCode: 'MANUAL_UPI'
  },
  lumoupi: {
    label: 'Lumoupi UPI',
    shortLabel: 'Lumoupi',
    badgeBg: 'bg-indigo-500/15',
    badgeText: 'text-indigo-300',
    badgeBorder: 'border-indigo-500/35',
    activeCardBg: 'bg-indigo-950/30',
    activeBorder: 'border-indigo-500/60 shadow-[0_0_20px_rgba(99,102,241,0.15)]',
    dotColor: 'bg-indigo-400',
    subtitle: 'Automated Lumoupi UPI checkout with HMAC verification',
    providerCode: 'LUMOUPI'
  },
  payu: {
    label: 'PayU',
    shortLabel: 'PayU',
    badgeBg: 'bg-lime-500/15',
    badgeText: 'text-lime-300',
    badgeBorder: 'border-lime-500/35',
    activeCardBg: 'bg-lime-950/25',
    activeBorder: 'border-lime-500/60 shadow-[0_0_20px_rgba(132,204,22,0.15)]',
    dotColor: 'bg-lime-400',
    subtitle: 'Official PayU hosted checkout with SHA-512 hash verification',
    providerCode: 'PAYU'
  },
  razorpay: {
    label: 'Razorpay',
    shortLabel: 'Razorpay',
    badgeBg: 'bg-sky-500/15',
    badgeText: 'text-sky-300',
    badgeBorder: 'border-sky-500/35',
    activeCardBg: 'bg-sky-950/30',
    activeBorder: 'border-sky-500/60 shadow-[0_0_20px_rgba(56,189,248,0.15)]',
    dotColor: 'bg-sky-400',
    subtitle: 'Razorpay Orders API, Checkout & HMAC-SHA256 webhook',
    providerCode: 'RAZORPAY'
  },
  cashfree: {
    label: 'Cashfree',
    shortLabel: 'Cashfree',
    badgeBg: 'bg-violet-500/15',
    badgeText: 'text-violet-300',
    badgeBorder: 'border-violet-500/35',
    activeCardBg: 'bg-violet-950/30',
    activeBorder: 'border-violet-500/60 shadow-[0_0_20px_rgba(139,92,246,0.15)]',
    dotColor: 'bg-violet-400',
    subtitle: 'Cashfree PG v2023-08-01 payment session & signature webhook',
    providerCode: 'CASHFREE'
  }
};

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

function detectOrderGatewayKey(order: PaymentOrder): UnifiedGatewayKey {
  const raw = `${order.provider || ''} ${order.paymentMethod || ''} ${order.gatewayName || ''}`.toUpperCase();
  if (raw.includes('PAYU')) return 'payu';
  if (raw.includes('RAZORPAY')) return 'razorpay';
  if (raw.includes('CASHFREE')) return 'cashfree';
  if (raw.includes('LUMOUPI')) return 'lumoupi';
  return 'manual_upi';
}

function formatGatewayTitle(gateway: ActivePaymentGateway): string {
  if (gateway === 'none') return 'Paused (All Disabled)';
  return GATEWAY_META[gateway].label;
}

function ConnectionStatusBadge({ status }: { status: PaymentGatewayConnectionStatus }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase rounded border ${
        status === 'connected'
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
          : status === 'error'
          ? 'bg-red-500/15 text-red-300 border-red-500/30'
          : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
      }`}
    >
      <Activity className="w-3 h-3" />
      {status === 'connected' ? 'API Connected' : status === 'error' ? 'Connection Error' : 'Not Tested'}
    </span>
  );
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

  const [expandedCard, setExpandedCard] = useState<GatewayCardFocus>('all');
  const [copiedWebhookKey, setCopiedWebhookKey] = useState<string | null>(null);

  // ---------------- LUMOUPI STATE ----------------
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

  // ---------------- PAYU STATE ----------------
  const [payuConfig, setPayuConfig] = useState<PayuSettings>(DEFAULT_PAYU_SETTINGS);
  const [payuEnvInput, setPayuEnvInput] = useState<PaymentGatewayEnvironment>('sandbox');
  const [payuKeyInput, setPayuKeyInput] = useState('');
  const [payuMerchantIdInput, setPayuMerchantIdInput] = useState('');
  const [payuSaltInput, setPayuSaltInput] = useState('');
  const [showPayuSalt, setShowPayuSalt] = useState(false);
  const [payuRedirectInput, setPayuRedirectInput] = useState('');
  const [payuMinInput, setPayuMinInput] = useState('50');
  const [payuMaxInput, setPayuMaxInput] = useState('50000');
  const [isLoadingPayu, setIsLoadingPayu] = useState(true);
  const [isSavingPayu, setIsSavingPayu] = useState(false);
  const [isTestingPayu, setIsTestingPayu] = useState(false);
  const [payuFeedback, setPayuFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // ---------------- RAZORPAY STATE ----------------
  const [razorpayConfig, setRazorpayConfig] = useState<RazorpaySettings>(DEFAULT_RAZORPAY_SETTINGS);
  const [rpEnvInput, setRpEnvInput] = useState<PaymentGatewayEnvironment>('sandbox');
  const [rpKeyIdInput, setRpKeyIdInput] = useState('');
  const [rpKeySecretInput, setRpKeySecretInput] = useState('');
  const [showRpSecret, setShowRpSecret] = useState(false);
  const [rpWebhookSecretInput, setRpWebhookSecretInput] = useState('');
  const [showRpWebhookSecret, setShowRpWebhookSecret] = useState(false);
  const [rpRedirectInput, setRpRedirectInput] = useState('');
  const [rpMinInput, setRpMinInput] = useState('50');
  const [rpMaxInput, setRpMaxInput] = useState('50000');
  const [isLoadingRazorpay, setIsLoadingRazorpay] = useState(true);
  const [isSavingRazorpay, setIsSavingRazorpay] = useState(false);
  const [isTestingRazorpay, setIsTestingRazorpay] = useState(false);
  const [razorpayFeedback, setRazorpayFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // ---------------- CASHFREE STATE ----------------
  const [cashfreeConfig, setCashfreeConfig] = useState<CashfreeSettings>(DEFAULT_CASHFREE_SETTINGS);
  const [cfEnvInput, setCfEnvInput] = useState<PaymentGatewayEnvironment>('sandbox');
  const [cfAppIdInput, setCfAppIdInput] = useState('');
  const [cfSecretKeyInput, setCfSecretKeyInput] = useState('');
  const [showCfSecret, setShowCfSecret] = useState(false);
  const [cfWebhookSecretInput, setCfWebhookSecretInput] = useState('');
  const [showCfWebhookSecret, setShowCfWebhookSecret] = useState(false);
  const [cfRedirectInput, setCfRedirectInput] = useState('');
  const [cfMinInput, setCfMinInput] = useState('50');
  const [cfMaxInput, setCfMaxInput] = useState('50000');
  const [isLoadingCashfree, setIsLoadingCashfree] = useState(true);
  const [isSavingCashfree, setIsSavingCashfree] = useState(false);
  const [isTestingCashfree, setIsTestingCashfree] = useState(false);
  const [cashfreeFeedback, setCashfreeFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // ---------------- TRANSACTIONS STATE ----------------
  const [livePaymentOrders, setLivePaymentOrders] = useState<PaymentOrder[]>(payments || []);
  const [txnFilter, setTxnFilter] = useState<TxnStatusFilter>('all');
  const [gatewayFilter, setGatewayFilter] = useState<'all' | UnifiedGatewayKey>('all');
  const [txnSearch, setTxnSearch] = useState('');
  const [selectedRow, setSelectedRow] = useState<UnifiedGatewayTransactionRow | null>(null);
  const [verifyUtrInput, setVerifyUtrInput] = useState('');
  const [isVerifyingOrder, setIsVerifyingOrder] = useState(false);
  const [verifyOrderResult, setVerifyOrderResult] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  const userByIdMap = useMemo(() => {
    const map = new Map<string, UserProfile>();
    users.forEach((u) => {
      const key = String(u.uid || u.id || '').trim();
      if (key) map.set(key, u);
    });
    return map;
  }, [users]);

  const originBase = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin;
    }
    return '';
  }, []);

  const lumoupiWebhookUrl = `${originBase}/api/webhooks/lumoupi`;
  const payuWebhookUrl = `${originBase}/api/webhooks/payu`;
  const razorpayWebhookUrl = `${originBase}/api/webhooks/razorpay`;
  const cashfreeWebhookUrl = `${originBase}/api/webhooks/cashfree`;

  const loadAllGatewayConfigs = async () => {
    setIsLoadingLumoupi(true);
    setIsLoadingPayu(true);
    setIsLoadingRazorpay(true);
    setIsLoadingCashfree(true);

    await Promise.allSettled([
      fetchLumoupiSettings()
        .then((cfg) => {
          setLumoupiConfig(cfg);
          setMerchantIdInput(cfg.merchantId || '');
          setPublicKeyInput(cfg.publicKey || '');
          setSecretKeyInput('');
          setRedirectUrlInput(cfg.redirectUrl || '');
          setLumoupiMinInput(String(cfg.minDeposit || 50));
          setLumoupiMaxInput(String(cfg.maxDeposit || 50000));
        })
        .catch((err) => {
          setLumoupiFeedback({
            type: 'error',
            text: formatUserFacingError(err) || 'Failed to load Lumoupi configuration.'
          });
        })
        .finally(() => setIsLoadingLumoupi(false)),

      fetchPayuSettings()
        .then((cfg) => {
          setPayuConfig(cfg);
          setPayuEnvInput(cfg.environment || 'sandbox');
          setPayuKeyInput(cfg.merchantKey || '');
          setPayuMerchantIdInput(cfg.merchantId || '');
          setPayuSaltInput('');
          setPayuRedirectInput(cfg.redirectUrl || '');
          setPayuMinInput(String(cfg.minDeposit || 50));
          setPayuMaxInput(String(cfg.maxDeposit || 50000));
        })
        .catch((err) => {
          setPayuFeedback({
            type: 'error',
            text: formatUserFacingError(err) || 'Failed to load PayU configuration.'
          });
        })
        .finally(() => setIsLoadingPayu(false)),

      fetchRazorpaySettings()
        .then((cfg) => {
          setRazorpayConfig(cfg);
          setRpEnvInput(cfg.environment || 'sandbox');
          setRpKeyIdInput(cfg.keyId || '');
          setRpKeySecretInput('');
          setRpWebhookSecretInput('');
          setRpRedirectInput(cfg.redirectUrl || '');
          setRpMinInput(String(cfg.minDeposit || 50));
          setRpMaxInput(String(cfg.maxDeposit || 50000));
        })
        .catch((err) => {
          setRazorpayFeedback({
            type: 'error',
            text: formatUserFacingError(err) || 'Failed to load Razorpay configuration.'
          });
        })
        .finally(() => setIsLoadingRazorpay(false)),

      fetchCashfreeSettings()
        .then((cfg) => {
          setCashfreeConfig(cfg);
          setCfEnvInput(cfg.environment || 'sandbox');
          setCfAppIdInput(cfg.appId || '');
          setCfSecretKeyInput('');
          setCfWebhookSecretInput('');
          setCfRedirectInput(cfg.redirectUrl || '');
          setCfMinInput(String(cfg.minDeposit || 50));
          setCfMaxInput(String(cfg.maxDeposit || 50000));
        })
        .catch((err) => {
          setCashfreeFeedback({
            type: 'error',
            text: formatUserFacingError(err) || 'Failed to load Cashfree configuration.'
          });
        })
        .finally(() => setIsLoadingCashfree(false))
    ]);
  };

  useEffect(() => {
    setLivePaymentOrders(payments || []);
  }, [payments]);

  useEffect(() => {
    loadAllGatewayConfigs();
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
      setPayuConfig((prev) => ({
        ...prev,
        enabled: state.activePaymentGateway === 'payu',
        payuEnabled: state.activePaymentGateway === 'payu',
        activePaymentGateway: state.activePaymentGateway
      }));
      setRazorpayConfig((prev) => ({
        ...prev,
        enabled: state.activePaymentGateway === 'razorpay',
        razorpayEnabled: state.activePaymentGateway === 'razorpay',
        activePaymentGateway: state.activePaymentGateway
      }));
      setCashfreeConfig((prev) => ({
        ...prev,
        enabled: state.activePaymentGateway === 'cashfree',
        cashfreeEnabled: state.activePaymentGateway === 'cashfree',
        activePaymentGateway: state.activePaymentGateway
      }));
    });

    const unsubOrders = subscribeToPaymentOrders(
      (orders) => {
        setLivePaymentOrders(orders);
      },
      () => {
        // Non-fatal fallback
      }
    );

    return () => {
      unsubGateway();
      unsubOrders();
    };
  }, []);

  // Build unified deduplicated transaction list across ALL 5 gateways
  const allGatewayRows = useMemo<UnifiedGatewayTransactionRow[]>(() => {
    const rows: UnifiedGatewayTransactionRow[] = [];
    const seenKeys = new Set<string>();

    for (const order of livePaymentOrders) {
      const gwKey = detectOrderGatewayKey(order);
      const user = userByIdMap.get(order.userId);
      const displayName =
        order.userName ||
        order.freeFireName ||
        user?.fullName ||
        user?.freeFireName ||
        order.userEmail ||
        'Unknown Player';
      const normalizedStatus = getOrderNormalizedStatus(order);
      const txnId = order.internalTxnId || order.id || order.orderId;
      const orderId = order.orderId || order.id;

      seenKeys.add(String(orderId || '').trim().toLowerCase());
      seenKeys.add(String(txnId || '').trim().toLowerCase());

      rows.push({
        rowKey: `po:${order.id || orderId}`,
        source: 'paymentOrder',
        gatewayKey: gwKey,
        gatewayLabel: order.gatewayName || GATEWAY_META[gwKey].label,
        transactionId: txnId,
        orderId,
        userId: order.userId || '',
        userName: displayName,
        userEmail: order.userEmail,
        amount: Number(order.amount || 0) || 0,
        normalizedStatus,
        rawStatus: String(order.orderStatus || order.rawStatus || order.status || 'PENDING'),
        createdAt: order.createdAt || '',
        utrNumber: order.utrNumber,
        providerReferenceId:
          order.payuMihpayId ||
          order.razorpayPaymentId ||
          order.cfOrderId ||
          order.providerReferenceId ||
          order.paymentId,
        creditedToWallet: Boolean(order.creditedToWallet || normalizedStatus === 'successful'),
        signatureVerified: Boolean(order.signatureVerified),
        webhookProcessed: Boolean(order.webhookProcessed),
        verificationSource: order.verificationSource,
        verifiedAt: order.verifiedAt,
        paymentUrl: order.paymentUrl,
        failureReason: order.failureReason,
        paymentOrder: order
      });
    }

    const realManualDeposits = deposits.filter((d) => !isTestFinancialRequest(d, userByIdMap));
    for (const d of realManualDeposits) {
      const orderIdCandidate = String(d.requestId || d.id || '').trim();
      const txnIdCandidate = String(d.transactionId || d.requestId || d.id || '').trim();
      if (
        (orderIdCandidate && seenKeys.has(orderIdCandidate.toLowerCase())) ||
        (txnIdCandidate && seenKeys.has(txnIdCandidate.toLowerCase()))
      ) {
        continue;
      }

      const user = userByIdMap.get(d.userId);
      const displayName =
        d.userName || d.freeFireName || user?.fullName || user?.freeFireName || d.userEmail || 'Unknown Player';
      const normalizedStatus: 'pending' | 'successful' | 'failed' =
        d.status === 'approved' ? 'successful' : d.status === 'rejected' ? 'failed' : 'pending';

      rows.push({
        rowKey: `dep:${d.id}`,
        source: 'manualDeposit',
        gatewayKey: 'manual_upi',
        gatewayLabel: 'Manual UPI',
        transactionId: txnIdCandidate || d.id,
        orderId: orderIdCandidate || d.id,
        userId: d.userId || '',
        userName: displayName,
        userEmail: d.userEmail,
        amount: Number(d.amount || 0) || 0,
        normalizedStatus,
        rawStatus: String(d.approvalStatus || d.rawStatus || d.status || 'PENDING').toUpperCase(),
        createdAt: d.createdAt || '',
        utrNumber: d.utrNumber,
        providerReferenceId: d.providerReferenceId || d.utrNumber,
        screenshotUrl: d.screenshotUrl,
        creditedToWallet: Boolean(d.balanceCredited || d.status === 'approved'),
        signatureVerified: false,
        webhookProcessed: false,
        verificationSource: d.verificationSource || (d.approvedBy ? `Admin: ${d.approvedBy}` : undefined),
        verifiedAt: d.verifiedAt || d.approvedAt || d.reviewedAt,
        failureReason: d.rejectionReason,
        depositRequest: d
      });
    }

    rows.sort((a, b) => {
      const ta = Date.parse(a.createdAt || '') || 0;
      const tb = Date.parse(b.createdAt || '') || 0;
      return tb - ta;
    });

    return rows;
  }, [deposits, livePaymentOrders, userByIdMap]);

  // Keep selectedRow synchronized on live snapshots
  useEffect(() => {
    setSelectedRow((prev) => {
      if (!prev) return null;
      return (
        allGatewayRows.find(
          (r) =>
            r.rowKey === prev.rowKey ||
            (r.orderId && prev.orderId && r.orderId === prev.orderId && r.gatewayKey === prev.gatewayKey)
        ) || prev
      );
    });
  }, [allGatewayRows]);

  // All 10 Required Dashboard Statistics calculated from real transaction records
  const dashboardStats = useMemo(() => {
    const stats = {
      totalDeposits: allGatewayRows.length,
      successfulDeposits: 0,
      pendingDeposits: 0,
      failedDeposits: 0,
      manualUpiCount: 0,
      manualUpiCollection: 0,
      lumoupiCount: 0,
      lumoupiCollection: 0,
      payuCount: 0,
      payuCollection: 0,
      razorpayCount: 0,
      razorpayCollection: 0,
      cashfreeCount: 0,
      cashfreeCollection: 0,
      totalCollection: 0
    };

    for (const row of allGatewayRows) {
      const amt = Number(row.amount || 0) || 0;
      if (row.normalizedStatus === 'successful') {
        stats.successfulDeposits += 1;
        stats.totalCollection += amt;
      } else if (row.normalizedStatus === 'pending') {
        stats.pendingDeposits += 1;
      } else {
        stats.failedDeposits += 1;
      }

      if (row.gatewayKey === 'manual_upi') {
        stats.manualUpiCount += 1;
        if (row.normalizedStatus === 'successful') stats.manualUpiCollection += amt;
      } else if (row.gatewayKey === 'lumoupi') {
        stats.lumoupiCount += 1;
        if (row.normalizedStatus === 'successful') stats.lumoupiCollection += amt;
      } else if (row.gatewayKey === 'payu') {
        stats.payuCount += 1;
        if (row.normalizedStatus === 'successful') stats.payuCollection += amt;
      } else if (row.gatewayKey === 'razorpay') {
        stats.razorpayCount += 1;
        if (row.normalizedStatus === 'successful') stats.razorpayCollection += amt;
      } else if (row.gatewayKey === 'cashfree') {
        stats.cashfreeCount += 1;
        if (row.normalizedStatus === 'successful') stats.cashfreeCollection += amt;
      }
    }

    return stats;
  }, [allGatewayRows]);

  // Filtered Transactions across all 5 gateways
  const filteredRows = useMemo(() => {
    const query = txnSearch.trim().toLowerCase();
    return allGatewayRows.filter((row) => {
      if (gatewayFilter !== 'all' && row.gatewayKey !== gatewayFilter) return false;
      if (txnFilter !== 'all' && row.normalizedStatus !== txnFilter) return false;
      if (!query) return true;
      return (
        String(row.orderId || '').toLowerCase().includes(query) ||
        String(row.userId || '').toLowerCase().includes(query) ||
        String(row.transactionId || '').toLowerCase().includes(query) ||
        String(row.utrNumber || row.providerReferenceId || '').toLowerCase().includes(query) ||
        String(row.userName || '').toLowerCase().includes(query)
      );
    });
  }, [allGatewayRows, gatewayFilter, txnFilter, txnSearch]);

  // Gateway Readiness Flags
  const lumoupiReady = Boolean(lumoupiConfig.publicKey && lumoupiConfig.hasSecretKey);
  const payuReady = Boolean(payuConfig.merchantKey && payuConfig.hasSecretKey);
  const razorpayReady = Boolean(razorpayConfig.keyId && razorpayConfig.hasSecretKey);
  const cashfreeReady = Boolean(cashfreeConfig.appId && cashfreeConfig.hasSecretKey);

  const getGatewayReadinessIssue = (gw: ActivePaymentGateway): { blocked: boolean; warning?: string } => {
    if (gw === 'manual_upi' || gw === 'none') {
      return { blocked: false };
    }
    if (gw === 'lumoupi') {
      if (!lumoupiReady) {
        return {
          blocked: true,
          warning: 'Lumoupi is disabled/unconfigured: save Public Key and Secret Key before selecting.'
        };
      }
      if (lumoupiConfig.connectionStatus === 'error') {
        return {
          blocked: true,
          warning: 'Lumoupi API connection test failed. Fix credentials and pass "Test API Connection" first.'
        };
      }
      if (lumoupiConfig.connectionStatus === 'untested') {
        return {
          blocked: false,
          warning: 'Lumoupi credentials are saved, but "Test API Connection" has not been run yet.'
        };
      }
      return { blocked: false };
    }
    if (gw === 'payu') {
      if (!payuReady) {
        return {
          blocked: true,
          warning: 'PayU is disabled/unconfigured: save Merchant Key and Salt before selecting.'
        };
      }
      if (payuConfig.connectionStatus === 'error') {
        return {
          blocked: true,
          warning: 'PayU API connection test failed. Fix credentials and pass "Test API Connection" first.'
        };
      }
      if (payuConfig.connectionStatus === 'untested') {
        return {
          blocked: false,
          warning: 'PayU credentials are saved, but "Test API Connection" has not been run yet.'
        };
      }
      return { blocked: false };
    }
    if (gw === 'razorpay') {
      if (!razorpayReady) {
        return {
          blocked: true,
          warning: 'Razorpay is disabled/unconfigured: save Key ID and Key Secret before selecting.'
        };
      }
      if (razorpayConfig.connectionStatus === 'error') {
        return {
          blocked: true,
          warning: 'Razorpay API connection test failed. Fix credentials and pass "Test API Connection" first.'
        };
      }
      if (razorpayConfig.connectionStatus === 'untested') {
        return {
          blocked: false,
          warning: 'Razorpay credentials are saved, but "Test API Connection" has not been run yet.'
        };
      }
      return { blocked: false };
    }
    if (gw === 'cashfree') {
      if (!cashfreeReady) {
        return {
          blocked: true,
          warning: 'Cashfree is disabled/unconfigured: save App ID and Secret Key before selecting.'
        };
      }
      if (cashfreeConfig.connectionStatus === 'error') {
        return {
          blocked: true,
          warning: 'Cashfree API connection test failed. Fix credentials and pass "Test API Connection" first.'
        };
      }
      if (cashfreeConfig.connectionStatus === 'untested') {
        return {
          blocked: false,
          warning: 'Cashfree credentials are saved, but "Test API Connection" has not been run yet.'
        };
      }
      return { blocked: false };
    }
    return { blocked: false };
  };

  const requestGatewaySwitch = (target: ActivePaymentGateway) => {
    if (isSwitchingGateway) return;
    if (target === activeGateway) return;
    const readiness = getGatewayReadinessIssue(target);
    if (readiness.blocked) {
      setGatewayBanner({
        type: 'error',
        text: readiness.warning || `${formatGatewayTitle(target)} cannot be selected while disabled or unconfigured.`
      });
      return;
    }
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
      setGatewayBanner({
        type: 'success',
        text: `Active Payment Gateway switched to ${formatGatewayTitle(
          result.activePaymentGateway
        )}. Synchronized in real time with the User App; existing pending transactions retain their original gateway.`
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

  // ---------------- LUMOUPI HANDLERS ----------------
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

  // ---------------- PAYU HANDLERS ----------------
  const handleSavePayuConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingPayu || isTestingPayu) return;
    setPayuFeedback(null);

    const key = payuKeyInput.trim();
    const salt = payuSaltInput.trim();
    const minVal = Number(payuMinInput);
    const maxVal = Number(payuMaxInput);

    if (!key) {
      setPayuFeedback({ type: 'error', text: 'PayU Merchant Key is required.' });
      return;
    }
    if (!salt && !payuConfig.hasSecretKey) {
      setPayuFeedback({ type: 'error', text: 'PayU Merchant Salt is required.' });
      return;
    }
    if (!Number.isInteger(minVal) || minVal < 1) {
      setPayuFeedback({ type: 'error', text: 'Minimum Deposit must be a positive whole number.' });
      return;
    }
    if (!Number.isInteger(maxVal) || maxVal < minVal) {
      setPayuFeedback({
        type: 'error',
        text: 'Maximum Deposit must be greater than or equal to Minimum Deposit.'
      });
      return;
    }

    setIsSavingPayu(true);
    try {
      const saved = await savePayuSettings({
        environment: payuEnvInput,
        merchantKey: key,
        merchantId: payuMerchantIdInput.trim(),
        ...(salt ? { salt } : {}),
        redirectUrl: payuRedirectInput.trim(),
        minDeposit: minVal,
        maxDeposit: maxVal
      });
      setPayuConfig(saved);
      setPayuSaltInput('');
      setPayuFeedback({
        type: 'success',
        text: 'PayU configuration saved securely. Merchant Salt is stored backend-only for SHA-512 hash signing & verification.'
      });
      setTimeout(() => setPayuFeedback(null), 6000);
      if (onRefreshData) onRefreshData();
    } catch (err) {
      setPayuFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'Failed to save PayU configuration.'
      });
    } finally {
      setIsSavingPayu(false);
    }
  };

  const handleTestPayuConnection = async () => {
    if (isTestingPayu || isSavingPayu) return;
    setPayuFeedback(null);
    setIsTestingPayu(true);
    try {
      const res = await testPayuConnection({
        environment: payuEnvInput,
        merchantKey: payuKeyInput.trim() || undefined,
        salt: payuSaltInput.trim() || undefined
      });
      setPayuConfig((prev) => ({
        ...prev,
        connectionStatus: res.connectionStatus,
        connectionMessage: res.message,
        lastTestedAt: res.lastTestedAt
      }));
      setPayuFeedback({
        type: res.connected ? 'success' : 'error',
        text: res.message
      });
    } catch (err) {
      setPayuFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'PayU API connection test failed.'
      });
    } finally {
      setIsTestingPayu(false);
    }
  };

  // ---------------- RAZORPAY HANDLERS ----------------
  const handleSaveRazorpayConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingRazorpay || isTestingRazorpay) return;
    setRazorpayFeedback(null);

    const keyId = rpKeyIdInput.trim();
    const keySecret = rpKeySecretInput.trim();
    const webhookSecret = rpWebhookSecretInput.trim();
    const minVal = Number(rpMinInput);
    const maxVal = Number(rpMaxInput);

    if (!keyId) {
      setRazorpayFeedback({ type: 'error', text: 'Razorpay Key ID is required.' });
      return;
    }
    if (!keySecret && !razorpayConfig.hasSecretKey) {
      setRazorpayFeedback({ type: 'error', text: 'Razorpay Key Secret is required.' });
      return;
    }
    if (!Number.isInteger(minVal) || minVal < 1) {
      setRazorpayFeedback({ type: 'error', text: 'Minimum Deposit must be a positive whole number.' });
      return;
    }
    if (!Number.isInteger(maxVal) || maxVal < minVal) {
      setRazorpayFeedback({
        type: 'error',
        text: 'Maximum Deposit must be greater than or equal to Minimum Deposit.'
      });
      return;
    }

    setIsSavingRazorpay(true);
    try {
      const saved = await saveRazorpaySettings({
        environment: rpEnvInput,
        keyId,
        ...(keySecret ? { keySecret } : {}),
        ...(webhookSecret ? { webhookSecret } : {}),
        redirectUrl: rpRedirectInput.trim(),
        minDeposit: minVal,
        maxDeposit: maxVal
      });
      setRazorpayConfig(saved);
      setRpKeySecretInput('');
      setRpWebhookSecretInput('');
      setRazorpayFeedback({
        type: 'success',
        text: 'Razorpay configuration saved securely. Key Secret & Webhook Secret remain backend-only.'
      });
      setTimeout(() => setRazorpayFeedback(null), 6000);
      if (onRefreshData) onRefreshData();
    } catch (err) {
      setRazorpayFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'Failed to save Razorpay configuration.'
      });
    } finally {
      setIsSavingRazorpay(false);
    }
  };

  const handleTestRazorpayConnection = async () => {
    if (isTestingRazorpay || isSavingRazorpay) return;
    setRazorpayFeedback(null);
    setIsTestingRazorpay(true);
    try {
      const res = await testRazorpayConnection({
        keyId: rpKeyIdInput.trim() || undefined,
        keySecret: rpKeySecretInput.trim() || undefined
      });
      setRazorpayConfig((prev) => ({
        ...prev,
        connectionStatus: res.connectionStatus,
        connectionMessage: res.message,
        lastTestedAt: res.lastTestedAt
      }));
      setRazorpayFeedback({
        type: res.connected ? 'success' : 'error',
        text: res.message
      });
    } catch (err) {
      setRazorpayFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'Razorpay API connection test failed.'
      });
    } finally {
      setIsTestingRazorpay(false);
    }
  };

  // ---------------- CASHFREE HANDLERS ----------------
  const handleSaveCashfreeConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingCashfree || isTestingCashfree) return;
    setCashfreeFeedback(null);

    const appId = cfAppIdInput.trim();
    const secretKey = cfSecretKeyInput.trim();
    const webhookSecret = cfWebhookSecretInput.trim();
    const minVal = Number(cfMinInput);
    const maxVal = Number(cfMaxInput);

    if (!appId) {
      setCashfreeFeedback({ type: 'error', text: 'Cashfree App ID / Client ID is required.' });
      return;
    }
    if (!secretKey && !cashfreeConfig.hasSecretKey) {
      setCashfreeFeedback({ type: 'error', text: 'Cashfree Secret Key is required.' });
      return;
    }
    if (!Number.isInteger(minVal) || minVal < 1) {
      setCashfreeFeedback({ type: 'error', text: 'Minimum Deposit must be a positive whole number.' });
      return;
    }
    if (!Number.isInteger(maxVal) || maxVal < minVal) {
      setCashfreeFeedback({
        type: 'error',
        text: 'Maximum Deposit must be greater than or equal to Minimum Deposit.'
      });
      return;
    }

    setIsSavingCashfree(true);
    try {
      const saved = await saveCashfreeSettings({
        environment: cfEnvInput,
        appId,
        ...(secretKey ? { secretKey } : {}),
        ...(webhookSecret ? { webhookSecret } : {}),
        redirectUrl: cfRedirectInput.trim(),
        minDeposit: minVal,
        maxDeposit: maxVal
      });
      setCashfreeConfig(saved);
      setCfSecretKeyInput('');
      setCfWebhookSecretInput('');
      setCashfreeFeedback({
        type: 'success',
        text: 'Cashfree PG (v2023-08-01) configuration saved securely. Secret Key & Webhook Secret remain backend-only.'
      });
      setTimeout(() => setCashfreeFeedback(null), 6000);
      if (onRefreshData) onRefreshData();
    } catch (err) {
      setCashfreeFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'Failed to save Cashfree configuration.'
      });
    } finally {
      setIsSavingCashfree(false);
    }
  };

  const handleTestCashfreeConnection = async () => {
    if (isTestingCashfree || isSavingCashfree) return;
    setCashfreeFeedback(null);
    setIsTestingCashfree(true);
    try {
      const res = await testCashfreeConnection({
        environment: cfEnvInput,
        appId: cfAppIdInput.trim() || undefined,
        secretKey: cfSecretKeyInput.trim() || undefined
      });
      setCashfreeConfig((prev) => ({
        ...prev,
        connectionStatus: res.connectionStatus,
        connectionMessage: res.message,
        lastTestedAt: res.lastTestedAt
      }));
      setCashfreeFeedback({
        type: res.connected ? 'success' : 'error',
        text: res.message
      });
    } catch (err) {
      setCashfreeFeedback({
        type: 'error',
        text: formatUserFacingError(err) || 'Cashfree API connection test failed.'
      });
    } finally {
      setIsTestingCashfree(false);
    }
  };

  // ---------------- VERIFY ONLINE ORDER ----------------
  const handleVerifyOrder = async () => {
    if (!selectedRow || selectedRow.gatewayKey === 'manual_upi' || isVerifyingOrder) return;
    setIsVerifyingOrder(true);
    setVerifyOrderResult(null);
    try {
      const providerCode = GATEWAY_META[selectedRow.gatewayKey].providerCode;
      if (providerCode === 'LUMOUPI') {
        const res = await verifyLumoupiOrderViaApi({
          orderId: selectedRow.orderId,
          utr: verifyUtrInput.trim() || undefined
        });
        setVerifyOrderResult({
          type: res.paymentStatus === 'SUCCESS' ? 'success' : res.paymentStatus === 'FAILED' ? 'error' : 'info',
          text: res.message
        });
      } else if (providerCode === 'PAYU' || providerCode === 'RAZORPAY' || providerCode === 'CASHFREE') {
        const res = await verifyGatewayOrderViaApi({
          provider: providerCode,
          orderId: selectedRow.orderId
        });
        setVerifyOrderResult({
          type:
            res.paymentStatus === 'SUCCESS'
              ? 'success'
              : res.paymentStatus === 'FAILED' || res.paymentStatus === 'CANCELLED'
              ? 'error'
              : 'info',
          text: res.message
        });
      }
      if (onRefreshData) onRefreshData();
    } catch (err) {
      setVerifyOrderResult({
        type: 'error',
        text: formatUserFacingError(err) || `Failed to verify payment with ${selectedRow.gatewayLabel} API.`
      });
    } finally {
      setIsVerifyingOrder(false);
    }
  };

  const handleCopyUrl = (key: string, url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedWebhookKey(key);
    setTimeout(() => setCopiedWebhookKey((curr) => (curr === key ? null : curr)), 2000);
  };

  const isManualActive = activeGateway === 'manual_upi';
  const isLumoupiActive = activeGateway === 'lumoupi';
  const isPayuActive = activeGateway === 'payu';
  const isRazorpayActive = activeGateway === 'razorpay';
  const isCashfreeActive = activeGateway === 'cashfree';

  const gatewaySelectorCards: Array<{
    key: UnifiedGatewayKey;
    title: string;
    subtitle: string;
    tag: string;
    icon: React.ReactNode;
    active: boolean;
    connectionStatus?: PaymentGatewayConnectionStatus;
    ready: boolean;
  }> = [
    {
      key: 'manual_upi',
      title: '1. Manual UPI',
      subtitle: GATEWAY_META.manual_upi.subtitle,
      tag: 'Existing',
      icon: <QrCode className="w-5 h-5" />,
      active: isManualActive,
      ready: true
    },
    {
      key: 'lumoupi',
      title: '2. Lumoupi UPI',
      subtitle: GATEWAY_META.lumoupi.subtitle,
      tag: 'Existing',
      icon: <Zap className="w-5 h-5" />,
      active: isLumoupiActive,
      connectionStatus: lumoupiConfig.connectionStatus,
      ready: lumoupiReady
    },
    {
      key: 'payu',
      title: '3. PayU',
      subtitle: GATEWAY_META.payu.subtitle,
      tag: payuConfig.environment === 'production' ? 'Production' : 'Sandbox',
      icon: <CreditCard className="w-5 h-5" />,
      active: isPayuActive,
      connectionStatus: payuConfig.connectionStatus,
      ready: payuReady
    },
    {
      key: 'razorpay',
      title: '4. Razorpay',
      subtitle: GATEWAY_META.razorpay.subtitle,
      tag: razorpayConfig.environment === 'production' ? 'Production' : 'Sandbox',
      icon: <Landmark className="w-5 h-5" />,
      active: isRazorpayActive,
      connectionStatus: razorpayConfig.connectionStatus,
      ready: razorpayReady
    },
    {
      key: 'cashfree',
      title: '5. Cashfree',
      subtitle: GATEWAY_META.cashfree.subtitle,
      tag: cashfreeConfig.environment === 'production' ? 'Production' : 'Sandbox',
      icon: <Wallet className="w-5 h-5" />,
      active: isCashfreeActive,
      connectionStatus: cashfreeConfig.connectionStatus,
      ready: cashfreeReady
    }
  ];

  const pendingReadiness = pendingSwitchTarget ? getGatewayReadinessIssue(pendingSwitchTarget) : null;

  return (
    <div className="space-y-6">
      {/* 1. DASHBOARD STATISTICS (All 10 Metrics Calculated From Real Records) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-slate-800">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Deposits</div>
          <div className="text-xl font-black text-white mt-1 tabular-nums">{dashboardStats.totalDeposits}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">Across All 5 Gateways</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-emerald-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Successful Deposits</div>
          <div className="text-xl font-black text-emerald-300 mt-1 tabular-nums">
            {dashboardStats.successfulDeposits}
          </div>
          <div className="text-[10px] text-emerald-500/80 mt-0.5">Verified &amp; Credited</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-amber-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400">Pending Deposits</div>
          <div className="text-xl font-black text-amber-300 mt-1 tabular-nums">
            {dashboardStats.pendingDeposits}
          </div>
          <div className="text-[10px] text-amber-500/80 mt-0.5">Awaiting Confirmation</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-red-500/25">
          <div className="text-[10px] font-bold uppercase tracking-wider text-red-400">Failed Deposits</div>
          <div className="text-xl font-black text-red-300 mt-1 tabular-nums">
            {dashboardStats.failedDeposits}
          </div>
          <div className="text-[10px] text-red-500/80 mt-0.5">Rejected / Cancelled / Failed</div>
        </div>
        <div className="p-3.5 rounded-2xl bg-gradient-to-br from-emerald-950/60 to-[#0f131c] border border-emerald-500/40 col-span-2 sm:col-span-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
            Total Successful Collection
          </div>
          <div className="text-lg font-black text-white mt-1 font-mono tabular-nums truncate">
            ₹{dashboardStats.totalCollection.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] text-emerald-400 mt-0.5">Verified Revenue</div>
        </div>

        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-emerald-500/20">
          <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">Manual UPI Deposits</div>
          <div className="text-xl font-black text-white mt-1 tabular-nums">{dashboardStats.manualUpiCount}</div>
          <div className="text-[10px] font-mono text-emerald-400 mt-0.5">
            ₹{dashboardStats.manualUpiCollection.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-indigo-500/30">
          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-400">Lumoupi Deposits</div>
          <div className="text-xl font-black text-indigo-300 mt-1 tabular-nums">{dashboardStats.lumoupiCount}</div>
          <div className="text-[10px] font-mono text-indigo-300/90 mt-0.5">
            ₹{dashboardStats.lumoupiCollection.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-lime-500/30">
          <div className="text-[10px] font-bold uppercase tracking-wider text-lime-400">PayU Deposits</div>
          <div className="text-xl font-black text-lime-300 mt-1 tabular-nums">{dashboardStats.payuCount}</div>
          <div className="text-[10px] font-mono text-lime-300/90 mt-0.5">
            ₹{dashboardStats.payuCollection.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-sky-500/30">
          <div className="text-[10px] font-bold uppercase tracking-wider text-sky-400">Razorpay Deposits</div>
          <div className="text-xl font-black text-sky-300 mt-1 tabular-nums">{dashboardStats.razorpayCount}</div>
          <div className="text-[10px] font-mono text-sky-300/90 mt-0.5">
            ₹{dashboardStats.razorpayCollection.toLocaleString('en-IN')}
          </div>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-violet-500/30">
          <div className="text-[10px] font-bold uppercase tracking-wider text-violet-400">Cashfree Deposits</div>
          <div className="text-xl font-black text-violet-300 mt-1 tabular-nums">{dashboardStats.cashfreeCount}</div>
          <div className="text-[10px] font-mono text-violet-300/90 mt-0.5">
            ₹{dashboardStats.cashfreeCollection.toLocaleString('en-IN')}
          </div>
        </div>
      </div>

      {/* 2. ACTIVE PAYMENT GATEWAY SELECTOR (5 GATEWAYS — ONLY 1 ACTIVE AT A TIME) */}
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
                    activeGateway === 'none'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : `${GATEWAY_META[activeGateway].badgeBg} ${GATEWAY_META[activeGateway].badgeText} ${GATEWAY_META[activeGateway].badgeBorder}`
                  }`}
                >
                  {activeGateway === 'none'
                    ? 'ALL GATEWAYS PAUSED'
                    : `${GATEWAY_META[activeGateway].label.toUpperCase()} ACTIVE`}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Only one payment gateway can be active at a time. Disabled or failed gateways cannot be selected.
                Switching updates the User App in real time while existing pending transactions retain their original
                gateway.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {activeGateway !== 'none' && (
              <button
                type="button"
                disabled={isSwitchingGateway}
                onClick={() => requestGatewaySwitch('none')}
                className="px-3 py-1.5 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                Pause Deposits
              </button>
            )}
            {gatewayUpdatedAt && (
              <div className="text-[10px] text-slate-500 font-mono shrink-0">
                Synced: {formatISTDateTime(gatewayUpdatedAt)}
                {gatewayUpdatedBy ? ` · ${gatewayUpdatedBy}` : ''}
              </div>
            )}
          </div>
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

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
          {gatewaySelectorCards.map((card) => {
            const meta = GATEWAY_META[card.key];
            const readiness = getGatewayReadinessIssue(card.key);
            const selectableDisabled = isSwitchingGateway || (!card.active && readiness.blocked);

            return (
              <button
                key={card.key}
                type="button"
                disabled={selectableDisabled}
                onClick={() => requestGatewaySwitch(card.key)}
                title={readiness.blocked ? readiness.warning : undefined}
                className={`text-left p-4 rounded-2xl border transition-all ${
                  selectableDisabled ? 'opacity-65 cursor-not-allowed' : 'cursor-pointer'
                } ${
                  card.active
                    ? `${meta.activeCardBg} ${meta.activeBorder}`
                    : 'bg-[#090c13] border-slate-800 hover:border-slate-600'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`p-2.5 rounded-xl border shrink-0 ${
                        card.active
                          ? `${meta.badgeBg} ${meta.badgeBorder} ${meta.badgeText}`
                          : 'bg-slate-800/80 border-slate-700 text-slate-400'
                      }`}
                    >
                      {card.icon}
                    </div>
                    <div className="space-y-1">
                      <div className="text-sm font-bold text-white flex items-center gap-1.5 flex-wrap">
                        <span>{card.title}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                          {card.tag}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400 leading-snug">{card.subtitle}</div>
                      {card.key !== 'manual_upi' && (
                        <div className="pt-1 flex items-center gap-1.5 flex-wrap">
                          {!card.ready ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[10px] font-bold text-amber-300">
                              <AlertTriangle className="w-3 h-3" />
                              Not Configured (Disabled)
                            </span>
                          ) : (
                            <ConnectionStatusBadge status={card.connectionStatus || 'untested'} />
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <div
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                      card.active ? `${meta.badgeBorder} ${meta.badgeBg}` : 'border-slate-600'
                    }`}
                  >
                    {card.active && <div className={`w-2.5 h-2.5 rounded-full ${meta.dotColor}`} />}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. GATEWAY CONFIGURATION CARDS (ALL 5 GATEWAYS) */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
          Payment Gateway Configuration (5 Independent Gateways)
        </h3>
        <div className="flex items-center flex-wrap gap-1.5 bg-[#0f131c] border border-slate-800 p-1 rounded-xl">
          {(
            [
              { id: 'all', label: 'All 5 Gateways' },
              { id: 'manual_upi', label: 'Manual UPI' },
              { id: 'lumoupi', label: 'Lumoupi' },
              { id: 'payu', label: 'PayU' },
              { id: 'razorpay', label: 'Razorpay' },
              { id: 'cashfree', label: 'Cashfree' }
            ] as { id: GatewayCardFocus; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setExpandedCard(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                expandedCard === tab.id
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-6">
        {/* CARD 1: MANUAL UPI GATEWAY (EXISTING - FULLY PRESERVED) */}
        {(expandedCard === 'all' || expandedCard === 'manual_upi') && (
          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f131c] border border-emerald-500/30 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2 flex-wrap">
                  <QrCode className="w-4 h-4 text-emerald-400" />
                  <span>1. Manual UPI Configuration (Existing Gateway)</span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold uppercase rounded border ${
                      isManualActive
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700'
                    }`}
                  >
                    {isManualActive ? 'ACTIVE' : 'DISABLED'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  All existing Manual UPI ID, QR code management, deposit limits, and instructions remain preserved.
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-bold text-slate-300">{isManualActive ? 'Enabled' : 'Disabled'}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isManualActive}
                  disabled={isSwitchingGateway}
                  onClick={() => requestGatewaySwitch(isManualActive ? 'none' : 'manual_upi')}
                  className={`w-14 h-7 flex items-center rounded-full p-1 transition-colors cursor-pointer disabled:opacity-50 ${
                    isManualActive ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start'
                  }`}
                >
                  <div className="w-5 h-5 bg-white rounded-full shadow-md" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setExpandedCard((prev) => (prev === 'manual_upi' ? 'all' : 'manual_upi'))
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
            </div>
            <ManualUpiGatewaySettings
              onRefreshData={onRefreshData}
              onNavigateDeposits={onNavigateDeposits}
            />
          </div>
        )}

        {/* CARD 2: LUMOUPI UPI GATEWAY (EXISTING - FULLY PRESERVED) */}
        {(expandedCard === 'all' || expandedCard === 'lumoupi') && (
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
                    <span>2. Lumoupi UPI Gateway</span>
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
                    <ConnectionStatusBadge status={lumoupiConfig.connectionStatus} />
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Official API Base: <span className="font-mono text-indigo-300">https://lumoupi.online/api/v1</span> ·
                    Secrets backend-only (<span className="font-mono text-slate-300">paymentSettingsSecrets/lumoupi</span>)
                  </p>
                </div>
              </div>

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
                    <span>Webhook Callback URL</span>
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      readOnly
                      value={lumoupiWebhookUrl}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-800 rounded-xl text-xs font-mono text-emerald-400"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyUrl('lumoupi', lumoupiWebhookUrl)}
                      title="Copy Webhook URL"
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-emerald-400 cursor-pointer"
                    >
                      {copiedWebhookKey === 'lumoupi' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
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

        {/* CARD 3: PAYU GATEWAY (NEW) */}
        {(expandedCard === 'all' || expandedCard === 'payu') && (
          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f131c] border border-lime-500/30 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="flex items-start gap-3">
                <div
                  className={`p-2.5 rounded-xl border shrink-0 ${
                    isPayuActive
                      ? 'bg-lime-500/20 border-lime-500/40 text-lime-400'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  <CreditCard className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>3. PayU Payment Gateway</span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider rounded border ${
                        isPayuActive
                          ? 'bg-lime-500/15 text-lime-300 border-lime-500/40'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isPayuActive ? 'bg-lime-400 animate-pulse' : 'bg-slate-500'
                        }`}
                      />
                      {isPayuActive ? 'ACTIVE' : 'DISABLED'}
                    </span>
                    <ConnectionStatusBadge status={payuConfig.connectionStatus} />
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Official PayU Docs (<span className="font-mono text-lime-300">SHA-512 hash + verify_payment</span>) ·
                    Salt stored backend-only (<span className="font-mono text-slate-300">paymentSettingsSecrets/payu</span>)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-bold text-slate-300">{isPayuActive ? 'Enabled' : 'Disabled'}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPayuActive}
                  disabled={isSwitchingGateway || isSavingPayu}
                  onClick={() => requestGatewaySwitch(isPayuActive ? 'none' : 'payu')}
                  className={`w-14 h-7 flex items-center rounded-full p-1 transition-colors cursor-pointer disabled:opacity-50 ${
                    isPayuActive ? 'bg-lime-500 justify-end' : 'bg-slate-700 justify-start'
                  }`}
                >
                  <div className="w-5 h-5 bg-white rounded-full shadow-md" />
                </button>
              </div>
            </div>

            {payuFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                  payuFeedback.type === 'success'
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                    : 'bg-red-950/40 border-red-500/40 text-red-300'
                }`}
              >
                {payuFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{payuFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handleSavePayuConfig} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Environment *
                  </label>
                  <select
                    value={payuEnvInput}
                    onChange={(e) => setPayuEnvInput(e.target.value as PaymentGatewayEnvironment)}
                    disabled={isLoadingPayu}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-semibold text-white focus:outline-none focus:border-lime-500"
                  >
                    <option value="sandbox">Sandbox / Test (test.payu.in)</option>
                    <option value="production">Production / Live (secure.payu.in)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Merchant ID (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 9012345"
                    value={payuMerchantIdInput}
                    onChange={(e) => setPayuMerchantIdInput(e.target.value)}
                    disabled={isLoadingPayu}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-lime-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Merchant Key (API Key) *
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. gtKFFx"
                    value={payuKeyInput}
                    onChange={(e) => setPayuKeyInput(e.target.value)}
                    disabled={isLoadingPayu}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-lime-300 focus:outline-none focus:border-lime-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
                    <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-lime-400" />
                      <span>Merchant Salt (Secret Key) *</span>
                    </label>
                    {payuConfig.hasSecretKey && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                        <Lock className="w-3 h-3" />
                        <span>Saved: {payuConfig.secretKeyMasked || '••••••••'}</span>
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showPayuSalt ? 'text' : 'password'}
                      placeholder={
                        payuConfig.hasSecretKey
                          ? 'Leave blank to keep existing backend Salt, or enter new Salt'
                          : 'Enter PayU Merchant Salt (v1/v2)'
                      }
                      value={payuSaltInput}
                      onChange={(e) => setPayuSaltInput(e.target.value)}
                      disabled={isLoadingPayu}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-lime-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPayuSalt((v) => !v)}
                      title={showPayuSalt ? 'Hide salt' : 'Show salt'}
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showPayuSalt ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Minimum Deposit Amount (₹) *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="e.g. 50"
                    value={payuMinInput}
                    onChange={(e) => setPayuMinInput(sanitizePositiveIntInput(e.target.value))}
                    disabled={isLoadingPayu}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-lime-500"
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
                    value={payuMaxInput}
                    onChange={(e) => setPayuMaxInput(sanitizePositiveIntInput(e.target.value))}
                    disabled={isLoadingPayu}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-lime-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Redirect / Success URL (Optional, HTTPS)
                  </label>
                  <input
                    type="url"
                    placeholder="https://moinbattle.web.app/deposit-status"
                    value={payuRedirectInput}
                    onChange={(e) => setPayuRedirectInput(e.target.value)}
                    disabled={isLoadingPayu}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-slate-200 focus:outline-none focus:border-lime-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-slate-400" />
                    <span>PayU Callback / Webhook URL</span>
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      readOnly
                      value={payuWebhookUrl}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-800 rounded-xl text-xs font-mono text-lime-300"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyUrl('payu', payuWebhookUrl)}
                      title="Copy PayU Callback/Webhook URL"
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-lime-400 cursor-pointer"
                    >
                      {copiedWebhookKey === 'payu' ? (
                        <Check className="w-3.5 h-3.5 text-lime-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 font-mono">
                    Cloud Function (asia-south1): https://asia-south1-moinbattle.cloudfunctions.net/payuWebhook
                  </p>
                </div>
              </div>

              {payuConfig.connectionMessage && (
                <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 text-[11px] text-slate-300 flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-mono">{payuConfig.connectionMessage}</span>
                  {payuConfig.lastTestedAt && (
                    <span className="text-[10px] text-slate-500 font-mono">
                      Tested: {formatISTDateTime(payuConfig.lastTestedAt)}
                    </span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleTestPayuConnection}
                  disabled={isTestingPayu || isSavingPayu || isLoadingPayu}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isTestingPayu ? (
                    <Loader2 className="w-4 h-4 animate-spin text-lime-400" />
                  ) : (
                    <Activity className="w-4 h-4 text-lime-400" />
                  )}
                  <span>{isTestingPayu ? 'Testing PayU API...' : 'Test API Connection'}</span>
                </button>

                <button
                  type="submit"
                  disabled={isSavingPayu || isTestingPayu || isLoadingPayu}
                  className="px-5 py-2.5 bg-lime-500 hover:bg-lime-400 text-black rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
                >
                  {isSavingPayu ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{isSavingPayu ? 'Saving Configuration...' : 'Save Configuration'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* CARD 4: RAZORPAY GATEWAY (NEW) */}
        {(expandedCard === 'all' || expandedCard === 'razorpay') && (
          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f131c] border border-sky-500/30 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="flex items-start gap-3">
                <div
                  className={`p-2.5 rounded-xl border shrink-0 ${
                    isRazorpayActive
                      ? 'bg-sky-500/20 border-sky-500/40 text-sky-400'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  <Landmark className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>4. Razorpay Payment Gateway</span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider rounded border ${
                        isRazorpayActive
                          ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isRazorpayActive ? 'bg-sky-400 animate-pulse' : 'bg-slate-500'
                        }`}
                      />
                      {isRazorpayActive ? 'ACTIVE' : 'DISABLED'}
                    </span>
                    <ConnectionStatusBadge status={razorpayConfig.connectionStatus} />
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Official API: <span className="font-mono text-sky-300">https://api.razorpay.com/v1</span> · HMAC-SHA256
                    payment &amp; webhook verification (<span className="font-mono text-slate-300">paymentSettingsSecrets/razorpay</span>)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-bold text-slate-300">
                  {isRazorpayActive ? 'Enabled' : 'Disabled'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isRazorpayActive}
                  disabled={isSwitchingGateway || isSavingRazorpay}
                  onClick={() => requestGatewaySwitch(isRazorpayActive ? 'none' : 'razorpay')}
                  className={`w-14 h-7 flex items-center rounded-full p-1 transition-colors cursor-pointer disabled:opacity-50 ${
                    isRazorpayActive ? 'bg-sky-500 justify-end' : 'bg-slate-700 justify-start'
                  }`}
                >
                  <div className="w-5 h-5 bg-white rounded-full shadow-md" />
                </button>
              </div>
            </div>

            {razorpayFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                  razorpayFeedback.type === 'success'
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                    : 'bg-red-950/40 border-red-500/40 text-red-300'
                }`}
              >
                {razorpayFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{razorpayFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handleSaveRazorpayConfig} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Environment *
                  </label>
                  <select
                    value={rpEnvInput}
                    onChange={(e) => setRpEnvInput(e.target.value as PaymentGatewayEnvironment)}
                    disabled={isLoadingRazorpay}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-semibold text-white focus:outline-none focus:border-sky-500"
                  >
                    <option value="sandbox">Test Mode (rzp_test_...)</option>
                    <option value="production">Live Mode (rzp_live_...)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Razorpay Key ID (API Key) *
                  </label>
                  <input
                    type="text"
                    placeholder="rzp_test_xxxxxxxxxxxxxx"
                    value={rpKeyIdInput}
                    onChange={(e) => setRpKeyIdInput(e.target.value)}
                    disabled={isLoadingRazorpay}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-sky-300 focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
                    <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-sky-400" />
                      <span>Key Secret (Backend-Only) *</span>
                    </label>
                    {razorpayConfig.hasSecretKey && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                        <Lock className="w-3 h-3" />
                        <span>Saved: {razorpayConfig.secretKeyMasked || '••••••••'}</span>
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showRpSecret ? 'text' : 'password'}
                      placeholder={
                        razorpayConfig.hasSecretKey
                          ? 'Leave blank to keep existing backend Key Secret'
                          : 'Enter Razorpay Key Secret'
                      }
                      value={rpKeySecretInput}
                      onChange={(e) => setRpKeySecretInput(e.target.value)}
                      disabled={isLoadingRazorpay}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRpSecret((v) => !v)}
                      title={showRpSecret ? 'Hide secret' : 'Show secret'}
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showRpSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
                    <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                      <span>Webhook Secret (Optional)</span>
                    </label>
                    {razorpayConfig.hasWebhookSecret && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                        <Lock className="w-3 h-3" />
                        <span>Saved: {razorpayConfig.webhookSecretMasked || '••••••••'}</span>
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showRpWebhookSecret ? 'text' : 'password'}
                      placeholder={
                        razorpayConfig.hasWebhookSecret
                          ? 'Leave blank to keep existing Webhook Secret'
                          : 'Enter Razorpay Webhook Secret (falls back to Key Secret)'
                      }
                      value={rpWebhookSecretInput}
                      onChange={(e) => setRpWebhookSecretInput(e.target.value)}
                      disabled={isLoadingRazorpay}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRpWebhookSecret((v) => !v)}
                      title={showRpWebhookSecret ? 'Hide webhook secret' : 'Show webhook secret'}
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showRpWebhookSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Minimum Deposit Amount (₹) *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="e.g. 50"
                    value={rpMinInput}
                    onChange={(e) => setRpMinInput(sanitizePositiveIntInput(e.target.value))}
                    disabled={isLoadingRazorpay}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-sky-500"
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
                    value={rpMaxInput}
                    onChange={(e) => setRpMaxInput(sanitizePositiveIntInput(e.target.value))}
                    disabled={isLoadingRazorpay}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Redirect URL (Optional, HTTPS)
                  </label>
                  <input
                    type="url"
                    placeholder="https://moinbattle.web.app/deposit-status"
                    value={rpRedirectInput}
                    onChange={(e) => setRpRedirectInput(e.target.value)}
                    disabled={isLoadingRazorpay}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-slate-200 focus:outline-none focus:border-sky-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-slate-400" />
                    <span>Razorpay Webhook URL</span>
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      readOnly
                      value={razorpayWebhookUrl}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-800 rounded-xl text-xs font-mono text-sky-300"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyUrl('razorpay', razorpayWebhookUrl)}
                      title="Copy Razorpay Webhook URL"
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-sky-400 cursor-pointer"
                    >
                      {copiedWebhookKey === 'razorpay' ? (
                        <Check className="w-3.5 h-3.5 text-sky-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 font-mono">
                    Cloud Function (asia-south1): https://asia-south1-moinbattle.cloudfunctions.net/razorpayWebhook
                  </p>
                </div>
              </div>

              {razorpayConfig.connectionMessage && (
                <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 text-[11px] text-slate-300 flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-mono">{razorpayConfig.connectionMessage}</span>
                  {razorpayConfig.lastTestedAt && (
                    <span className="text-[10px] text-slate-500 font-mono">
                      Tested: {formatISTDateTime(razorpayConfig.lastTestedAt)}
                    </span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleTestRazorpayConnection}
                  disabled={isTestingRazorpay || isSavingRazorpay || isLoadingRazorpay}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isTestingRazorpay ? (
                    <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                  ) : (
                    <Activity className="w-4 h-4 text-sky-400" />
                  )}
                  <span>{isTestingRazorpay ? 'Testing Razorpay API...' : 'Test API Connection'}</span>
                </button>

                <button
                  type="submit"
                  disabled={isSavingRazorpay || isTestingRazorpay || isLoadingRazorpay}
                  className="px-5 py-2.5 bg-sky-500 hover:bg-sky-400 text-black rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
                >
                  {isSavingRazorpay ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{isSavingRazorpay ? 'Saving Configuration...' : 'Save Configuration'}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* CARD 5: CASHFREE GATEWAY (NEW) */}
        {(expandedCard === 'all' || expandedCard === 'cashfree') && (
          <div className="p-5 sm:p-6 rounded-2xl bg-[#0f131c] border border-violet-500/30 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div className="flex items-start gap-3">
                <div
                  className={`p-2.5 rounded-xl border shrink-0 ${
                    isCashfreeActive
                      ? 'bg-violet-500/20 border-violet-500/40 text-violet-400'
                      : 'bg-slate-800 border-slate-700 text-slate-400'
                  }`}
                >
                  <Wallet className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
                    <span>5. Cashfree Payment Gateway</span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider rounded border ${
                        isCashfreeActive
                          ? 'bg-violet-500/15 text-violet-300 border-violet-500/40'
                          : 'bg-slate-800 text-slate-400 border-slate-700'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          isCashfreeActive ? 'bg-violet-400 animate-pulse' : 'bg-slate-500'
                        }`}
                      />
                      {isCashfreeActive ? 'ACTIVE' : 'DISABLED'}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-violet-300">
                      PG v{cashfreeConfig.apiVersion || '2023-08-01'}
                    </span>
                    <ConnectionStatusBadge status={cashfreeConfig.connectionStatus} />
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    Official PG v2023-08-01 (<span className="font-mono text-violet-300">payment_session_id</span> +{' '}
                    <span className="font-mono text-violet-300">x-webhook-signature</span>) · Secrets stored backend-only (
                    <span className="font-mono text-slate-300">paymentSettingsSecrets/cashfree</span>)
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="text-xs font-bold text-slate-300">
                  {isCashfreeActive ? 'Enabled' : 'Disabled'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isCashfreeActive}
                  disabled={isSwitchingGateway || isSavingCashfree}
                  onClick={() => requestGatewaySwitch(isCashfreeActive ? 'none' : 'cashfree')}
                  className={`w-14 h-7 flex items-center rounded-full p-1 transition-colors cursor-pointer disabled:opacity-50 ${
                    isCashfreeActive ? 'bg-violet-500 justify-end' : 'bg-slate-700 justify-start'
                  }`}
                >
                  <div className="w-5 h-5 bg-white rounded-full shadow-md" />
                </button>
              </div>
            </div>

            {cashfreeFeedback && (
              <div
                className={`p-3.5 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                  cashfreeFeedback.type === 'success'
                    ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                    : 'bg-red-950/40 border-red-500/40 text-red-300'
                }`}
              >
                {cashfreeFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{cashfreeFeedback.text}</span>
              </div>
            )}

            <form onSubmit={handleSaveCashfreeConfig} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Environment *
                  </label>
                  <select
                    value={cfEnvInput}
                    onChange={(e) => setCfEnvInput(e.target.value as PaymentGatewayEnvironment)}
                    disabled={isLoadingCashfree}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-semibold text-white focus:outline-none focus:border-violet-500"
                  >
                    <option value="sandbox">Sandbox (sandbox.cashfree.com/pg)</option>
                    <option value="production">Production (api.cashfree.com/pg)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    App ID / Client ID (API Key) *
                  </label>
                  <input
                    type="text"
                    placeholder="TEST10xxxxxxxxxxxxxx"
                    value={cfAppIdInput}
                    onChange={(e) => setCfAppIdInput(e.target.value)}
                    disabled={isLoadingCashfree}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-violet-300 focus:outline-none focus:border-violet-500"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
                    <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-violet-400" />
                      <span>Secret Key (Backend-Only) *</span>
                    </label>
                    {cashfreeConfig.hasSecretKey && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                        <Lock className="w-3 h-3" />
                        <span>Saved: {cashfreeConfig.secretKeyMasked || '••••••••'}</span>
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showCfSecret ? 'text' : 'password'}
                      placeholder={
                        cashfreeConfig.hasSecretKey
                          ? 'Leave blank to keep existing backend Secret Key'
                          : 'Enter Cashfree Client Secret Key'
                      }
                      value={cfSecretKeyInput}
                      onChange={(e) => setCfSecretKeyInput(e.target.value)}
                      disabled={isLoadingCashfree}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-violet-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCfSecret((v) => !v)}
                      title={showCfSecret ? 'Hide secret' : 'Show secret'}
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showCfSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
                    <label className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-violet-400" />
                      <span>Webhook Secret (Optional)</span>
                    </label>
                    {cashfreeConfig.hasWebhookSecret && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-mono text-emerald-300">
                        <Lock className="w-3 h-3" />
                        <span>Saved: {cashfreeConfig.webhookSecretMasked || '••••••••'}</span>
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      type={showCfWebhookSecret ? 'text' : 'password'}
                      placeholder={
                        cashfreeConfig.hasWebhookSecret
                          ? 'Leave blank to keep existing Webhook Secret'
                          : 'Enter Cashfree Webhook Secret (falls back to Client Secret)'
                      }
                      value={cfWebhookSecretInput}
                      onChange={(e) => setCfWebhookSecretInput(e.target.value)}
                      disabled={isLoadingCashfree}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-violet-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCfWebhookSecret((v) => !v)}
                      title={showCfWebhookSecret ? 'Hide webhook secret' : 'Show webhook secret'}
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showCfWebhookSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Minimum Deposit Amount (₹) *
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="e.g. 50"
                    value={cfMinInput}
                    onChange={(e) => setCfMinInput(sanitizePositiveIntInput(e.target.value))}
                    disabled={isLoadingCashfree}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-violet-500"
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
                    value={cfMaxInput}
                    onChange={(e) => setCfMaxInput(sanitizePositiveIntInput(e.target.value))}
                    disabled={isLoadingCashfree}
                    required
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-violet-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Return / Redirect URL (Optional, HTTPS)
                  </label>
                  <input
                    type="url"
                    placeholder="https://moinbattle.web.app/deposit-status?order_id={order_id}"
                    value={cfRedirectInput}
                    onChange={(e) => setCfRedirectInput(e.target.value)}
                    disabled={isLoadingCashfree}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-slate-200 focus:outline-none focus:border-violet-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                    <Link2 className="w-3.5 h-3.5 text-slate-400" />
                    <span>Cashfree Webhook URL</span>
                  </label>
                  <div className="relative flex items-center">
                    <input
                      type="text"
                      readOnly
                      value={cashfreeWebhookUrl}
                      className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-800 rounded-xl text-xs font-mono text-violet-300"
                    />
                    <button
                      type="button"
                      onClick={() => handleCopyUrl('cashfree', cashfreeWebhookUrl)}
                      title="Copy Cashfree Webhook URL"
                      className="absolute right-2 p-1.5 text-slate-400 hover:text-violet-400 cursor-pointer"
                    >
                      {copiedWebhookKey === 'cashfree' ? (
                        <Check className="w-3.5 h-3.5 text-violet-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-500 mt-1 font-mono">
                    Cloud Function (asia-south1): https://asia-south1-moinbattle.cloudfunctions.net/cashfreeWebhook
                  </p>
                </div>
              </div>

              {cashfreeConfig.connectionMessage && (
                <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 text-[11px] text-slate-300 flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-mono">{cashfreeConfig.connectionMessage}</span>
                  {cashfreeConfig.lastTestedAt && (
                    <span className="text-[10px] text-slate-500 font-mono">
                      Tested: {formatISTDateTime(cashfreeConfig.lastTestedAt)}
                    </span>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={handleTestCashfreeConnection}
                  disabled={isTestingCashfree || isSavingCashfree || isLoadingCashfree}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isTestingCashfree ? (
                    <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                  ) : (
                    <Activity className="w-4 h-4 text-violet-400" />
                  )}
                  <span>{isTestingCashfree ? 'Testing Cashfree API...' : 'Test API Connection'}</span>
                </button>

                <button
                  type="submit"
                  disabled={isSavingCashfree || isTestingCashfree || isLoadingCashfree}
                  className="px-5 py-2.5 bg-violet-500 hover:bg-violet-400 text-white rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-lg cursor-pointer disabled:opacity-50"
                >
                  {isSavingCashfree ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{isSavingCashfree ? 'Saving Configuration...' : 'Save Configuration'}</span>
                </button>
              </div>
            </form>
          </div>
        )}
      </div>

      {/* 4. UNIFIED 5-GATEWAY TRANSACTION MANAGEMENT TABLE */}
      <div className="p-5 sm:p-6 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
              <IndianRupee className="w-4 h-4 text-emerald-400" />
              <span>Unified Payment Gateway Transaction Management</span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono font-bold">
                {filteredRows.length} Records
              </span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              All 5 gateways (Manual UPI, Lumoupi UPI, PayU, Razorpay, Cashfree). Online orders can only be credited
              via official API verification or cryptographic webhook confirmation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search User ID or Order ID..."
                value={txnSearch}
                onChange={(e) => setTxnSearch(e.target.value)}
                className="pl-8 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 w-56 sm:w-64"
              />
            </div>

            {onRefreshData && (
              <button
                type="button"
                onClick={onRefreshData}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                <span>Refresh</span>
              </button>
            )}
          </div>
        </div>

        {/* Status Filters (All, Pending, Successful, Failed) + Gateway Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'pending', label: 'Pending' },
                { id: 'successful', label: 'Successful' },
                { id: 'failed', label: 'Failed' }
              ] as { id: TxnStatusFilter; label: string }[]
            ).map((f) => {
              const active = txnFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setTxnFilter(f.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                      : 'bg-[#090c13] text-slate-400 border-slate-800 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'all', label: 'All Gateways' },
                { id: 'manual_upi', label: 'Manual UPI' },
                { id: 'lumoupi', label: 'Lumoupi' },
                { id: 'payu', label: 'PayU' },
                { id: 'razorpay', label: 'Razorpay' },
                { id: 'cashfree', label: 'Cashfree' }
              ] as { id: 'all' | UnifiedGatewayKey; label: string }[]
            ).map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGatewayFilter(g.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                  gatewayFilter === g.id
                    ? 'bg-slate-700 text-white border-slate-500'
                    : 'bg-[#090c13] text-slate-400 border-slate-800 hover:text-white'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>
        </div>

        {/* Transactions Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-left border-collapse min-w-[960px]">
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
                <th className="py-3 px-4 text-right">Payment Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70 text-xs">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center text-slate-500">
                    No payment transactions match your current filter or search.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const meta = GATEWAY_META[row.gatewayKey];
                  return (
                    <tr key={row.rowKey} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-200">{row.transactionId}</td>
                      <td className="py-3 px-4 font-semibold text-white">{row.userName}</td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-400">{row.userId || '—'}</td>
                      <td className="py-3 px-4 font-mono text-[11px] font-bold text-slate-200">{row.orderId}</td>
                      <td className="py-3 px-4 font-mono font-bold text-emerald-400">
                        ₹{Number(row.amount || 0).toLocaleString('en-IN')}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-bold ${meta.badgeBg} ${meta.badgeBorder} ${meta.badgeText}`}
                        >
                          <span>{row.gatewayLabel}</span>
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        {row.normalizedStatus === 'successful' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold uppercase">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Successful</span>
                          </span>
                        ) : row.normalizedStatus === 'failed' ? (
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
                        {row.createdAt ? formatISTDateTime(row.createdAt) : '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRow(row);
                            setVerifyUtrInput(row.utrNumber || '');
                            setVerifyOrderResult(null);
                          }}
                          className="px-3 py-1.5 bg-slate-800 hover:bg-emerald-500/20 border border-slate-700 hover:border-emerald-500/40 text-slate-200 hover:text-emerald-200 rounded-lg text-[11px] font-bold cursor-pointer"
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
                <span className="font-bold text-white">{formatGatewayTitle(pendingSwitchTarget)}</span>?
              </p>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 space-y-1.5 text-[11px] text-slate-400">
                <div>• Only one payment gateway remains active at a time.</div>
                <div>• The User App updates immediately in real time via Firestore.</div>
                <div>• Existing pending transactions retain their original gateway ({activeGateway}).</div>
              </div>
              {pendingReadiness?.warning && (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-300 text-[11px] font-semibold flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{pendingReadiness.warning}</span>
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

      {/* UNIFIED TRANSACTION DETAILS & SERVER VERIFICATION MODAL */}
      {selectedRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-700 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>{selectedRow.gatewayLabel} Transaction Details</span>
                </h3>
                <div className="text-[11px] font-mono text-slate-300 mt-0.5">{selectedRow.orderId}</div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRow(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Transaction ID</div>
                <div className="font-mono text-slate-200 mt-1 break-all">{selectedRow.transactionId}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Amount</div>
                <div className="font-mono text-base font-black text-emerald-400 mt-1">
                  ₹{Number(selectedRow.amount || 0).toLocaleString('en-IN')}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">User Name</div>
                <div className="text-white font-semibold mt-1">{selectedRow.userName}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">User ID</div>
                <div className="font-mono text-slate-300 mt-1 break-all">{selectedRow.userId || '—'}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Gateway Name</div>
                <div className="text-slate-200 font-bold mt-1">{selectedRow.gatewayLabel}</div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Status / Wallet Credit</div>
                <div className="text-slate-200 font-bold mt-1">
                  {selectedRow.normalizedStatus.toUpperCase()} ·{' '}
                  {selectedRow.creditedToWallet ? 'Credited' : 'Not Credited'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">UTR / Gateway Ref</div>
                <div className="font-mono text-slate-200 mt-1 break-all">
                  {selectedRow.utrNumber || selectedRow.providerReferenceId || '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Webhook / Signature</div>
                <div className="font-mono text-slate-300 mt-1">
                  Sig: {selectedRow.signatureVerified ? 'Verified' : 'No'} · Hook:{' '}
                  {selectedRow.webhookProcessed ? 'Yes' : 'No'}
                </div>
              </div>
              {selectedRow.failureReason && (
                <div className="p-3 rounded-xl bg-red-950/30 border border-red-500/30 col-span-2">
                  <div className="text-[10px] uppercase text-red-400 font-bold">Failure Reason</div>
                  <div className="text-xs text-red-200 mt-1">{selectedRow.failureReason}</div>
                </div>
              )}
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 col-span-2">
                <div className="text-[10px] uppercase text-slate-500 font-bold">Timestamps &amp; Source</div>
                <div className="font-mono text-[11px] text-slate-300 mt-1 space-y-0.5">
                  <div>Created: {selectedRow.createdAt ? formatISTDateTime(selectedRow.createdAt) : '—'}</div>
                  {selectedRow.verifiedAt && (
                    <div>Verified: {formatISTDateTime(selectedRow.verifiedAt)}</div>
                  )}
                  {selectedRow.verificationSource && (
                    <div>Source: {selectedRow.verificationSource}</div>
                  )}
                </div>
              </div>
            </div>

            {selectedRow.paymentUrl && selectedRow.normalizedStatus === 'pending' && (
              <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 flex items-center justify-between gap-2 text-xs">
                <span className="font-mono text-slate-400 truncate">{selectedRow.paymentUrl}</span>
                <a
                  href={selectedRow.paymentUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-emerald-400 hover:text-emerald-300 flex items-center gap-1 shrink-0 font-bold"
                >
                  <span>Checkout</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}

            {selectedRow.gatewayKey === 'manual_upi' ? (
              <div className="p-4 rounded-xl bg-emerald-950/20 border border-emerald-500/30 space-y-3">
                <div className="text-[11px] text-emerald-200">
                  Manual UPI deposits are verified in the Manual Deposit Queue with UTR &amp; payment screenshot review.
                </div>
                {selectedRow.screenshotUrl && (
                  <a
                    href={selectedRow.screenshotUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400 hover:text-emerald-300"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Payment Screenshot</span>
                  </a>
                )}
                {onNavigateDeposits && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedRow(null);
                      onNavigateDeposits();
                    }}
                    className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black rounded-xl text-xs font-extrabold cursor-pointer"
                  >
                    Open Manual Deposit Requests
                  </button>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-indigo-950/20 border border-indigo-500/30 space-y-3">
                <div className="flex items-start gap-2 text-[11px] text-indigo-200">
                  <ShieldCheck className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                  <span>
                    <strong>Payment Security Enforced:</strong> Admins cannot manually mark unverified online orders as
                    successful. Click below to verify live status directly with the official{' '}
                    {selectedRow.gatewayLabel} API.
                  </span>
                </div>

                {!selectedRow.creditedToWallet && (
                  <div className="space-y-2">
                    {selectedRow.gatewayKey === 'lumoupi' && (
                      <input
                        type="text"
                        placeholder="Optional 12-digit UTR for /api/v1/verify"
                        value={verifyUtrInput}
                        onChange={(e) => setVerifyUtrInput(e.target.value)}
                        className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-indigo-500"
                      />
                    )}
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
                          ? `Verifying with ${selectedRow.gatewayLabel} API...`
                          : `Verify Payment via ${selectedRow.gatewayLabel} API`}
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
            )}
          </div>
        </div>
      )}
    </div>
  );
};
