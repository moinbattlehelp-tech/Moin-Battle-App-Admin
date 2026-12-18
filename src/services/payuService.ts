import crypto from 'crypto';
import {
  ActivePaymentGateway,
  PaymentGatewayConnectionStatus,
  PaymentGatewayEnvironment,
  PayuSettings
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
  sanitizeIdSegment,
  timingSafeEqualHex,
  validateSafeGatewayRedirectUrl,
  writeDocGatewayServer
} from './gatewayCreditHelper';

export function getPayuEndpoints(environment: PaymentGatewayEnvironment) {
  if (environment === 'production') {
    return {
      checkoutUrl: 'https://secure.payu.in/_payment',
      verifyApiUrl: 'https://info.payu.in/merchant/postservice.php?form=2',
      allowedHosts: ['secure.payu.in', 'info.payu.in']
    };
  }
  return {
    checkoutUrl: 'https://test.payu.in/_payment',
    verifyApiUrl: 'https://test.payu.in/merchant/postservice.php?form=2',
    allowedHosts: ['test.payu.in']
  };
}

/**
 * Official PayU Forward Hash Formula (SHA-512):
 * sha512(key|txnid|amount|productinfo|firstname|email|udf1|udf2|udf3|udf4|udf5||||||SALT)
 */
export function generatePayuForwardHash(params: {
  key: string;
  txnid: string;
  amount: string;
  productinfo: string;
  firstname: string;
  email: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
  udf4?: string;
  udf5?: string;
  salt: string;
}): string {
  const sequence = [
    params.key,
    params.txnid,
    params.amount,
    params.productinfo,
    params.firstname,
    params.email,
    params.udf1 || '',
    params.udf2 || '',
    params.udf3 || '',
    params.udf4 || '',
    params.udf5 || '',
    '',
    '',
    '',
    '',
    '',
    params.salt
  ].join('|');

  return crypto.createHash('sha512').update(sequence, 'utf8').digest('hex').toLowerCase();
}

/**
 * Official PayU Reverse Hash Verification Formula (SHA-512):
 * sha512(SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key)
 * or with additionalCharges:
 * sha512(additionalCharges|SALT|status||||||udf5|udf4|udf3|udf2|udf1|email|firstname|productinfo|amount|txnid|key)
 */
export function verifyPayuReverseHash(params: {
  salt: string;
  status: string;
  udf1?: string;
  udf2?: string;
  udf3?: string;
  udf4?: string;
  udf5?: string;
  email: string;
  firstname: string;
  productinfo: string;
  amount: string;
  txnid: string;
  key: string;
  additionalCharges?: string;
  providedHash: string;
}): boolean {
  const baseParts = [
    params.salt,
    params.status,
    '',
    '',
    '',
    '',
    '',
    params.udf5 || '',
    params.udf4 || '',
    params.udf3 || '',
    params.udf2 || '',
    params.udf1 || '',
    params.email,
    params.firstname,
    params.productinfo,
    params.amount,
    params.txnid,
    params.key
  ];

  const sequence =
    params.additionalCharges && String(params.additionalCharges).trim()
      ? `${String(params.additionalCharges).trim()}|${baseParts.join('|')}`
      : baseParts.join('|');

  const expectedHex = crypto.createHash('sha512').update(sequence, 'utf8').digest('hex').toLowerCase();
  return timingSafeEqualHex(params.providedHash, expectedHex);
}

/**
 * Official PayU PostService Hash Formula (SHA-512):
 * sha512(key|command|var1|salt)
 */
export function generatePayuCommandHash(params: {
  key: string;
  command: string;
  var1: string;
  salt: string;
}): string {
  const raw = `${params.key}|${params.command}|${params.var1}|${params.salt}`;
  return crypto.createHash('sha512').update(raw, 'utf8').digest('hex').toLowerCase();
}

