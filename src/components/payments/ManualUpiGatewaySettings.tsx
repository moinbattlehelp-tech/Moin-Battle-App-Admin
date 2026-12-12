import React, { useState, useEffect, useRef } from 'react';
import {
  QrCode,
  Save,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  ArrowDownLeft,
  ShieldCheck,
  IndianRupee,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  Loader2,
  Upload,
  Mail,
  Trash2,
  Database,
  ExternalLink
} from 'lucide-react';
import {
  ActivePaymentGateway,
  ManualUpiDiagnosticError,
  ManualUpiSettings
} from '../../types';
import {
  fetchManualUpiSettings,
  saveManualUpiSettings,
  switchActivePaymentGateway,
  subscribeToPaymentGatewayState,
  formatUserFacingError,
  ManualUpiSaveError
} from '../../services/adminService';
import {
  processSafeQrUpload,
  buildHttpsQrDownloadUrlFromPayload,
  buildUpiQrPayload,
  verifyHttpsImageUrlLoads
} from '../../utils/qrUploadUtils';
import { FIREBASE_PROJECT_ID, FIRESTORE_DATABASE_ID } from '../../firebase/config';

interface ManualUpiGatewaySettingsProps {
  onRefreshData?: () => void;
  onNavigateDeposits?: () => void;
}

const DEFAULT_UPI_SETTINGS: ManualUpiSettings = {
  upiId: '9508195510@ybl',
  upiName: 'MOIN BATTLE ESPORTS',
  accountName: 'MOIN BATTLE ESPORTS',
  merchantName: 'MOIN BATTLE ESPORTS',
  qrCodeUrl: '',
  paymentInstructions:
    'Scan the QR code or pay to the UPI ID. After successful payment, enter the 12-digit UTR/Reference number and upload screenshot.',
  instructions:
    'Scan the QR code or pay to the UPI ID. After successful payment, enter the 12-digit UTR/Reference number and upload screenshot.',
  supportEmail: 'moinbattlehelp@gmail.com',
  supportContact: 'moinbattlehelp@gmail.com',
  minDeposit: 100,
  maxDeposit: 10000,
  enabled: true,
  enableManualDeposit: true,
  manualUpiEnabled: true,
  activePaymentGateway: 'manual_upi',
  syncDiagnostics: {
    projectId: FIREBASE_PROJECT_ID,
    databaseId: FIRESTORE_DATABASE_ID,
    verifiedPaths: ['paymentSettings/manualUpi', 'appSettings/global'],
    manualUpiDocExists: false,
    globalDocExists: false,
    qrUrlIsHttps: false,
    lastVerifiedAt: new Date().toISOString(),
    savedMinDeposit: 100,
    savedMaxDeposit: 10000,
    lastError: null
  }
};

const QUICK_MIN_DEPOSIT_PRESETS = [20, 50, 100, 200, 500] as const;

function sanitizePositiveIntInput(raw: string): string {
  const digitsOnly = raw.replace(/[^\d]/g, '');
  if (!digitsOnly) return '';
  const stripped = digitsOnly.replace(/^0+/, '');
  return stripped;
}

function formatPositiveIntDisplay(value: number | string | undefined): string {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return '';
  return String(Math.trunc(num));
}

function extractDiagnosticError(err: unknown): ManualUpiDiagnosticError {
  const nowIso = new Date().toISOString();
  if (err instanceof ManualUpiSaveError) {
    return {
      message: err.message,
      detail: err.detail || err.message,
      httpStatus: err.httpStatus,
      errorCode: err.errorCode,
      failedAt: nowIso
    };
  }
  const anyErr = err as any;
  const rawMessage =
    (err instanceof Error && err.message) || formatUserFacingError(err) || 'Unknown error';
  return {
    message: rawMessage,
    detail: typeof anyErr?.detail === 'string' ? anyErr.detail : rawMessage,
    httpStatus: typeof anyErr?.httpStatus === 'number' ? anyErr.httpStatus : undefined,
    errorCode:
      typeof anyErr?.errorCode === 'string'
        ? anyErr.errorCode
        : typeof anyErr?.code === 'string'
        ? anyErr.code
        : undefined,
    failedAt: nowIso
  };
}

