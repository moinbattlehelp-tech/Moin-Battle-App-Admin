import crypto from 'crypto';
import {
  ActivePaymentGateway,
  PaymentGatewayConnectionStatus,
  PaymentGatewayEnvironment,
  RazorpaySettings
} from '../types';
import {
  getPaymentGatewayStateServer,
  parseStrictPositiveDepositLimit,
  setActivePaymentGatewayServer
} from './manualUpiService';
import {
  createGatewayError,
  creditGatewayOrderAtomically,
  GatewayRuntimeDeps,
  maskGatewaySecret,
  readDocGatewayServer,
  sanitizeCustomerMobile,
  timingSafeEqualHex,
  validateSafeGatewayRedirectUrl,
  writeDocGatewayServer
} from './gatewayCreditHelper';

export const RAZORPAY_API_BASE_URL = 'https://api.razorpay.com/v1';

/**
 * Official Razorpay Payment Signature Verification:
 * HMAC-SHA256(razorpay_order_id + "|" + razorpay_payment_id, key_secret)
 */
export function verifyRazorpayPaymentSignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
  keySecret: string;
}): boolean {
  if (!params.razorpayOrderId || !params.razorpayPaymentId || !params.razorpaySignature || !params.keySecret) {
    return false;
  }
  const payload = `${params.razorpayOrderId}|${params.razorpayPaymentId}`;
  const expected = crypto.createHmac('sha256', params.keySecret).update(payload, 'utf8').digest('hex').toLowerCase();
  return timingSafeEqualHex(params.razorpaySignature, expected);
}

/**
 * Official Razorpay Webhook Signature Verification:
 * HMAC-SHA256(rawBody, webhook_secret)
 */
export function verifyRazorpayWebhookSignature(params: {
  rawBody: Buffer | string;
  signatureHeader: string;
  webhookSecret: string;
}): boolean {
  if (!params.rawBody || !params.signatureHeader || !params.webhookSecret) return false;
  const expected = crypto
    .createHmac('sha256', params.webhookSecret)
    .update(typeof params.rawBody === 'string' ? Buffer.from(params.rawBody, 'utf8') : params.rawBody)
    .digest('hex')
    .toLowerCase();
  return timingSafeEqualHex(params.signatureHeader, expected);
}

