import { DepositRequest, UserProfile, WithdrawalRequest } from '../types';

export type AccountClassification = 'genuine' | 'needs_review' | 'test_probe';

export interface AccountAuditResult {
  classification: AccountClassification;
  evidence: string[];
  authVerified: boolean | null; // true = matched Firebase Auth, false = not found in Auth list, null = Auth list unavailable
  riskScore: number;
}

const CONFIRMED_PROBE_PATTERNS = [
  /\bdeep\s*probe\b/i,
  /\bsplit\s*probe\b/i,
  /\baudit\s*user\b/i,
  /\baudit\s*ign\b/i,
  /^auditign$/i,
  /\btest@upi\b/i,
  /\bprobe[\s_-]*\d+\b/i
];

const EXPLICIT_TEST_EMAIL_DOMAINS = /@(example\.com|test\.com|demo\.com|fake\.com|sample\.com|mailinator\.com|tempmail\.\w+)$/i;
const EXPLICIT_TEST_UID_PREFIX = /^(u_demo|u_test|u_sample|u_dummy|u_seed|u_fake|demo_|test_|sample_|dummy_|fake_|seed_|probe_|audit_)/i;

export interface AuditContext {
  authUidSet?: Set<string> | null;
  ffUidCounts: Map<string, number>;
  duplicateUtrUserIds: Set<string>;
  missingScreenshotCountByUser: Map<string, number>;
  repeatedDepositCountByUser: Map<string, number>;
}

/**
 * Builds cross-collection evidence maps once (O(N)) so every user and financial
 * request can be audited deterministically without O(N^2) loops.
 */
export function buildAccountAuditContext(
  users: UserProfile[],
  deposits: DepositRequest[],
  authUids?: Iterable<string> | null
): AuditContext {
  const authUidSet = authUids ? new Set<string>(Array.from(authUids).filter(Boolean)) : null;

  const ffUidCounts = new Map<string, number>();
  for (const u of users || []) {
    const ffUid = String(u.freeFireUid || u.ffUid || '').trim();
    if (ffUid && ffUid !== '—' && ffUid.length >= 5) {
      ffUidCounts.set(ffUid, (ffUidCounts.get(ffUid) || 0) + 1);
    }
  }

  const utrToDepositIds = new Map<string, Set<string>>();
  const utrToUserIds = new Map<string, Set<string>>();
  const missingScreenshotCountByUser = new Map<string, number>();
  const repeatedDepositCountByUser = new Map<string, number>();

  for (const d of deposits || []) {
    const uid = String(d.userId || '').trim();
    const utr = String(d.utrNumber || '').trim().toLowerCase();
    if (utr && utr !== '—' && utr !== 'pending_payment' && utr.length >= 6) {
      if (!utrToDepositIds.has(utr)) utrToDepositIds.set(utr, new Set());
      utrToDepositIds.get(utr)!.add(d.id);
      if (uid && uid !== '—') {
        if (!utrToUserIds.has(utr)) utrToUserIds.set(utr, new Set());
        utrToUserIds.get(utr)!.add(uid);
      }
    }

    if (uid && uid !== '—') {
      if (!d.screenshotUrl || !String(d.screenshotUrl).trim()) {
        missingScreenshotCountByUser.set(uid, (missingScreenshotCountByUser.get(uid) || 0) + 1);
      }
      if (d.status === 'pending') {
        repeatedDepositCountByUser.set(uid, (repeatedDepositCountByUser.get(uid) || 0) + 1);
      }
    }
  }

  const duplicateUtrUserIds = new Set<string>();
  for (const [utr, depIds] of utrToDepositIds.entries()) {
    if (depIds.size > 1) {
      const uids = utrToUserIds.get(utr);
      if (uids) {
        uids.forEach((u) => duplicateUtrUserIds.add(u));
      }
    }
  }

  return {
    authUidSet,
    ffUidCounts,
    duplicateUtrUserIds,
    missingScreenshotCountByUser,
    repeatedDepositCountByUser
  };
}

/**
 * Classifies an account using transparent, multi-signal evidence.
 * - Never classifies an account as a bot solely from a normal player name.
 * - Never triggers automatic deletion.
 */
