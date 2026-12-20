import crypto from 'crypto';

/**
 * Server-side Admin Two-Step Verification, Signed Session Management,
 * Brute-Force Lockout, CSRF/CORS Hardening, Input Sanitization, and Audit Logging.
 *
 * Security invariants:
 * - Zero hardcoded verification codes or fallback passwords.
 * - All Two-Step secrets are verified via timing-safe comparison (scrypt or SHA-256 + timingSafeEqual).
 * - Sessions are HMAC-SHA256 signed, short-lived, bound to a specific Admin UID, and revocable.
 * - Failed-attempt counters and exponential lockouts live exclusively on the server.
 */

export const ADMIN_2SV_COOKIE_NAME = 'moin_admin_2sv';
export const ADMIN_2SV_HEADER_NAME = 'x-admin-2fa-session';
export const ADMIN_CSRF_HEADER_NAME = 'x-csrf-token';

// Ephemeral in-memory fallback signing key when ADMIN_SESSION_SECRET is not provided via env
const RAW_ADMIN_SESSION_SECRET = String(process.env.ADMIN_SESSION_SECRET || '').trim();
const HAS_PERSISTENT_SESSION_SECRET = RAW_ADMIN_SESSION_SECRET.length >= 32;
const SESSION_SIGNING_SECRET = HAS_PERSISTENT_SESSION_SECRET
  ? Buffer.from(RAW_ADMIN_SESSION_SECRET, 'utf8')
  : crypto.randomBytes(32);

const MIN_SESSION_TTL_MINUTES = 5;
const MAX_SESSION_TTL_MINUTES = 120;
const DEFAULT_SESSION_TTL_MINUTES = 30;
const MAX_SESSION_TTL_MS = MAX_SESSION_TTL_MINUTES * 60 * 1000;

const ADMIN_SESSION_TTL_MINUTES_EFFECTIVE = (() => {
  const rawMin = parseInt(process.env.ADMIN_SESSION_TTL_MINUTES || String(DEFAULT_SESSION_TTL_MINUTES), 10);
  return Number.isFinite(rawMin)
    ? Math.min(Math.max(rawMin, MIN_SESSION_TTL_MINUTES), MAX_SESSION_TTL_MINUTES)
    : DEFAULT_SESSION_TTL_MINUTES;
})();

const DEFAULT_SESSION_TTL_MS = ADMIN_SESSION_TTL_MINUTES_EFFECTIVE * 60 * 1000;

export function getAdminSessionTtlMinutes(): number {
  return ADMIN_SESSION_TTL_MINUTES_EFFECTIVE;
}

export function getAdminSessionTtlMs(): number {
  return DEFAULT_SESSION_TTL_MS;
}

export function hasPersistentSessionSecret(): boolean {
  return HAS_PERSISTENT_SESSION_SECRET;
}

const MAX_LOCKOUT_SECONDS = 24 * 60 * 60; // 24 hours

export interface AdminTwoStepSession {
  sid: string;
  uid: string;
  email: string;
  role: string;
  csrf: string;
  iat: number;
  exp: number;
  ip: string;
}

export interface LockoutState {
  failedAttempts: number;
  lockoutUntilMs: number;
  lastAttemptMs: number;
}

export interface SecurityAuditEvent {
  id: string;
  adminUid: string;
  adminEmail: string;
  action: string;
  recordId: string;
  status: 'success' | 'failure';
  ip: string;
  userAgent: string;
  detail: string;
  timestamp: string;
}

// Authoritative server-side session & lockout stores
const activeSessions = new Map<string, AdminTwoStepSession>();
const revokedSessionIds = new Set<string>();
const lockoutByKey = new Map<string, LockoutState>();
const inMemoryAuditLog: SecurityAuditEvent[] = [];

// In-memory cache of claimed/rotated scrypt hashes (backed by Firestore adminSecuritySecrets)
let cachedGlobalTwoStepHash: string | null = null;
const cachedStaffTwoStepHashes = new Map<string, string>();

// ----------------- TIMING-SAFE SECRET HASHING & VERIFICATION -----------------

