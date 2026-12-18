import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  onSnapshot,
  query,
  orderBy,
  limit
} from 'firebase/firestore';
import { db, auth } from '../firebase/config';
import { handleFirestoreError, OperationType } from '../firebase/errors';
import { buildAdminApiHeaders, notifyTwoStepSessionExpired } from './adminSessionClient';
import {
  DataRequest,
  PrivacyAuditAction,
  PrivacyAuditLog,
  PrivacyCmsPage,
  PrivacyCmsSlug,
  PrivacyRequestStatus,
  PrivacyRetentionConfig,
  RetentionCategoryRule,
  UserConsentRecord
} from '../types';

export const DEFAULT_GRIEVANCE_CONTACT_EMAIL = 'moinbattlehelp@gmail.com';

export const DEFAULT_RETENTION_CATEGORIES: RetentionCategoryRule[] = [
  {
    id: 'account_data',
    category: 'Account Data',
    description: 'Player profile details (display name, Free Fire IGN/UID, email, device notification tokens).',
    retentionPeriodDays: 30,
    retentionLabel: 'Deleted / anonymized within 30 days of verified deletion request',
    legalBasis: 'Consent & Platform Service Delivery (DPDP Act)',
    autoDeleteEligible: true,
    protectedFinancialOrSecurity: false,
    documentedRuleConfirmed: true
  },
  {
    id: 'tournament_data',
    category: 'Tournament Data',
    description: 'Match registrations, leaderboard history, kill proofs, and competition participation records.',
    retentionPeriodDays: 365,
    retentionLabel: '12 months for fair-play verification; anonymized upon account erasure',
    legalBasis: 'Fair-Play Integrity & Dispute Resolution',
    autoDeleteEligible: false,
    protectedFinancialOrSecurity: false,
    documentedRuleConfirmed: true
  },
  {
    id: 'payment_records',
    category: 'Payment Records',
    description: 'Wallet ledger entries, Manual UPI UTR records, deposits, and withdrawal payouts.',
    retentionPeriodDays: 2920,
    retentionLabel: '8 years (statutory tax, accounting & financial compliance)',
    legalBasis: 'Legal & Regulatory Financial Retention Obligation',
    autoDeleteEligible: false,
    protectedFinancialOrSecurity: true,
    documentedRuleConfirmed: true
  },
  {
    id: 'security_logs',
    category: 'Security Logs',
    description: 'Admin audit trails, privacy audit logs, anti-fraud records, and account restriction logs.',
    retentionPeriodDays: 1825,
    retentionLabel: '5 years for fraud prevention, incident response & regulatory audit',
    legalBasis: 'Fraud Prevention, Platform Security & Compliance',
    autoDeleteEligible: false,
    protectedFinancialOrSecurity: true,
    documentedRuleConfirmed: true
  },
  {
    id: 'support_requests',
    category: 'Support Requests',
    description: 'Player helpdesk tickets, dispute transcripts, and privacy grievance correspondence.',
    retentionPeriodDays: 730,
    retentionLabel: '24 months after ticket/grievance closure',
    legalBasis: 'Grievance Redressal & Dispute Audit',
    autoDeleteEligible: false,
    protectedFinancialOrSecurity: false,
    documentedRuleConfirmed: true
  }
];