export function auditUserAccount(
  user: UserProfile,
  ctx: AuditContext
): AccountAuditResult {
  const raw = user as unknown as Record<string, unknown>;
  const evidence: string[] = [];
  let riskScore = 0;
  let hasHardTestFlag = false;
  let hasProbeMarker = false;

  const uid = String(user.uid || user.id || '').trim();
  const email = String(user.email || '').trim().toLowerCase();
  const fullName = String(user.fullName || user.userName || '').trim();
  const ffName = String(user.freeFireName || user.ffName || user.ign || '').trim();
  const ffUid = String(user.freeFireUid || user.ffUid || '').trim();
  const upiId = String(raw.upiId || raw.upi || '').trim().toLowerCase();

  // 1. Explicit test/seed flags in Firestore
  if (
    raw.isTest === true ||
    raw.isTestUser === true ||
    raw.isSampleUser === true ||
    raw.isSample === true ||
    raw.isDemo === true ||
    raw.isSeeded === true ||
    raw.isSeedData === true ||
    raw.isDummy === true
  ) {
    hasHardTestFlag = true;
    riskScore += 100;
    evidence.push('Explicit test/seed flag in Firestore');
  }

  // 2. Explicit synthetic UID prefix or test email domain
  if (uid && EXPLICIT_TEST_UID_PREFIX.test(uid)) {
    hasHardTestFlag = true;
    riskScore += 80;
    evidence.push('Synthetic test/probe UID prefix');
  }
  if (email && EXPLICIT_TEST_EMAIL_DOMAINS.test(email)) {
    hasHardTestFlag = true;
    riskScore += 80;
    evidence.push('Test/disposable email domain');
  }

  // 3. Known audit/probe markers (Deep Probe, Audit User, Split Probe, AuditIGN, test@upi)
  const fieldsToInspect = [fullName, ffName, email, upiId].filter(Boolean);
  for (const val of fieldsToInspect) {
    if (CONFIRMED_PROBE_PATTERNS.some((re) => re.test(val))) {
      hasProbeMarker = true;
      riskScore += 60;
      evidence.push(`Audit/probe signature ("${val}")`);
      break;
    }
  }
  if (upiId === 'test@upi' || upiId.startsWith('test@')) {
    hasHardTestFlag = true;
    riskScore += 70;
    evidence.push(`Test UPI handle (${upiId})`);
  }

  // 4. Firebase Auth UID verification (only when Auth UID list is actually loaded)
  let authVerified: boolean | null = null;
  if (ctx.authUidSet && ctx.authUidSet.size > 0) {
    if (uid && ctx.authUidSet.has(uid)) {
      authVerified = true;
    } else {
      authVerified = false;
      riskScore += 35;
      evidence.push('UID not matched in Firebase Auth');
    }
  }

  // 5. Repeated Free Fire UID across multiple accounts
  if (ffUid && ffUid !== '—' && (ctx.ffUidCounts.get(ffUid) || 0) > 1) {
    const count = ctx.ffUidCounts.get(ffUid)!;
    riskScore += 30;
    evidence.push(`Shared Free Fire UID (${count} accounts)`);
  }

  // 6. Duplicate UTR submissions
  if (uid && ctx.duplicateUtrUserIds.has(uid)) {
    riskScore += 35;
    evidence.push('Submitted duplicate UTR number');
  }

  // 7. Repeated missing payment screenshots
  const missingShots = uid ? ctx.missingScreenshotCountByUser.get(uid) || 0 : 0;
  if (missingShots >= 2) {
    riskScore += 25;
    evidence.push(`${missingShots} deposits without payment screenshot`);
  }

  // 8. Repeated pending deposits (possible automation / spam)
  const pendingDeposits = uid ? ctx.repeatedDepositCountByUser.get(uid) || 0 : 0;
  if (pendingDeposits >= 4) {
    riskScore += 25;
    evidence.push(`${pendingDeposits} simultaneous pending deposits`);
  }

  // Classification decision:
  // - Confirmed test/probe only on hard test flags OR probe marker + additional evidence (or explicit probe pattern)
  // - Single behavioral signal (e.g., shared FF UID or missing auth match) -> needs_review (NEVER auto-deleted)
  let classification: AccountClassification = 'genuine';
  if (hasHardTestFlag || (hasProbeMarker && (authVerified === false || riskScore >= 60))) {
    classification = 'test_probe';
  } else if (riskScore >= 25 || hasProbeMarker) {
    classification = 'needs_review';
  }

  return {
    classification,
    evidence,
    authVerified,
    riskScore
  };
}

/**
 * Audits an individual Deposit or Withdrawal request to separate test/probe
 * financial traffic from genuine user financial queues without deleting data.
 */
export function auditFinancialRequest(
  req: Partial<DepositRequest> | Partial<WithdrawalRequest> | Record<string, any>,
  usersById: Map<string, UserProfile>,
  auditByUserId?: Map<string, AccountAuditResult>
): { isTestOrProbe: boolean; needsReview: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const raw = (req || {}) as Record<string, any>;
  const uid = String(raw.userId || raw.uid || '').trim();
  const upiId = String(raw.upiId || raw.upi || '').trim().toLowerCase();
  const userName = String(raw.userName || raw.playerName || raw.accountHolderName || '').trim();
  const userEmail = String(raw.userEmail || raw.email || '').trim().toLowerCase();

  let isTestOrProbe = false;
  let needsReview = false;

  if (!uid || uid === '—') {
    isTestOrProbe = true;
    reasons.push('Missing authenticated user UID');
  }
  if (uid && EXPLICIT_TEST_UID_PREFIX.test(uid)) {
    isTestOrProbe = true;
    reasons.push('Synthetic test/probe UID');
  }
  if (upiId === 'test@upi' || upiId.startsWith('test@') || upiId.includes('probe@')) {
    isTestOrProbe = true;
    reasons.push(`Test UPI handle (${upiId})`);
  }
  if (userEmail && EXPLICIT_TEST_EMAIL_DOMAINS.test(userEmail)) {
    isTestOrProbe = true;
    reasons.push('Test email domain');
  }
  if (
    [userName, userEmail, upiId].some((v) => v && CONFIRMED_PROBE_PATTERNS.some((re) => re.test(v)))
  ) {
    isTestOrProbe = true;
    reasons.push('Probe/audit account signature');
  }

  const linkedAudit = uid && auditByUserId ? auditByUserId.get(uid) : undefined;
  if (linkedAudit) {
    if (linkedAudit.classification === 'test_probe') {
      isTestOrProbe = true;
      reasons.push(...linkedAudit.evidence);
    } else if (linkedAudit.classification === 'needs_review') {
      needsReview = true;
      reasons.push(...linkedAudit.evidence);
    }
  } else if (uid && usersById.has(uid)) {
    const linked = usersById.get(uid)! as unknown as Record<string, unknown>;
    if (linked.isTestUser === true || linked.isSampleUser === true || linked.isDemo === true) {
      isTestOrProbe = true;
      reasons.push('Linked user marked as test account');
    }
  }

  return {
    isTestOrProbe,
    needsReview,
    reasons: Array.from(new Set(reasons))
  };
}