export function hashTwoStepSecret(plainCode: string): string {
  const normalized = String(plainCode || '').trim();
  if (normalized.length < 6 || normalized.length > 128) {
    throw new Error('Two-Step Verification secret must be between 6 and 128 characters.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(normalized, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function timingSafeStringCompare(a: string, b: string): boolean {
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function verifyAgainstHashOrEnv(submittedCode: string, expectedRecord: string): boolean {
  const submitted = String(submittedCode || '').trim();
  const expected = String(expectedRecord || '').trim();
  if (!submitted || !expected) return false;

  if (expected.startsWith('scrypt:')) {
    const parts = expected.split(':');
    if (parts.length !== 3) return false;
    const [, salt, storedHex] = parts;
    if (!salt || !storedHex) return false;
    try {
      const storedBuf = Buffer.from(storedHex, 'hex');
      const derivedBuf = crypto.scryptSync(submitted, salt, storedBuf.length);
      if (derivedBuf.length !== storedBuf.length) return false;
      return crypto.timingSafeEqual(derivedBuf, storedBuf);
    } catch {
      return false;
    }
  }

  return timingSafeStringCompare(submitted, expected);
}

export function getEnvTwoStepSecrets(): string[] {
  const secrets: string[] = [];
  const primary = String(process.env.ADMIN_TWO_STEP_CODE || '').trim();
  const previous = String(process.env.ADMIN_TWO_STEP_CODE_PREVIOUS || '').trim();
  if (primary) secrets.push(primary);
  if (previous && previous !== primary) secrets.push(previous);
  return secrets;
}

export function setCachedGlobalTwoStepHash(hash: string | null): void {
  cachedGlobalTwoStepHash = hash && hash.startsWith('scrypt:') ? hash : null;
}

export function getCachedGlobalTwoStepHash(): string | null {
  return cachedGlobalTwoStepHash;
}

export function setCachedStaffTwoStepHash(uid: string, hash: string | null): void {
  if (!uid) return;
  if (hash && hash.startsWith('scrypt:')) {
    cachedStaffTwoStepHashes.set(uid, hash);
  } else {
    cachedStaffTwoStepHashes.delete(uid);
  }
}

export function getCachedStaffTwoStepHash(uid: string): string | null {
  return cachedStaffTwoStepHashes.get(uid) || null;
}

export function verifyTwoStepAgainstCandidates(
  submittedCode: string,
  candidates: Array<string | null | undefined>
): boolean {
  const cleanSubmitted = String(submittedCode || '').trim();
  if (!cleanSubmitted) return false;
  let matched = false;
  for (const candidate of candidates) {
    if (candidate && verifyAgainstHashOrEnv(cleanSubmitted, candidate)) {
      matched = true;
    }
  }
  return matched;
}

// ----------------- SERVER-SIDE BRUTE-FORCE & LOCKOUT TRACKING -----------------

export function getLockoutDurationSeconds(failedAttempts: number): number {
  const tier = Math.floor(failedAttempts / 3);
  if (tier <= 0) return 0;
  return Math.min(30 * Math.pow(2, tier - 1), MAX_LOCKOUT_SECONDS);
}

function getLockoutKeys(uid: string, ip: string): string[] {
  const keys: string[] = [];
  if (uid) keys.push(`uid:${uid}`);
  if (ip && ip !== 'unknown') keys.push(`ip:${ip}`);
  return keys.length > 0 ? keys : ['ip:unknown'];
}

export function getServerLockoutStatus(uid: string, ip: string, nowMs = Date.now()): {
  locked: boolean;
  failedAttempts: number;
  remainingSeconds: number;
  lockoutUntilMs: number;
} {
  let maxFailed = 0;
  let maxLockoutUntil = 0;

  for (const key of getLockoutKeys(uid, ip)) {
    const state = lockoutByKey.get(key);
    if (!state) continue;
    // Reset stale attempt counter after 24h of inactivity once lockout expired
    if (state.lockoutUntilMs <= nowMs && nowMs - state.lastAttemptMs > 24 * 60 * 60 * 1000) {
      lockoutByKey.delete(key);
      continue;
    }
    if (state.failedAttempts > maxFailed) maxFailed = state.failedAttempts;
    if (state.lockoutUntilMs > maxLockoutUntil) maxLockoutUntil = state.lockoutUntilMs;
  }

  const remainingSeconds =
    maxLockoutUntil > nowMs ? Math.ceil((maxLockoutUntil - nowMs) / 1000) : 0;

  return {
    locked: remainingSeconds > 0,
    failedAttempts: maxFailed,
    remainingSeconds,
    lockoutUntilMs: remainingSeconds > 0 ? maxLockoutUntil : 0
  };
}

export function recordFailedTwoStepAttempt(uid: string, ip: string, nowMs = Date.now()): {
  locked: boolean;
  failedAttempts: number;
  remainingSeconds: number;
  lockoutUntilMs: number;
} {
  let maxFailed = 0;
  let maxLockoutUntil = 0;

  for (const key of getLockoutKeys(uid, ip)) {
    const prev = lockoutByKey.get(key);
    const nextFailed = (prev?.failedAttempts || 0) + 1;
    let nextLockoutUntil = prev?.lockoutUntilMs || 0;
    if (nextFailed % 3 === 0) {
      const durationSec = getLockoutDurationSeconds(nextFailed);
      nextLockoutUntil = Math.max(nextLockoutUntil, nowMs + durationSec * 1000);
    }
    lockoutByKey.set(key, {
      failedAttempts: nextFailed,
      lockoutUntilMs: nextLockoutUntil,
      lastAttemptMs: nowMs
    });
    if (nextFailed > maxFailed) maxFailed = nextFailed;
    if (nextLockoutUntil > maxLockoutUntil) maxLockoutUntil = nextLockoutUntil;
  }

  // Bound memory growth
  if (lockoutByKey.size > 5000) {
    for (const [k, v] of lockoutByKey.entries()) {
      if (v.lockoutUntilMs <= nowMs && nowMs - v.lastAttemptMs > 60 * 60 * 1000) {
        lockoutByKey.delete(k);
      }
    }
  }

  const remainingSeconds =
    maxLockoutUntil > nowMs ? Math.ceil((maxLockoutUntil - nowMs) / 1000) : 0;

  return {
    locked: remainingSeconds > 0,
    failedAttempts: maxFailed,
    remainingSeconds,
    lockoutUntilMs: remainingSeconds > 0 ? maxLockoutUntil : 0
  };
}

export function clearLockoutState(uid: string, ip: string): void {
  for (const key of getLockoutKeys(uid, ip)) {
    lockoutByKey.delete(key);
  }
}

// ----------------- SIGNED SHORT-LIVED VERIFICATION SESSIONS -----------------

function signPayloadSegment(payloadB64: string): string {
  return crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64, 'utf8')
    .digest('base64url');
}

export function issueAdminTwoStepSession(params: {
  uid: string;
  email: string;
  role: string;
  ip: string;
  previousSessionId?: string;
  ttlMs?: number;
}): {
  token: string;
  session: AdminTwoStepSession;
} {
  // Prevent session fixation / replay: revoke any previously presented session ID
  if (params.previousSessionId) {
    revokeAdminTwoStepSessionById(params.previousSessionId);
  }

  const nowMs = Date.now();
  const ttl = typeof params.ttlMs === 'number' && params.ttlMs > 0 ? params.ttlMs : DEFAULT_SESSION_TTL_MS;
  const session: AdminTwoStepSession = {
    sid: crypto.randomBytes(24).toString('base64url'),
    uid: params.uid,
    email: params.email,
    role: params.role,
    csrf: crypto.randomBytes(24).toString('base64url'),
    iat: nowMs,
    exp: nowMs + ttl,
    ip: params.ip
  };

  activeSessions.set(session.sid, session);

  // Opportunistic cleanup of expired sessions
  if (activeSessions.size > 1000) {
    for (const [sid, s] of activeSessions.entries()) {
      if (s.exp <= nowMs) activeSessions.delete(sid);
    }
  }

  const payloadB64 = Buffer.from(
    JSON.stringify({
      sid: session.sid,
      uid: session.uid,
      email: session.email,
      role: session.role,
      csrf: session.csrf,
      iat: session.iat,
      exp: session.exp
    }),
    'utf8'
  ).toString('base64url');

  const sig = signPayloadSegment(payloadB64);
  return {
    token: `${payloadB64}.${sig}`,
    session
  };
}

export function verifyAdminTwoStepToken(
  token: string,
  expectedUid: string,
  nowMs = Date.now()
): { valid: true; session: AdminTwoStepSession } | { valid: false; reason: string } {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) {
    return { valid: false, reason: 'MISSING_SESSION' };
  }

  const dotIdx = cleanToken.indexOf('.');
  if (dotIdx <= 0 || dotIdx !== cleanToken.lastIndexOf('.')) {
    return { valid: false, reason: 'MALFORMED_SESSION' };
  }

  const payloadB64 = cleanToken.slice(0, dotIdx);
  const providedSig = cleanToken.slice(dotIdx + 1);
  const expectedSig = signPayloadSegment(payloadB64);

  const sigBufA = Buffer.from(providedSig, 'utf8');
  const sigBufB = Buffer.from(expectedSig, 'utf8');
  if (sigBufA.length !== sigBufB.length || !crypto.timingSafeEqual(sigBufA, sigBufB)) {
    return { valid: false, reason: 'INVALID_SIGNATURE' };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'INVALID_PAYLOAD' };
  }

  const sid = String(parsed?.sid || '');
  const uid = String(parsed?.uid || '');
  const iat = Number(parsed?.iat || 0);
  const exp = Number(parsed?.exp || 0);
  const role = String(parsed?.role || '');
  const csrf = String(parsed?.csrf || '');
  const email = String(parsed?.email || '');

  if (!sid || !uid || !Number.isFinite(exp)) {
    return { valid: false, reason: 'INCOMPLETE_PAYLOAD' };
  }

  if (parsed?.iat !== undefined && (!Number.isFinite(iat) || iat <= 0 || exp <= iat || exp - iat > MAX_SESSION_TTL_MS)) {
    return { valid: false, reason: 'INVALID_SESSION_WINDOW' };
  }

  if (revokedSessionIds.has(sid)) {
    return { valid: false, reason: 'SESSION_REVOKED' };
  }

  if (exp <= nowMs) {
    activeSessions.delete(sid);
    return { valid: false, reason: 'SESSION_EXPIRED' };
  }

  if (uid !== expectedUid) {
    return { valid: false, reason: 'UID_MISMATCH' };
  }

  const stored = activeSessions.get(sid);
  if (stored) {
    if (stored.uid !== expectedUid || stored.exp <= nowMs) {
      return { valid: false, reason: 'SESSION_NOT_ACTIVE' };
    }
    return { valid: true, session: stored };
  }

  // On serverless platforms (e.g. Vercel), different containers/cold starts do not share the
  // in-memory activeSessions Map. When a persistent 32+ char ADMIN_SESSION_SECRET is configured,
  // accept the cryptographically verified, unexpired, non-revoked, UID-matched signed token.
  if (HAS_PERSISTENT_SESSION_SECRET && role && csrf) {
    const reconstructed: AdminTwoStepSession = {
      sid,
      uid,
      email,
      role,
      csrf,
      iat: Number.isFinite(iat) && iat > 0 ? iat : nowMs,
      exp,
      ip: ''
    };
    activeSessions.set(sid, reconstructed);
    if (activeSessions.size > 1000) {
      for (const [oldSid, s] of activeSessions.entries()) {
        if (s.exp <= nowMs) activeSessions.delete(oldSid);
      }
    }
    return { valid: true, session: reconstructed };
  }

  return { valid: false, reason: 'SESSION_NOT_ACTIVE' };
}