export const DEFAULT_PRIVACY_CMS_PAGES: Array<{
  slug: PrivacyCmsSlug;
  title: string;
  summary: string;
  content: string;
  grievanceEmail?: string;
}> = [
  {
    slug: 'privacy_policy',
    title: 'Privacy Policy',
    summary: 'How Moin Battle collects, uses, stores, and protects player personal data.',
    content: `MOIN BATTLE PRIVACY POLICY

1. Information We Collect
We collect only the information necessary to provide esports tournaments and wallet services, including your account identifiers, Free Fire Name, Free Fire UID, email address, tournament participation records, and transaction references.

2. Purpose of Processing
Your data is processed to operate tournaments, distribute verified winnings, process wallet deposits/withdrawals, prevent fraud, and provide player support.

3. Data Security
We protect personal data using access controls, authentication checks, encrypted transport, and audit logging. Passwords and payment gateway secrets are never exposed to administrators or other players.

4. Grievance & Privacy Contact
For privacy inquiries or data requests, contact: ${DEFAULT_GRIEVANCE_CONTACT_EMAIL}`
  },
  {
    slug: 'data_rights',
    title: 'Data Rights Information',
    summary: 'Information on player rights to access, correct, withdraw consent, and request deletion.',
    content: `YOUR DATA RIGHTS (DPDP)

As a Moin Battle player, you may exercise the following data rights:
- Right to Access: Request a summary and export of personal data associated with your account.
- Right to Correction: Request correction or updating of inaccurate personal profile information.
- Right to Erasure / Deletion: Request deletion of your personal account data, subject to mandatory financial, fraud-prevention, legal, security, or audit retention obligations.
- Right to Withdraw Consent: Update or withdraw optional marketing/notification consents inside the app.

All requests are logged and processed by authorized privacy administrators.
Privacy Contact: ${DEFAULT_GRIEVANCE_CONTACT_EMAIL}`
  },
  {
    slug: 'data_retention',
    title: 'Data Retention Information',
    summary: 'Retention periods for account profiles, tournament history, payments, security logs, and support tickets.',
    content: `DATA RETENTION SCHEDULE

Moin Battle retains different categories of data only as long as required for operational, legal, and security purposes:
- Account Data: Retained while your account is active; eligible personal data is removed/anonymized upon verified deletion request.
- Tournament Data: Retained for fair-play verification and match dispute resolution.
- Payment Records: Retained per statutory tax, financial accounting, and payment settlement laws.
- Security & Audit Logs: Retained to prevent fraud, protect platform integrity, and satisfy compliance audits.
- Support Requests: Retained for dispute resolution and grievance tracking.`
  },
  {
    slug: 'data_sharing',
    title: 'Data Sharing Information',
    summary: 'Transparent disclosure of payment processors, infrastructure providers, and non-sale policy.',
    content: `DATA SHARING DISCLOSURE

Moin Battle does not sell player personal data to third parties.
Limited data is shared strictly with:
- Cloud & Authentication Infrastructure (Firebase / Google Cloud) to authenticate accounts and securely store tournament and wallet records.
- Manual UPI Payment Verification & Bank Settlement Flows solely to verify Add Cash deposits initiated by the player.
- Legal or regulatory authorities when strictly required by applicable law.`
  },
  {
    slug: 'grievance_contact',
    title: 'Grievance Contact',
    summary: 'Official privacy and data grievance contact details for Moin Battle.',
    grievanceEmail: DEFAULT_GRIEVANCE_CONTACT_EMAIL,
    content: `PRIVACY & DATA GRIEVANCE CONTACT

Official Privacy & Data Request Contact Email:
${DEFAULT_GRIEVANCE_CONTACT_EMAIL}

If you have questions regarding your personal data, consent preferences, data access exports, corrections, or account deletion requests, please email ${DEFAULT_GRIEVANCE_CONTACT_EMAIL} from your registered account email or submit a Data Request inside the Moin Battle app.`
  }
];

function toIsoStringSafe(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return new Date(raw < 1e12 ? raw * 1000 : raw).toISOString();
  }
  const obj = raw as { toDate?: () => Date; seconds?: number; _seconds?: number };
  if (typeof obj?.toDate === 'function') return obj.toDate().toISOString();
  if (typeof obj?.seconds === 'number') return new Date(obj.seconds * 1000).toISOString();
  if (typeof obj?._seconds === 'number') return new Date(obj._seconds * 1000).toISOString();
  return '';
}

function normalizeRequestType(raw: unknown): string {
  const upper = String(raw || 'ACCESS').trim().toUpperCase();
  if (upper === 'DATA_ACCESS' || upper === 'EXPORT' || upper === 'ACCESS') return 'ACCESS';
  if (upper === 'DATA_CORRECTION' || upper === 'UPDATE' || upper === 'CORRECTION') return 'CORRECTION';
  if (upper === 'DATA_DELETION' || upper === 'DELETE' || upper === 'ERASURE' || upper === 'DELETION') return 'DELETION';
  return upper || 'ACCESS';
}

