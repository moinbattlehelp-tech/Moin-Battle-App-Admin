import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  hashTwoStepSecret,
  verifyTwoStepAgainstCandidates,
  getServerLockoutStatus,
  recordFailedTwoStepAttempt,
  clearLockoutState,
  issueAdminTwoStepSession,
  verifyAdminTwoStepToken,
  revokeAdminTwoStepSessionById,
  setTwoStepSessionCookie,
  clearTwoStepSessionCookie,
  isApprovedOrigin,
  validateCsrfProtection,
  sanitizeRequestObject,
  isSafeHttpUrl,
  hasAdminFinancialPermission,
  recordServerSecurityAudit,
  getRecentServerSecurityAudits
} from '../src/server/adminSecurity';

const ROOT = process.cwd();
const SERVER_BASE = process.env.TEST_SERVER_URL || 'http://127.0.0.1:3000';

interface TestResult {
  id: number;
  name: string;
  passed: boolean;
  detail: string;
}

const results: TestResult[] = [];

async function runCase(id: number, name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    results.push({ id, name, passed: true, detail: 'PASS' });
    console.log(`[PASS] #${id} ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ id, name, passed: false, detail: msg });
    console.error(`[FAIL] #${id} ${name}: ${msg}`);
  }
}

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'tests') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