export function revokeAdminTwoStepSessionById(sid: string): boolean {
  if (!sid) return false;
  const existed = activeSessions.delete(sid);
  revokedSessionIds.add(sid);
  if (revokedSessionIds.size > 10000) {
    const oldest = revokedSessionIds.values().next().value;
    if (oldest) revokedSessionIds.delete(oldest);
  }
  return existed;
}

export function revokeAllSessionsForAdminUid(uid: string): number {
  let count = 0;
  for (const [sid, session] of activeSessions.entries()) {
    if (session.uid === uid) {
      activeSessions.delete(sid);
      revokedSessionIds.add(sid);
      count += 1;
    }
  }
  return count;
}

// ----------------- COOKIE, CSRF, CORS, HEADERS & INPUT HELPERS -----------------

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const pair of cookieHeader.split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractTwoStepSessionToken(req: any): {
  token: string;
  source: 'header' | 'cookie' | 'none';
} {
  const headerToken = String(req.headers?.[ADMIN_2SV_HEADER_NAME] || '').trim();
  if (headerToken) {
    return { token: headerToken, source: 'header' };
  }
  const cookies = parseCookieHeader(String(req.headers?.cookie || ''));
  const cookieToken = String(cookies[ADMIN_2SV_COOKIE_NAME] || '').trim();
  if (cookieToken) {
    return { token: cookieToken, source: 'cookie' };
  }
  return { token: '', source: 'none' };
}