function normalizeRequestStatus(raw: unknown): PrivacyRequestStatus {
  const lower = String(raw || 'pending').trim().toLowerCase();
  if (lower === 'processing' || lower === 'in_progress') return 'processing';
  if (lower === 'completed' || lower === 'approved' || lower === 'resolved') return 'completed';
  if (lower === 'rejected' || lower === 'denied') return 'rejected';
  if (lower === 'clarification_requested' || lower === 'clarification') return 'clarification_requested';
  return 'pending';
}

function mapDataRequestDoc(id: string, d: Record<string, any>): DataRequest {
  return {
    id,
    requestId: String(d.requestId || id),
    userId: String(d.userId || d.uid || ''),
    freeFireName: String(d.freeFireName || d.ffName || d.ign || '—'),
    freeFireUid: String(d.freeFireUid || d.ffUid || '—'),
    userName: d.userName ? String(d.userName) : d.fullName ? String(d.fullName) : undefined,
    userEmail: d.userEmail ? String(d.userEmail) : d.email ? String(d.email) : undefined,
    requestType: normalizeRequestType(d.requestType || d.type),
    status: normalizeRequestStatus(d.status),
    description: String(d.description || d.details || d.message || ''),
    reason: d.reason ? String(d.reason) : undefined,
    correctionField: d.correctionField || d.fieldName ? String(d.correctionField || d.fieldName) : undefined,
    currentValue: d.currentValue !== undefined ? String(d.currentValue) : undefined,
    requestedValue: d.requestedValue !== undefined ? String(d.requestedValue) : undefined,
    assignedAdmin: d.assignedAdmin ? String(d.assignedAdmin) : undefined,
    assignedAdminUid: d.assignedAdminUid ? String(d.assignedAdminUid) : undefined,
    rejectionReason: d.rejectionReason ? String(d.rejectionReason) : undefined,
    clarificationNote: d.clarificationNote ? String(d.clarificationNote) : undefined,
    exportGeneratedAt: toIsoStringSafe(d.exportGeneratedAt) || undefined,
    exportSummary: d.exportSummary && typeof d.exportSummary === 'object' ? d.exportSummary : undefined,
    deletionSummary: d.deletionSummary && typeof d.deletionSummary === 'object' ? d.deletionSummary : undefined,
    processingHistory: Array.isArray(d.processingHistory) ? d.processingHistory : [],
    createdAt: toIsoStringSafe(d.createdAt) || new Date().toISOString(),
    updatedAt: toIsoStringSafe(d.updatedAt) || toIsoStringSafe(d.createdAt) || new Date().toISOString(),
    completedAt: toIsoStringSafe(d.completedAt) || undefined
  };
}

function mapConsentDoc(id: string, d: Record<string, any>): UserConsentRecord {
  return {
    id,
    userId: String(d.userId || d.uid || id),
    consentVersion: String(d.consentVersion || d.version || '1.0'),
    privacyPolicyAccepted: Boolean(d.privacyPolicyAccepted ?? d.privacyAccepted ?? false),
    termsAccepted: Boolean(d.termsAccepted ?? d.tosAccepted ?? false),
    marketingConsent: Boolean(d.marketingConsent ?? false),
    notificationConsent: Boolean(d.notificationConsent ?? d.pushConsent ?? false),
    acceptedAt: toIsoStringSafe(d.acceptedAt || d.createdAt),
    updatedAt: toIsoStringSafe(d.updatedAt || d.acceptedAt || d.createdAt),
    withdrawnAt: toIsoStringSafe(d.withdrawnAt) || null
  };
}

function mapPrivacyAuditDoc(id: string, d: Record<string, any>): PrivacyAuditLog {
  return {
    id,
    logId: String(d.logId || id),
    requestId: String(d.requestId || '—'),
    userId: String(d.userId || '—'),
    adminId: String(d.adminId || 'system'),
    adminEmail: d.adminEmail ? String(d.adminEmail) : undefined,
    action: String(d.action || 'REQUEST_VIEWED'),
    timestamp: toIsoStringSafe(d.timestamp || d.createdAt) || new Date().toISOString(),
    reason: d.reason ? String(d.reason) : undefined,
    metadata: d.metadata && typeof d.metadata === 'object' ? d.metadata : undefined
  };
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin session expired. Please sign in again.');
  }
  const token = await user.getIdToken();
  return buildAdminApiHeaders(token, {
    'Content-Type': 'application/json'
  });
}