export async function resolveRazorpayCredentialsServer(
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<{
  environment: PaymentGatewayEnvironment;
  keyId: string;
  keySecret: string;
  webhookSecret: string;
}> {
  const [secretDoc, publicDoc] = await Promise.all([
    readDocGatewayServer('paymentSettingsSecrets', 'razorpay', callerIdToken, deps).catch(() => null),
    readDocGatewayServer('paymentSettings', 'razorpay', callerIdToken, deps).catch(() => null)
  ]);

  const keyId = String(secretDoc?.keyId || publicDoc?.keyId || process.env.RAZORPAY_KEY_ID || '').trim();
  const rawEnv = String(
    secretDoc?.environment ||
      publicDoc?.environment ||
      (keyId.startsWith('rzp_live_') ? 'production' : 'sandbox')
  ).toLowerCase();
  const environment: PaymentGatewayEnvironment = rawEnv === 'production' ? 'production' : 'sandbox';

  return {
    environment,
    keyId,
    keySecret: String(secretDoc?.keySecret || secretDoc?.secretKey || process.env.RAZORPAY_KEY_SECRET || '').trim(),
    webhookSecret: String(
      secretDoc?.webhookSecret || process.env.RAZORPAY_WEBHOOK_SECRET || ''
    ).trim()
  };
}

export async function getRazorpayAdminConfigServer(
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<RazorpaySettings> {
  const [publicDoc, creds, globalDoc, liveState] = await Promise.all([
    readDocGatewayServer('paymentSettings', 'razorpay', callerIdToken, deps).catch(() => null),
    resolveRazorpayCredentialsServer(callerIdToken, deps).catch(() => ({
      environment: 'sandbox' as PaymentGatewayEnvironment,
      keyId: '',
      keySecret: '',
      webhookSecret: ''
    })),
    deps ? readDocGatewayServer('appSettings', 'global', callerIdToken, deps).catch(() => null) : Promise.resolve(null),
    deps
      ? Promise.resolve(null)
      : getPaymentGatewayStateServer(callerIdToken).catch(() => ({
          activePaymentGateway: 'manual_upi' as ActivePaymentGateway,
          manualUpiEnabled: true
        }))
  ]);

  const resolvedActiveGateway: ActivePaymentGateway = liveState
    ? liveState.activePaymentGateway
    : ((globalDoc?.activePaymentGateway ||
        publicDoc?.activePaymentGateway ||
        (publicDoc?.enabled ? 'razorpay' : 'manual_upi')) as ActivePaymentGateway);

  const razorpayEnabled = resolvedActiveGateway === 'razorpay';
  const minDeposit = Number(publicDoc?.minDeposit) >= 1 ? Math.trunc(Number(publicDoc?.minDeposit)) : 50;
  const maxDeposit = Number(publicDoc?.maxDeposit) >= minDeposit ? Math.trunc(Number(publicDoc?.maxDeposit)) : 50000;

  return {
    enabled: razorpayEnabled,
    razorpayEnabled,
    activePaymentGateway: resolvedActiveGateway,
    environment: creds.environment,
    keyId: creds.keyId,
    hasSecretKey: Boolean(creds.keySecret),
    secretKeyMasked: creds.keySecret ? maskGatewaySecret(creds.keySecret) : '',
    hasWebhookSecret: Boolean(creds.webhookSecret),
    webhookSecretMasked: creds.webhookSecret ? maskGatewaySecret(creds.webhookSecret) : '',
    redirectUrl: String(publicDoc?.redirectUrl || process.env.RAZORPAY_REDIRECT_URL || ''),
    apiBaseUrl: RAZORPAY_API_BASE_URL,
    minDeposit,
    maxDeposit,
    connectionStatus:
      publicDoc?.connectionStatus === 'connected' || publicDoc?.connectionStatus === 'error'
        ? publicDoc.connectionStatus
        : 'untested',
    connectionMessage: publicDoc?.connectionMessage ? String(publicDoc.connectionMessage) : undefined,
    lastTestedAt: publicDoc?.lastTestedAt ? String(publicDoc.lastTestedAt) : undefined,
    updatedAt: publicDoc?.updatedAt ? String(publicDoc.updatedAt) : undefined,
    updatedBy: publicDoc?.updatedBy ? String(publicDoc.updatedBy) : undefined
  };
}

export async function saveRazorpayAdminConfigServer(
  input: {
    environment?: PaymentGatewayEnvironment;
    keyId?: string;
    keySecret?: string;
    secretKey?: string;
    webhookSecret?: string;
    redirectUrl?: string;
    minDeposit?: unknown;
    maxDeposit?: unknown;
    enabled?: boolean;
  },
  updatedBy: string,
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<RazorpaySettings> {
  const [existingCreds, currentState] = await Promise.all([
    resolveRazorpayCredentialsServer(callerIdToken, deps).catch(() => ({
      environment: 'sandbox' as PaymentGatewayEnvironment,
      keyId: '',
      keySecret: '',
      webhookSecret: ''
    })),
    deps ? { activePaymentGateway: 'none' as ActivePaymentGateway } : getPaymentGatewayStateServer(callerIdToken)
  ]);

  const keyId = String(input.keyId ?? '').trim() || existingCreds.keyId;
  const keySecret = String(input.keySecret ?? input.secretKey ?? '').trim() || existingCreds.keySecret;
  const webhookSecret = String(input.webhookSecret ?? '').trim() || existingCreds.webhookSecret;
  const environment: PaymentGatewayEnvironment =
    input.environment === 'production' || input.environment === 'sandbox'
      ? input.environment
      : keyId.startsWith('rzp_live_')
      ? 'production'
      : 'sandbox';

  if (!keyId || keyId.length < 8) {
    throw createGatewayError('Valid Razorpay Key ID is required (e.g. rzp_test_... or rzp_live_...).', 'MISSING_CREDENTIALS', 400);
  }
  if (!keySecret || keySecret.length < 8) {
    throw createGatewayError('Valid Razorpay Key Secret is required.', 'MISSING_CREDENTIALS', 400);
  }

  const minDeposit = parseStrictPositiveDepositLimit(input.minDeposit ?? 50, 'Minimum Deposit');
  const maxDeposit = parseStrictPositiveDepositLimit(input.maxDeposit ?? 50000, 'Maximum Deposit');
  if (minDeposit > maxDeposit) {
    throw createGatewayError(
      `Minimum Deposit (₹${minDeposit}) cannot exceed Maximum Deposit (₹${maxDeposit}).`,
      'INVALID_DEPOSIT_LIMITS',
      400
    );
  }

  const redirectUrl = validateSafeGatewayRedirectUrl(input.redirectUrl);
  const nowIso = new Date().toISOString();

  let nextActive: ActivePaymentGateway = currentState.activePaymentGateway;
  if (input.enabled === true) {
    nextActive = 'razorpay';
  } else if (input.enabled === false && currentState.activePaymentGateway === 'razorpay') {
    nextActive = 'none';
  }
  const razorpayEnabled = nextActive === 'razorpay';

  await writeDocGatewayServer(
    'paymentSettingsSecrets',
    'razorpay',
    {
      provider: 'RAZORPAY',
      environment,
      keyId,
      keySecret,
      webhookSecret,
      updatedAt: nowIso,
      updatedBy
    },
    callerIdToken,
    { merge: true },
    deps
  );

  await writeDocGatewayServer(
    'paymentSettings',
    'razorpay',
    {
      provider: 'RAZORPAY',
      gatewayName: 'Razorpay',
      environment,
      keyId,
      enabled: razorpayEnabled,
      razorpayEnabled,
      activePaymentGateway: nextActive,
      hasCredentials: Boolean(keyId && keySecret),
      hasWebhookSecret: Boolean(webhookSecret),
      minDeposit,
      maxDeposit,
      redirectUrl,
      apiBaseUrl: RAZORPAY_API_BASE_URL,
      updatedAt: nowIso,
      updatedBy
    },
    callerIdToken,
    { merge: true },
    deps
  );

  if (!deps && nextActive !== currentState.activePaymentGateway) {
    await setActivePaymentGatewayServer(nextActive, updatedBy, callerIdToken);
  }

  if (deps) {
    return {
      enabled: razorpayEnabled,
      razorpayEnabled,
      activePaymentGateway: nextActive,
      environment,
      keyId,
      hasSecretKey: Boolean(keySecret),
      secretKeyMasked: maskGatewaySecret(keySecret),
      hasWebhookSecret: Boolean(webhookSecret),
      webhookSecretMasked: webhookSecret ? maskGatewaySecret(webhookSecret) : '',
      redirectUrl,
      apiBaseUrl: RAZORPAY_API_BASE_URL,
      minDeposit,
      maxDeposit,
      connectionStatus: 'untested',
      updatedAt: nowIso,
      updatedBy
    };
  }

  return await getRazorpayAdminConfigServer(callerIdToken, deps);
}

async function callRazorpayApi(
  endpointPath: string,
  creds: { keyId: string; keySecret: string },
  options?: { method?: 'GET' | 'POST'; body?: Record<string, unknown> },
  deps?: GatewayRuntimeDeps
): Promise<{ ok: boolean; status: number; json: any; rawText: string }> {
  const safePath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const targetUrl = new URL(`${RAZORPAY_API_BASE_URL}${safePath}`);
  if (targetUrl.origin !== 'https://api.razorpay.com') {
    throw createGatewayError('Blocked invalid Razorpay API URL.', 'INVALID_API_URL', 400);
  }

  const basicAuth = Buffer.from(`${creds.keyId}:${creds.keySecret}`, 'utf8').toString('base64');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await (deps?.fetchFn || fetch)(targetUrl.toString(), {
      method: options?.method || 'GET',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        Accept: 'application/json',
        ...(options?.body ? { 'Content-Type': 'application/json' } : {})
      },
      body: options?.body ? JSON.stringify(options.body) : undefined,
      signal: controller.signal
    });
    const rawText = await resp.text().catch(() => '');
    let json: any = null;
    try {
      json = rawText ? JSON.parse(rawText) : null;
    } catch {
      json = null;
    }
    return { ok: resp.ok, status: resp.status, json, rawText };
  } finally {
    clearTimeout(timer);
  }
}

export async function testRazorpayConnectionServer(
  input: {
    keyId?: string;
    keySecret?: string;
    secretKey?: string;
  },
  updatedBy: string,
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<{
  connected: boolean;
  connectionStatus: PaymentGatewayConnectionStatus;
  message: string;
  httpStatus?: number;
  lastTestedAt: string;
}> {
  const existing = await resolveRazorpayCredentialsServer(callerIdToken, deps);
  const keyId = String(input.keyId ?? '').trim() || existing.keyId;
  const keySecret = String(input.keySecret ?? input.secretKey ?? '').trim() || existing.keySecret;
  const nowIso = new Date().toISOString();

  if (!keyId || !keySecret) {
    const msg = 'Missing Razorpay Key ID or Key Secret. Enter both credentials before testing.';
    await writeDocGatewayServer(
      'paymentSettings',
      'razorpay',
      { connectionStatus: 'error', connectionMessage: msg, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return { connected: false, connectionStatus: 'error', message: msg, lastTestedAt: nowIso };
  }

  try {
    const res = await callRazorpayApi('/orders?count=1', { keyId, keySecret }, { method: 'GET' }, deps);
    if (res.ok && res.json) {
      const modeLabel = keyId.startsWith('rzp_live_') ? 'live' : 'test/sandbox';
      const message = `Connected to official Razorpay API (${RAZORPAY_API_BASE_URL}) · Mode: ${modeLabel} · HTTP ${res.status} verified.`;
      await writeDocGatewayServer(
        'paymentSettings',
        'razorpay',
        { connectionStatus: 'connected', connectionMessage: message, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
        callerIdToken,
        { merge: true },
        deps
      ).catch(() => {});
      return {
        connected: true,
        connectionStatus: 'connected',
        message,
        httpStatus: res.status,
        lastTestedAt: nowIso
      };
    }

    const errDesc =
      res.json?.error?.description || `Razorpay API authentication failed (HTTP ${res.status}).`;
    await writeDocGatewayServer(
      'paymentSettings',
      'razorpay',
      { connectionStatus: 'error', connectionMessage: errDesc, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return {
      connected: false,
      connectionStatus: 'error',
      message: errDesc,
      httpStatus: res.status,
      lastTestedAt: nowIso
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach Razorpay API.';
    await writeDocGatewayServer(
      'paymentSettings',
      'razorpay',
      { connectionStatus: 'error', connectionMessage: msg, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return { connected: false, connectionStatus: 'error', message: msg, lastTestedAt: nowIso };
  }
}

export async function createRazorpayOrderServer(
  params: {
    userId: string;
    userEmail?: string;
    userName?: string;
    customerMobile?: string;
    amount: number;
    redirectUrl?: string;
    callerIdToken?: string;
  },
  deps?: GatewayRuntimeDeps
): Promise<{
  ok: boolean;
  statusCode: number;
  provider?: 'RAZORPAY';
  orderId?: string;
  razorpayOrderId?: string;
  keyId?: string;
  amount?: number;
  amountPaise?: number;
  currency?: 'INR';
  internalTxnId?: string;
  message: string;
}> {
  const userId = String(params.userId || '').trim();
  const amount = Number(params.amount);
  if (!userId) {
    return { ok: false, statusCode: 400, message: 'Authenticated userId is required.' };
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    return { ok: false, statusCode: 400, message: 'Deposit amount must be a positive number.' };
  }

  const [config, creds] = await Promise.all([
    getRazorpayAdminConfigServer(params.callerIdToken, deps),
    resolveRazorpayCredentialsServer(params.callerIdToken, deps)
  ]);

  if (!config.enabled) {
    return {
      ok: false,
      statusCode: 403,
      message: 'Razorpay gateway is currently disabled in Admin Payment Gateway Settings.'
    };
  }
  if (!creds.keyId || !creds.keySecret) {
    return {
      ok: false,
      statusCode: 500,
      message: 'Razorpay Key ID or Key Secret is not configured on backend.'
    };
  }
  if (amount < config.minDeposit || amount > config.maxDeposit) {
    return {
      ok: false,
      statusCode: 400,
      message: `Deposit amount must be between ₹${config.minDeposit} and ₹${config.maxDeposit}.`
    };
  }

  const orderId = `RZP_${Date.now()}_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const internalTxnId = `txn_razorpay_${orderId}`;
  const amountPaise = Math.round(amount * 100);
  const mobile = sanitizeCustomerMobile(params.customerMobile);

  const apiRes = await callRazorpayApi(
    '/orders',
    { keyId: creds.keyId, keySecret: creds.keySecret },
    {
      method: 'POST',
      body: {
        amount: amountPaise,
        currency: 'INR',
        receipt: orderId,
        notes: {
          orderId,
          userId,
          internalTxnId
        }
      }
    },
    deps
  );

  const razorpayOrderId = String(apiRes.json?.id || '').trim();
  if (!apiRes.ok || !razorpayOrderId) {
    const errMsg =
      apiRes.json?.error?.description || `Razorpay order creation failed (HTTP ${apiRes.status}).`;
    return { ok: false, statusCode: 502, message: errMsg };
  }

  const nowIso = new Date().toISOString();
  await writeDocGatewayServer(
    'paymentOrders',
    orderId,
    {
      id: orderId,
      orderId,
      razorpayOrderId,
      internalTxnId,
      transactionId: internalTxnId,
      userId,
      userEmail: String(params.userEmail || '').trim(),
      userName: String(params.userName || '').trim(),
      customerMobile: mobile,
      provider: 'RAZORPAY',
      gatewayName: 'Razorpay',
      paymentMethod: 'RAZORPAY',
      environment: creds.environment,
      amount: Number((amountPaise / 100).toFixed(2)),
      amountPaise,
      currency: 'INR',
      status: 'created',
      orderStatus: 'PENDING',
      rawStatus: String(apiRes.json?.status || 'created').toUpperCase(),
      creditedToWallet: false,
      verificationStatus: 'UNVERIFIED',
      signatureVerified: false,
      webhookProcessed: false,
      createdAt: nowIso,
      updatedAt: nowIso
    },
    params.callerIdToken,
    { merge: true },
    deps
  );

  // Return ONLY public keyId and order metadata — never keySecret!
  return {
    ok: true,
    statusCode: 200,
    provider: 'RAZORPAY',
    orderId,
    razorpayOrderId,
    keyId: creds.keyId,
    amount: Number((amountPaise / 100).toFixed(2)),
    amountPaise,
    currency: 'INR',
    internalTxnId,
    message: 'Razorpay payment order created successfully.'
  };
}

export async function verifyRazorpayPaymentServer(
  params: {
    orderId: string;
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    razorpaySignature?: string;
    verifiedBy: string;
    verificationSource?: 'razorpay_api_verify' | 'razorpay_webhook';
    signatureVerified?: boolean;
    webhookEvent?: string;
    callerIdToken?: string;
  },
  deps?: GatewayRuntimeDeps
): Promise<{
  ok: boolean;
  statusCode: number;
  orderId: string;
  paymentStatus: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
  creditedToWallet: boolean;
  alreadyCredited?: boolean;
  providerReferenceId?: string;
  amount?: number;
  newBalance?: number;
  message: string;
}> {
  const orderId = String(params.orderId || '').trim();
  if (!orderId) {
    return {
      ok: false,
      statusCode: 400,
      orderId: '',
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: 'orderId is required.'
    };
  }

  const orderDoc = await readDocGatewayServer('paymentOrders', orderId, params.callerIdToken, deps);
  if (!orderDoc) {
    return {
      ok: false,
      statusCode: 404,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: `Razorpay order "${orderId}" was not found.`
    };
  }

  const creds = await resolveRazorpayCredentialsServer(params.callerIdToken, deps);
  if (!creds.keyId || !creds.keySecret) {
    return {
      ok: false,
      statusCode: 500,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: 'Razorpay credentials are not configured.'
    };
  }

  const expectedRpOrderId = String(orderDoc.razorpayOrderId || params.razorpayOrderId || '').trim();
  if (!expectedRpOrderId) {
    return {
      ok: false,
      statusCode: 400,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: 'Missing Razorpay Order ID on stored order record.'
    };
  }

  let signatureVerified = Boolean(params.signatureVerified);

  // If client supplied razorpay_signature / razorpay_payment_id, enforce strict HMAC-SHA256 verification
  if (params.razorpaySignature || (params.razorpayPaymentId && params.verificationSource !== 'razorpay_webhook')) {
    if (!params.razorpaySignature || !params.razorpayPaymentId) {
      return {
        ok: false,
        statusCode: 401,
        orderId,
        paymentStatus: 'FAILED',
        creditedToWallet: false,
        message: 'Incomplete Razorpay signature payload.'
      };
    }
    const rpOrderFromClient = String(params.razorpayOrderId || expectedRpOrderId).trim();
    if (rpOrderFromClient !== expectedRpOrderId) {
      return {
        ok: false,
        statusCode: 401,
        orderId,
        paymentStatus: 'FAILED',
        creditedToWallet: false,
        message: 'Razorpay order ID mismatch against stored order.'
      };
    }

    const validSig = verifyRazorpayPaymentSignature({
      razorpayOrderId: expectedRpOrderId,
      razorpayPaymentId: params.razorpayPaymentId,
      razorpaySignature: params.razorpaySignature,
      keySecret: creds.keySecret
    });
    if (!validSig) {
      return {
        ok: false,
        statusCode: 401,
        orderId,
        paymentStatus: 'FAILED',
        creditedToWallet: false,
        message: 'Invalid Razorpay HMAC-SHA256 signature. Payment rejected.'
      };
    }
    signatureVerified = true;
  }

  // Always verify authoritative payment record via Razorpay server API
  let paymentEntity: any = null;
  if (params.razorpayPaymentId) {
    const payRes = await callRazorpayApi(
      `/payments/${encodeURIComponent(params.razorpayPaymentId)}`,
      { keyId: creds.keyId, keySecret: creds.keySecret },
      { method: 'GET' },
      deps
    );
    if (!payRes.ok || !payRes.json) {
      return {
        ok: false,
        statusCode: 502,
        orderId,
        paymentStatus: 'PENDING',
        creditedToWallet: false,
        message: `Unable to verify payment with Razorpay API (HTTP ${payRes.status}).`
      };
    }
    paymentEntity = payRes.json;
  } else {
    const listRes = await callRazorpayApi(
      `/orders/${encodeURIComponent(expectedRpOrderId)}/payments`,
      { keyId: creds.keyId, keySecret: creds.keySecret },
      { method: 'GET' },
      deps
    );
    if (!listRes.ok || !listRes.json) {
      return {
        ok: false,
        statusCode: 502,
        orderId,
        paymentStatus: 'PENDING',
        creditedToWallet: false,
        message: `Unable to fetch Razorpay order payments (HTTP ${listRes.status}).`
      };
    }
    const items: any[] = Array.isArray(listRes.json?.items) ? listRes.json.items : [];
    paymentEntity =
      items.find((p) => String(p.status).toLowerCase() === 'captured') ||
      items.find((p) => String(p.status).toLowerCase() === 'failed') ||
      items[0] ||
      null;
  }

  const nowIso = new Date().toISOString();
  const expectedAmount = Number(orderDoc.amount || 0);
  const expectedPaise = Math.round(expectedAmount * 100);

  if (!paymentEntity) {
    return {
      ok: true,
      statusCode: 200,
      orderId,
      paymentStatus: 'PENDING',
      creditedToWallet: false,
      amount: expectedAmount,
      message: 'No payment attempt captured yet on Razorpay.'
    };
  }

  const rpStatus = String(paymentEntity.status || '').toLowerCase();
  const rpPaymentId = String(paymentEntity.id || params.razorpayPaymentId || '').trim();
  const rpOrderIdFromApi = String(paymentEntity.order_id || expectedRpOrderId).trim();

  if (rpOrderIdFromApi !== expectedRpOrderId) {
    return {
      ok: false,
      statusCode: 409,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: `Razorpay payment belongs to order "${rpOrderIdFromApi}", expected "${expectedRpOrderId}".`
    };
  }

  if (rpStatus === 'failed') {
    await writeDocGatewayServer(
      'paymentOrders',
      orderId,
      {
        status: 'failed',
        orderStatus: 'FAILED',
        rawStatus: 'FAILED',
        verificationStatus: 'FAILED',
        failureReason: String(paymentEntity.error_description || 'Razorpay payment failed.'),
        ...(rpPaymentId ? { razorpayPaymentId: rpPaymentId, providerReferenceId: rpPaymentId } : {}),
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true },
      deps
    );
    return {
      ok: true,
      statusCode: 200,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      providerReferenceId: rpPaymentId || undefined,
      amount: expectedAmount,
      message: 'Razorpay confirmed payment failed. Wallet was not credited.'
    };
  }

  if (rpStatus !== 'captured') {
    await writeDocGatewayServer(
      'paymentOrders',
      orderId,
      {
        rawStatus: rpStatus.toUpperCase() || 'PENDING',
        orderStatus: 'PENDING',
        verificationStatus: 'UNVERIFIED',
        updatedAt: nowIso
      },
      params.callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return {
      ok: true,
      statusCode: 200,
      orderId,
      paymentStatus: 'PENDING',
      creditedToWallet: false,
      providerReferenceId: rpPaymentId || undefined,
      amount: expectedAmount,
      message: `Razorpay payment status is "${rpStatus || 'created'}" (not captured yet).`
    };
  }

  const paidPaise = Number(paymentEntity.amount || 0);
  if (!Number.isFinite(paidPaise) || paidPaise !== expectedPaise) {
    return {
      ok: false,
      statusCode: 409,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: `Razorpay amount mismatch: expected ${expectedPaise} paise, got ${paidPaise} paise.`
    };
  }

  return await creditGatewayOrderAtomically({
    provider: 'RAZORPAY',
    gatewayName: 'Razorpay',
    orderId,
    orderDoc,
    providerReferenceId: rpPaymentId || expectedRpOrderId,
    verifiedBy: params.verifiedBy,
    verificationSource: params.verificationSource || 'razorpay_api_verify',
    rawStatus: 'CAPTURED',
    signatureVerified,
    webhookProcessed: params.verificationSource === 'razorpay_webhook' ? true : undefined,
    webhookEvent: params.webhookEvent,
    extraOrderFields: {
      razorpayOrderId: expectedRpOrderId,
      razorpayPaymentId: rpPaymentId
    },
    callerIdToken: params.callerIdToken,
    deps
  });
}

export async function handleRazorpayWebhookServer(
  params: {
    rawBody: Buffer | string;
    signatureHeader: string;
    body: Record<string, any>;
    callerIdToken?: string;
  },
  deps?: GatewayRuntimeDeps
) {
  const creds = await resolveRazorpayCredentialsServer(params.callerIdToken, deps);
  const webhookSecret = creds.webhookSecret || creds.keySecret;
  if (!webhookSecret) {
    return {
      ok: false,
      statusCode: 500,
      orderId: '',
      paymentStatus: 'FAILED' as const,
      creditedToWallet: false,
      message: 'Razorpay Webhook Secret is not configured.'
    };
  }

  const sigValid = verifyRazorpayWebhookSignature({
    rawBody: params.rawBody,
    signatureHeader: params.signatureHeader,
    webhookSecret
  });

  if (!sigValid) {
    return {
      ok: false,
      statusCode: 401,
      orderId: '',
      paymentStatus: 'FAILED' as const,
      creditedToWallet: false,
      message: 'Invalid Razorpay X-Razorpay-Signature webhook header.'
    };
  }

  const eventName = String(params.body?.event || '').trim();
  const paymentEntity = params.body?.payload?.payment?.entity || {};
  const orderEntity = params.body?.payload?.order?.entity || {};
  const orderId = String(
    paymentEntity?.notes?.orderId ||
      orderEntity?.receipt ||
      orderEntity?.notes?.orderId ||
      params.body?.orderId ||
      ''
  ).trim();
  const razorpayOrderId = String(paymentEntity?.order_id || orderEntity?.id || '').trim();
  const razorpayPaymentId = String(paymentEntity?.id || '').trim();

  if (!orderId) {
    return {
      ok: false,
      statusCode: 400,
      orderId: '',
      paymentStatus: 'FAILED' as const,
      creditedToWallet: false,
      message: 'Webhook payload missing internal orderId receipt reference.'
    };
  }

  return await verifyRazorpayPaymentServer(
    {
      orderId,
      razorpayOrderId: razorpayOrderId || undefined,
      razorpayPaymentId: razorpayPaymentId || undefined,
      verifiedBy: 'razorpay_webhook',
      verificationSource: 'razorpay_webhook',
      signatureVerified: true,
      webhookEvent: eventName || 'razorpay_webhook',
      callerIdToken: params.callerIdToken
    },
    deps
  );
}