export function isRequestHttps(req: any): boolean {
  if (req.secure) return true;
  const proto = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

export function setTwoStepSessionCookie(req: any, res: any, token: string, ttlMs = DEFAULT_SESSION_TTL_MS): void {
  const maxAgeSec = Math.max(60, Math.floor(ttlMs / 1000));
  const https = isRequestHttps(req);
  const parts = [
    `${ADMIN_2SV_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearTwoStepSessionCookie(req: any, res: any): void {
  const https = isRequestHttps(req);
  const parts = [
    `${ADMIN_2SV_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT'
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function getClientIp(req: any): string {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return forwarded || String(req.ip || req.socket?.remoteAddress || 'unknown');
}

export function isApprovedOrigin(origin: string | undefined, req?: any): boolean {
  if (!origin) return true; // Non-browser / same-origin requests without Origin header
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  const normalizedOrigin = `${parsed.protocol}//${parsed.host}`.toLowerCase();
  const host = parsed.hostname.toLowerCase();

  // 1. Explicitly configured production origins
  const configuredOrigins = new Set(
    [
      'https://moinbattle.web.app',
      'https://moinbattle.firebaseapp.com',
      ...(process.env.ALLOWED_ORIGINS || '').split(','),
      process.env.APP_URL || '',
      process.env.SHARED_APP_URL || ''
    ]
      .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
      .filter(Boolean)
  );
  if (configuredOrigins.has(normalizedOrigin)) {
    return true;
  }

  // 2. Same-origin host match (supports AI Studio preview / Cloud Run exact deployment host without wildcarding *.run.app)
  if (req) {
    const reqHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (reqHost && parsed.host.toLowerCase() === reqHost) {
      return true;
    }
  }

  // 3. Local development origins only when not in strict production
  if (process.env.NODE_ENV !== 'production' && (host === 'localhost' || host === '127.0.0.1')) {
    return true;
  }

  return false;
}

/**
 * Validates CSRF protection for state-changing requests authenticated with a session cookie/header.
 */
export function validateCsrfProtection(
  req: any,
  session: AdminTwoStepSession,
  tokenSource: 'header' | 'cookie' | 'none'
): { ok: true } | { ok: false; reason: string } {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return { ok: true };
  }

  const origin = req.headers?.origin ? String(req.headers.origin) : undefined;
  if (origin && !isApprovedOrigin(origin, req)) {
    return { ok: false, reason: 'UNAPPROVED_ORIGIN' };
  }

  const csrfHeader = String(req.headers?.[ADMIN_CSRF_HEADER_NAME] || '').trim();
  const requestedWith = String(req.headers?.['x-requested-with'] || '').trim();

  if (csrfHeader) {
    if (timingSafeStringCompare(csrfHeader, session.csrf)) {
      return { ok: true };
    }
    return { ok: false, reason: 'INVALID_CSRF_TOKEN' };
  }

  // Cookie-authenticated mutations MUST supply either a valid X-CSRF-Token or X-Requested-With custom header
  if (tokenSource === 'cookie') {
    if (requestedWith.toLowerCase() === 'xmlhttprequest') {
      return { ok: true };
    }
    return { ok: false, reason: 'MISSING_CSRF_PROOF' };
  }

  // Header-authenticated requests (custom header X-Admin-2FA-Session) cannot be forged cross-site without CORS preflight
  return { ok: true };
}

/**
 * Sanitizes incoming JSON payloads to block prototype pollution keys and control chars.
 */
export function sanitizeRequestObject<T>(value: T, depth = 0): T {
  if (depth > 10 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeRequestObject(item, depth + 1)) as unknown as T;
  }
  if (typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      clean[k] = sanitizeRequestObject(v, depth + 1);
    }
    return clean as T;
  }
  return value;
}

/**
 * Prevents open redirects and XSS javascript:/data: URL injection.
 */
export function isSafeHttpUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('//')) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      process.env.NODE_ENV !== 'production' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Security HTTP response headers middleware (CSP, HSTS, nosniff, Referrer-Policy, COOP, Permissions-Policy).
 */
