import crypto from 'crypto';
import {
  ActivePaymentGateway,
  CashfreeSettings,
  PaymentGatewayConnectionStatus,
  PaymentGatewayEnvironment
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
  timingSafeEqualBase64,
  validateSafeGatewayRedirectUrl,
  writeDocGatewayServer
} from './gatewayCreditHelper';

export const CASHFREE_API_VERSION = '2023-08-01';

export function getCashfreeEndpoints(environment: PaymentGatewayEnvironment) {
  if (environment === 'production') {
    return {
      apiBaseUrl: 'https://api.cashfree.com/pg',
      checkoutBaseUrl: 'https://payments.cashfree.com/order/#',
      allowedHost: 'api.cashfree.com'
    };
  }
  return {
    apiBaseUrl: 'https://sandbox.cashfree.com/pg',
    checkoutBaseUrl: 'https://payments-test.cashfree.com/order/#',
    allowedHost: 'sandbox.cashfree.com'
  };
}

/**
 * Official Cashfree PG v3 Webhook Signature Verification:
 * Base64(HMAC-SHA256(x-webhook-timestamp + rawBody, clientSecret))
 */
export function verifyCashfreeWebhookSignature(params: {
  timestamp: string;
  rawBody: Buffer | string;
  signatureHeader: string;
  secretKey: string;
}): boolean {
  if (!params.timestamp || !params.rawBody || !params.signatureHeader || !params.secretKey) {
    return false;
  }
  const bodyStr = typeof params.rawBody === 'string' ? params.rawBody : params.rawBody.toString('utf8');
  const signedPayload = `${params.timestamp}${bodyStr}`;
  const expectedBase64 = crypto
    .createHmac('sha256', params.secretKey)
    .update(signedPayload, 'utf8')
    .digest('base64');

  return timingSafeEqualBase64(params.signatureHeader, expectedBase64);
}