export const ManualUpiGatewaySettings: React.FC<ManualUpiGatewaySettingsProps> = ({
  onRefreshData,
  onNavigateDeposits
}) => {
  const [upiSettings, setUpiSettings] = useState<ManualUpiSettings>(DEFAULT_UPI_SETTINGS);
  const [minDepositInput, setMinDepositInput] = useState<string>(
    formatPositiveIntDisplay(DEFAULT_UPI_SETTINGS.minDeposit)
  );
  const [maxDepositInput, setMaxDepositInput] = useState<string>(
    formatPositiveIntDisplay(DEFAULT_UPI_SETTINGS.maxDeposit)
  );
  const [activeGateway, setActiveGateway] = useState<ActivePaymentGateway>('manual_upi');
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isSwitchingGateway, setIsSwitchingGateway] = useState(false);
  const [isUploadingQr, setIsUploadingQr] = useState(false);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [diagnosticError, setDiagnosticError] = useState<ManualUpiDiagnosticError | null>(null);
  const [qrUploadError, setQrUploadError] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedQrUrl, setCopiedQrUrl] = useState(false);
  const [qrPreviewError, setQrPreviewError] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const applyLoadedSettings = (res: ManualUpiSettings) => {
    const resolvedGateway: ActivePaymentGateway =
      res.activePaymentGateway || (res.enableManualDeposit ? 'manual_upi' : 'none');
    const resolvedAccountName =
      res.merchantName || res.accountName || res.upiName || DEFAULT_UPI_SETTINGS.upiName;
    const resolvedInstructions =
      res.paymentInstructions || res.instructions || DEFAULT_UPI_SETTINGS.paymentInstructions;
    const resolvedSupport =
      res.supportEmail || res.supportContact || DEFAULT_UPI_SETTINGS.supportEmail;
    const resolvedMin = Math.trunc(Number(res.minDeposit ?? DEFAULT_UPI_SETTINGS.minDeposit));
    const resolvedMax = Math.trunc(Number(res.maxDeposit ?? DEFAULT_UPI_SETTINGS.maxDeposit));

    setActiveGateway(resolvedGateway);
    setMinDepositInput(formatPositiveIntDisplay(resolvedMin));
    setMaxDepositInput(formatPositiveIntDisplay(resolvedMax));
    setUpiSettings({
      ...DEFAULT_UPI_SETTINGS,
      ...res,
      upiName: resolvedAccountName,
      accountName: resolvedAccountName,
      merchantName: resolvedAccountName,
      paymentInstructions: resolvedInstructions,
      instructions: resolvedInstructions,
      supportEmail: resolvedSupport,
      supportContact: resolvedSupport,
      minDeposit: resolvedMin,
      maxDeposit: resolvedMax,
      enabled: resolvedGateway === 'manual_upi',
      enableManualDeposit: resolvedGateway === 'manual_upi',
      manualUpiEnabled: resolvedGateway === 'manual_upi',
      activePaymentGateway: resolvedGateway,
      syncDiagnostics: {
        projectId: res.syncDiagnostics?.projectId || FIREBASE_PROJECT_ID,
        databaseId: res.syncDiagnostics?.databaseId || FIRESTORE_DATABASE_ID,
        verifiedPaths: res.syncDiagnostics?.verifiedPaths || [
          'paymentSettings/manualUpi',
          'appSettings/global'
        ],
        manualUpiDocExists: Boolean(res.syncDiagnostics?.manualUpiDocExists),
        globalDocExists: Boolean(res.syncDiagnostics?.globalDocExists),
        qrUrlIsHttps: Boolean(res.qrCodeUrl && res.qrCodeUrl.startsWith('https://')),
        lastVerifiedAt: res.syncDiagnostics?.lastVerifiedAt || new Date().toISOString(),
        savedMinDeposit: resolvedMin,
        savedMaxDeposit: resolvedMax,
        lastError: null
      }
    });
    setQrPreviewError(false);
    setDiagnosticError(null);
  };

  const loadSettings = async (showReloadBanner = false) => {
    setIsLoading(true);
    setSaveError(null);
    setQrUploadError(null);
    if (showReloadBanner) {
      setSaveSuccessMessage(null);
    }
    try {
      const res = await fetchManualUpiSettings(true);
      if (res) {
        applyLoadedSettings(res);
        if (showReloadBanner) {
          setSaveSuccessMessage(
            `Reloaded latest Manual UPI settings from Firestore (${FIREBASE_PROJECT_ID} / ${FIRESTORE_DATABASE_ID} · Min: ₹${Math.trunc(
              Number(res.minDeposit)
            )} · Max: ₹${Math.trunc(Number(res.maxDeposit))}).`
          );
          setTimeout(() => setSaveSuccessMessage(null), 4500);
        }
      }
    } catch (err) {
      const diagErr = extractDiagnosticError(err);
      setDiagnosticError(diagErr);
      setSaveError(`Could not load Manual UPI settings from Firestore: ${diagErr.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadSettings(false);
    const unsub = subscribeToPaymentGatewayState((state) => {
      setActiveGateway(state.activePaymentGateway);
      setUpiSettings((prev) => ({
        ...prev,
        enabled: state.manualUpiEnabled,
        enableManualDeposit: state.manualUpiEnabled,
        manualUpiEnabled: state.manualUpiEnabled,
        activePaymentGateway: state.activePaymentGateway
      }));
    });
    return () => unsub();
  }, []);

  const handleToggleManualUpi = async () => {
    if (isSwitchingGateway || isSaving || isLoading || isUploadingQr) return;
    setSaveError(null);
    setDiagnosticError(null);
    setSaveSuccessMessage(null);

    const currentlyActive = activeGateway === 'manual_upi';
    const nextGateway: ActivePaymentGateway = currentlyActive ? 'none' : 'manual_upi';

    setIsSwitchingGateway(true);
    try {
      const result = await switchActivePaymentGateway(nextGateway);
      setActiveGateway(result.activePaymentGateway);
      setUpiSettings((prev) => ({
        ...prev,
        enabled: result.manualUpiEnabled,
        enableManualDeposit: result.manualUpiEnabled,
        manualUpiEnabled: result.manualUpiEnabled,
        activePaymentGateway: result.activePaymentGateway,
        updatedAt: result.updatedAt || prev.updatedAt,
        updatedBy: result.updatedBy || prev.updatedBy,
        syncDiagnostics: prev.syncDiagnostics
          ? {
              ...prev.syncDiagnostics,
              lastVerifiedAt: new Date().toISOString(),
              lastError: null
            }
          : undefined
      }));
      setSaveSuccessMessage(
        result.activePaymentGateway === 'manual_upi'
          ? 'MANUAL UPI PAYMENT is now ACTIVE (activePaymentGateway = "manual_upi") and verified in paymentSettings/manualUpi & appSettings/global.'
          : 'Manual UPI Payment Gateway has been turned OFF (activePaymentGateway = "none"). Deposits are paused until re-enabled.'
      );
      setTimeout(() => setSaveSuccessMessage(null), 4500);
      if (onRefreshData) onRefreshData();
    } catch (err) {
      const diagErr = extractDiagnosticError(err);
      setDiagnosticError(diagErr);
      setSaveError(`Failed to update gateway status: ${diagErr.message}`);
    } finally {
      setIsSwitchingGateway(false);
    }
  };

  const handleCopyUpi = () => {
    if (!upiSettings.upiId) return;
    navigator.clipboard.writeText(upiSettings.upiId);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2000);
  };

  const handleCopyQrUrl = () => {
    if (!upiSettings.qrCodeUrl) return;
    navigator.clipboard.writeText(upiSettings.qrCodeUrl);
    setCopiedQrUrl(true);
    setTimeout(() => setCopiedQrUrl(false), 2000);
  };

  const handleQrFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setQrUploadError(null);
    setSaveError(null);
    setSaveSuccessMessage(null);
    setIsUploadingQr(true);
    try {
      const httpsDownloadUrl = await processSafeQrUpload(file, {
        upiId: upiSettings.upiId,
        accountName: upiSettings.accountName || upiSettings.merchantName || upiSettings.upiName
      });
      if (!httpsDownloadUrl || !httpsDownloadUrl.startsWith('https://')) {
        throw new Error('QR upload did not return a valid HTTPS download URL.');
      }
      setQrPreviewError(false);
      setUpiSettings((prev) => {
        const existingExtras = Array.isArray(prev.qrImages) ? prev.qrImages : [];
        const updatedQrImages =
          existingExtras.length > 0
            ? Array.from(new Set([httpsDownloadUrl, ...existingExtras])).slice(0, 10)
            : prev.qrImages;
        return {
          ...prev,
          qrCodeUrl: httpsDownloadUrl,
          qrImageUrl: httpsDownloadUrl,
          upiQrUrl: httpsDownloadUrl,
          ...(updatedQrImages !== undefined ? { qrImages: updatedQrImages } : {})
        };
      });
      setSaveSuccessMessage(
        `QR Code (${Math.round(file.size / 1024)} KB) uploaded and verified as HTTPS download URL. Click "Save Settings" to persist to Firestore.`
      );
      setTimeout(() => setSaveSuccessMessage(null), 5000);
    } catch (err) {
      setQrUploadError(err instanceof Error ? err.message : 'QR image upload failed.');
    } finally {
      setIsUploadingQr(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleGenerateHttpsQrFromUpiId = async () => {
    const cleanUpi = (upiSettings.upiId || '').trim();
    const cleanName = (
      upiSettings.accountName ||
      upiSettings.merchantName ||
      upiSettings.upiName ||
      'MOIN BATTLE ESPORTS'
    ).trim();
    if (!cleanUpi) {
      setQrUploadError('Please enter a valid UPI ID first.');
      return;
    }
    setQrUploadError(null);
    setSaveError(null);
    setIsUploadingQr(true);
    try {
      const generatedUrl = buildHttpsQrDownloadUrlFromPayload(buildUpiQrPayload(cleanUpi, cleanName));
      const verified = await verifyHttpsImageUrlLoads(generatedUrl);
      if (!verified) {
        throw new Error('Could not verify generated HTTPS QR image URL.');
      }
      setQrPreviewError(false);
      setUpiSettings((prev) => ({
        ...prev,
        qrCodeUrl: generatedUrl,
        qrImageUrl: generatedUrl,
        upiQrUrl: generatedUrl
      }));
      setSaveSuccessMessage(
        'Generated and verified HTTPS QR Code URL from UPI ID. Click "Save Settings" to publish to Firestore.'
      );
      setTimeout(() => setSaveSuccessMessage(null), 4500);
    } catch (err) {
      setQrUploadError(err instanceof Error ? err.message : 'Failed to generate HTTPS QR Code URL.');
    } finally {
      setIsUploadingQr(false);
    }
  };

  const handleMinDepositChange = (raw: string) => {
    const clean = sanitizePositiveIntInput(raw);
    setMinDepositInput(clean);
    setUpiSettings((prev) => ({
      ...prev,
      minDeposit: clean ? Number(clean) : 0
    }));
  };

  const handleMaxDepositChange = (raw: string) => {
    const clean = sanitizePositiveIntInput(raw);
    setMaxDepositInput(clean);
    setUpiSettings((prev) => ({
      ...prev,
      maxDeposit: clean ? Number(clean) : 0
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploadingQr || isSaving || isLoading) return;

    setSaveSuccessMessage(null);
    setSaveError(null);
    setDiagnosticError(null);
    setQrUploadError(null);

    const trimmedUpiId = (upiSettings.upiId || '').trim();
    const trimmedAccountName = (
      upiSettings.accountName ||
      upiSettings.merchantName ||
      upiSettings.upiName ||
      ''
    ).trim();
    const trimmedInstructions = (
      upiSettings.paymentInstructions ||
      upiSettings.instructions ||
      ''
    ).trim();
    const trimmedSupportEmail = (
      upiSettings.supportEmail ||
      upiSettings.supportContact ||
      ''
    ).trim();
    const trimmedQr = (upiSettings.qrCodeUrl || '').trim();

    if (!trimmedUpiId) {
      setSaveError('UPI ID is required.');
      return;
    }
    if (!trimmedAccountName) {
      setSaveError('Account / Merchant Name is required.');
      return;
    }
    if (trimmedSupportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedSupportEmail)) {
      setSaveError('Please enter a valid Support Email address.');
      return;
    }
    if (!minDepositInput || !/^\d+$/.test(minDepositInput)) {
      setSaveError('Minimum Deposit must be a positive whole number (e.g., ₹20, ₹50, ₹100, ₹200, ₹500).');
      return;
    }
    if (!maxDepositInput || !/^\d+$/.test(maxDepositInput)) {
      setSaveError('Maximum Deposit must be a positive whole number.');
      return;
    }
    const minDeposit = Number(minDepositInput);
    const maxDeposit = Number(maxDepositInput);
    if (!Number.isInteger(minDeposit) || minDeposit < 1) {
      setSaveError('Minimum Deposit must be at least ₹1. Zero or negative amounts are not allowed.');
      return;
    }
    if (!Number.isInteger(maxDeposit) || maxDeposit < 1) {
      setSaveError('Maximum Deposit must be at least ₹1. Zero or negative amounts are not allowed.');
      return;
    }
    if (minDeposit > maxDeposit) {
      setSaveError(
        `Minimum Deposit (₹${minDeposit}) cannot be greater than Maximum Deposit (₹${maxDeposit}).`
      );
      return;
    }
    if (trimmedQr && !trimmedQr.startsWith('https://')) {
      setSaveError('QR Code URL must be a valid HTTPS download URL (starting with https://).');
      return;
    }
    if (trimmedQr && qrPreviewError) {
      setSaveError(
        'The current QR Code image failed to load in Live QR Preview. Please upload a valid QR image or enter a working HTTPS image URL before saving.'
      );
      return;
    }

    setIsSaving(true);
    try {
      await saveManualUpiSettings({
        ...upiSettings,
        upiId: trimmedUpiId,
        upiName: trimmedAccountName,
        accountName: trimmedAccountName,
        merchantName: trimmedAccountName,
        qrCodeUrl: trimmedQr,
        qrImageUrl: trimmedQr,
        upiQrUrl: trimmedQr,
        ...(Array.isArray(upiSettings.qrImages) ? { qrImages: upiSettings.qrImages } : {}),
        paymentInstructions: trimmedInstructions,
        instructions: trimmedInstructions,
        supportEmail: trimmedSupportEmail || 'moinbattlehelp@gmail.com',
        supportContact: trimmedSupportEmail || 'moinbattlehelp@gmail.com',
        minDeposit,
        maxDeposit,
        enabled: activeGateway === 'manual_upi',
        enableManualDeposit: activeGateway === 'manual_upi',
        manualUpiEnabled: activeGateway === 'manual_upi'
      });

      // Reload fresh values directly from Firestore so Admin UI displays the actual persisted Minimum & Maximum Deposit
      const reloaded = await fetchManualUpiSettings(true);
      applyLoadedSettings(reloaded);

      const persistedMin = Math.trunc(Number(reloaded.minDeposit));
      const persistedMax = Math.trunc(Number(reloaded.maxDeposit));
      const persistedGateway = reloaded.activePaymentGateway || activeGateway;

      setSaveSuccessMessage(
        `Verified & saved to Firestore (${FIREBASE_PROJECT_ID} / ${FIRESTORE_DATABASE_ID} → paymentSettings/manualUpi & appSettings/global · Min: ₹${persistedMin} · Max: ₹${persistedMax} · activePaymentGateway = "${persistedGateway}").`
      );
      setTimeout(() => setSaveSuccessMessage(null), 6000);
      if (onRefreshData) onRefreshData();
    } catch (err) {
      const diagErr = extractDiagnosticError(err);
      setDiagnosticError(diagErr);
      setSaveError(`Failed to save Manual UPI Gateway: ${diagErr.message}`);
    } finally {
      setIsSaving(false);
    }
  };

  const isManualUpiActive = activeGateway === 'manual_upi';
  const isHttpsQr = Boolean(upiSettings.qrCodeUrl && upiSettings.qrCodeUrl.startsWith('https://'));
  const savedMinDisplay = Math.trunc(
    Number(upiSettings.syncDiagnostics?.savedMinDeposit ?? upiSettings.minDeposit ?? 0)
  );
  const savedMaxDisplay = Math.trunc(
    Number(upiSettings.syncDiagnostics?.savedMaxDeposit ?? upiSettings.maxDeposit ?? 0)
  );

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header Status Banner */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className={`p-2.5 rounded-xl border shrink-0 ${
              isManualUpiActive
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : 'bg-slate-800 border-slate-700 text-slate-400'
            }`}
          >
            <QrCode className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white flex items-center gap-2 flex-wrap">
              <span>MANUAL UPI PAYMENT</span>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider rounded border ${
                  isManualUpiActive
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isManualUpiActive ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
                  }`}
                />
                {isManualUpiActive ? 'ACTIVE' : 'OFF'}
              </span>
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Exclusive deposit gateway for Moin Battle. Syncs directly with the User App via Firestore documents{' '}
              <span className="font-mono text-slate-300">paymentSettings/manualUpi</span> and{' '}
              <span className="font-mono text-slate-300">appSettings/global</span>.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => loadSettings(true)}
            disabled={isLoading || isSaving || isUploadingQr}
            className="px-3 py-2 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 rounded-xl text-xs font-semibold text-slate-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            title="Fetch latest configuration directly from Firestore server"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${isLoading ? 'animate-spin' : ''}`} />
            <span>Reload Settings</span>
          </button>

          {onNavigateDeposits && (
            <button
              type="button"
              onClick={onNavigateDeposits}
              className="px-3.5 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 rounded-xl text-xs font-bold text-emerald-300 flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowDownLeft className="w-3.5 h-3.5" />
              <span>Review Deposits</span>
            </button>
          )}
        </div>
      </div>

      {saveSuccessMessage && (
        <div className="p-4 bg-emerald-950/40 border border-emerald-500/40 rounded-2xl text-xs text-emerald-300 font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{saveSuccessMessage}</span>
        </div>
      )}

      {saveError && (
        <div className="p-4 bg-red-950/40 border border-red-500/40 rounded-2xl text-xs text-red-300 font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div>{saveError}</div>
            {diagnosticError && (diagnosticError.httpStatus || diagnosticError.errorCode) && (
              <div className="text-[11px] font-mono text-red-400/90">
                {diagnosticError.httpStatus ? `HTTP ${diagnosticError.httpStatus}` : ''}
                {diagnosticError.httpStatus && diagnosticError.errorCode ? ' · ' : ''}
                {diagnosticError.errorCode ? `Code: ${diagnosticError.errorCode}` : ''}
              </div>
            )}
          </div>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Gateway Enabled ON / OFF Switch */}
        <div
          className={`p-5 rounded-2xl border transition-colors ${
            isManualUpiActive
              ? 'bg-emerald-950/15 border-emerald-500/30'
              : 'bg-[#0f131c] border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-xl shrink-0 ${
                  isManualUpiActive
                    ? 'bg-emerald-500/20 text-emerald-400'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <span>Gateway Enabled</span>
                  <span className={`text-xs font-mono font-bold ${isManualUpiActive ? 'text-emerald-400' : 'text-slate-400'}`}>
                    {isManualUpiActive ? 'ON' : 'OFF'}
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  When ON, players deposit directly to your Manual UPI ID / QR Code and submit their UTR + payment screenshot for admin verification.
                </p>
                <p className="text-[11px] text-slate-500 mt-1 font-mono">
                  Firestore sync: paymentSettings/manualUpi &amp; appSettings/global (activePaymentGateway = &quot;{activeGateway}&quot;)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {isSwitchingGateway && <Loader2 className="w-4 h-4 text-emerald-400 animate-spin" />}
              <button
                type="button"
                role="switch"
                aria-checked={isManualUpiActive}
                disabled={isSwitchingGateway || isLoading || isSaving || isUploadingQr}
                onClick={handleToggleManualUpi}
                className={`w-14 h-7 flex items-center rounded-full p-1 transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
                  isManualUpiActive
                    ? 'bg-emerald-500 justify-end'
                    : 'bg-slate-700 justify-start'
                }`}
              >
                <div className="w-5 h-5 bg-white rounded-full shadow-md" />
              </button>
            </div>
          </div>
        </div>

        {/* UPI Account Details & Deposit Limits */}
        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3 flex-wrap gap-2">
            <h3 className="text-xs font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-2">
              <IndianRupee className="w-4 h-4" />
              <span>Manual UPI Account Details &amp; Deposit Limits</span>
            </h3>
            {upiSettings.updatedAt && (
              <span className="text-[10px] text-slate-400 font-mono">
                Last saved: {new Date(upiSettings.updatedAt).toLocaleString('en-IN')}
                {upiSettings.updatedBy ? ` by ${upiSettings.updatedBy}` : ''}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                UPI ID *
              </label>
              <div className="relative flex items-center">
                <input
                  type="text"
                  placeholder="e.g. 9508195510@ybl"
                  value={upiSettings.upiId}
                  onChange={(e) => setUpiSettings({ ...upiSettings, upiId: e.target.value })}
                  className="w-full pl-3 pr-10 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:border-emerald-500"
                  required
                />
                <button
                  type="button"
                  onClick={handleCopyUpi}
                  title="Copy UPI ID"
                  className="absolute right-2 p-1.5 text-slate-400 hover:text-emerald-400 rounded-lg cursor-pointer"
                >
                  {copiedUpi ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                Account / Merchant Name *
              </label>
              <input
                type="text"
                placeholder="e.g. MOIN BATTLE ESPORTS"
                value={upiSettings.accountName ?? upiSettings.merchantName ?? upiSettings.upiName}
                onChange={(e) =>
                  setUpiSettings({
                    ...upiSettings,
                    upiName: e.target.value,
                    accountName: e.target.value,
                    merchantName: e.target.value
                  })
                }
                className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Minimum Deposit (₹) *
                </label>
                {minDepositInput && (
                  <span className="text-[11px] font-mono text-emerald-400 font-bold">
                    ₹{Number(minDepositInput).toLocaleString('en-IN')}
                  </span>
                )}
              </div>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                placeholder="e.g. 20, 50, 100, 200, 500"
                value={minDepositInput}
                onChange={(e) => handleMinDepositChange(e.target.value)}
                className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-emerald-500"
                required
              />
              <div className="flex flex-wrap items-center gap-1.5 mt-2">
                {QUICK_MIN_DEPOSIT_PRESETS.map((preset) => {
                  const isSelected = minDepositInput === String(preset);
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleMinDepositChange(String(preset))}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-mono font-bold border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50'
                          : 'bg-[#090c13] text-slate-400 border-slate-700/80 hover:text-white hover:border-slate-600'
                      }`}
                    >
                      ₹{preset}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider">
                  Maximum Deposit (₹) *
                </label>
                {maxDepositInput && (
                  <span className="text-[11px] font-mono text-slate-300 font-bold">
                    ₹{Number(maxDepositInput).toLocaleString('en-IN')}
                  </span>
                )}
              </div>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                placeholder="e.g. 10000"
                value={maxDepositInput}
                onChange={(e) => handleMaxDepositChange(e.target.value)}
                className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-emerald-500"
                required
              />
              <p className="text-[10px] text-slate-500 mt-2">
                Must be a positive whole number greater than or equal to Minimum Deposit.
              </p>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-slate-400" />
                <span>Support Email / Contact</span>
              </label>
              <input
                type="email"
                placeholder="moinbattlehelp@gmail.com"
                value={upiSettings.supportEmail ?? upiSettings.supportContact ?? ''}
                onChange={(e) =>
                  setUpiSettings({
                    ...upiSettings,
                    supportEmail: e.target.value,
                    supportContact: e.target.value
                  })
                }
                className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* QR Code (Upload / HTTPS Download URL) & Payment Instructions */}
        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3 flex-wrap gap-2">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-emerald-400" />
              <span>QR Code (Upload / HTTPS Download URL) &amp; Payment Instructions</span>
            </h3>
            <span
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                isHttpsQr && !qrPreviewError
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/10 text-amber-300 border-amber-500/30'
              }`}
            >
              {isHttpsQr && !qrPreviewError
                ? 'HTTPS Download URL Verified'
                : upiSettings.qrCodeUrl
                ? 'Verify QR URL'
                : 'No QR URL Configured'}
            </span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <div className="lg:col-span-2 space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  QR Code Image Upload (PNG, JPG/JPEG, WEBP · Max 2 MB)
                </label>
                <div className="flex flex-wrap items-center gap-2.5">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
                    onChange={handleQrFileChange}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isUploadingQr || isSaving}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3.5 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isUploadingQr ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{isUploadingQr ? 'Uploading & Verifying QR...' : 'Upload QR Image'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isUploadingQr || isSaving || !upiSettings.upiId.trim()}
                    onClick={handleGenerateHttpsQrFromUpiId}
                    className="px-3 py-2 bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Generate HTTPS QR from UPI ID</span>
                  </button>

                  {upiSettings.qrCodeUrl && (
                    <button
                      type="button"
                      disabled={isUploadingQr || isSaving}
                      onClick={() => {
                        setQrPreviewError(false);
                        setQrUploadError(null);
                        setUpiSettings({
                          ...upiSettings,
                          qrCodeUrl: '',
                          qrImageUrl: '',
                          upiQrUrl: ''
                        });
                      }}
                      className="px-3 py-2 bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-red-300 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove QR</span>
                    </button>
                  )}
                </div>
                {qrUploadError && (
                  <p className="text-[11px] text-red-400 mt-1.5 font-semibold flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>{qrUploadError}</span>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                  QR Code HTTPS Download URL
                </label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    placeholder="https://... (Persisted HTTPS download URL read by User App)"
                    value={upiSettings.qrCodeUrl}
                    onChange={(e) => {
                      setQrPreviewError(false);
                      setQrUploadError(null);
                      setUpiSettings({
                        ...upiSettings,
                        qrCodeUrl: e.target.value,
                        qrImageUrl: e.target.value,
                        upiQrUrl: e.target.value
                      });
                    }}
                    className="w-full pl-3 pr-16 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                  {upiSettings.qrCodeUrl && (
                    <div className="absolute right-2 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={handleCopyQrUrl}
                        title="Copy QR HTTPS URL"
                        className="p-1.5 text-slate-400 hover:text-emerald-400 rounded-lg cursor-pointer"
                      >
                        {copiedQrUrl ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {isHttpsQr && (
                        <a
                          href={upiSettings.qrCodeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Open QR HTTPS URL"
                          className="p-1.5 text-slate-400 hover:text-emerald-400 rounded-lg"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Persisted as a verified <span className="font-mono text-slate-400">https://</span> download URL in{' '}
                  <span className="font-mono text-slate-400">paymentSettings/manualUpi</span> and{' '}
                  <span className="font-mono text-slate-400">appSettings/global</span> for Android User App compatibility.
                </p>
              </div>

              {Array.isArray(upiSettings.qrImages) && upiSettings.qrImages.length > 1 && (
                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5">
                    Saved QR Images ({upiSettings.qrImages.length})
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {upiSettings.qrImages.map((imgUrl, idx) => (
                      <button
                        key={`${imgUrl}-${idx}`}
                        type="button"
                        onClick={() => {
                          setQrPreviewError(false);
                          setUpiSettings((prev) => ({
                            ...prev,
                            qrCodeUrl: imgUrl,
                            qrImageUrl: imgUrl,
                            upiQrUrl: imgUrl
                          }));
                        }}
                        className={`p-1 rounded-lg border transition-colors cursor-pointer bg-white ${
                          upiSettings.qrCodeUrl === imgUrl
                            ? 'border-emerald-500 ring-2 ring-emerald-500/40'
                            : 'border-slate-700 opacity-75 hover:opacity-100'
                        }`}
                        title={`Use QR #${idx + 1} as primary`}
                      >
                        <img
                          src={imgUrl}
                          alt={`Saved QR ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="w-12 h-12 object-contain rounded"
                        />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  <span>Payment Instructions</span>
                </label>
                <textarea
                  rows={3}
                  value={upiSettings.paymentInstructions ?? upiSettings.instructions ?? ''}
                  onChange={(e) =>
                    setUpiSettings({
                      ...upiSettings,
                      paymentInstructions: e.target.value,
                      instructions: e.target.value
                    })
                  }
                  className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {/* Live QR Preview Box */}
            <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 flex flex-col items-center justify-center text-center min-h-[220px]">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                Live QR Preview
              </div>
              {upiSettings.qrCodeUrl && !qrPreviewError ? (
                <img
                  src={upiSettings.qrCodeUrl}
                  alt="UPI Payment QR Code"
                  onLoad={() => setQrPreviewError(false)}
                  onError={() => setQrPreviewError(true)}
                  referrerPolicy="no-referrer"
                  className="w-36 h-36 object-contain rounded-lg bg-white p-1.5 border border-slate-700"
                />
              ) : (
                <div className="w-36 h-36 rounded-lg bg-slate-900 border border-dashed border-slate-700 flex flex-col items-center justify-center p-3 text-slate-500">
                  <QrCode className="w-8 h-8 mb-1.5 opacity-60" />
                  <span className="text-[10px]">
                    {qrPreviewError ? 'Image failed to load' : 'No QR code set'}
                  </span>
                </div>
              )}
              <div className="mt-2 text-[11px] font-mono font-bold text-emerald-400 truncate max-w-full">
                {upiSettings.upiId || '—'}
              </div>
              <div className="text-[10px] text-slate-400 truncate max-w-full">
                {upiSettings.accountName || upiSettings.merchantName || upiSettings.upiName || '—'}
              </div>
              {savedMinDisplay > 0 && savedMaxDisplay > 0 && (
                <div className="mt-1.5 text-[10px] font-mono text-slate-300">
                  Saved Limits: ₹{savedMinDisplay.toLocaleString('en-IN')} – ₹{savedMaxDisplay.toLocaleString('en-IN')}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Safe Firestore Sync Diagnostics Panel */}
        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 flex-wrap gap-2">
            <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-400" />
              <span>Firestore User App Sync Diagnostics</span>
            </h3>
            <span
              className={`text-[10px] font-mono ${
                diagnosticError ? 'text-red-400 font-bold' : 'text-emerald-400'
              }`}
            >
              {diagnosticError
                ? `Last Save Failed: ${new Date(diagnosticError.failedAt).toLocaleTimeString('en-IN')}`
                : upiSettings.syncDiagnostics?.lastVerifiedAt
                ? `Verified: ${new Date(upiSettings.syncDiagnostics.lastVerifiedAt).toLocaleTimeString('en-IN')}`
                : 'Ready'}
            </span>
          </div>

          {diagnosticError && (
            <div className="p-3.5 rounded-xl bg-red-950/35 border border-red-500/40 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-red-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                  <span>Actual Backend Diagnostic Error</span>
                </span>
                <span className="text-[10px] font-mono text-red-300">
                  {diagnosticError.httpStatus ? `HTTP ${diagnosticError.httpStatus}` : 'CLIENT/BACKEND'}
                  {diagnosticError.errorCode ? ` · ${diagnosticError.errorCode}` : ''}
                </span>
              </div>
              <div className="text-xs font-mono text-red-200 break-words">
                {diagnosticError.message}
              </div>
              {diagnosticError.detail && diagnosticError.detail !== diagnosticError.message && (
                <div className="text-[11px] font-mono text-red-300/80 break-words">
                  Detail: {diagnosticError.detail}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80">
              <div className="text-[10px] text-slate-500 uppercase font-bold">Firebase Project ID</div>
              <div className="font-mono font-bold text-white mt-0.5">
                {upiSettings.syncDiagnostics?.projectId || FIREBASE_PROJECT_ID}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80">
              <div className="text-[10px] text-slate-500 uppercase font-bold">Firestore Database ID</div>
              <div className="font-mono font-bold text-white mt-0.5">
                {upiSettings.syncDiagnostics?.databaseId || FIRESTORE_DATABASE_ID}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80">
              <div className="text-[10px] text-slate-500 uppercase font-bold">activePaymentGateway</div>
              <div className="font-mono font-bold text-emerald-400 mt-0.5">
                &quot;{activeGateway}&quot;
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80">
              <div className="text-[10px] text-slate-500 uppercase font-bold">Saved Deposit Limits</div>
              <div className="font-mono font-bold text-emerald-400 mt-0.5">
                {savedMinDisplay > 0 ? `₹${savedMinDisplay.toLocaleString('en-IN')}` : '—'} –{' '}
                {savedMaxDisplay > 0 ? `₹${savedMaxDisplay.toLocaleString('en-IN')}` : '—'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800/80">
              <div className="text-[10px] text-slate-500 uppercase font-bold">QR Download URL</div>
              <div
                className={`font-mono font-bold mt-0.5 ${
                  isHttpsQr && !qrPreviewError ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {isHttpsQr && !qrPreviewError ? 'HTTPS Verified' : upiSettings.qrCodeUrl ? 'Needs HTTPS' : 'Empty'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1">
            <div className="font-mono">
              Synced paths: <span className="text-slate-200">paymentSettings/manualUpi</span> &amp;{' '}
              <span className="text-slate-200">appSettings/global</span>
            </div>
            <div className="font-mono">
              Last saved:{' '}
              <span className="text-slate-200">
                {upiSettings.updatedAt ? new Date(upiSettings.updatedAt).toLocaleString('en-IN') : '—'}
              </span>
              {upiSettings.updatedBy ? ` (${upiSettings.updatedBy})` : ''}
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={isSaving || isLoading || isUploadingQr}
            className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_20px_rgba(16,185,129,0.3)] flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? 'Verifying & Saving...' : 'Save Settings'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};