export function securityHeadersMiddleware(req: any, res: any, next: any) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader('X-XSS-Protection', '0');

  if (isRequestHttps(req)) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  // Content Security Policy compatible with Firebase Auth Google Sign-In, Firestore, Storage, Google Fonts & QR images
  const cspDirectives = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' https://apis.google.com https://accounts.google.com https://www.gstatic.com https://*.firebaseapp.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://lumoupi.online wss://*.firebaseio.com",
    "frame-src 'self' https://accounts.google.com https://moinbattle.firebaseapp.com https://*.firebaseapp.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ];
  res.setHeader('Content-Security-Policy', cspDirectives.join('; '));

  if (String(req.path || '').startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }

  return next();
}

// ----------------- SERVER-SIDE SECURITY AUDIT LOGGING -----------------

export function recordServerSecurityAudit(params: {
  adminUid: string;
  adminEmail?: string;
  action: string;
  recordId?: string;
  status: 'success' | 'failure';
  req?: any;
  detail: string;
  persistFn?: (event: SecurityAuditEvent) => Promise<void>;
}): SecurityAuditEvent {
  const event: SecurityAuditEvent = {
    id: `sec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    adminUid: params.adminUid || 'anonymous',
    adminEmail: params.adminEmail || '',
    action: params.action,
    recordId: params.recordId || 'system',
    status: params.status,
    ip: params.req ? getClientIp(params.req) : 'internal',
    userAgent: params.req ? String(reqHeader(params.req, 'user-agent')).slice(0, 200) : '',
    detail: String(params.detail || '').slice(0, 500),
    timestamp: new Date().toISOString()
  };

  inMemoryAuditLog.unshift(event);
  if (inMemoryAuditLog.length > 500) {
    inMemoryAuditLog.length = 500;
  }

  if (params.persistFn) {
    void params.persistFn(event).catch(() => {
      // Non-fatal persistence fallback
    });
  }

  return event;
}

function reqHeader(req: any, name: string): string {
  return String(req?.headers?.[name] || '');
}

export function getRecentServerSecurityAudits(limit = 100): SecurityAuditEvent[] {
  return inMemoryAuditLog.slice(0, Math.min(Math.max(limit, 1), 500));
}

// ----------------- ROLE / LEAST-PRIVILEGE PERMISSION CHECKS -----------------

export function hasAdminFinancialPermission(
  verification: { authorized: boolean; isSuperAdmin: boolean; permissions: string[] },
  scope: 'deposits' | 'withdrawals' | 'wallet' | 'gateway' | 'staff' | 'notifications'
): boolean {
  if (!verification.authorized) return false;
  if (verification.isSuperAdmin || verification.permissions.includes('all')) return true;

  const perms = new Set(verification.permissions.map((p) => p.toLowerCase()));
  switch (scope) {
    case 'deposits':
      return perms.has('deposits') || perms.has('manage_deposits') || perms.has('manage_manual_upi');
    case 'withdrawals':
      return perms.has('withdrawals') || perms.has('manage_withdrawals');
    case 'wallet':
      return perms.has('wallets') || perms.has('manage_wallets') || perms.has('deposits');
    case 'gateway':
      return false; // Strictly Super Admin only
    case 'staff':
      return false; // Strictly Super Admin only
    case 'notifications':
      return (
        perms.has('notifications') ||
        perms.has('announcements') ||
        perms.has('tournaments') ||
        perms.has('manage_announcements') ||
        perms.has('manage_tournaments') ||
        perms.has('manage_rooms')
      );
    default:
      return false;
  }
}