// ----------------- REAL-TIME SUBSCRIPTIONS & FETCHES -----------------

export function subscribeToDataRequests(
  onUpdate: (requests: DataRequest[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(collection(db, 'dataRequests'), orderBy('createdAt', 'desc'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => mapDataRequestDoc(d.id, d.data() || {}))
        .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
      onUpdate(items);
    },
    (err) => {
      // Fallback without orderBy if index/field differs
      getDocs(collection(db, 'dataRequests'))
        .then((snap) => {
          const items = snap.docs
            .map((d) => mapDataRequestDoc(d.id, d.data() || {}))
            .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
          onUpdate(items);
        })
        .catch((fallbackErr) => {
          if (onError) onError(fallbackErr || err);
        });
    }
  );
}

export async function fetchDataRequests(): Promise<DataRequest[]> {
  try {
    const snap = await getDocs(collection(db, 'dataRequests'));
    return snap.docs
      .map((d) => mapDataRequestDoc(d.id, d.data() || {}))
      .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'dataRequests');
  }
}

export async function fetchConsentRecords(): Promise<UserConsentRecord[]> {
  try {
    const snap = await getDocs(collection(db, 'consents'));
    return snap.docs
      .map((d) => mapConsentDoc(d.id, d.data() || {}))
      .sort((a, b) => Date.parse(b.updatedAt || b.acceptedAt || '') - Date.parse(a.updatedAt || a.acceptedAt || ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'consents');
  }
}

export async function fetchUserConsentByUid(userId: string): Promise<UserConsentRecord | null> {
  if (!userId) return null;
  try {
    const direct = await getDoc(doc(db, 'consents', userId));
    if (direct.exists()) {
      return mapConsentDoc(direct.id, direct.data() || {});
    }
    const all = await fetchConsentRecords();
    return all.find((c) => c.userId === userId) || null;
  } catch {
    return null;
  }
}

export async function fetchPrivacyAuditLogs(): Promise<PrivacyAuditLog[]> {
  try {
    const snap = await getDocs(collection(db, 'privacyAuditLogs'));
    return snap.docs
      .map((d) => mapPrivacyAuditDoc(d.id, d.data() || {}))
      .sort((a, b) => Date.parse(b.timestamp || '') - Date.parse(a.timestamp || ''));
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error || '');
    const isPermErr =
      errMsg.includes('Missing or insufficient permissions') ||
      errMsg.includes('PERMISSION_DENIED') ||
      errMsg.includes('permission-denied') ||
      errMsg.includes('insufficient permissions');

    if (isPermErr) {
      const merged = new Map<string, PrivacyAuditLog>();
      try {
        const headers = await getAuthHeaders();
        const res = await fetch('/api/privacy/audit', {
          method: 'GET',
          credentials: 'include',
          headers
        });
        if (res.ok) {
          const data = await res.json().catch(() => ({}));
          const rows = Array.isArray(data?.logs) ? data.logs : [];
          rows.forEach((row: any, idx: number) => {
            const mapped = mapPrivacyAuditDoc(String(row?.logId || row?.id || `api_${idx}`), row || {});
            merged.set(mapped.logId, mapped);
          });
        }
      } catch {
        // Continue to Firestore fallback store
      }

      try {
        const storeSnap = await getDoc(doc(db, 'appSettings', 'privacyAuditLogs_store')).catch(() => null);
        const items = Array.isArray(storeSnap?.data()?.items) ? storeSnap!.data()!.items : [];
        items.forEach((row: any, idx: number) => {
          const mapped = mapPrivacyAuditDoc(String(row?.logId || row?.id || `store_${idx}`), row || {});
          merged.set(mapped.logId, mapped);
        });
      } catch {
        // Non-fatal
      }

      return Array.from(merged.values()).sort(
        (a, b) => Date.parse(b.timestamp || '') - Date.parse(a.timestamp || '')
      );
    }

    handleFirestoreError(error, OperationType.LIST, 'privacyAuditLogs');
  }
}