export async function resolveCashfreeCredentialsServer(
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<{
  environment: PaymentGatewayEnvironment;
  appId: string;
  secretKey: string;
  webhookSecret: string;
}> {
  const [secretDoc, publicDoc] = await Promise.all([
    readDocGatewayServer('paymentSettingsSecrets', 'cashfree', callerIdToken, deps).catch(() => null),
    readDocGatewayServer('paymentSettings', 'cashfree', callerIdToken, deps).catch(() => null)
  ]);

  const rawEnv = String(
    secretDoc?.environment || publicDoc?.environment || process.env.CASHFREE_ENVIRONMENT || 'sandbox'
  ).toLowerCase();
  const environment: PaymentGatewayEnvironment = rawEnv === 'production' ? 'production' : 'sandbox';

  return {
    environment,
    appId: String(secretDoc?.appId || publicDoc?.appId || process.env.CASHFREE_APP_ID || '').trim(),
    secretKey: String(secretDoc?.secretKey || process.env.CASHFREE_SECRET_KEY || '').trim(),
    webhookSecret: String(secretDoc?.webhookSecret || process.env.CASHFREE_WEBHOOK_SECRET || '').trim()
  };
}

export async function getCashfreeAdminConfigServer(
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<CashfreeSettings> {
  const [publicDoc, creds, globalDoc, liveState] = await Promise.all([
    readDocGatewayServer('paymentSettings', 'cashfree', callerIdToken, deps).catch(() => null),
    resolveCashfreeCredentialsServer(callerIdToken, deps).catch(() => ({
      environment: 'sandbox' as PaymentGatewayEnvironment,
      appId: '',
      secretKey: '',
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
        (publicDoc?.enabled ? 'cashfree' : 'manual_upi')) as ActivePaymentGateway);

  const endpoints = getCashfreeEndpoints(creds.environment);
  const cashfreeEnabled = resolvedActiveGateway === 'cashfree';
  const minDeposit = Number(publicDoc?.minDeposit) >= 1 ? Math.trunc(Number(publicDoc?.minDeposit)) : 50;
  const maxDeposit = Number(publicDoc?.maxDeposit) >= minDeposit ? Math.trunc(Number(publicDoc?.maxDeposit)) : 50000;

  return {
    enabled: cashfreeEnabled,
    cashfreeEnabled,
    activePaymentGateway: resolvedActiveGateway,
    environment: creds.environment,
    appId: creds.appId,
    hasSecretKey: Boolean(creds.secretKey),
    secretKeyMasked: creds.secretKey ? maskGatewaySecret(creds.secretKey) : '',
    hasWebhookSecret: Boolean(creds.webhookSecret),
    webhookSecretMasked: creds.webhookSecret ? maskGatewaySecret(creds.webhookSecret) : '',
    apiVersion: CASHFREE_API_VERSION,
    redirectUrl: String(publicDoc?.redirectUrl || process.env.CASHFREE_REDIRECT_URL || ''),
    apiBaseUrl: endpoints.apiBaseUrl,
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

export async function saveCashfreeAdminConfigServer(
  input: {
    environment?: PaymentGatewayEnvironment;
    appId?: string;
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
): Promise<CashfreeSettings> {
  const [existingCreds, currentState] = await Promise.all([
    resolveCashfreeCredentialsServer(callerIdToken, deps).catch(() => ({
      environment: 'sandbox' as PaymentGatewayEnvironment,
      appId: '',
      secretKey: '',
      webhookSecret: ''
    })),
    deps ? { activePaymentGateway: 'none' as ActivePaymentGateway } : getPaymentGatewayStateServer(callerIdToken)
  ]);

  const environment: PaymentGatewayEnvironment =
    input.environment === 'production' || input.environment === 'sandbox'
      ? input.environment
      : existingCreds.environment;
  const appId = String(input.appId ?? '').trim() || existingCreds.appId;
  const secretKey = String(input.secretKey ?? '').trim() || existingCreds.secretKey;
  const webhookSecret = String(input.webhookSecret ?? '').trim() || existingCreds.webhookSecret;

  if (!appId || appId.length < 6) {
    throw createGatewayError('Valid Cashfree App ID (Client ID) is required.', 'MISSING_CREDENTIALS', 400);
  }
  if (!secretKey || secretKey.length < 8) {
    throw createGatewayError('Valid Cashfree Secret Key is required.', 'MISSING_CREDENTIALS', 400);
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
  const endpoints = getCashfreeEndpoints(environment);
  const nowIso = new Date().toISOString();

  let nextActive: ActivePaymentGateway = currentState.activePaymentGateway;
  if (input.enabled === true) {
    nextActive = 'cashfree';
  } else if (input.enabled === false && currentState.activePaymentGateway === 'cashfree') {
    nextActive = 'none';
  }
  const cashfreeEnabled = nextActive === 'cashfree';

  await writeDocGatewayServer(
    'paymentSettingsSecrets',
    'cashfree',
    {
      provider: 'CASHFREE',
      environment,
      appId,
      secretKey,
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
    'cashfree',
    {
      provider: 'CASHFREE',
      gatewayName: 'Cashfree',
      environment,
      appId,
      apiVersion: CASHFREE_API_VERSION,
      enabled: cashfreeEnabled,
      cashfreeEnabled,
      activePaymentGateway: nextActive,
      hasCredentials: Boolean(appId && secretKey),
      hasWebhookSecret: Boolean(webhookSecret),
      minDeposit,
      maxDeposit,
      redirectUrl,
      apiBaseUrl: endpoints.apiBaseUrl,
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
      enabled: cashfreeEnabled,
      cashfreeEnabled,
      activePaymentGateway: nextActive,
      environment,
      appId,
      hasSecretKey: Boolean(secretKey),
      secretKeyMasked: maskGatewaySecret(secretKey),
      hasWebhookSecret: Boolean(webhookSecret),
      webhookSecretMasked: webhookSecret ? maskGatewaySecret(webhookSecret) : '',
      apiVersion: CASHFREE_API_VERSION,
      redirectUrl,
      apiBaseUrl: endpoints.apiBaseUrl,
      minDeposit,
      maxDeposit,
      connectionStatus: 'untested',
      updatedAt: nowIso,
      updatedBy
    };
  }

  return await getCashfreeAdminConfigServer(callerIdToken, deps);
}

async function callCashfreeApi(
  endpointPath: string,
  creds: { environment: PaymentGatewayEnvironment; appId: string; secretKey: string },
  options?: { method?: 'GET' | 'POST'; body?: Record<string, unknown> },
  deps?: GatewayRuntimeDeps
): Promise<{ ok: boolean; status: number; json: any; rawText: string }> {
  const endpoints = getCashfreeEndpoints(creds.environment);
  const safePath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  const targetUrl = new URL(`${endpoints.apiBaseUrl}${safePath}`);
  if (targetUrl.hostname !== endpoints.allowedHost) {
    throw createGatewayError('Blocked invalid Cashfree API URL.', 'INVALID_API_URL', 400);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await (deps?.fetchFn || fetch)(targetUrl.toString(), {
      method: options?.method || 'GET',
      headers: {
        'x-client-id': creds.appId,
        'x-client-secret': creds.secretKey,
        'x-api-version': CASHFREE_API_VERSION,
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

export async function testCashfreeConnectionServer(
  input: {
    environment?: PaymentGatewayEnvironment;
    appId?: string;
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
  const existing = await resolveCashfreeCredentialsServer(callerIdToken, deps);
  const environment: PaymentGatewayEnvironment =
    input.environment === 'production' || input.environment === 'sandbox'
      ? input.environment
      : existing.environment;
  const appId = String(input.appId ?? '').trim() || existing.appId;
  const secretKey = String(input.secretKey ?? '').trim() || existing.secretKey;
  const nowIso = new Date().toISOString();

  if (!appId || !secretKey) {
    const msg = 'Missing Cashfree App ID or Secret Key. Enter both credentials before testing.';
    await writeDocGatewayServer(
      'paymentSettings',
      'cashfree',
      { connectionStatus: 'error', connectionMessage: msg, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return { connected: false, connectionStatus: 'error', message: msg, lastTestedAt: nowIso };
  }

  try {
    // Querying a probe order validates authentication without creating a billable session:
    // Valid credentials return 404 (order_not_found) or 200; invalid credentials return 401/403.
    const res = await callCashfreeApi(
      '/orders/MOIN_CF_PROBE_0',
      { environment, appId, secretKey },
      { method: 'GET' },
      deps
    );
    const isAuthenticated = res.ok || (res.status === 404 && res.json !== null);

    if (isAuthenticated) {
      const endpoints = getCashfreeEndpoints(environment);
      const message = `Connected to official Cashfree PG (${environment}: ${endpoints.apiBaseUrl}) · API v${CASHFREE_API_VERSION} verified.`;
      await writeDocGatewayServer(
        'paymentSettings',
        'cashfree',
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

    const errMsg =
      res.json?.message || `Cashfree API authentication failed (HTTP ${res.status}).`;
    await writeDocGatewayServer(
      'paymentSettings',
      'cashfree',
      { connectionStatus: 'error', connectionMessage: errMsg, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return {
      connected: false,
      connectionStatus: 'error',
      message: errMsg,
      httpStatus: res.status,
      lastTestedAt: nowIso
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach Cashfree PG API.';
    await writeDocGatewayServer(
      'paymentSettings',
      'cashfree',
      { connectionStatus: 'error', connectionMessage: msg, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return { connected: false, connectionStatus: 'error', message: msg, lastTestedAt: nowIso };
  }
}

export async function createCashfreeOrderServer(
  params: {
    userId: string;
    userEmail?: string;
    userName?: string;
    customerMobile?: string;
    amount: number;
    redirectUrl?: string;
    notifyUrl?: string;
    callerIdToken?: string;
  },
  deps?: GatewayRuntimeDeps
): Promise<{
  ok: boolean;
  statusCode: number;
  provider?: 'CASHFREE';
  orderId?: string;
  cfOrderId?: string;
  paymentSessionId?: string;
  paymentUrl?: string;
  amount?: number;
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
    getCashfreeAdminConfigServer(params.callerIdToken, deps),
    resolveCashfreeCredentialsServer(params.callerIdToken, deps)
  ]);

  if (!config.enabled) {
    return {
      ok: false,
      statusCode: 403,
      message: 'Cashfree gateway is currently disabled in Admin Payment Gateway Settings.'
    };
  }
  if (!creds.appId || !creds.secretKey) {
    return {
      ok: false,
      statusCode: 500,
      message: 'Cashfree App ID or Secret Key is not configured on backend.'
    };
  }
  if (amount < config.minDeposit || amount > config.maxDeposit) {
    return {
      ok: false,
      statusCode: 400,
      message: `Deposit amount must be between ₹${config.minDeposit} and ₹${config.maxDeposit}.`
    };
  }

  const orderId = `CF_${Date.now()}_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const internalTxnId = `txn_cashfree_${orderId}`;
  const mobile = sanitizeCustomerMobile(params.customerMobile);
  const returnUrl =
    (params.redirectUrl ? validateSafeGatewayRedirectUrl(params.redirectUrl) : config.redirectUrl) ||
    `https://moinbattle.web.app/deposit-status?order_id={order_id}`;

  const orderBody: Record<string, unknown> = {
    order_id: orderId,
    order_amount: Number(amount.toFixed(2)),
    order_currency: 'INR',
    customer_details: {
      customer_id: userId,
      customer_phone: mobile,
      ...(params.userEmail ? { customer_email: String(params.userEmail).trim() } : {}),
      ...(params.userName ? { customer_name: String(params.userName).trim() } : {})
    },
    order_meta: {
      return_url: returnUrl,
      ...(params.notifyUrl ? { notify_url: validateSafeGatewayRedirectUrl(params.notifyUrl) } : {})
    }
  };

  const apiRes = await callCashfreeApi('/orders', creds, { method: 'POST', body: orderBody }, deps);
  const paymentSessionId = String(apiRes.json?.payment_session_id || '').trim();
  const cfOrderId = String(apiRes.json?.cf_order_id || '').trim();

  if (!apiRes.ok || !paymentSessionId) {
    const errMsg =
      apiRes.json?.message || `Cashfree session creation failed (HTTP ${apiRes.status}).`;
    return { ok: false, statusCode: 502, message: errMsg };
  }

  const endpoints = getCashfreeEndpoints(creds.environment);
  const paymentUrl = `${endpoints.checkoutBaseUrl}${encodeURIComponent(paymentSessionId)}`;
  const nowIso = new Date().toISOString();

  await writeDocGatewayServer(
    'paymentOrders',
    orderId,
    {
      id: orderId,
      orderId,
      cfOrderId,
      paymentSessionId,
      internalTxnId,
      transactionId: internalTxnId,
      userId,
      userEmail: String(params.userEmail || '').trim(),
      userName: String(params.userName || '').trim(),
      customerMobile: mobile,
      provider: 'CASHFREE',
      gatewayName: 'Cashfree',
      paymentMethod: 'CASHFREE',
      environment: creds.environment,
      amount: Number(amount.toFixed(2)),
      currency: 'INR',
      paymentUrl,
      status: 'created',
      orderStatus: 'PENDING',
      rawStatus: String(apiRes.json?.order_status || 'ACTIVE').toUpperCase(),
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

  return {
    ok: true,
    statusCode: 200,
    provider: 'CASHFREE',
    orderId,
    cfOrderId,
    paymentSessionId,
    paymentUrl,
    amount: Number(amount.toFixed(2)),
    currency: 'INR',
    internalTxnId,
    message: 'Cashfree payment session created successfully.'
  };
}

export async function verifyCashfreePaymentServer(
  params: {
    orderId: string;
    verifiedBy: string;
    verificationSource?: 'cashfree_api_verify' | 'cashfree_webhook';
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
      message: 'Cashfree orderId is required.'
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
      message: `Cashfree order "${orderId}" was not found.`
    };
  }

  const creds = await resolveCashfreeCredentialsServer(params.callerIdToken, deps);
  if (!creds.appId || !creds.secretKey) {
    return {
      ok: false,
      statusCode: 500,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: 'Cashfree credentials are not configured.'
    };
  }

  const orderCreds = {
    ...creds,
    environment:
      orderDoc.environment === 'production' || orderDoc.environment === 'sandbox'
        ? (orderDoc.environment as PaymentGatewayEnvironment)
        : creds.environment
  };

  const [orderRes, paymentsRes] = await Promise.all([
    callCashfreeApi(`/orders/${encodeURIComponent(orderId)}`, orderCreds, { method: 'GET' }, deps),
    callCashfreeApi(`/orders/${encodeURIComponent(orderId)}/payments`, orderCreds, { method: 'GET' }, deps).catch(
      () => null
    )
  ]);

  if (!orderRes.ok || !orderRes.json) {
    return {
      ok: false,
      statusCode: 502,
      orderId,
      paymentStatus: 'PENDING',
      creditedToWallet: false,
      message: `Unable to verify Cashfree order status (HTTP ${orderRes.status}).`
    };
  }

  const cfOrder = orderRes.json;
  const cfPayments: any[] = Array.isArray(paymentsRes?.json) ? paymentsRes.json : [];
  const successPayment = cfPayments.find((p) => String(p.payment_status || '').toUpperCase() === 'SUCCESS');
  const failedPayment = cfPayments.find((p) =>
    ['FAILED', 'USER_DROPPED', 'CANCELLED'].includes(String(p.payment_status || '').toUpperCase())
  );

  const returnedOrderId = String(cfOrder.order_id || orderId).trim();
  const orderStatusRaw = String(cfOrder.order_status || 'ACTIVE').toUpperCase();
  const expectedAmount = Number(orderDoc.amount || 0);
  const cfAmount = Number(cfOrder.order_amount ?? successPayment?.payment_amount ?? 0);
  const cfPaymentRef = String(
    successPayment?.cf_payment_id || failedPayment?.cf_payment_id || cfOrder.cf_order_id || orderId
  ).trim();
  const nowIso = new Date().toISOString();

  if (returnedOrderId !== orderId) {
    return {
      ok: false,
      statusCode: 409,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: `Cashfree order_id mismatch: expected "${orderId}", got "${returnedOrderId}".`
    };
  }

  if (orderStatusRaw === 'PAID' || successPayment) {
    if (!Number.isFinite(cfAmount) || Math.abs(cfAmount - expectedAmount) > 0.01) {
      return {
        ok: false,
        statusCode: 409,
        orderId,
        paymentStatus: 'FAILED',
        creditedToWallet: false,
        message: `Cashfree amount mismatch: expected ₹${expectedAmount.toFixed(2)}, got ₹${cfAmount.toFixed(2)}.`
      };
    }

    return await creditGatewayOrderAtomically({
      provider: 'CASHFREE',
      gatewayName: 'Cashfree',
      orderId,
      orderDoc,
      providerReferenceId: cfPaymentRef,
      verifiedBy: params.verifiedBy,
      verificationSource: params.verificationSource || 'cashfree_api_verify',
      rawStatus: 'PAID',
      signatureVerified: Boolean(params.signatureVerified),
      webhookProcessed: params.verificationSource === 'cashfree_webhook' ? true : undefined,
      webhookEvent: params.webhookEvent,
      extraOrderFields: {
        cfOrderId: String(cfOrder.cf_order_id || orderDoc.cfOrderId || ''),
        cfPaymentId: cfPaymentRef
      },
      callerIdToken: params.callerIdToken,
      deps
    });
  }

  if (
    ['EXPIRED', 'TERMINATED', 'TERMINATION_REQUESTED', 'CANCELLED', 'USER_DROPPED', 'FAILED'].includes(
      orderStatusRaw
    ) ||
    failedPayment
  ) {
    const failedRaw = String(failedPayment?.payment_status || orderStatusRaw).toUpperCase();
    const isCancelled = ['CANCELLED', 'USER_DROPPED'].includes(failedRaw);
    await writeDocGatewayServer(
      'paymentOrders',
      orderId,
      {
        status: 'failed',
        orderStatus: isCancelled ? 'CANCELLED' : 'FAILED',
        rawStatus: failedRaw,
        verificationStatus: 'FAILED',
        failureReason: String(failedPayment?.payment_message || `Cashfree status: ${failedRaw}`),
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
      paymentStatus: isCancelled ? 'CANCELLED' : 'FAILED',
      creditedToWallet: false,
      providerReferenceId: cfPaymentRef || undefined,
      amount: expectedAmount,
      message: `Cashfree confirmed payment ${failedRaw}. Wallet was not credited.`
    };
  }

  return {
    ok: true,
    statusCode: 200,
    orderId,
    paymentStatus: 'PENDING',
    creditedToWallet: false,
    providerReferenceId: cfPaymentRef || undefined,
    amount: expectedAmount,
    message: `Cashfree order status is "${orderStatusRaw}" (payment still pending).`
  };
}

export async function handleCashfreeWebhookServer(
  params: {
    timestamp: string;
    rawBody: Buffer | string;
    signatureHeader: string;
    body: Record<string, any>;
    callerIdToken?: string;
  },
  deps?: GatewayRuntimeDeps
) {
  const creds = await resolveCashfreeCredentialsServer(params.callerIdToken, deps);
  const verifySecret = creds.webhookSecret || creds.secretKey;
  if (!verifySecret) {
    return {
      ok: false,
      statusCode: 500,
      orderId: '',
      paymentStatus: 'FAILED' as const,
      creditedToWallet: false,
      message: 'Cashfree secretKey is not configured for webhook signature verification.'
    };
  }

  // Cashfree signs webhooks with secretKey by default; try webhookSecret if different, then secretKey
  const validPrimary = verifyCashfreeWebhookSignature({
    timestamp: params.timestamp,
    rawBody: params.rawBody,
    signatureHeader: params.signatureHeader,
    secretKey: creds.secretKey || verifySecret
  });
  const validAlt =
    !validPrimary && creds.webhookSecret && creds.webhookSecret !== creds.secretKey
      ? verifyCashfreeWebhookSignature({
          timestamp: params.timestamp,
          rawBody: params.rawBody,
          signatureHeader: params.signatureHeader,
          secretKey: creds.webhookSecret
        })
      : false;

  if (!validPrimary && !validAlt) {
    return {
      ok: false,
      statusCode: 401,
      orderId: '',
      paymentStatus: 'FAILED' as const,
      creditedToWallet: false,
      message: 'Invalid Cashfree webhook HMAC-SHA256 signature.'
    };
  }

  const orderId = String(
    params.body?.data?.order?.order_id ||
      params.body?.order_id ||
      params.body?.orderId ||
      ''
  ).trim();
  const eventType = String(params.body?.type || 'cashfree_webhook').trim();

  if (!orderId) {
    return {
      ok: false,
      statusCode: 400,
      orderId: '',
      paymentStatus: 'FAILED' as const,
      creditedToWallet: false,
      message: 'Cashfree webhook payload missing data.order.order_id.'
    };
  }

  return await verifyCashfreePaymentServer(
    {
      orderId,
      verifiedBy: 'cashfree_webhook',
      verificationSource: 'cashfree_webhook',
      signatureVerified: true,
      webhookEvent: eventType,
      callerIdToken: params.callerIdToken
    },
    deps
  );
}