export async function resolvePayuCredentialsServer(
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<{
  environment: PaymentGatewayEnvironment;
  merchantKey: string;
  merchantId: string;
  salt: string;
}> {
  const [secretDoc, publicDoc] = await Promise.all([
    readDocGatewayServer('paymentSettingsSecrets', 'payu', callerIdToken, deps).catch(() => null),
    readDocGatewayServer('paymentSettings', 'payu', callerIdToken, deps).catch(() => null)
  ]);

  const rawEnv = String(
    secretDoc?.environment || publicDoc?.environment || process.env.PAYU_ENVIRONMENT || 'sandbox'
  ).toLowerCase();
  const environment: PaymentGatewayEnvironment = rawEnv === 'production' ? 'production' : 'sandbox';

  return {
    environment,
    merchantKey: String(secretDoc?.merchantKey || publicDoc?.merchantKey || process.env.PAYU_MERCHANT_KEY || '').trim(),
    merchantId: String(secretDoc?.merchantId || publicDoc?.merchantId || process.env.PAYU_MERCHANT_ID || '').trim(),
    salt: String(secretDoc?.salt || secretDoc?.secretKey || process.env.PAYU_SALT || '').trim()
  };
}

export async function getPayuAdminConfigServer(
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<PayuSettings> {
  const [publicDoc, creds, globalDoc, liveState] = await Promise.all([
    readDocGatewayServer('paymentSettings', 'payu', callerIdToken, deps).catch(() => null),
    resolvePayuCredentialsServer(callerIdToken, deps).catch(() => ({
      environment: 'sandbox' as PaymentGatewayEnvironment,
      merchantKey: '',
      merchantId: '',
      salt: ''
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
        (publicDoc?.enabled ? 'payu' : 'manual_upi')) as ActivePaymentGateway);

  const environment: PaymentGatewayEnvironment = creds.environment;
  const endpoints = getPayuEndpoints(environment);
  const payuEnabled = resolvedActiveGateway === 'payu';
  const minDeposit = Number(publicDoc?.minDeposit) >= 1 ? Math.trunc(Number(publicDoc?.minDeposit)) : 50;
  const maxDeposit = Number(publicDoc?.maxDeposit) >= minDeposit ? Math.trunc(Number(publicDoc?.maxDeposit)) : 50000;

  return {
    enabled: payuEnabled,
    payuEnabled,
    activePaymentGateway: resolvedActiveGateway,
    environment,
    merchantKey: creds.merchantKey,
    merchantId: creds.merchantId,
    hasSecretKey: Boolean(creds.salt),
    secretKeyMasked: creds.salt ? maskGatewaySecret(creds.salt) : '',
    redirectUrl: String(publicDoc?.redirectUrl || process.env.PAYU_REDIRECT_URL || ''),
    callbackUrl: String(publicDoc?.callbackUrl || ''),
    apiBaseUrl: endpoints.checkoutUrl,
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

export async function savePayuAdminConfigServer(
  input: {
    environment?: PaymentGatewayEnvironment;
    merchantKey?: string;
    merchantId?: string;
    secretKey?: string;
    salt?: string;
    redirectUrl?: string;
    minDeposit?: unknown;
    maxDeposit?: unknown;
    enabled?: boolean;
  },
  updatedBy: string,
  callerIdToken?: string,
  deps?: GatewayRuntimeDeps
): Promise<PayuSettings> {
  const [existingCreds, currentState] = await Promise.all([
    resolvePayuCredentialsServer(callerIdToken, deps).catch(() => ({
      environment: 'sandbox' as PaymentGatewayEnvironment,
      merchantKey: '',
      merchantId: '',
      salt: ''
    })),
    deps ? { activePaymentGateway: 'none' as ActivePaymentGateway } : getPaymentGatewayStateServer(callerIdToken)
  ]);

  const environment: PaymentGatewayEnvironment =
    input.environment === 'production' || input.environment === 'sandbox'
      ? input.environment
      : existingCreds.environment;
  const merchantKey = String(input.merchantKey ?? '').trim() || existingCreds.merchantKey;
  const merchantId = String(input.merchantId ?? existingCreds.merchantId ?? '').trim();
  const salt = String(input.salt ?? input.secretKey ?? '').trim() || existingCreds.salt;

  if (!merchantKey || merchantKey.length < 4) {
    throw createGatewayError('Valid PayU Merchant Key is required.', 'MISSING_CREDENTIALS', 400);
  }
  if (!salt || salt.length < 6) {
    throw createGatewayError('Valid PayU Salt (Secret Key) is required.', 'MISSING_CREDENTIALS', 400);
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
  const endpoints = getPayuEndpoints(environment);
  const nowIso = new Date().toISOString();

  let nextActive: ActivePaymentGateway = currentState.activePaymentGateway;
  if (input.enabled === true) {
    nextActive = 'payu';
  } else if (input.enabled === false && currentState.activePaymentGateway === 'payu') {
    nextActive = 'none';
  }
  const payuEnabled = nextActive === 'payu';

  await writeDocGatewayServer(
    'paymentSettingsSecrets',
    'payu',
    {
      provider: 'PAYU',
      environment,
      merchantKey,
      merchantId,
      salt,
      updatedAt: nowIso,
      updatedBy
    },
    callerIdToken,
    { merge: true },
    deps
  );

  await writeDocGatewayServer(
    'paymentSettings',
    'payu',
    {
      provider: 'PAYU',
      gatewayName: 'PayU',
      environment,
      merchantKey,
      merchantId,
      enabled: payuEnabled,
      payuEnabled,
      activePaymentGateway: nextActive,
      hasCredentials: Boolean(merchantKey && salt),
      minDeposit,
      maxDeposit,
      redirectUrl,
      apiBaseUrl: endpoints.checkoutUrl,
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
      enabled: payuEnabled,
      payuEnabled,
      activePaymentGateway: nextActive,
      environment,
      merchantKey,
      merchantId,
      hasSecretKey: Boolean(salt),
      secretKeyMasked: maskGatewaySecret(salt),
      redirectUrl,
      apiBaseUrl: endpoints.checkoutUrl,
      minDeposit,
      maxDeposit,
      connectionStatus: 'untested',
      updatedAt: nowIso,
      updatedBy
    };
  }

  return await getPayuAdminConfigServer(callerIdToken, deps);
}

async function callPayuVerifyApi(params: {
  environment: PaymentGatewayEnvironment;
  merchantKey: string;
  salt: string;
  txnid: string;
  deps?: GatewayRuntimeDeps;
}): Promise<{ ok: boolean; status: number; json: any; rawText: string }> {
  const endpoints = getPayuEndpoints(params.environment);
  const hash = generatePayuCommandHash({
    key: params.merchantKey,
    command: 'verify_payment',
    var1: params.txnid,
    salt: params.salt
  });

  const formBody = new URLSearchParams({
    key: params.merchantKey,
    command: 'verify_payment',
    var1: params.txnid,
    hash
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const resp = await (params.deps?.fetchFn || fetch)(endpoints.verifyApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json'
      },
      body: formBody.toString(),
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

export async function testPayuConnectionServer(
  input: {
    environment?: PaymentGatewayEnvironment;
    merchantKey?: string;
    salt?: string;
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
  const existing = await resolvePayuCredentialsServer(callerIdToken, deps);
  const environment: PaymentGatewayEnvironment =
    input.environment === 'production' || input.environment === 'sandbox'
      ? input.environment
      : existing.environment;
  const merchantKey = String(input.merchantKey ?? '').trim() || existing.merchantKey;
  const salt = String(input.salt ?? input.secretKey ?? '').trim() || existing.salt;
  const nowIso = new Date().toISOString();

  if (!merchantKey || !salt) {
    const msg = 'Missing PayU Merchant Key or Salt. Enter both credentials before testing.';
    await writeDocGatewayServer(
      'paymentSettings',
      'payu',
      { connectionStatus: 'error', connectionMessage: msg, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return { connected: false, connectionStatus: 'error', message: msg, lastTestedAt: nowIso };
  }

  try {
    const res = await callPayuVerifyApi({
      environment,
      merchantKey,
      salt,
      txnid: `MOIN_PAYU_PROBE_${Date.now()}`,
      deps
    });

    const msgText = String(res.json?.msg || res.rawText || '').toLowerCase();
    const isHashOrKeyError =
      msgText.includes('hash') ||
      msgText.includes('invalid key') ||
      msgText.includes('unauthorized') ||
      msgText.includes('salt') ||
      res.status === 401 ||
      res.status === 403;

    if (res.ok && res.json && !isHashOrKeyError) {
      const endpoints = getPayuEndpoints(environment);
      const message = `Connected to official PayU (${environment}: ${endpoints.checkoutUrl}) · SHA-512 hash & verify_payment API verified.`;
      await writeDocGatewayServer(
        'paymentSettings',
        'payu',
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

    const failMsg = String(res.json?.msg || `PayU API rejected credentials (HTTP ${res.status}).`);
    await writeDocGatewayServer(
      'paymentSettings',
      'payu',
      { connectionStatus: 'error', connectionMessage: failMsg, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return {
      connected: false,
      connectionStatus: 'error',
      message: failMsg,
      httpStatus: res.status,
      lastTestedAt: nowIso
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach PayU verification API.';
    await writeDocGatewayServer(
      'paymentSettings',
      'payu',
      { connectionStatus: 'error', connectionMessage: msg, lastTestedAt: nowIso, updatedAt: nowIso, updatedBy },
      callerIdToken,
      { merge: true },
      deps
    ).catch(() => {});
    return { connected: false, connectionStatus: 'error', message: msg, lastTestedAt: nowIso };
  }
}

export async function createPayuOrderServer(
  params: {
    userId: string;
    userEmail?: string;
    userName?: string;
    customerMobile?: string;
    amount: number;
    redirectUrl?: string;
    surl?: string;
    furl?: string;
    callerIdToken?: string;
  },
  deps?: GatewayRuntimeDeps
): Promise<{
  ok: boolean;
  statusCode: number;
  provider?: 'PAYU';
  orderId?: string;
  internalTxnId?: string;
  paymentUrl?: string;
  checkoutMethod?: 'POST_FORM';
  checkoutFields?: Record<string, string>;
  amount?: number;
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
    getPayuAdminConfigServer(params.callerIdToken, deps),
    resolvePayuCredentialsServer(params.callerIdToken, deps)
  ]);

  if (!config.enabled) {
    return {
      ok: false,
      statusCode: 403,
      message: 'PayU gateway is currently disabled in Admin Payment Gateway Settings.'
    };
  }
  if (!creds.merchantKey || !creds.salt) {
    return {
      ok: false,
      statusCode: 500,
      message: 'PayU Merchant Key or Salt is not configured on backend.'
    };
  }
  if (amount < config.minDeposit || amount > config.maxDeposit) {
    return {
      ok: false,
      statusCode: 400,
      message: `Deposit amount must be between ₹${config.minDeposit} and ₹${config.maxDeposit}.`
    };
  }

  const orderId = `PAYU_${Date.now()}_${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const internalTxnId = `txn_payu_${orderId}`;
  const amountFormatted = amount.toFixed(2);
  const firstname = String(params.userName || 'MoinPlayer').trim().replace(/[|]/g, '').slice(0, 60) || 'MoinPlayer';
  const email = String(params.userEmail || `${sanitizeIdSegment(userId)}@moinbattle.app`).trim().slice(0, 80);
  const phone = sanitizeCustomerMobile(params.customerMobile);
  const productinfo = 'Moin Battle Wallet Deposit';
  const udf1 = userId;
  const udf2 = internalTxnId;
  const defaultRedirect = config.redirectUrl || 'https://moinbattle.web.app/api/payments/payu/callback';
  const surl = (params.surl ? validateSafeGatewayRedirectUrl(params.surl) : '') || defaultRedirect;
  const furl = (params.furl ? validateSafeGatewayRedirectUrl(params.furl) : '') || defaultRedirect;

  const hash = generatePayuForwardHash({
    key: creds.merchantKey,
    txnid: orderId,
    amount: amountFormatted,
    productinfo,
    firstname,
    email,
    udf1,
    udf2,
    salt: creds.salt
  });

  const endpoints = getPayuEndpoints(creds.environment);
  const nowIso = new Date().toISOString();

  await writeDocGatewayServer(
    'paymentOrders',
    orderId,
    {
      id: orderId,
      orderId,
      payuTxnId: orderId,
      internalTxnId,
      transactionId: internalTxnId,
      userId,
      userEmail: email,
      userName: firstname,
      customerMobile: phone,
      provider: 'PAYU',
      gatewayName: 'PayU',
      paymentMethod: 'PAYU',
      environment: creds.environment,
      amount: Number(amount.toFixed(2)),
      currency: 'INR',
      paymentUrl: endpoints.checkoutUrl,
      status: 'created',
      orderStatus: 'PENDING',
      rawStatus: 'PENDING',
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

  // Never include SALT in checkoutFields!
  const checkoutFields: Record<string, string> = {
    key: creds.merchantKey,
    txnid: orderId,
    amount: amountFormatted,
    productinfo,
    firstname,
    email,
    phone,
    surl,
    furl,
    udf1,
    udf2,
    udf3: '',
    udf4: '',
    udf5: '',
    hash
  };

  return {
    ok: true,
    statusCode: 200,
    provider: 'PAYU',
    orderId,
    internalTxnId,
    paymentUrl: endpoints.checkoutUrl,
    checkoutMethod: 'POST_FORM',
    checkoutFields,
    amount: Number(amount.toFixed(2)),
    message: 'PayU payment order created successfully.'
  };
}

export async function verifyPayuPaymentServer(
  params: {
    orderId: string;
    verifiedBy: string;
    verificationSource?: 'payu_verify_api' | 'payu_callback' | 'payu_webhook';
    callbackPayload?: Record<string, any>;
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
      message: 'PayU orderId / txnid is required.'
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
      message: `PayU order "${orderId}" was not found.`
    };
  }

  const creds = await resolvePayuCredentialsServer(params.callerIdToken, deps);
  if (!creds.merchantKey || !creds.salt) {
    return {
      ok: false,
      statusCode: 500,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: 'PayU Merchant Key or Salt is not configured.'
    };
  }

  // If callback/webhook payload included a hash, enforce strict SHA-512 reverse hash verification first
  let callbackHashVerified = false;
  if (params.callbackPayload && Object.keys(params.callbackPayload).length > 0) {
    const p = params.callbackPayload;
    const providedHash = String(p.hash || '').trim();
    if (!providedHash) {
      return {
        ok: false,
        statusCode: 401,
        orderId,
        paymentStatus: 'FAILED',
        creditedToWallet: false,
        message: 'PayU callback hash signature is missing.'
      };
    }

    const cbKey = String(p.key || creds.merchantKey).trim();
    if (cbKey !== creds.merchantKey) {
      return {
        ok: false,
        statusCode: 401,
        orderId,
        paymentStatus: 'FAILED',
        creditedToWallet: false,
        message: 'PayU callback merchant key mismatch.'
      };
    }

    const hashValid = verifyPayuReverseHash({
      salt: creds.salt,
      status: String(p.status || ''),
      udf1: String(p.udf1 || ''),
      udf2: String(p.udf2 || ''),
      udf3: String(p.udf3 || ''),
      udf4: String(p.udf4 || ''),
      udf5: String(p.udf5 || ''),
      email: String(p.email || ''),
      firstname: String(p.firstname || ''),
      productinfo: String(p.productinfo || ''),
      amount: String(p.amount || ''),
      txnid: String(p.txnid || orderId),
      key: cbKey,
      additionalCharges: p.additionalCharges ? String(p.additionalCharges) : undefined,
      providedHash
    });

    if (!hashValid) {
      return {
        ok: false,
        statusCode: 401,
        orderId,
        paymentStatus: 'FAILED',
        creditedToWallet: false,
        message: 'Invalid PayU reverse SHA-512 signature. Verification rejected.'
      };
    }
    callbackHashVerified = true;
  }

  const orderEnv: PaymentGatewayEnvironment =
    orderDoc.environment === 'production' || orderDoc.environment === 'sandbox'
      ? orderDoc.environment
      : creds.environment;

  // Always verify authoritative payment state on PayU server verify_payment API
  const apiRes = await callPayuVerifyApi({
    environment: orderEnv,
    merchantKey: creds.merchantKey,
    salt: creds.salt,
    txnid: orderId,
    deps
  });

  if (!apiRes.json) {
    return {
      ok: false,
      statusCode: 502,
      orderId,
      paymentStatus: 'PENDING',
      creditedToWallet: false,
      message: `Unable to reach PayU verify_payment API (HTTP ${apiRes.status}).`
    };
  }

  const detailsMap = apiRes.json?.transaction_details || {};
  const txnDetail = detailsMap[orderId] || detailsMap[Object.keys(detailsMap)[0] || ''] || null;
  if (!txnDetail || Number(apiRes.json?.status) === 0) {
    return {
      ok: true,
      statusCode: 200,
      orderId,
      paymentStatus: 'PENDING',
      creditedToWallet: false,
      amount: Number(orderDoc.amount || 0),
      message: String(apiRes.json?.msg || 'PayU payment record not finalized yet.')
    };
  }

  const rawStatus = String(txnDetail.status || '').trim().toLowerCase();
  const mihpayid = String(txnDetail.mihpayid || params.callbackPayload?.mihpayid || '').trim();
  const paidAmount = Number(txnDetail.transaction_amount ?? txnDetail.amt ?? 0);
  const returnedTxnId = String(txnDetail.txnid || orderId).trim();
  const expectedAmount = Number(orderDoc.amount || 0);
  const nowIso = new Date().toISOString();

  if (returnedTxnId !== orderId) {
    return {
      ok: false,
      statusCode: 409,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: `PayU txnid mismatch: expected "${orderId}", got "${returnedTxnId}".`
    };
  }

  if (rawStatus === 'usercancelled' || rawStatus === 'cancelled' || rawStatus === 'dropped') {
    await writeDocGatewayServer(
      'paymentOrders',
      orderId,
      {
        status: 'failed',
        orderStatus: 'CANCELLED',
        rawStatus: rawStatus.toUpperCase(),
        verificationStatus: 'FAILED',
        failureReason: 'User cancelled payment on PayU checkout.',
        ...(mihpayid ? { payuMihpayId: mihpayid, providerReferenceId: mihpayid } : {}),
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
      paymentStatus: 'CANCELLED',
      creditedToWallet: false,
      providerReferenceId: mihpayid || undefined,
      amount: expectedAmount,
      message: 'PayU payment was cancelled by user. Wallet was not credited.'
    };
  }

  if (['failure', 'failed', 'bounced', 'auto_refund'].includes(rawStatus)) {
    await writeDocGatewayServer(
      'paymentOrders',
      orderId,
      {
        status: 'failed',
        orderStatus: 'FAILED',
        rawStatus: rawStatus.toUpperCase(),
        verificationStatus: 'FAILED',
        failureReason: String(txnDetail.error_Message || `PayU payment status: ${rawStatus}`),
        ...(mihpayid ? { payuMihpayId: mihpayid, providerReferenceId: mihpayid } : {}),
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
      providerReferenceId: mihpayid || undefined,
      amount: expectedAmount,
      message: `PayU confirmed payment failure (${rawStatus.toUpperCase()}). Wallet was not credited.`
    };
  }

  if (rawStatus !== 'success' && rawStatus !== 'captured') {
    await writeDocGatewayServer(
      'paymentOrders',
      orderId,
      {
        rawStatus: rawStatus.toUpperCase() || 'PENDING',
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
      providerReferenceId: mihpayid || undefined,
      amount: expectedAmount,
      message: `PayU reports payment status "${rawStatus || 'pending'}". Wallet cannot be credited yet.`
    };
  }

  // Exact amount validation before atomic credit
  if (!Number.isFinite(paidAmount) || Math.abs(paidAmount - expectedAmount) > 0.01) {
    return {
      ok: false,
      statusCode: 409,
      orderId,
      paymentStatus: 'FAILED',
      creditedToWallet: false,
      message: `PayU amount mismatch: expected ₹${expectedAmount.toFixed(2)}, verified ₹${paidAmount.toFixed(2)}.`
    };
  }

  return await creditGatewayOrderAtomically({
    provider: 'PAYU',
    gatewayName: 'PayU',
    orderId,
    orderDoc,
    providerReferenceId: mihpayid || orderId,
    verifiedBy: params.verifiedBy,
    verificationSource: params.verificationSource || 'payu_verify_api',
    rawStatus: rawStatus.toUpperCase(),
    signatureVerified: callbackHashVerified || Boolean(orderDoc.signatureVerified),
    webhookProcessed:
      params.verificationSource === 'payu_webhook' || params.verificationSource === 'payu_callback'
        ? true
        : undefined,
    webhookEvent: params.verificationSource,
    extraOrderFields: {
      payuTxnId: orderId,
      payuMihpayId: mihpayid || orderId
    },
    callerIdToken: params.callerIdToken,
    deps
  });
}

export async function handlePayuCallbackOrWebhookServer(
  params: {
    body: Record<string, any>;
    source?: 'payu_callback' | 'payu_webhook';
  },
  deps?: GatewayRuntimeDeps
) {
  const orderId = String(params.body?.txnid || params.body?.merchantTransactionId || '').trim();
  if (!orderId) {
    return {
      ok: false,
      statusCode: 400,
      orderId: '',
      paymentStatus: 'FAILED' as const,
      creditedToWallet: false,
      message: 'Missing PayU txnid in callback/webhook payload.'
    };
  }

  return await verifyPayuPaymentServer(
    {
      orderId,
      verifiedBy: params.source || 'payu_webhook',
      verificationSource: params.source || 'payu_webhook',
      callbackPayload: params.body
    },
    deps
  );
}