async function main() {
  // 1. No hardcoded 2-step codes or test passwords in source files
  await runCase(1, 'Zero hardcoded 2-step codes or test credentials in source', () => {
    const files = [path.join(ROOT, 'server.ts'), ...walkFiles(path.join(ROOT, 'src'))];
    const forbidden = [/TWO_STEP_VERIFICATION_CODE\s*=/, /'Kajal'/, /"Kajal"/, /'kajal'/, /"kajal"/, /TestPass#12345/];
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      for (const re of forbidden) {
        assert.equal(re.test(text), false, `Forbidden pattern ${re} found in ${path.relative(ROOT, f)}`);
      }
    }
  });

  // 2. Built production bundle contains zero secrets & zero source maps
  await runCase(2, 'Production dist/ bundle has zero secrets and zero .map source maps', () => {
    const distDir = path.join(ROOT, 'dist');
    assert.ok(fs.existsSync(distDir), 'dist/ directory must exist (run npm run build first)');
    const distFiles = walkFiles(distDir);
    const mapFiles = distFiles.filter((f) => f.endsWith('.map'));
    assert.equal(mapFiles.length, 0, `Found unexpected source maps: ${mapFiles.join(', ')}`);
    for (const f of distFiles.filter((p) => p.endsWith('.js'))) {
      const content = fs.readFileSync(f, 'utf8');
      assert.equal(content.includes('TWO_STEP_VERIFICATION_CODE'), false, `Bundle leaks TWO_STEP_VERIFICATION_CODE in ${f}`);
      assert.equal(content.includes('TestPass#12345'), false, `Bundle leaks TestPass#12345 in ${f}`);
    }
  });

  // 3. No client-side sessionStorage/localStorage trust for 2-step verification
  await runCase(3, 'Client auth context never reads sessionStorage/localStorage for 2-step verification', () => {
    const authCtx = fs.readFileSync(path.join(ROOT, 'src/context/AdminAuthContext.tsx'), 'utf8');
    assert.equal(/sessionStorage\.getItem|sessionStorage\.setItem/.test(authCtx), false, 'sessionStorage get/set still present');
    assert.equal(/localStorage\.getItem|localStorage\.setItem/.test(authCtx), false, 'localStorage get/set still present');
    const sessionClient = fs.readFileSync(path.join(ROOT, 'src/services/adminSessionClient.ts'), 'utf8');
    assert.equal(
      /(localStorage|sessionStorage)\.(getItem|setItem|removeItem|clear)/.test(sessionClient),
      false,
      'adminSessionClient must remain strictly in-memory'
    );
  });

  // 4. Scrypt hashing, timing-safe comparison & zero-downtime secret rotation
  await runCase(4, 'Timing-safe scrypt secret hashing, verification & secret rotation', () => {
    const secretA = 'Alpha#Secret99';
    const secretB = 'Beta#Rotated42';
    const hashA = hashTwoStepSecret(secretA);
    const hashB = hashTwoStepSecret(secretB);
    assert.ok(hashA.startsWith('scrypt:'), 'Hash must use scrypt prefix');
    assert.notEqual(hashA, hashTwoStepSecret(secretA), 'Each hash must use a unique random salt');
    assert.equal(verifyTwoStepAgainstCandidates(secretA, [hashA]), true);
    assert.equal(verifyTwoStepAgainstCandidates('WrongSecret!', [hashA]), false);
    assert.equal(verifyTwoStepAgainstCandidates(secretB, [hashA, hashB]), true, 'Rotation candidate list must verify new secret');
    assert.equal(verifyTwoStepAgainstCandidates(secretA, [hashA, hashB]), true, 'Rotation candidate list must verify previous secret');
    assert.throws(() => hashTwoStepSecret('123'), /between 6 and 128/);
  });

  // 5. Server-side brute-force lockout & exponential backoff
  await runCase(5, 'Server-side failed-attempt lockout and exponential backoff', () => {
    const uid = 'sec_test_uid_lockout';
    const ip = '198.51.100.77';
    clearLockoutState(uid, ip);

    const a1 = recordFailedTwoStepAttempt(uid, ip);
    assert.equal(a1.locked, false);
    assert.equal(a1.failedAttempts, 1);

    const a2 = recordFailedTwoStepAttempt(uid, ip);
    assert.equal(a2.locked, false);
    assert.equal(a2.failedAttempts, 2);

    const a3 = recordFailedTwoStepAttempt(uid, ip);
    assert.equal(a3.locked, true, '3rd failure must trigger lockout');
    assert.ok(a3.remainingSeconds >= 29 && a3.remainingSeconds <= 30, 'Tier 1 lockout must be 30s');

    const status = getServerLockoutStatus(uid, ip);
    assert.equal(status.locked, true);

    clearLockoutState(uid, ip);
    assert.equal(getServerLockoutStatus(uid, ip).locked, false);
  });

  // 6. Signed session issuance, tamper resistance, UID binding, expiry, fixation & revocation
  await runCase(6, 'Signed 2-step session validation, tamper/UID/expiry/revocation & fixation guard', () => {
    const first = issueAdminTwoStepSession({
      uid: 'admin_uid_1',
      email: 'admin1@moinbattle.com',
      role: 'super_admin',
      ip: '198.51.100.10',
      ttlMs: 60_000
    });

    assert.equal(verifyAdminTwoStepToken(first.token, 'admin_uid_1').valid, true);

    // Tampered signature must fail
    const tampered = `${first.token.slice(0, -4)}AAAA`;
    const tamperedRes = verifyAdminTwoStepToken(tampered, 'admin_uid_1');
    assert.equal(tamperedRes.valid, false);

    // UID mismatch must fail (blocks token replay across admins)
    const mismatchRes = verifyAdminTwoStepToken(first.token, 'different_admin_uid');
    assert.equal(mismatchRes.valid, false);
    if (!mismatchRes.valid) assert.equal(mismatchRes.reason, 'UID_MISMATCH');

    // Expiry enforcement
    const expiredRes = verifyAdminTwoStepToken(first.token, 'admin_uid_1', Date.now() + 120_000);
    assert.equal(expiredRes.valid, false);

    // Session fixation prevention: issuing new session with previousSessionId revokes old one
    const second = issueAdminTwoStepSession({
      uid: 'admin_uid_1',
      email: 'admin1@moinbattle.com',
      role: 'super_admin',
      ip: '198.51.100.10',
      previousSessionId: first.session.sid
    });
    assert.equal(verifyAdminTwoStepToken(first.token, 'admin_uid_1').valid, false, 'Previous session must be revoked');
    assert.equal(verifyAdminTwoStepToken(second.token, 'admin_uid_1').valid, true);

    // Explicit logout revocation
    revokeAdminTwoStepSessionById(second.session.sid);
    const revokedRes = verifyAdminTwoStepToken(second.token, 'admin_uid_1');
    assert.equal(revokedRes.valid, false);
    if (!revokedRes.valid) assert.equal(revokedRes.reason, 'SESSION_REVOKED');
  });

  // 7. Secure HttpOnly SameSite cookie attributes on HTTPS
  await runCase(7, 'Session cookie sets HttpOnly, Secure, SameSite=None, Partitioned on HTTPS', () => {
    const headers: Record<string, string> = {};
    const mockRes = { setHeader: (k: string, v: string) => { headers[k] = v; } };
    const httpsReq = { secure: false, headers: { 'x-forwarded-proto': 'https' } };
    setTwoStepSessionCookie(httpsReq, mockRes, 'tok.sig');
    assert.ok(headers['Set-Cookie'].includes('HttpOnly'));
    assert.ok(headers['Set-Cookie'].includes('Secure'));
    assert.ok(headers['Set-Cookie'].includes('SameSite=None'));
    assert.ok(headers['Set-Cookie'].includes('Partitioned'));

    clearTwoStepSessionCookie(httpsReq, mockRes);
    assert.ok(headers['Set-Cookie'].includes('Max-Age=0'));
  });

  // 8. CSRF protection blocks cross-site origin & cookie-only mutations without CSRF proof
  await runCase(8, 'CSRF protection blocks untrusted origin and cookie-only mutations lacking CSRF token', () => {
    const issued = issueAdminTwoStepSession({
      uid: 'admin_csrf_test',
      email: 'admin@moinbattle.com',
      role: 'super_admin',
      ip: '198.51.100.11'
    });

    // Missing CSRF proof on cookie-authenticated POST must fail
    const noCsrf = validateCsrfProtection(
      { method: 'POST', headers: { host: 'moinbattle.web.app' } },
      issued.session,
      'cookie'
    );
    assert.equal(noCsrf.ok, false);

    // Wrong CSRF token must fail
    const badCsrf = validateCsrfProtection(
      { method: 'POST', headers: { host: 'moinbattle.web.app', 'x-csrf-token': 'forged_token' } },
      issued.session,
      'cookie'
    );
    assert.equal(badCsrf.ok, false);

    // Untrusted cross-site Origin must fail even with token
    const badOrigin = validateCsrfProtection(
      {
        method: 'POST',
        headers: {
          host: 'moinbattle.web.app',
          origin: 'https://evil-attacker.run.app',
          'x-csrf-token': issued.session.csrf
        }
      },
      issued.session,
      'cookie'
    );
    assert.equal(badOrigin.ok, false);

    // Matching CSRF token + approved origin passes
    const goodCsrf = validateCsrfProtection(
      {
        method: 'POST',
        headers: {
          host: 'moinbattle.web.app',
          origin: 'https://moinbattle.web.app',
          'x-csrf-token': issued.session.csrf
        }
      },
      issued.session,
      'cookie'
    );
    assert.equal(goodCsrf.ok, true);
    revokeAdminTwoStepSessionById(issued.session.sid);
  });

  // 9. Strict CORS rejects wildcard *.run.app / *.web.app untrusted hosts
  await runCase(9, 'Strict CORS allowlist rejects untrusted *.run.app and arbitrary domains', () => {
    const req = { headers: { host: 'moinbattle-prod-123.run.app' } };
    assert.equal(isApprovedOrigin('https://evil-attacker.run.app', req), false);
    assert.equal(isApprovedOrigin('https://phishing-site.web.app', req), false);
    assert.equal(isApprovedOrigin('https://attacker.com', req), false);
    assert.equal(isApprovedOrigin('https://moinbattle.web.app', req), true);
    assert.equal(isApprovedOrigin('https://moinbattle-prod-123.run.app', req), true);
  });

  // 10. Prototype pollution & unsafe redirect URL defense
  await runCase(10, 'Input sanitizer blocks prototype pollution and unsafe redirect URLs', () => {
    const dirty = JSON.parse('{"amount":100,"__proto__":{"isAdmin":true},"nested":{"constructor":{"polluted":1},"ok":true}}');
    const clean = sanitizeRequestObject(dirty) as any;
    assert.equal(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(clean.nested, 'constructor'), false);
    assert.equal(clean.amount, 100);
    assert.equal(clean.nested.ok, true);

    assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeHttpUrl('//evil.com/phish'), false);
    assert.equal(isSafeHttpUrl('https://moinbattle.web.app/payments/callback'), true);
  });

  // 11. Least-privilege RBAC separates financial & Super Admin permissions
  await runCase(11, 'Least-privilege RBAC enforces separation of financial and Super Admin permissions', () => {
    const depositStaff = { authorized: true, isSuperAdmin: false, permissions: ['manage_deposits'] };
    assert.equal(hasAdminFinancialPermission(depositStaff, 'deposits'), true);
    assert.equal(hasAdminFinancialPermission(depositStaff, 'withdrawals'), false);
    assert.equal(hasAdminFinancialPermission(depositStaff, 'gateway'), false);
    assert.equal(hasAdminFinancialPermission(depositStaff, 'staff'), false);

    const withdrawalStaff = { authorized: true, isSuperAdmin: false, permissions: ['manage_withdrawals'] };
    assert.equal(hasAdminFinancialPermission(withdrawalStaff, 'withdrawals'), true);
    assert.equal(hasAdminFinancialPermission(withdrawalStaff, 'deposits'), false);
    assert.equal(hasAdminFinancialPermission(withdrawalStaff, 'gateway'), false);

    const superAdmin = { authorized: true, isSuperAdmin: true, permissions: ['all'] };
    assert.equal(hasAdminFinancialPermission(superAdmin, 'gateway'), true);
    assert.equal(hasAdminFinancialPermission(superAdmin, 'staff'), true);
  });

  // 12. Security Audit Logger captures structured immutable events
  await runCase(12, 'Server security audit logger records structured events', () => {
    const ev = recordServerSecurityAudit({
      adminUid: 'sec_audit_test_uid',
      adminEmail: 'audit@moinbattle.com',
      action: 'SECURITY_SELF_TEST',
      recordId: 'test_record',
      status: 'success',
      detail: 'Verification check'
    });
    const recent = getRecentServerSecurityAudits(10);
    assert.ok(recent.some((e) => e.id === ev.id && e.action === 'SECURITY_SELF_TEST'));
  });

  // 13. Live HTTP: Security response headers present on server responses
  await runCase(13, 'Live HTTP server enforces CSP, nosniff, Referrer-Policy, COOP & API no-store headers', async () => {
    const res = await fetch(`${SERVER_BASE}/api/payments/manual-upi/config`);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    assert.ok((res.headers.get('content-security-policy') || '').includes("object-src 'none'"));
    assert.ok((res.headers.get('permissions-policy') || '').includes('camera=()'));
    assert.ok((res.headers.get('cache-control') || '').includes('no-store'));
  });

  // 14. Live HTTP: Untrusted CORS origin is NOT allowed
  await runCase(14, 'Live HTTP server blocks untrusted cross-origin CORS requests', async () => {
    const res = await fetch(`${SERVER_BASE}/api/payments/manual-upi/config`, {
      headers: { Origin: 'https://evil-attacker.run.app' }
    });
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  // 15. Live HTTP: Protected Admin, 2SV, Payment, Wallet & Privacy APIs reject unauthenticated/forged tokens
  await runCase(15, 'Live HTTP protected Admin & financial APIs block unauthenticated/forged callers', async () => {
    const endpoints: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [
      { method: 'GET', url: '/api/admin/two-step/status' },
      { method: 'POST', url: '/api/admin/two-step/setup', body: { code: 'AttackerSecret123' } },
      { method: 'POST', url: '/api/deposits/dep_fake/approve', body: { adminRemark: 'bypass' } },
      { method: 'POST', url: '/api/withdrawals/wd_fake/status', body: { status: 'paid', paymentRefOrReason: 'UTR' } },
      { method: 'POST', url: '/api/payments/gateway/active', body: { activePaymentGateway: 'lumoupi' } },
      { method: 'GET', url: '/api/payments/lumoupi/config' },
      { method: 'POST', url: '/api/admin/wallet/adjust', body: { userId: 'u1', bucket: 'mainBalance', amount: 9999, reason: 'hack' } },
      { method: 'POST', url: '/api/privacy/requests/req_1/delete', body: { userId: 'u1', confirmationPhrase: 'DELETE u1', acknowledgementAccepted: true, twoStepCode: 'kajal' } },
      { method: 'GET', url: '/api/admin/security/audit-logs' }
    ];

    for (const ep of endpoints) {
      const res = await fetch(`${SERVER_BASE}${ep.url}`, {
        method: ep.method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer forged.invalid.jwt'
        },
        body: ep.body ? JSON.stringify(ep.body) : undefined
      });
      assert.ok(
        res.status === 401 || res.status === 403,
        `Expected 401/403 on ${ep.method} ${ep.url}, got ${res.status}`
      );
    }
  });

  // 16. Live HTTP: Rate limiter triggers HTTP 429 on rapid 2-step brute-force flood
  await runCase(16, 'Live HTTP rate limiter blocks brute-force flood on /api/admin/two-step/verify (HTTP 429)', async () => {
    let saw429 = false;
    for (let i = 0; i < 18; i++) {
      const res = await fetch(`${SERVER_BASE}/api/admin/two-step/verify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer forged.token.${i}`,
          'X-Forwarded-For': '203.0.113.99'
        },
        body: JSON.stringify({ code: `guess_${i}` })
      });
      if (res.status === 429) {
        saw429 = true;
        assert.ok(Number(res.headers.get('retry-after') || 0) >= 1, '429 must include Retry-After header');
        break;
      }
    }
    assert.equal(saw429, true, 'Expected HTTP 429 rate-limit response within 18 rapid attempts');
  });

  // 17. Firestore Security Rules static verification
  await runCase(17, 'firestore.rules blocks client wallet self-credit, protects secrets & enforces default deny', () => {
    const rules = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');
    assert.ok(rules.includes("data.get('mainBalance', 0) == 0"), 'Wallet create must enforce 0 mainBalance');
    assert.ok(rules.includes("data.get('winningBalance', 0) == 0"), 'Wallet create must enforce 0 winningBalance');
    assert.ok(rules.includes("data.get('bonusBalance', 0) == 0"), 'Wallet create must enforce 0 bonusBalance');
    assert.ok(
      rules.includes("request.resource.data.get('mainBalance', 0) <= resource.data.get('mainBalance', 0)"),
      'Wallet update must block client balance increases'
    );
    assert.ok(rules.includes('match /adminSecuritySecrets/{docId}'), 'adminSecuritySecrets must be protected');
    assert.ok(rules.includes('match /adminTwoStepSessions/{sessionId}'), 'adminTwoStepSessions must be locked');
    assert.ok(rules.includes('match /{document=**}'), 'Explicit default-deny rule must be present');
    assert.equal(/<= 10000\b/.test(rules), false, 'Legacy +10000 wallet self-credit loophole must be removed');
  });

  // 18. Firebase Storage Security Rules static verification
  await runCase(18, 'storage.rules enforces default deny, image MIME/size cap & owner/admin scoping', () => {
    const srules = fs.readFileSync(path.join(ROOT, 'storage.rules'), 'utf8');
    assert.ok(srules.includes('service firebase.storage'));
    assert.ok(srules.includes('isValidImageUpload'));
    assert.ok(srules.includes('match /deposits/{userId}/{allPaths=**}'));
    assert.ok(srules.includes('match /kyc/{userId}/{allPaths=**}'));
    assert.ok(srules.includes('match /{allPaths=**}'));
    assert.ok(srules.includes('allow read, write: if false;'));
  });

  const passedCount = results.filter((r) => r.passed).length;
  console.log(`\nSecurity Test Summary: ${passedCount}/${results.length} passed.`);
  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