export async function recordPrivacyAuditEvent(params: {
  requestId: string;
  userId: string;
  action: PrivacyAuditAction;
  reason?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const headers = await getAuthHeaders();
    const res = await fetch('/api/privacy/audit', {
      method: 'POST',
      credentials: 'include',
      headers,
      body: JSON.stringify(params)
    });
    if (res.ok) return;
  } catch {
    // Fallback to direct Firestore immutable create if server unreachable
  }

  const user = auth.currentUser;
  if (!user) return;
  const logId = `paudit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const entry = {
    logId,
    requestId: String(params.requestId || '—').slice(0, 128),
    userId: String(params.userId || '—').slice(0, 128),
    adminId: user.uid,
    adminEmail: user.email || '',
    action: params.action,
    timestamp: new Date().toISOString(),
    reason: String(params.reason || '').slice(0, 500),
    metadata: params.metadata || {}
  };
  try {
    await setDoc(doc(db, 'privacyAuditLogs', logId), entry);
  } catch {
    try {
      const storeRef = doc(db, 'appSettings', 'privacyAuditLogs_store');
      const snap = await getDoc(storeRef).catch(() => null);
      const existing = Array.isArray(snap?.data()?.items) ? snap!.data()!.items : [];
      const updated = [entry, ...existing].slice(0, 80);
      await setDoc(storeRef, { items: updated, updatedAt: entry.timestamp }, { merge: true }).catch(() => {});
    } catch {
      // Non-fatal
    }
  }
}

// ----------------- TRUSTED BACKEND WORKFLOWS -----------------

export async function updateDataRequestStatusBackend(params: {
  requestId: string;
  status: 'processing' | 'completed' | 'rejected' | 'clarification_requested';
  reason?: string;
  note?: string;
}): Promise<{ ok: boolean; status: string; message: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/privacy/requests/${encodeURIComponent(params.requestId)}/status`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      status: params.status,
      reason: params.reason || '',
      note: params.note || ''
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data.message || `Failed to update request status (HTTP ${res.status})`);
  }
  return data;
}

export async function processCorrectionRequestBackend(params: {
  requestId: string;
  decision: 'approve' | 'reject' | 'clarify';
  reason: string;
  correctionField?: string;
  requestedValue?: string;
}): Promise<{ ok: boolean; message: string }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/privacy/requests/${encodeURIComponent(params.requestId)}/correction`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({
      decision: params.decision,
      reason: params.reason,
      correctionField: params.correctionField,
      requestedValue: params.requestedValue
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data.message || `Failed to process correction request (HTTP ${res.status})`);
  }
  return data;
}

export async function generateUserDataExportBackend(params: {
  requestId: string;
  userId: string;
  reason?: string;
}): Promise<{
  ok: boolean;
  exportToken: string;
  expiresAt: string;
  downloadUrl: string;
  recordCounts: Record<string, number>;
  message: string;
}> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/privacy/export', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify(params)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data.message || `Failed to generate secure user data export (HTTP ${res.status})`);
  }
  return data;
}

export async function downloadProtectedExportFile(downloadUrl: string, filename: string): Promise<void> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin session expired. Please sign in again.');
  }
  const token = await user.getIdToken();
  const res = await fetch(downloadUrl, {
    method: 'GET',
    credentials: 'include',
    headers: buildAdminApiHeaders(token)
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data.message || `Export download failed or link expired (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function executeDeletionRequestBackend(params: {
  requestId: string;
  userId: string;
  confirmationPhrase: string;
  reason: string;
  acknowledgementAccepted: boolean;
  reAuthMethod: 'google' | '2step';
  twoStepCode?: string;
}): Promise<{
  ok: boolean;
  message: string;
  deletionSummary: DataRequest['deletionSummary'];
}> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin session expired. Please sign in again.');
  }
  const freshToken = await user.getIdToken(true);
  const res = await fetch(`/api/privacy/requests/${encodeURIComponent(params.requestId)}/delete`, {
    method: 'POST',
    credentials: 'include',
    headers: buildAdminApiHeaders(freshToken, {
      'Content-Type': 'application/json'
    }),
    body: JSON.stringify(params)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data.message || `Deletion workflow failed (HTTP ${res.status})`);
  }
  return data;
}

