import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  FileDown,
  FileEdit,
  Trash2,
  CheckCircle2,
  XCircle,
  Clock,
  Search,
  RefreshCw,
  Eye,
  X,
  Lock,
  AlertTriangle,
  History,
  FileText,
  Database,
  Mail,
  UserCheck,
  HelpCircle,
  Loader2,
  Check,
  Save,
  Globe
} from 'lucide-react';
import { reauthenticateWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '../../firebase/config';
import { useAdminAuth } from '../../context/AdminAuthContext';
import {
  DataRequest,
  PrivacyAuditLog,
  PrivacyCmsPage,
  PrivacyRetentionConfig,
  UserConsentRecord,
  UserProfile
} from '../../types';
import {
  DEFAULT_GRIEVANCE_CONTACT_EMAIL,
  subscribeToDataRequests,
  fetchDataRequests,
  fetchConsentRecords,
  fetchUserConsentByUid,
  fetchPrivacyAuditLogs,
  recordPrivacyAuditEvent,
  updateDataRequestStatusBackend,
  processCorrectionRequestBackend,
  generateUserDataExportBackend,
  downloadProtectedExportFile,
  executeDeletionRequestBackend,
  fetchPrivacyRetentionConfig,
  savePrivacyRetentionConfig,
  fetchPrivacyCmsPages,
  savePrivacyCmsPage
} from '../../services/privacyService';
import { formatUserFacingError } from '../../services/adminService';

interface PrivacyManagementProps {
  users: UserProfile[];
  onRefreshAll?: () => void;
}

type PrivacySubTab = 'requests' | 'consents' | 'audit' | 'retention' | 'cms';

const DELETION_WARNING_TEXT =
  "This action may permanently remove the user's account data. Financial, fraud-prevention, legal, security, or audit records may require retention where applicable.";

function formatTs(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

function getStatusBadgeClass(status: string): string {
  switch (status) {
    case 'pending':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    case 'processing':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'completed':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
    case 'rejected':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    case 'clarification_requested':
      return 'bg-purple-500/15 text-purple-300 border-purple-500/30';
    default:
      return 'bg-slate-800 text-slate-300 border-slate-700';
  }
}

function getTypeBadgeClass(type: string): string {
  switch (type.toUpperCase()) {
    case 'ACCESS':
      return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'CORRECTION':
      return 'bg-purple-500/15 text-purple-300 border-purple-500/30';
    case 'DELETION':
      return 'bg-red-500/15 text-red-300 border-red-500/30';
    default:
      return 'bg-slate-800 text-slate-300 border-slate-700';
  }
}

export const PrivacyManagement: React.FC<PrivacyManagementProps> = ({ users, onRefreshAll }) => {
  const { isSuperAdmin, hasPermission, verifyTwoStepCode } = useAdminAuth();

  // Granular DPDP RBAC checks (also enforced server-side and in Firestore rules)
  const canViewPrivacy =
    isSuperAdmin ||
    hasPermission('all') ||
    hasPermission('privacy_view') ||
    hasPermission('privacy_process') ||
    hasPermission('privacy_export') ||
    hasPermission('privacy_delete');
  const canProcessPrivacy = isSuperAdmin || hasPermission('all') || hasPermission('privacy_process');
  const canExportPrivacy = isSuperAdmin || hasPermission('all') || hasPermission('privacy_export');
  const canDeletePrivacy = isSuperAdmin || hasPermission('all') || hasPermission('privacy_delete');

  const [activeSubTab, setActiveSubTab] = useState<PrivacySubTab>('requests');
  const [requests, setRequests] = useState<DataRequest[]>([]);
  const [consents, setConsents] = useState<UserConsentRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<PrivacyAuditLog[]>([]);
  const [retentionConfig, setRetentionConfig] = useState<PrivacyRetentionConfig | null>(null);
  const [cmsPages, setCmsPages] = useState<PrivacyCmsPage[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [consentSearch, setConsentSearch] = useState('');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState<string>('ALL');

  // Request Details Modal
  const [selectedRequest, setSelectedRequest] = useState<DataRequest | null>(null);
  const [selectedRequestConsent, setSelectedRequestConsent] = useState<UserConsentRecord | null>(null);
  const [isActionRunning, setIsActionRunning] = useState(false);
  const [actionReason, setActionReason] = useState('');
  const [preparedExport, setPreparedExport] = useState<{
    requestId: string;
    downloadUrl: string;
    expiresAt: string;
    recordCounts: Record<string, number>;
  } | null>(null);

  // High-Risk Deletion Modal state
  const [deletionModalOpen, setDeletionModalOpen] = useState(false);
  const [deletionAckChecked, setDeletionAckChecked] = useState(false);
  const [deletionReAuthDone, setDeletionReAuthDone] = useState(false);
  const [deletionReAuthMethod, setDeletionReAuthMethod] = useState<'google' | '2step'>('google');
  const [deletionReAuthMode, setDeletionReAuthMode] = useState<'idle' | 'google' | '2step'>('idle');
  const [deletionTwoStepInput, setDeletionTwoStepInput] = useState('');
  const [deletionVerifiedTwoStepCode, setDeletionVerifiedTwoStepCode] = useState('');
  const [deletionConfirmPhrase, setDeletionConfirmPhrase] = useState('');
  const [deletionReason, setDeletionReason] = useState('');
  const [deletionModalError, setDeletionModalError] = useState<string | null>(null);

  // Consent Viewer Modal
  const [viewingConsent, setViewingConsent] = useState<UserConsentRecord | null>(null);

  // Retention Editor
  const [isSavingRetention, setIsSavingRetention] = useState(false);

  // Privacy CMS Editor
  const [selectedCmsSlug, setSelectedCmsSlug] = useState<string>('privacy_policy');
  const [editingCms, setEditingCms] = useState<PrivacyCmsPage | null>(null);
  const [cmsChangeNote, setCmsChangeNote] = useState('');
  const [isSavingCms, setIsSavingCms] = useState(false);
  const [showCmsPreview, setShowCmsPreview] = useState(false);
  const [showCmsHistory, setShowCmsHistory] = useState(false);

  const usersByUid = useMemo(() => {
    const map = new Map<string, UserProfile>();
    for (const u of users || []) {
      if (u.uid) map.set(u.uid, u);
      if (u.id) map.set(u.id, u);
    }
    return map;
  }, [users]);

  const showBanner = (type: 'success' | 'error' | 'info', text: string) => {
    setBanner({ type, text });
    if (type === 'success') {
      setTimeout(() => {
        setBanner((prev) => (prev?.text === text ? null : prev));
      }, 5000);
    }
  };

  const loadAllPrivacyData = async () => {
    setIsLoading(true);
    try {
      const [reqList, consentList, logsList, retCfg, pages] = await Promise.allSettled([
        fetchDataRequests(),
        fetchConsentRecords(),
        fetchPrivacyAuditLogs(),
        fetchPrivacyRetentionConfig(),
        fetchPrivacyCmsPages()
      ]);
      if (reqList.status === 'fulfilled') setRequests(reqList.value);
      if (consentList.status === 'fulfilled') setConsents(consentList.value);
      if (logsList.status === 'fulfilled') setAuditLogs(logsList.value);
      if (retCfg.status === 'fulfilled') setRetentionConfig(retCfg.value);
      if (pages.status === 'fulfilled') {
        setCmsPages(pages.value);
        const current = pages.value.find((p) => p.slug === selectedCmsSlug) || pages.value[0];
        if (current) setEditingCms({ ...current });
      }
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!canViewPrivacy) return;
    loadAllPrivacyData();
    const unsub = subscribeToDataRequests(
      (live) => {
        setRequests(live);
        setSelectedRequest((prev) => (prev ? live.find((r) => r.id === prev.id) || prev : null));
      },
      () => {
        // Fallback already handled in loadAllPrivacyData
      }
    );
    return () => unsub();
  }, [canViewPrivacy]);

  useEffect(() => {
    const found = cmsPages.find((p) => p.slug === selectedCmsSlug);
    if (found) {
      setEditingCms({ ...found });
      setCmsChangeNote('');
    }
  }, [selectedCmsSlug, cmsPages]);

  const kpis = useMemo(() => {
    return {
      pending: requests.filter((r) => r.status === 'pending').length,
      processing: requests.filter((r) => r.status === 'processing' || r.status === 'clarification_requested').length,
      completed: requests.filter((r) => r.status === 'completed').length,
      rejected: requests.filter((r) => r.status === 'rejected').length,
      deletion: requests.filter((r) => r.requestType.toUpperCase() === 'DELETION').length,
      access: requests.filter((r) => r.requestType.toUpperCase() === 'ACCESS').length,
      correction: requests.filter((r) => r.requestType.toUpperCase() === 'CORRECTION').length
    };
  }, [requests]);

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (typeFilter !== 'ALL' && r.requestType.toUpperCase() !== typeFilter) return false;
      if (!q) return true;
      const userObj = usersByUid.get(r.userId);
      const ffName = (r.freeFireName !== '—' ? r.freeFireName : userObj?.freeFireName || '').toLowerCase();
      const ffUid = (r.freeFireUid !== '—' ? r.freeFireUid : userObj?.freeFireUid || '').toLowerCase();
      return (
        r.requestId.toLowerCase().includes(q) ||
        r.userId.toLowerCase().includes(q) ||
        ffName.includes(q) ||
        ffUid.includes(q)
      );
    });
  }, [requests, searchQuery, statusFilter, typeFilter, usersByUid]);

  const filteredConsents = useMemo(() => {
    const q = consentSearch.trim().toLowerCase();
    if (!q) return consents;
    return consents.filter(
      (c) => c.userId.toLowerCase().includes(q) || c.consentVersion.toLowerCase().includes(q)
    );
  }, [consents, consentSearch]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditActionFilter !== 'ALL' && log.action !== auditActionFilter) return false;
      if (!q) return true;
      return (
        log.logId.toLowerCase().includes(q) ||
        log.requestId.toLowerCase().includes(q) ||
        log.userId.toLowerCase().includes(q) ||
        log.adminId.toLowerCase().includes(q) ||
        (log.adminEmail || '').toLowerCase().includes(q) ||
        (log.reason || '').toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditActionFilter]);

  const handleOpenRequestDetails = async (req: DataRequest) => {
    setSelectedRequest(req);
    setActionReason('');
    setSelectedRequestConsent(null);
    setPreparedExport((prev) => (prev?.requestId === req.id ? prev : null));

    // Fetch consent & log REQUEST_VIEWED immutably
    const [consent] = await Promise.all([
      fetchUserConsentByUid(req.userId),
      recordPrivacyAuditEvent({
        requestId: req.requestId,
        userId: req.userId,
        action: 'REQUEST_VIEWED',
        reason: `Opened ${req.requestType} request details`
      })
    ]);
    setSelectedRequestConsent(consent);
    fetchPrivacyAuditLogs().then(setAuditLogs).catch(() => {});
  };

  const handleOpenConsentDetails = async (consent: UserConsentRecord) => {
    setViewingConsent(consent);
    await recordPrivacyAuditEvent({
      requestId: 'CONSENT_RECORD',
      userId: consent.userId,
      action: 'CONSENT_VIEWED',
      reason: `Viewed consent version ${consent.consentVersion}`
    });
    fetchPrivacyAuditLogs().then(setAuditLogs).catch(() => {});
  };

  const handleStatusUpdate = async (
    nextStatus: 'processing' | 'completed' | 'rejected' | 'clarification_requested'
  ) => {
    if (!selectedRequest || !canProcessPrivacy) return;
    if ((nextStatus === 'rejected' || nextStatus === 'clarification_requested') && !actionReason.trim()) {
      showBanner('error', 'Please enter a reason / clarification note before proceeding.');
      return;
    }
    setIsActionRunning(true);
    try {
      const res = await updateDataRequestStatusBackend({
        requestId: selectedRequest.id,
        status: nextStatus,
        reason: actionReason.trim(),
        note: actionReason.trim()
      });
      showBanner('success', res.message);
      setActionReason('');
      await loadAllPrivacyData();
    } catch (err) {
      showBanner('error', formatUserFacingError(err));
    } finally {
      setIsActionRunning(false);
    }
  };

  const handleCorrectionDecision = async (decision: 'approve' | 'reject' | 'clarify') => {
    if (!selectedRequest || !canProcessPrivacy) return;
    if (!actionReason.trim()) {
      showBanner('error', 'Please enter a review reason / note (required for DPDP audit log).');
      return;
    }
    setIsActionRunning(true);
    try {
      const res = await processCorrectionRequestBackend({
        requestId: selectedRequest.id,
        decision,
        reason: actionReason.trim(),
        correctionField: selectedRequest.correctionField,
        requestedValue: selectedRequest.requestedValue
      });
      showBanner('success', res.message);
      setActionReason('');
      await loadAllPrivacyData();
      if (onRefreshAll) onRefreshAll();
    } catch (err) {
      showBanner('error', formatUserFacingError(err));
    } finally {
      setIsActionRunning(false);
    }
  };

  const handleGenerateExport = async () => {
    if (!selectedRequest || !canExportPrivacy) return;
    setIsActionRunning(true);
    try {
      const res = await generateUserDataExportBackend({
        requestId: selectedRequest.id,
        userId: selectedRequest.userId,
        reason: actionReason.trim() || `DPDP Access Export for ${selectedRequest.requestId}`
      });
      setPreparedExport({
        requestId: selectedRequest.id,
        downloadUrl: res.downloadUrl,
        expiresAt: res.expiresAt,
        recordCounts: res.recordCounts
      });
      showBanner('success', res.message);
      await loadAllPrivacyData();
    } catch (err) {
      showBanner('error', formatUserFacingError(err));
    } finally {
      setIsActionRunning(false);
    }
  };

  const handleDownloadExport = async () => {
    if (!preparedExport || !selectedRequest) return;
    setIsActionRunning(true);
    try {
      await downloadProtectedExportFile(
        preparedExport.downloadUrl,
        `moinbattle-dpdp-export-${selectedRequest.userId.slice(0, 10)}.json`
      );
      showBanner('success', 'Protected export JSON downloaded successfully.');
    } catch (err) {
      showBanner('error', formatUserFacingError(err));
    } finally {
      setIsActionRunning(false);
    }
  };

  const openHighRiskDeletionModal = () => {
    if (!selectedRequest || !canDeletePrivacy) return;
    setDeletionAckChecked(false);
    setDeletionReAuthDone(false);
    setDeletionReAuthMethod('google');
    setDeletionReAuthMode('idle');
    setDeletionTwoStepInput('');
    setDeletionVerifiedTwoStepCode('');
    setDeletionConfirmPhrase('');
    setDeletionReason(actionReason.trim() || 'Verified user DPDP erasure request');
    setDeletionModalError(null);
    setDeletionModalOpen(true);
  };

  const handleDeletionGoogleReAuth = async () => {
    setDeletionModalError(null);
    const user = auth.currentUser;
    if (!user) {
      setDeletionModalError('Session expired. Please login again.');
      return;
    }
    setDeletionReAuthMode('google');
    try {
      await reauthenticateWithPopup(user, googleProvider);
      await user.getIdToken(true);
      setDeletionReAuthMethod('google');
      setDeletionVerifiedTwoStepCode('');
      setDeletionReAuthDone(true);
      setDeletionModalError(null);
    } catch {
      // If popup is blocked in iframe, offer 2-step verification confirmation fallback
      setDeletionReAuthMode('2step');
      setDeletionModalError('Google re-authentication popup could not open. Confirm with your Admin 2-Step Verification Code below.');
    }
  };

  const handleDeletionTwoStepReAuth = async () => {
    setDeletionModalError(null);
    const entered = deletionTwoStepInput.trim();
    if (!entered) {
      setDeletionModalError('Enter your 2-Step Verification Code.');
      return;
    }
    const ok = await verifyTwoStepCode(entered);
    if (ok) {
      setDeletionReAuthMethod('2step');
      setDeletionVerifiedTwoStepCode(entered);
      setDeletionReAuthDone(true);
      setDeletionTwoStepInput('');
      setDeletionModalError(null);
    } else {
      setDeletionTwoStepInput('');
      setDeletionVerifiedTwoStepCode('');
      setDeletionModalError('Invalid 2-Step Verification Code. Re-authentication failed.');
    }
  };

  const handleExecuteHighRiskDeletion = async () => {
    if (!selectedRequest || !canDeletePrivacy) return;
    setDeletionModalError(null);

    const expectedPhrase = `DELETE ${selectedRequest.userId}`;
    if (!deletionAckChecked) {
      setDeletionModalError('You must acknowledge the permanent deletion and retention notice.');
      return;
    }
    if (!deletionReAuthDone) {
      setDeletionModalError('Please complete secure re-authentication before proceeding.');
      return;
    }
    if (deletionConfirmPhrase.trim() !== expectedPhrase) {
      setDeletionModalError(`Final confirmation phrase must match exactly: ${expectedPhrase}`);
      return;
    }

    setIsActionRunning(true);
    try {
      const res = await executeDeletionRequestBackend({
        requestId: selectedRequest.id,
        userId: selectedRequest.userId,
        confirmationPhrase: deletionConfirmPhrase.trim(),
        reason: deletionReason.trim() || 'DPDP Deletion Request completed',
        acknowledgementAccepted: true,
        reAuthMethod: deletionReAuthMethod,
        twoStepCode: deletionReAuthMethod === '2step' ? deletionVerifiedTwoStepCode : undefined
      });
      setDeletionVerifiedTwoStepCode('');
      setDeletionModalOpen(false);
      showBanner('success', res.message);
      await loadAllPrivacyData();
      if (onRefreshAll) onRefreshAll();
    } catch (err) {
      setDeletionModalError(formatUserFacingError(err));
    } finally {
      setIsActionRunning(false);
    }
  };

  const handleSaveRetention = async () => {
    if (!retentionConfig || !canProcessPrivacy) return;
    setIsSavingRetention(true);
    try {
      await savePrivacyRetentionConfig(retentionConfig);
      showBanner('success', 'Data retention schedule saved and recorded in Privacy Audit Logs.');
      await loadAllPrivacyData();
    } catch (err) {
      showBanner('error', formatUserFacingError(err));
    } finally {
      setIsSavingRetention(false);
    }
  };

  const handleSaveCmsPage = async (overrideStatus?: 'published' | 'draft' | 'unpublished') => {
    if (!editingCms || !canProcessPrivacy) return;
    setIsSavingCms(true);
    try {
      const targetPage: PrivacyCmsPage = {
        ...editingCms,
        status: overrideStatus || editingCms.status
      };
      const saved = await savePrivacyCmsPage(
        targetPage,
        cmsChangeNote.trim() || (overrideStatus ? `Status changed to ${overrideStatus}` : 'Content updated')
      );
      setEditingCms(saved);
      setCmsChangeNote('');
      showBanner(
        'success',
        `${saved.title} saved (v${saved.version}) — status: ${saved.status.toUpperCase()}.`
      );
      await loadAllPrivacyData();
    } catch (err) {
      showBanner('error', formatUserFacingError(err));
    } finally {
      setIsSavingCms(false);
    }
  };

  if (!canViewPrivacy) {
    return (
      <div className="p-8 rounded-2xl bg-[#0f131c] border border-red-500/30 text-center space-y-3">
        <Lock className="w-8 h-8 text-red-400 mx-auto" />
        <h3 className="text-sm font-bold text-white">Restricted Privacy Module</h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          You do not have <span className="font-mono text-red-300">privacy_view</span> permission to access DPDP Data Requests, Consent Records, or Privacy Audit Logs.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Feedback Banner */}
      {banner && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-3 ${
            banner.type === 'success'
              ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
              : banner.type === 'error'
              ? 'bg-red-950/60 border-red-500/40 text-red-300'
              : 'bg-sky-950/60 border-sky-500/40 text-sky-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{banner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="p-1 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Module Header */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-extrabold text-white">Privacy &amp; Data Requests (DPDP)</h2>
              <span className="px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 rounded-md">
                Server-Verified RBAC
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Manage player Access, Correction &amp; Deletion requests, Consent Records, Retention Schedules, and Privacy Policies · Grievance Contact:{' '}
              <span className="text-emerald-400 font-mono">{retentionConfig?.grievanceContactEmail || DEFAULT_GRIEVANCE_CONTACT_EMAIL}</span>
            </p>
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${canViewPrivacy ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30' : 'bg-slate-900 text-slate-500 border-slate-800'}`}>
                privacy_view
              </span>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${canProcessPrivacy ? 'bg-sky-500/10 text-sky-300 border-sky-500/30' : 'bg-slate-900 text-slate-500 border-slate-800'}`}>
                privacy_process
              </span>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${canExportPrivacy ? 'bg-purple-500/10 text-purple-300 border-purple-500/30' : 'bg-slate-900 text-slate-500 border-slate-800'}`}>
                privacy_export
              </span>
              <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${canDeletePrivacy ? 'bg-red-500/10 text-red-300 border-red-500/30' : 'bg-slate-900 text-slate-500 border-slate-800'}`}>
                privacy_delete
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={loadAllPrivacyData}
          disabled={isLoading}
          className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl text-xs font-bold text-slate-200 flex items-center gap-2 cursor-pointer shrink-0 disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Records</span>
        </button>
      </div>

      {/* Sub-Section Navigation */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
        {(
          [
            { id: 'requests', label: 'Data Requests', icon: ShieldAlert, count: kpis.pending },
            { id: 'consents', label: 'Consent Records', icon: UserCheck, count: consents.length },
            { id: 'audit', label: 'Privacy Audit Log', icon: History, count: auditLogs.length },
            { id: 'retention', label: 'Data Retention', icon: Database },
            { id: 'cms', label: 'Privacy Policy CMS', icon: FileText }
          ] as Array<{ id: PrivacySubTab; label: string; icon: React.ElementType; count?: number }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSubTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all cursor-pointer ${
                active
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : 'bg-[#0f131c] text-slate-400 border-slate-800 hover:text-white hover:border-slate-700'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {typeof tab.count === 'number' && (
                <span className="px-1.5 py-0.5 rounded bg-slate-900 text-[10px] font-mono text-slate-300 border border-slate-700">
                  {tab.count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* =================================================================== */}
      {/* TAB 1: DATA REQUESTS                                                */}
      {/* =================================================================== */}
      {activeSubTab === 'requests' && (
        <div className="space-y-5">
          {/* 7 Required KPI Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
            {[
              { label: 'Pending Requests', value: kpis.pending, color: 'text-amber-400', onClick: () => { setStatusFilter('pending'); setTypeFilter('ALL'); } },
              { label: 'Processing', value: kpis.processing, color: 'text-sky-400', onClick: () => { setStatusFilter('processing'); setTypeFilter('ALL'); } },
              { label: 'Completed', value: kpis.completed, color: 'text-emerald-400', onClick: () => { setStatusFilter('completed'); setTypeFilter('ALL'); } },
              { label: 'Rejected', value: kpis.rejected, color: 'text-red-400', onClick: () => { setStatusFilter('rejected'); setTypeFilter('ALL'); } },
              { label: 'Deletion Requests', value: kpis.deletion, color: 'text-red-300', onClick: () => { setStatusFilter('all'); setTypeFilter('DELETION'); } },
              { label: 'Data Access Requests', value: kpis.access, color: 'text-sky-300', onClick: () => { setStatusFilter('all'); setTypeFilter('ACCESS'); } },
              { label: 'Correction Requests', value: kpis.correction, color: 'text-purple-300', onClick: () => { setStatusFilter('all'); setTypeFilter('CORRECTION'); } }
            ].map((card) => (
              <button
                key={card.label}
                type="button"
                onClick={card.onClick}
                className="p-3.5 rounded-2xl bg-[#0f131c] border border-slate-800 hover:border-slate-700 text-left transition-all cursor-pointer"
              >
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 truncate">
                  {card.label}
                </div>
                <div className={`text-2xl font-black mt-1 tabular-nums ${card.color}`}>
                  {card.value}
                </div>
              </button>
            ))}
          </div>

          {/* Search & Filters */}
          <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Request ID, User ID, Free Fire Name, or Free Fire UID..."
                className="w-full pl-9 pr-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-semibold text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                <option value="ALL">All Types</option>
                <option value="ACCESS">ACCESS</option>
                <option value="CORRECTION">CORRECTION</option>
                <option value="DELETION">DELETION</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-semibold text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                <option value="all">All Statuses</option>
                <option value="pending">Pending</option>
                <option value="processing">Processing</option>
                <option value="clarification_requested">Clarification Requested</option>
                <option value="completed">Completed</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
          </div>

          {/* Request List Table (Strictly scoped columns, no unnecessary sensitive data) */}
          <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#090c13] border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-4">Request ID</th>
                    <th className="py-3 px-4">User ID</th>
                    <th className="py-3 px-4">Free Fire Name</th>
                    <th className="py-3 px-4">Free Fire UID</th>
                    <th className="py-3 px-4">Request Type</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Created At</th>
                    <th className="py-3 px-4">Updated At</th>
                    <th className="py-3 px-4">Assigned Admin</th>
                    <th className="py-3 px-4">Completed At</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {filteredRequests.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-500">
                        {isLoading
                          ? 'Loading DPDP data requests from Firestore...'
                          : 'No DPDP data requests found matching the current filters.'}
                      </td>
                    </tr>
                  ) : (
                    filteredRequests.map((req) => {
                      const userObj = usersByUid.get(req.userId);
                      const ffName = req.freeFireName !== '—' ? req.freeFireName : userObj?.freeFireName || '—';
                      const ffUid = req.freeFireUid !== '—' ? req.freeFireUid : userObj?.freeFireUid || '—';
                      return (
                        <tr
                          key={req.id}
                          className="hover:bg-slate-800/30 transition-colors"
                        >
                          <td className="py-3 px-4 font-mono text-white font-semibold">{req.requestId}</td>
                          <td className="py-3 px-4 font-mono text-slate-300">{req.userId}</td>
                          <td className="py-3 px-4 text-slate-200 font-semibold">{ffName}</td>
                          <td className="py-3 px-4 font-mono text-slate-300">{ffUid}</td>
                          <td className="py-3 px-4">
                            <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${getTypeBadgeClass(req.requestType)}`}>
                              {req.requestType}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            <span className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${getStatusBadgeClass(req.status)}`}>
                              {req.status.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-slate-400 whitespace-nowrap">{formatTs(req.createdAt)}</td>
                          <td className="py-3 px-4 text-slate-400 whitespace-nowrap">{formatTs(req.updatedAt)}</td>
                          <td className="py-3 px-4 text-slate-300 font-mono text-[11px]">{req.assignedAdmin || 'Unassigned'}</td>
                          <td className="py-3 px-4 text-slate-400 whitespace-nowrap">{formatTs(req.completedAt)}</td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => handleOpenRequestDetails(req)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Inspect</span>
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
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 2: CONSENT RECORDS (READ-ONLY FOR ADMINS)                       */}
      {/* =================================================================== */}
      {activeSubTab === 'consents' && (
        <div className="space-y-4">
          <div className="p-3.5 rounded-xl bg-sky-950/40 border border-sky-500/30 text-xs text-sky-200 flex items-center gap-2.5">
            <Lock className="w-4 h-4 text-sky-400 shrink-0" />
            <span>
              <strong>Consent Integrity Guard:</strong> Consent records are strictly read-only for administrators. Only authenticated players can grant, update, or withdraw their own consent.
            </span>
          </div>

          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={consentSearch}
              onChange={(e) => setConsentSearch(e.target.value)}
              placeholder="Search by User ID or Consent Version..."
              className="w-full pl-9 pr-3 py-2 bg-[#0f131c] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#090c13] border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-4">User ID</th>
                    <th className="py-3 px-4">Consent Version</th>
                    <th className="py-3 px-4">Privacy Policy</th>
                    <th className="py-3 px-4">Terms Accepted</th>
                    <th className="py-3 px-4">Marketing</th>
                    <th className="py-3 px-4">Notification</th>
                    <th className="py-3 px-4">Accepted At</th>
                    <th className="py-3 px-4">Updated At</th>
                    <th className="py-3 px-4">Withdrawn At</th>
                    <th className="py-3 px-4 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {filteredConsents.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-slate-500">
                        No player consent records found in Firestore <code className="text-slate-300">consents</code> collection yet.
                      </td>
                    </tr>
                  ) : (
                    filteredConsents.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-800/30">
                        <td className="py-3 px-4 font-mono text-white">{c.userId}</td>
                        <td className="py-3 px-4 font-mono text-emerald-300">{c.consentVersion}</td>
                        <td className="py-3 px-4">
                          {c.privacyPolicyAccepted ? (
                            <span className="text-emerald-400 font-bold">Accepted</span>
                          ) : (
                            <span className="text-red-400 font-bold">No</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          {c.termsAccepted ? (
                            <span className="text-emerald-400 font-bold">Accepted</span>
                          ) : (
                            <span className="text-red-400 font-bold">No</span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span className={c.marketingConsent ? 'text-emerald-300 font-semibold' : 'text-slate-500'}>
                            {c.marketingConsent ? 'Opted In' : 'Opted Out'}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <span className={c.notificationConsent ? 'text-emerald-300 font-semibold' : 'text-slate-500'}>
                            {c.notificationConsent ? 'Opted In' : 'Opted Out'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-400 whitespace-nowrap">{formatTs(c.acceptedAt)}</td>
                        <td className="py-3 px-4 text-slate-400 whitespace-nowrap">{formatTs(c.updatedAt)}</td>
                        <td className="py-3 px-4 text-amber-300 whitespace-nowrap">{formatTs(c.withdrawnAt)}</td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleOpenConsentDetails(c)}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold cursor-pointer"
                          >
                            View
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 3: PRIVACY AUDIT LOGS (IMMUTABLE)                               */}
      {/* =================================================================== */}
      {activeSubTab === 'audit' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search Log ID, Request ID, User ID, Admin ID, or Reason..."
                className="w-full pl-9 pr-3 py-2 bg-[#0f131c] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
              />
            </div>

            <select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
              className="px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-xl text-xs font-semibold text-slate-200"
            >
              <option value="ALL">All Audit Actions</option>
              <option value="REQUEST_CREATED">REQUEST_CREATED</option>
              <option value="REQUEST_VIEWED">REQUEST_VIEWED</option>
              <option value="REQUEST_PROCESSING">REQUEST_PROCESSING</option>
              <option value="REQUEST_COMPLETED">REQUEST_COMPLETED</option>
              <option value="REQUEST_REJECTED">REQUEST_REJECTED</option>
              <option value="DATA_EXPORTED">DATA_EXPORTED</option>
              <option value="CORRECTION_APPROVED">CORRECTION_APPROVED</option>
              <option value="CORRECTION_REJECTED">CORRECTION_REJECTED</option>
              <option value="DELETION_APPROVED">DELETION_APPROVED</option>
              <option value="DELETION_COMPLETED">DELETION_COMPLETED</option>
              <option value="DELETION_REJECTED">DELETION_REJECTED</option>
              <option value="CONSENT_VIEWED">CONSENT_VIEWED</option>
            </select>
          </div>

          <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#090c13] border-b border-slate-800 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Log ID</th>
                    <th className="py-3 px-4">Request ID</th>
                    <th className="py-3 px-4">User ID</th>
                    <th className="py-3 px-4">Admin</th>
                    <th className="py-3 px-4">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-xs">
                  {filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        No entries in <code className="text-slate-300">privacyAuditLogs</code> yet.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-800/30">
                        <td className="py-3 px-4 text-slate-400 whitespace-nowrap">{formatTs(log.timestamp)}</td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-mono text-[10px] font-bold text-emerald-300">
                            {log.action}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-400 text-[11px]">{log.logId}</td>
                        <td className="py-3 px-4 font-mono text-white">{log.requestId}</td>
                        <td className="py-3 px-4 font-mono text-slate-300">{log.userId}</td>
                        <td className="py-3 px-4 text-slate-300">{log.adminEmail || log.adminId}</td>
                        <td className="py-3 px-4 text-slate-300 max-w-xs truncate" title={log.reason || ''}>
                          {log.reason || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 4: DATA RETENTION SCHEDULE                                      */}
      {/* =================================================================== */}
      {activeSubTab === 'retention' && retentionConfig && (
        <div className="space-y-5">
          <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-white">Documented Data Retention Policy</h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Financial &amp; security records are locked against automatic deletion without a documented retention rule.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#090c13] border border-slate-700">
                <Mail className="w-3.5 h-3.5 text-emerald-400" />
                <input
                  type="email"
                  disabled={!canProcessPrivacy}
                  value={retentionConfig.grievanceContactEmail}
                  onChange={(e) =>
                    setRetentionConfig({ ...retentionConfig, grievanceContactEmail: e.target.value })
                  }
                  className="bg-transparent text-xs font-mono text-white focus:outline-none w-52 disabled:opacity-60"
                  placeholder={DEFAULT_GRIEVANCE_CONTACT_EMAIL}
                />
              </div>

              {canProcessPrivacy && (
                <button
                  type="button"
                  onClick={handleSaveRetention}
                  disabled={isSavingRetention}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingRetention ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Save Schedule</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {retentionConfig.categories.map((cat, idx) => (
              <div
                key={cat.id}
                className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                      <span>{cat.category}</span>
                      {cat.protectedFinancialOrSecurity && (
                        <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
                          Protected Retention
                        </span>
                      )}
                    </h4>
                    <p className="text-xs text-slate-400 mt-0.5">{cat.description}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Retention Period (Days)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={36500}
                      disabled={!canProcessPrivacy}
                      value={cat.retentionPeriodDays}
                      onChange={(e) => {
                        const updated = [...retentionConfig.categories];
                        updated[idx] = { ...cat, retentionPeriodDays: Math.max(1, Number(e.target.value) || 1) };
                        setRetentionConfig({ ...retentionConfig, categories: updated });
                      }}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#090c13] border border-slate-700 text-white font-mono disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Legal / Operational Basis
                    </label>
                    <input
                      type="text"
                      disabled={!canProcessPrivacy}
                      value={cat.legalBasis}
                      onChange={(e) => {
                        const updated = [...retentionConfig.categories];
                        updated[idx] = { ...cat, legalBasis: e.target.value };
                        setRetentionConfig({ ...retentionConfig, categories: updated });
                      }}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#090c13] border border-slate-700 text-white disabled:opacity-60"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Retention Rule Description
                  </label>
                  <input
                    type="text"
                    disabled={!canProcessPrivacy}
                    value={cat.retentionLabel}
                    onChange={(e) => {
                      const updated = [...retentionConfig.categories];
                      updated[idx] = { ...cat, retentionLabel: e.target.value };
                      setRetentionConfig({ ...retentionConfig, categories: updated });
                    }}
                    className="w-full px-3 py-1.5 rounded-lg bg-[#090c13] border border-slate-700 text-xs text-slate-200 disabled:opacity-60"
                  />
                </div>

                <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">
                    {cat.protectedFinancialOrSecurity
                      ? 'Auto-deletion disabled: Financial & security records retained per legal compliance.'
                      : 'Eligible for automated erasure after retention window when documented.'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-bold ${
                      cat.autoDeleteEligible && !cat.protectedFinancialOrSecurity
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {cat.autoDeleteEligible && !cat.protectedFinancialOrSecurity ? 'Erasable' : 'Retained'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* TAB 5: PRIVACY POLICY CMS (VERSIONED & XSS-SAFE)                    */}
      {/* =================================================================== */}
      {activeSubTab === 'cms' && (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-5">
          {/* Page List */}
          <div className="space-y-2">
            {cmsPages.map((page) => {
              const selected = page.slug === selectedCmsSlug;
              return (
                <button
                  key={page.slug}
                  type="button"
                  onClick={() => setSelectedCmsSlug(page.slug)}
                  className={`w-full p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
                    selected
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-white'
                      : 'bg-[#0f131c] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold">{page.title}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                        page.status === 'published'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : page.status === 'unpublished'
                          ? 'bg-red-500/20 text-red-300'
                          : 'bg-amber-500/20 text-amber-300'
                      }`}
                    >
                      {page.status}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 mt-1 font-mono">
                    v{page.version} · {formatTs(page.updatedAt)}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Page Editor */}
          {editingCms && (
            <div className="lg:col-span-3 p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
                <div>
                  <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <span>{editingCms.title}</span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                      Version {editingCms.version}
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Last updated by {editingCms.updatedBy} · {formatTs(editingCms.updatedAt)} · Rendered strictly as safe plain text (XSS protected)
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCmsPreview((p) => !p)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    {showCmsPreview ? 'Edit Mode' : 'Safe Preview'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCmsHistory((h) => !h)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    History ({editingCms.versions?.length || 0})
                  </button>
                </div>
              </div>

              {showCmsPreview ? (
                <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-2">
                  <h4 className="text-sm font-bold text-white">{editingCms.title}</h4>
                  <p className="text-xs text-slate-400">{editingCms.summary}</p>
                  {editingCms.slug === 'grievance_contact' && (
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs font-mono text-emerald-300">
                      <Mail className="w-3.5 h-3.5" />
                      <span>{editingCms.grievanceEmail || DEFAULT_GRIEVANCE_CONTACT_EMAIL}</span>
                    </div>
                  )}
                  <div className="pt-2 text-xs text-slate-200 whitespace-pre-wrap leading-relaxed font-sans">
                    {editingCms.content}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Page Title</label>
                      <input
                        type="text"
                        disabled={!canProcessPrivacy}
                        value={editingCms.title}
                        onChange={(e) => setEditingCms({ ...editingCms, title: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-700 text-xs text-white disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Summary</label>
                      <input
                        type="text"
                        disabled={!canProcessPrivacy}
                        value={editingCms.summary}
                        onChange={(e) => setEditingCms({ ...editingCms, summary: e.target.value })}
                        className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-700 text-xs text-white disabled:opacity-60"
                      />
                    </div>
                  </div>

                  {editingCms.slug === 'grievance_contact' && (
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-emerald-400 mb-1">
                        Official Privacy / Grievance Contact Email
                      </label>
                      <input
                        type="email"
                        disabled={!canProcessPrivacy}
                        value={editingCms.grievanceEmail || DEFAULT_GRIEVANCE_CONTACT_EMAIL}
                        onChange={(e) => setEditingCms({ ...editingCms, grievanceEmail: e.target.value })}
                        className="w-full max-w-sm px-3 py-2 rounded-xl bg-[#090c13] border border-emerald-500/40 text-xs font-mono text-white disabled:opacity-60"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                      Policy Content (Plain Text — Script/HTML Tags Automatically Stripped)
                    </label>
                    <textarea
                      rows={11}
                      disabled={!canProcessPrivacy}
                      value={editingCms.content}
                      onChange={(e) => setEditingCms({ ...editingCms, content: e.target.value })}
                      className="w-full p-3 rounded-xl bg-[#090c13] border border-slate-700 text-xs text-slate-100 leading-relaxed font-sans focus:outline-none focus:border-emerald-500 disabled:opacity-60"
                    />
                  </div>

                  {canProcessPrivacy && (
                    <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between pt-2 border-t border-slate-800">
                      <input
                        type="text"
                        value={cmsChangeNote}
                        onChange={(e) => setCmsChangeNote(e.target.value)}
                        placeholder="Optional version change note (for audit history)..."
                        className="flex-1 px-3 py-2 rounded-xl bg-[#090c13] border border-slate-700 text-xs text-white"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isSavingCms}
                          onClick={() => handleSaveCmsPage('draft')}
                          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer disabled:opacity-50"
                        >
                          Save Draft
                        </button>
                        {editingCms.status === 'published' && (
                          <button
                            type="button"
                            disabled={isSavingCms}
                            onClick={() => handleSaveCmsPage('unpublished')}
                            className="px-3.5 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-bold text-amber-300 cursor-pointer disabled:opacity-50"
                          >
                            Unpublish
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isSavingCms}
                          onClick={() => handleSaveCmsPage('published')}
                          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Globe className="w-3.5 h-3.5" />
                          <span>Publish Live</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Version History Panel */}
              {showCmsHistory && (
                <div className="pt-3 border-t border-slate-800 space-y-2">
                  <h4 className="text-xs font-bold text-slate-300 uppercase tracking-wider">Version History</h4>
                  {!editingCms.versions || editingCms.versions.length === 0 ? (
                    <p className="text-xs text-slate-500">No saved revisions yet.</p>
                  ) : (
                    <div className="space-y-2 max-h-56 overflow-y-auto">
                      {editingCms.versions.map((ver) => (
                        <div
                          key={`${ver.version}-${ver.savedAt}`}
                          className="p-3 rounded-xl bg-[#090c13] border border-slate-800 flex items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <div className="font-bold text-white">
                              v{ver.version} · <span className="uppercase text-emerald-400">{ver.status}</span>
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {ver.savedBy} · {formatTs(ver.savedAt)} {ver.changeNote ? `· ${ver.changeNote}` : ''}
                            </div>
                          </div>
                          {canProcessPrivacy && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCms({
                                  ...editingCms,
                                  title: ver.title,
                                  content: ver.content
                                })
                              }
                              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                            >
                              Restore to Editor
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: REQUEST DETAILS & WORKFLOW PROCESSING                        */}
      {/* =================================================================== */}
      {selectedRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-3xl p-6 shadow-2xl space-y-5 my-8 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${getTypeBadgeClass(selectedRequest.requestType)}`}>
                    {selectedRequest.requestType}
                  </span>
                  <span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${getStatusBadgeClass(selectedRequest.status)}`}>
                    {selectedRequest.status.replace('_', ' ')}
                  </span>
                  <span className="text-xs font-mono text-slate-400">{selectedRequest.requestId}</span>
                </div>
                <h3 className="text-base font-extrabold text-white mt-1">
                  DPDP Request Inspection
                </h3>
                <p className="text-[11px] text-slate-400">
                  Submitted {formatTs(selectedRequest.createdAt)} · Assigned: {selectedRequest.assignedAdmin || 'Unassigned'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Necessary User Info (Zero passwords, keys, or secrets) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl bg-[#090c13] border border-slate-800 text-xs">
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500 block">User ID</span>
                <span className="font-mono text-white font-semibold">{selectedRequest.userId}</span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Free Fire Name / UID</span>
                <span className="text-slate-200 font-semibold">
                  {selectedRequest.freeFireName !== '—'
                    ? selectedRequest.freeFireName
                    : usersByUid.get(selectedRequest.userId)?.freeFireName || '—'}{' '}
                  ·{' '}
                  <span className="font-mono text-emerald-400">
                    {selectedRequest.freeFireUid !== '—'
                      ? selectedRequest.freeFireUid
                      : usersByUid.get(selectedRequest.userId)?.freeFireUid || '—'}
                  </span>
                </span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Account Status</span>
                <span className="text-slate-200 capitalize">
                  {usersByUid.get(selectedRequest.userId)?.accountStatus || 'active'}
                </span>
              </div>
              <div>
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Relevant Consent Status</span>
                {selectedRequestConsent ? (
                  <span className="text-emerald-300 font-semibold">
                    v{selectedRequestConsent.consentVersion} · Privacy: {selectedRequestConsent.privacyPolicyAccepted ? 'Yes' : 'No'} · Terms: {selectedRequestConsent.termsAccepted ? 'Yes' : 'No'}
                    {selectedRequestConsent.withdrawnAt ? ' (Withdrawn)' : ''}
                  </span>
                ) : (
                  <span className="text-slate-500">No consent document on file</span>
                )}
              </div>
            </div>

            {/* User Description */}
            <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-1.5">
              <div className="text-[10px] font-bold uppercase text-slate-500">User Request Description</div>
              <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
                {selectedRequest.description || selectedRequest.reason || 'No description provided by user.'}
              </p>
            </div>

            {/* CORRECTION-SPECIFIC DIFF VIEW */}
            {selectedRequest.requestType.toUpperCase() === 'CORRECTION' && (
              <div className="p-4 rounded-xl bg-purple-950/20 border border-purple-500/30 space-y-3">
                <div className="text-xs font-bold text-purple-300 flex items-center gap-1.5">
                  <FileEdit className="w-4 h-4" />
                  <span>Requested Data Correction Details</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-lg bg-[#090c13] border border-slate-800">
                    <span className="text-[10px] uppercase text-slate-500 block">Field / Current Value</span>
                    <span className="font-mono text-slate-300">
                      {selectedRequest.correctionField ? `[${selectedRequest.correctionField}] ` : ''}
                      {selectedRequest.currentValue || '—'}
                    </span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#090c13] border border-purple-500/30">
                    <span className="text-[10px] uppercase text-purple-400 block">Requested Value</span>
                    <span className="font-mono text-white font-bold">{selectedRequest.requestedValue || '—'}</span>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#090c13] border border-slate-800">
                    <span className="text-[10px] uppercase text-slate-500 block">Reason</span>
                    <span className="text-slate-300">{selectedRequest.reason || '—'}</span>
                  </div>
                </div>
              </div>
            )}

            {/* DELETION-SPECIFIC HIGH-RISK WARNING */}
            {selectedRequest.requestType.toUpperCase() === 'DELETION' && (
              <div className="p-4 rounded-xl bg-red-950/35 border border-red-500/40 space-y-2">
                <div className="flex items-center gap-2 text-xs font-extrabold text-red-300 uppercase tracking-wider">
                  <AlertTriangle className="w-4 h-4 text-red-400" />
                  <span>High-Risk Deletion Operation</span>
                </div>
                <p className="text-xs text-red-200/90 leading-relaxed">{DELETION_WARNING_TEXT}</p>
                {selectedRequest.deletionSummary && (
                  <div className="pt-2 border-t border-red-500/20 text-[11px] text-slate-200 space-y-1">
                    <div><strong>Auth:</strong> {selectedRequest.deletionSummary.authStatusNote}</div>
                    <div><strong>Erased:</strong> {selectedRequest.deletionSummary.erasedCollections?.join(', ')}</div>
                    <div><strong>Retained:</strong> {selectedRequest.deletionSummary.retainedCategories?.join(', ')}</div>
                  </div>
                )}
              </div>
            )}

            {/* ACCESS-SPECIFIC EXPORT DOWNLOAD CARD */}
            {preparedExport && preparedExport.requestId === selectedRequest.id && (
              <div className="p-4 rounded-xl bg-emerald-950/30 border border-emerald-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="text-xs space-y-1">
                  <div className="font-bold text-emerald-300 flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Trusted Backend Export Ready (Temporary Protected Link)</span>
                  </div>
                  <div className="text-[11px] text-slate-300">
                    Expires: {formatTs(preparedExport.expiresAt)} · Records:{' '}
                    {Object.entries(preparedExport.recordCounts)
                      .map(([k, v]) => `${k}: ${v}`)
                      .join(', ')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadExport}
                  disabled={isActionRunning}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <FileDown className="w-4 h-4" />
                  <span>Download Export JSON</span>
                </button>
              </div>
            )}

            {/* Admin Review Note / Reason Input */}
            {(canProcessPrivacy || canExportPrivacy || canDeletePrivacy) && selectedRequest.status !== 'completed' && (
              <div className="space-y-3 pt-2 border-t border-slate-800">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">
                    Audit Reason / Review Note (Logged to privacyAuditLogs)
                  </label>
                  <input
                    type="text"
                    value={actionReason}
                    onChange={(e) => setActionReason(e.target.value)}
                    placeholder="Enter reason for approval, rejection, export, or clarification..."
                    className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Action Buttons by Request Type */}
                <div className="flex flex-wrap items-center gap-2">
                  {/* ACCESS ACTIONS */}
                  {selectedRequest.requestType.toUpperCase() === 'ACCESS' && (
                    <>
                      {canProcessPrivacy && selectedRequest.status === 'pending' && (
                        <button
                          type="button"
                          disabled={isActionRunning}
                          onClick={() => handleStatusUpdate('processing')}
                          className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Mark Processing
                        </button>
                      )}
                      {canExportPrivacy ? (
                        <button
                          type="button"
                          disabled={isActionRunning}
                          onClick={handleGenerateExport}
                          className="px-3.5 py-2 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-purple-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <FileDown className="w-3.5 h-3.5" />
                          <span>Prepare Secure Backend Export</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-500 px-2">Requires privacy_export permission</span>
                      )}
                      {canProcessPrivacy && (
                        <>
                          <button
                            type="button"
                            disabled={isActionRunning}
                            onClick={() => handleStatusUpdate('completed')}
                            className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold cursor-pointer disabled:opacity-50"
                          >
                            Mark Completed
                          </button>
                          <button
                            type="button"
                            disabled={isActionRunning}
                            onClick={() => handleStatusUpdate('rejected')}
                            className="px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            Reject Request
                          </button>
                        </>
                      )}
                    </>
                  )}

                  {/* CORRECTION ACTIONS */}
                  {selectedRequest.requestType.toUpperCase() === 'CORRECTION' && canProcessPrivacy && (
                    <>
                      {selectedRequest.status === 'pending' && (
                        <button
                          type="button"
                          disabled={isActionRunning}
                          onClick={() => handleStatusUpdate('processing')}
                          className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Mark Processing
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isActionRunning}
                        onClick={() => handleCorrectionDecision('approve')}
                        className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Approve Correction</span>
                      </button>
                      <button
                        type="button"
                        disabled={isActionRunning}
                        onClick={() => handleCorrectionDecision('clarify')}
                        className="px-3.5 py-2 rounded-xl bg-purple-500/15 hover:bg-purple-500/25 border border-purple-500/30 text-purple-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <HelpCircle className="w-3.5 h-3.5" />
                        <span>Request Clarification</span>
                      </button>
                      <button
                        type="button"
                        disabled={isActionRunning}
                        onClick={() => handleCorrectionDecision('reject')}
                        className="px-3.5 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Reject Correction</span>
                      </button>
                    </>
                  )}

                  {/* DELETION ACTIONS */}
                  {selectedRequest.requestType.toUpperCase() === 'DELETION' && (
                    <>
                      {canProcessPrivacy && selectedRequest.status === 'pending' && (
                        <button
                          type="button"
                          disabled={isActionRunning}
                          onClick={() => handleStatusUpdate('processing')}
                          className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Mark Processing
                        </button>
                      )}
                      {canDeletePrivacy ? (
                        <button
                          type="button"
                          disabled={isActionRunning}
                          onClick={openHighRiskDeletionModal}
                          className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Start High-Risk Deletion Workflow</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-red-300 px-2.5 py-1.5 rounded-lg bg-red-500/10 border border-red-500/30">
                          Requires privacy_delete permission to execute deletion
                        </span>
                      )}
                      {canProcessPrivacy && (
                        <button
                          type="button"
                          disabled={isActionRunning}
                          onClick={() => handleStatusUpdate('rejected')}
                          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                        >
                          Reject Deletion
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Processing History Timeline */}
            <div className="pt-3 border-t border-slate-800 space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Processing History ({selectedRequest.processingHistory?.length || 0})
              </div>
              {!selectedRequest.processingHistory || selectedRequest.processingHistory.length === 0 ? (
                <p className="text-xs text-slate-500">No processing actions recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {selectedRequest.processingHistory.map((ev, i) => (
                    <div
                      key={`${ev.timestamp}-${i}`}
                      className="p-2.5 rounded-xl bg-[#090c13] border border-slate-800 text-xs flex items-start justify-between gap-3"
                    >
                      <div>
                        <span className="font-mono font-bold text-emerald-300">{ev.action}</span>
                        <span className="text-slate-400"> · {ev.adminEmail || ev.adminId}</span>
                        {(ev.reason || ev.note) && (
                          <div className="text-slate-300 mt-0.5">{ev.reason || ev.note}</div>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-500 whitespace-nowrap">{formatTs(ev.timestamp)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: HIGH-RISK DELETION MULTI-STEP CONFIRMATION                   */}
      {/* =================================================================== */}
      {deletionModalOpen && selectedRequest && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
          <div className="bg-[#0f131c] border-2 border-red-500/50 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-red-500/20 text-red-400">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">High-Risk DPDP Account Deletion</h3>
                  <p className="text-[11px] text-slate-400 font-mono">
                    Request: {selectedRequest.requestId} · Target UID: {selectedRequest.userId}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeletionModalOpen(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-red-950/60 border border-red-500/40 text-xs text-red-200 leading-relaxed">
              {DELETION_WARNING_TEXT}
            </div>

            {deletionModalError && (
              <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/40 text-xs text-red-300 font-semibold">
                {deletionModalError}
              </div>
            )}

            {/* Step 1: Explicit Acknowledgement */}
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#090c13] border border-slate-800 cursor-pointer text-xs text-slate-200">
              <input
                type="checkbox"
                checked={deletionAckChecked}
                onChange={(e) => setDeletionAckChecked(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 text-red-500"
              />
              <span>
                I confirm that eligible personal/profile data will be permanently erased and account access disabled, while required financial, fraud-prevention, legal, security, and audit records will be retained per policy.
              </span>
            </label>

            {/* Step 2: Re-Authentication / Secure Confirmation */}
            <div className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-slate-300">
                  Step 2: Admin Re-Authentication
                </span>
                {deletionReAuthDone ? (
                  <span className="text-[10px] font-bold text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                  </span>
                ) : (
                  <span className="text-[10px] font-bold text-amber-400">Required</span>
                )}
              </div>

              {!deletionReAuthDone && (
                <div className="space-y-2">
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={handleDeletionGoogleReAuth}
                      className="px-3 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-bold cursor-pointer"
                    >
                      Re-Authenticate with Google
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletionReAuthMode('2step')}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                    >
                      Verify via 2-Step Code
                    </button>
                  </div>

                  {deletionReAuthMode === '2step' && (
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={deletionTwoStepInput}
                        onChange={(e) => setDeletionTwoStepInput(e.target.value)}
                        placeholder="Enter Admin 2-Step Verification Code"
                        className="flex-1 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={handleDeletionTwoStepReAuth}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500 text-black text-xs font-extrabold cursor-pointer"
                      >
                        Verify
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Step 3: Final Typed Confirmation */}
            <div className="space-y-2">
              <label className="block text-[11px] font-bold text-slate-300">
                Step 3: Type <code className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300">DELETE {selectedRequest.userId}</code> to confirm
              </label>
              <input
                type="text"
                value={deletionConfirmPhrase}
                onChange={(e) => setDeletionConfirmPhrase(e.target.value)}
                placeholder={`DELETE ${selectedRequest.userId}`}
                className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-red-500/40 text-xs font-mono text-white focus:outline-none focus:border-red-400"
              />
              <input
                type="text"
                value={deletionReason}
                onChange={(e) => setDeletionReason(e.target.value)}
                placeholder="Audit log reason for deletion..."
                className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-700 text-xs text-white"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setDeletionModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  isActionRunning ||
                  !deletionAckChecked ||
                  !deletionReAuthDone ||
                  deletionConfirmPhrase.trim() !== `DELETE ${selectedRequest.userId}`
                }
                onClick={handleExecuteHighRiskDeletion}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-extrabold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isActionRunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>Execute Trusted Backend Deletion</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODAL: CONSENT RECORD INSPECTOR (READ-ONLY)                         */}
      {/* =================================================================== */}
      {viewingConsent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-sm font-extrabold text-white">Consent Record (Read-Only)</h3>
              <button
                type="button"
                onClick={() => setViewingConsent(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between"><span className="text-slate-400">User ID:</span><span className="font-mono text-white">{viewingConsent.userId}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Consent Version:</span><span className="font-mono text-emerald-300">{viewingConsent.consentVersion}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Privacy Policy Accepted:</span><span className="font-bold text-white">{viewingConsent.privacyPolicyAccepted ? 'Yes' : 'No'}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Terms Accepted:</span><span className="font-bold text-white">{viewingConsent.termsAccepted ? 'Yes' : 'No'}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Marketing Consent:</span><span className="font-bold text-white">{viewingConsent.marketingConsent ? 'Yes' : 'No'}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Notification Consent:</span><span className="font-bold text-white">{viewingConsent.notificationConsent ? 'Yes' : 'No'}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Accepted At:</span><span className="text-slate-300">{formatTs(viewingConsent.acceptedAt)}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Updated At:</span><span className="text-slate-300">{formatTs(viewingConsent.updatedAt)}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Withdrawn At:</span><span className="text-amber-300">{formatTs(viewingConsent.withdrawnAt)}</span></div>
            </div>
            <div className="pt-2 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setViewingConsent(null)}
                className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white cursor-pointer"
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
