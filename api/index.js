let cachedAppPromise = null;

function isSameOrigin(origin, req) {
  if (!origin) return false;
  try {
    const parsed = new URL(origin);
    const reqHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(reqHost && parsed.host.toLowerCase() === reqHost);
  } catch {
    return false;
  }
}

function getSafeInitDiagnostics() {
  const sessionSecret = String(process.env.ADMIN_SESSION_SECRET || '').trim();
  const rawTtl = parseInt(process.env.ADMIN_SESSION_TTL_MINUTES || '30', 10);
  const sessionTtlMinutes = Number.isFinite(rawTtl) ? Math.min(Math.max(rawTtl, 5), 120) : 30;
  return {
    nodeVersion: process.version,
    runtime: process.env.VERCEL ? 'vercel-serverless' : 'node-server',
    hasAdminSessionSecret: sessionSecret.length >= 32,
    adminSessionSecretConfigured: sessionSecret.length > 0,
    sessionTtlMinutes,
    hasFirebaseProjectId: Boolean((process.env.FIREBASE_PROJECT_ID || '').trim()),
    hasFirebaseClientEmail: Boolean((process.env.FIREBASE_CLIENT_EMAIL || '').trim()),
    hasFirebasePrivateKey: Boolean((process.env.FIREBASE_PRIVATE_KEY || '').trim()),
    hasFirebaseServiceAccountJson: Boolean((process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim()),
    twoStepEnvConfigured: Boolean((process.env.ADMIN_TWO_STEP_CODE || '').trim())
  };
}

function sanitizeErrorMessage(err) {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown server error');
  return raw
    .replace(/-----BEGIN [^-]*-----[\s\S]*?-----END [^-]*-----/g, '[REDACTED_PEM]')
    .replace(/(bearer\s+)[a-z0-9._-]+/gi, '$1[REDACTED]')
    .slice(0, 260);
}

async function loadServerModule() {
  try {
    return await import('./_server.mjs');
  } catch (primaryErr) {
    const isMissingPrimary =
      primaryErr?.code === 'ERR_MODULE_NOT_FOUND' &&
      String(primaryErr?.message || '').includes('_server.mjs');
    if (!isMissingPrimary) {
      throw primaryErr;
    }
    return await import('../dist/server.js');
  }
}

async function getExpressApp() {
  if (!cachedAppPromise) {
    cachedAppPromise = loadServerModule()
      .then((mod) => {
        if (typeof mod?.createExpressApp !== 'function') {
          const exportErr = new Error(
            'Server bundle loaded, but createExpressApp export is missing.'
          );
          exportErr.code = 'MISSING_HANDLER_EXPORT';
          throw exportErr;
        }
        return mod.createExpressApp({ mountFrontend: false });
      })
      .then(
        ({ app }) => app,
        (err) => {
          cachedAppPromise = null;
          throw err;
        }
      );
  }
  return cachedAppPromise;
}

function getRequestPathname(rawUrl) {
  try {
    return new URL(String(rawUrl || '/'), 'http://localhost').pathname.replace(/\/+$/, '') || '/';
  } catch {
    return String(rawUrl || '/').split('?')[0].replace(/\/+$/, '') || '/';
  }
}

export default async function handler(req, res) {
  const pathname = getRequestPathname(req?.url);
  if (pathname === '/api/health') {
    const origin = req?.headers?.origin;
    if (origin && isSameOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    if (req?.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With');
      res.statusCode = 204;
      res.end();
      return;
    }
    if (req?.method === 'GET' || req?.method === 'HEAD') {
      const diag = getSafeInitDiagnostics();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      if (req?.method === 'HEAD') {
        res.end();
        return;
      }
      res.end(
        JSON.stringify({
          ok: true,
          status: 'healthy',
          service: 'moin-battle-admin-api',
          authModulesLoaded: false,
          firebaseProjectId: (process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || 'moinbattle').trim(),
          ...diag
        })
      );
      return;
    }
  }

  try {
    const app = await getExpressApp();
    return app(req, res);
  } catch (err) {
    const errCode =
      err?.code === 'ERR_MODULE_NOT_FOUND'
        ? 'SERVER_BUNDLE_MISSING'
        : typeof err?.code === 'string' && err.code
          ? err.code
          : 'SERVER_INIT_FAILED';
    const errName = err instanceof Error ? err.name : 'Error';
    const safeDetail = sanitizeErrorMessage(err);

    console.error('[MOIN BATTLE] Vercel serverless initialization failed:', {
      errorCode: errCode,
      errorName: errName,
      detail: safeDetail,
      nodeVersion: process.version
    });

    const origin = req?.headers?.origin;
    if (origin && isSameOrigin(origin, req)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }

    if (req?.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With, X-Admin-2FA-Session, X-CSRF-Token'
      );
      res.statusCode = 204;
      res.end();
      return;
    }

    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(
      JSON.stringify({
        authorized: false,
        ok: false,
        errorCode: errCode,
        errorName: errName,
        message: `Admin verification server failed to initialize (${errCode}: ${safeDetail}).`,
        diagnostics: getSafeInitDiagnostics()
      })
    );
  }
}