// ----------------- RETENTION POLICY -----------------

export async function fetchPrivacyRetentionConfig(): Promise<PrivacyRetentionConfig> {
  try {
    const snap = await getDoc(doc(db, 'appSettings', 'privacyRetention'));
    if (snap.exists()) {
      const d = snap.data() || {};
      return {
        grievanceContactEmail: String(d.grievanceContactEmail || DEFAULT_GRIEVANCE_CONTACT_EMAIL),
        categories: Array.isArray(d.categories) && d.categories.length > 0
          ? d.categories
          : DEFAULT_RETENTION_CATEGORIES,
        updatedAt: toIsoStringSafe(d.updatedAt) || new Date().toISOString(),
        updatedBy: String(d.updatedBy || 'system')
      };
    }
  } catch {
    // Return defaults on first load
  }
  return {
    grievanceContactEmail: DEFAULT_GRIEVANCE_CONTACT_EMAIL,
    categories: DEFAULT_RETENTION_CATEGORIES,
    updatedAt: new Date().toISOString(),
    updatedBy: 'default'
  };
}

export async function savePrivacyRetentionConfig(config: PrivacyRetentionConfig): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Admin session expired.');

  // Enforce financial/security retention safety rule: never auto-delete protected categories without documented rule
  const safeCategories = config.categories.map((cat) => {
    const isProtected = Boolean(cat.protectedFinancialOrSecurity);
    return {
      ...cat,
      autoDeleteEligible: isProtected ? false : Boolean(cat.autoDeleteEligible && cat.documentedRuleConfirmed),
      retentionPeriodDays: Math.max(1, Math.min(36500, Number(cat.retentionPeriodDays) || 365)),
      updatedAt: new Date().toISOString()
    };
  });

  const payload = {
    grievanceContactEmail: (config.grievanceContactEmail || DEFAULT_GRIEVANCE_CONTACT_EMAIL).trim(),
    categories: safeCategories,
    updatedAt: new Date().toISOString(),
    updatedBy: user.email || user.uid
  };

  try {
    await setDoc(doc(db, 'appSettings', 'privacyRetention'), payload, { merge: true });
    await recordPrivacyAuditEvent({
      requestId: 'RETENTION_POLICY',
      userId: 'SYSTEM',
      action: 'RETENTION_UPDATED',
      reason: 'Updated DPDP data retention schedule',
      metadata: { categoryCount: safeCategories.length }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'appSettings/privacyRetention');
  }
}

// ----------------- PRIVACY POLICY CMS (VERSIONED & XSS-SAFE) -----------------

function stripDangerousHtml(raw: string): string {
  return String(raw || '')
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/on\w+\s*=\s*["'][^"']*["']/gi, '')
    .replace(/javascript\s*:/gi, '');
}

export async function fetchPrivacyCmsPages(): Promise<PrivacyCmsPage[]> {
  try {
    const snap = await getDocs(collection(db, 'privacyCmsPages'));
    const bySlug = new Map<string, PrivacyCmsPage>();
    snap.docs.forEach((docSnap) => {
      const d = docSnap.data() || {};
      const slug = (d.slug || docSnap.id) as PrivacyCmsSlug;
      bySlug.set(slug, {
        id: docSnap.id,
        slug,
        title: String(d.title || slug),
        summary: String(d.summary || ''),
        content: String(d.content || ''),
        status: (d.status === 'published' || d.status === 'unpublished' ? d.status : 'draft'),
        version: Number(d.version || 1),
        grievanceEmail: d.grievanceEmail ? String(d.grievanceEmail) : undefined,
        versions: Array.isArray(d.versions) ? d.versions : [],
        updatedAt: toIsoStringSafe(d.updatedAt) || new Date().toISOString(),
        updatedBy: String(d.updatedBy || 'system'),
        publishedAt: toIsoStringSafe(d.publishedAt) || null
      });
    });

    return DEFAULT_PRIVACY_CMS_PAGES.map((def) => {
      const existing = bySlug.get(def.slug);
      if (existing) return existing;
      return {
        id: def.slug,
        slug: def.slug,
        title: def.title,
        summary: def.summary,
        content: def.content,
        status: 'draft',
        version: 1,
        grievanceEmail: def.grievanceEmail,
        versions: [],
        updatedAt: new Date().toISOString(),
        updatedBy: 'default',
        publishedAt: null
      };
    });
  } catch {
    return DEFAULT_PRIVACY_CMS_PAGES.map((def) => ({
      id: def.slug,
      slug: def.slug,
      title: def.title,
      summary: def.summary,
      content: def.content,
      status: 'draft',
      version: 1,
      grievanceEmail: def.grievanceEmail,
      versions: [],
      updatedAt: new Date().toISOString(),
      updatedBy: 'default',
      publishedAt: null
    }));
  }
}

