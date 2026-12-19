import { createExpressApp } from './_server.mjs';

let cachedAppPromise = null;

async function getExpressApp() {
  if (!cachedAppPromise) {
    cachedAppPromise = createExpressApp({ mountFrontend: false }).then(
      ({ app }) => app,
      (err) => {
        cachedAppPromise = null;
        throw err;
      }
    );
  }
  return cachedAppPromise;
}

export default async function handler(req, res) {
  try {
    const app = await getExpressApp();
    return app(req, res);
  } catch (err) {
    console.error('[MOIN BATTLE] Vercel serverless initialization failed:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        authorized: false,
        ok: false,
        errorCode: 'SERVER_INIT_FAILED',
        message: 'Unable to initialize the Admin verification server.'
      })
    );
  }
}