export async function savePrivacyCmsPage(
  page: PrivacyCmsPage,
  changeNote: string = 'Updated policy content'
): Promise<PrivacyCmsPage> {
  const user = auth.currentUser;
  if (!user) throw new Error('Admin session expired.');

  const nowIso = new Date().toISOString();
  const cleanTitle = stripDangerousHtml(page.title).trim().slice(0, 140);
  const cleanSummary = stripDangerousHtml(page.summary).trim().slice(0, 300);
  const cleanContent = stripDangerousHtml(page.content).trim().slice(0, 40000);
  const cleanGrievanceEmail = page.grievanceEmail
    ? page.grievanceEmail.trim().slice(0, 120)
    : page.slug === 'grievance_contact'
    ? DEFAULT_GRIEVANCE_CONTACT_EMAIL
    : undefined;

  const nextVersion = (Number(page.version) || 0) + 1;
  const newHistoryEntry = {
    version: nextVersion,
    title: cleanTitle,
    content: cleanContent,
    status: page.status,
    savedAt: nowIso,
    savedBy: user.email || user.uid,
    changeNote: stripDangerousHtml(changeNote).trim().slice(0, 200)
  };
  const nextVersions = [newHistoryEntry, ...(Array.isArray(page.versions) ? page.versions : [])].slice(0, 15);

  const updatedPage: PrivacyCmsPage = {
    ...page,
    id: page.slug,
    title: cleanTitle,
    summary: cleanSummary,
    content: cleanContent,
    version: nextVersion,
    grievanceEmail: cleanGrievanceEmail,
    versions: nextVersions,
    updatedAt: nowIso,
    updatedBy: user.email || user.uid,
    publishedAt: page.status === 'published' ? nowIso : page.publishedAt || null
  };

  try {
    await setDoc(doc(db, 'privacyCmsPages', page.slug), updatedPage, { merge: true });

    // Also keep legalPolicies synced when published so existing Android Legal & Policies screen stays up-to-date
    if (page.status === 'published') {
      await setDoc(
        doc(db, 'legalPolicies', `dpdp_${page.slug}`),
        {
          id: `dpdp_${page.slug}`,
          title: cleanTitle,
          description: cleanSummary,
          icon: 'shield',
          content: cleanContent,
          enabled: true,
          displayOrder: 20,
          lastUpdatedDate: nowIso.slice(0, 10),
          createdAt: nowIso,
          updatedAt: nowIso
        },
        { merge: true }
      ).catch(() => {});
    } else if (page.status === 'unpublished') {
      await setDoc(
        doc(db, 'legalPolicies', `dpdp_${page.slug}`),
        { enabled: false, updatedAt: nowIso },
        { merge: true }
      ).catch(() => {});
    }

    await recordPrivacyAuditEvent({
      requestId: `CMS_${page.slug}`,
      userId: 'SYSTEM',
      action: 'PRIVACY_CMS_UPDATED',
      reason: `${cleanTitle} (${page.status}, v${nextVersion}): ${changeNote}`,
      metadata: { slug: page.slug, version: nextVersion, status: page.status }
    });

    return updatedPage;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `privacyCmsPages/${page.slug}`);
  }
}
