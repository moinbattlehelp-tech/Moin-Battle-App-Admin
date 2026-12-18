import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { GatewayRuntimeDeps } from '../src/services/gatewayCreditHelper';
import { creditGatewayOrderAtomically } from '../src/services/gatewayCreditHelper';
import {
  generatePayuForwardHash,
  savePayuAdminConfigServer,
  getPayuAdminConfigServer,
  testPayuConnectionServer,
  createPayuOrderServer,
  verifyPayuPaymentServer,
  handlePayuCallbackOrWebhookServer
} from '../src/services/payuService';
import {
  saveRazorpayAdminConfigServer,
  getRazorpayAdminConfigServer,
  testRazorpayConnectionServer,
  createRazorpayOrderServer,
  verifyRazorpayPaymentServer,
  handleRazorpayWebhookServer
} from '../src/services/razorpayService';
import {
  CASHFREE_API_VERSION,
  saveCashfreeAdminConfigServer,
  getCashfreeAdminConfigServer,
  testCashfreeConnectionServer,
  createCashfreeOrderServer,
  verifyCashfreePaymentServer,
  handleCashfreeWebhookServer
} from '../src/services/cashfreeService';

type DocMap = Map<string, Record<string, any>>;

interface MockHarness {
  store: DocMap;
  deps: GatewayRuntimeDeps;
  setFetchMock: (fn: typeof fetch) => void;
  getWalletBalance: (userId: string) => number;
}

function createInMemoryHarness(initialDocs?: Record<string, Record<string, any>>): MockHarness {
  const store: DocMap = new Map();
  if (initialDocs) {
    for (const [k, v] of Object.entries(initialDocs)) {
      store.set(k, structuredClone(v));
    }
  }

  let activeFetch: typeof fetch = async () => {
    throw new Error('Unexpected unmocked fetch call in unit test.');
  };

  const readDoc = async (col: string, id: string): Promise<Record<string, any> | null> => {
    const found = store.get(`${col}/${id}`);
    return found ? structuredClone(found) : null;
  };

  const writeDoc = async (
    col: string,
    id: string,
    data: Record<string, unknown>,
    _callerIdToken?: string,
    options?: { merge?: boolean; mustNotExist?: boolean }
  ): Promise<void> => {
    const key = `${col}/${id}`;
    const existing = store.get(key);
    if (options?.mustNotExist && existing) {
      const err = new Error(`Document ${key} already exists.`);
      (err as any).httpStatus = 409;
      (err as any).code = 6;
      throw err;
    }
    if (options?.merge !== false && existing) {
      store.set(key, { ...structuredClone(existing), ...structuredClone(data) });
    } else {
      store.set(key, structuredClone(data));
    }
  };

  return {
    store,
    deps: {
      fetchFn: ((input: RequestInfo | URL, init?: RequestInit) => activeFetch(input, init)) as typeof fetch,
      readDoc,
      writeDoc
    },
    setFetchMock: (fn) => {
      activeFetch = fn;
    },
    getWalletBalance: (userId: string) => Number(store.get(`wallets/${userId}`)?.mainBalance ?? 0)
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function computePayuReverseHash(params: {
  salt: string;
  status: string;
  udf5?: string;
  udf4?: string;
  udf3?: string;
  udf2?: string;
  udf1?: string;
  email: string;
  firstname: string;
  productinfo: string;
  amount: string;
  txnid: string;
  key: string;
  additionalCharges?: string;
}): string {
  const core = [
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
  const raw = params.additionalCharges ? `${params.additionalCharges}|${core.join('|')}` : core.join('|');
  return crypto.createHash('sha512').update(raw).digest('hex');
}

function switchActiveGatewayInStore(
  store: DocMap,
  target: 'manual_upi' | 'lumoupi' | 'payu' | 'razorpay' | 'cashfree' | 'none'
) {
  const gates = ['manualUpi', 'lumoupi', 'payu', 'razorpay', 'cashfree'] as const;
  const targetDocId = target === 'manual_upi' ? 'manualUpi' : target;
  const nowIso = new Date().toISOString();

  store.set('appSettings/global', {
    ...(store.get('appSettings/global') || {}),
    activePaymentGateway: target,
    manualUpiEnabled: target === 'manual_upi',
    lumoupiEnabled: target === 'lumoupi',
    payuEnabled: target === 'payu',
    razorpayEnabled: target === 'razorpay',
    cashfreeEnabled: target === 'cashfree',
    updatedAt: nowIso
  });

  for (const docId of gates) {
    const existing = store.get(`paymentSettings/${docId}`) || {};
    const enabled = docId === targetDocId;
    store.set(`paymentSettings/${docId}`, {
      ...existing,
      enabled,
      activePaymentGateway: target,
      updatedAt: nowIso
    });
  }
}

async function runCase(id: number, name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`[PASS] #${id} ${name}`);
  } catch (err) {
    const msg = err instanceof Error ? err.stack || err.message : String(err);
    console.error(`[FAIL] #${id} ${name}: ${msg}`);
    throw err;
  }
}

async function main() {
  const USER_ID = 'player_test_001';
  const ADMIN = 'superadmin@moinbattle.com';
  const BASE_DOCS: Record<string, Record<string, any>> = {
    [`wallets/${USER_ID}`]: {
      userId: USER_ID,
      mainBalance: 100,
      bonusBalance: 25,
      winningBalance: 50,
      totalDeposits: 100,
      totalWithdrawals: 0
    },
    [`users/${USER_ID}`]: {
      uid: USER_ID,
      fullName: 'Arjun Gamer',
      email: 'arjun@moinbattle.test',
      mainBalance: 100,
      walletBalance: 175
    },
    'appSettings/global': {
      activePaymentGateway: 'manual_upi',
      manualUpiEnabled: true
    }
  };

  // TEST 1: Configuration saving & secret separation for PayU, Razorpay, Cashfree
  await runCase(1, 'Configuration saving stores secrets backend-only and masks public metadata', async () => {
    const h = createInMemoryHarness(BASE_DOCS);

    const payuSaved = await savePayuAdminConfigServer(
      {
        environment: 'sandbox',
        merchantKey: 'gtKFFx',
        merchantId: 'PAYU_M_101',
        salt: 'eCwWELxi8s123456',
        redirectUrl: 'https://moinbattle.web.app/deposit-status',
        minDeposit: 50,
        maxDeposit: 25000
      },
      ADMIN,
      undefined,
      h.deps
    );
    assert.equal(payuSaved.hasSecretKey, true);
    assert.equal((payuSaved as any).salt, undefined);
    assert.ok(payuSaved.secretKeyMasked?.includes('••••'));
    const publicPayu = h.store.get('paymentSettings/payu');
    const secretPayu = h.store.get('paymentSettingsSecrets/payu');
    assert.ok(publicPayu);
    assert.equal('salt' in publicPayu!, false);
    assert.equal('secretKey' in publicPayu!, false);
    assert.equal(secretPayu?.salt, 'eCwWELxi8s123456');

    const rpSaved = await saveRazorpayAdminConfigServer(
      {
        environment: 'sandbox',
        keyId: 'rzp_test_1DP5mmOlF5G5ag',
        keySecret: 'sEcReT_RZP_987654321',
        webhookSecret: 'whsec_rzp_123456',
        redirectUrl: 'https://moinbattle.web.app/deposit-status',
        minDeposit: 50,
        maxDeposit: 50000
      },
      ADMIN,
      undefined,
      h.deps
    );
    assert.equal(rpSaved.hasSecretKey, true);
    assert.equal(rpSaved.hasWebhookSecret, true);
    const publicRp = h.store.get('paymentSettings/razorpay');
    const secretRp = h.store.get('paymentSettingsSecrets/razorpay');
    assert.equal('keySecret' in publicRp!, false);
    assert.equal('webhookSecret' in publicRp!, false);
    assert.equal(secretRp?.keySecret, 'sEcReT_RZP_987654321');
    assert.equal(secretRp?.webhookSecret, 'whsec_rzp_123456');

    const cfSaved = await saveCashfreeAdminConfigServer(
      {
        environment: 'sandbox',
        appId: 'TEST100000001CF',
        secretKey: 'cfsk_ma_test_secret_999',
        webhookSecret: 'cf_wh_secret_777',
        redirectUrl: 'https://moinbattle.web.app/deposit-status?order_id={order_id}',
        minDeposit: 100,
        maxDeposit: 20000
      },
      ADMIN,
      undefined,
      h.deps
    );
    assert.equal(cfSaved.apiVersion, CASHFREE_API_VERSION);
    assert.equal(cfSaved.hasSecretKey, true);
    const publicCf = h.store.get('paymentSettings/cashfree');
    const secretCf = h.store.get('paymentSettingsSecrets/cashfree');
    assert.equal('secretKey' in publicCf!, false);
    assert.equal('webhookSecret' in publicCf!, false);
    assert.equal(secretCf?.secretKey, 'cfsk_ma_test_secret_999');

    const reReadCf = await getCashfreeAdminConfigServer(undefined, h.deps);
    assert.equal(reReadCf.appId, 'TEST100000001CF');
    assert.equal((reReadCf as any).secretKey, undefined);
  });

  // TEST 2: API Connection tests (PayU, Razorpay, Cashfree) — both pass and failure states
  await runCase(2, 'API connection tests verify official auth headers & persist error/connected states', async () => {
    const h = createInMemoryHarness(BASE_DOCS);
    await savePayuAdminConfigServer(
      { environment: 'sandbox', merchantKey: 'gtKFFx', salt: 'eCwWELxi', minDeposit: 50, maxDeposit: 50000 },
      ADMIN,
      undefined,
      h.deps
    );
    await saveRazorpayAdminConfigServer(
      { environment: 'sandbox', keyId: 'rzp_test_ABC123', keySecret: 'rzp_secret_XYZ', minDeposit: 50, maxDeposit: 50000 },
      ADMIN,
      undefined,
      h.deps
    );
    await saveCashfreeAdminConfigServer(
      { environment: 'sandbox', appId: 'CF_TEST_APP', secretKey: 'cf_secret_key', minDeposit: 50, maxDeposit: 50000 },
      ADMIN,
      undefined,
      h.deps
    );

    // 2a. PayU valid response
    h.setFetchMock(async (url) => {
      assert.ok(String(url).includes('test.payu.in/merchant/postservice.php'));
      return jsonResponse({ status: 0, msg: 'No record found for txnid MOIN_TEST' }, 200);
    });
    const payuOk = await testPayuConnectionServer({}, ADMIN, undefined, h.deps);
    assert.equal(payuOk.connected, true);
    assert.equal(payuOk.connectionStatus, 'connected');

    // 2b. PayU invalid hash failure -> marks error
    h.setFetchMock(async () => jsonResponse({ status: 0, msg: 'Invalid hash calculated' }, 200));
    const payuBad = await testPayuConnectionServer({}, ADMIN, undefined, h.deps);
    assert.equal(payuBad.connected, false);
    assert.equal(payuBad.connectionStatus, 'error');
    const payuCfgAfterErr = await getPayuAdminConfigServer(undefined, h.deps);
    assert.equal(payuCfgAfterErr.connectionStatus, 'error');

    // 2c. Razorpay Basic auth GET /orders?count=1
    h.setFetchMock(async (url, init) => {
      assert.ok(String(url).includes('api.razorpay.com/v1/orders?count=1'));
      const headers = init?.headers as Record<string, string>;
      const expectedAuth = `Basic ${Buffer.from('rzp_test_ABC123:rzp_secret_XYZ').toString('base64')}`;
      assert.equal(headers.Authorization, expectedAuth);
      return jsonResponse({ entity: 'collection', count: 0, items: [] }, 200);
    });
    const rpOk = await testRazorpayConnectionServer({}, ADMIN, undefined, h.deps);
    assert.equal(rpOk.connected, true);
    assert.equal(rpOk.connectionStatus, 'connected');

    // 2d. Cashfree x-client-id / x-client-secret / x-api-version: 2023-08-01
    h.setFetchMock(async (url, init) => {
      assert.ok(String(url).includes('sandbox.cashfree.com/pg/orders/MOIN_CF_PROBE_0'));
      const headers = init?.headers as Record<string, string>;
      assert.equal(headers['x-client-id'], 'CF_TEST_APP');
      assert.equal(headers['x-client-secret'], 'cf_secret_key');
      assert.equal(headers['x-api-version'], '2023-08-01');
      return jsonResponse({ code: 'order_not_found', message: 'Order not found' }, 404);
    });
    const cfOk = await testCashfreeConnectionServer({}, ADMIN, undefined, h.deps);
    assert.equal(cfOk.connected, true);
    assert.equal(cfOk.connectionStatus, 'connected');

    // 2e. Cashfree 401 bad credentials -> marks error
    h.setFetchMock(async () => jsonResponse({ message: 'Authentication failed' }, 401));
    const cfBad = await testCashfreeConnectionServer({}, ADMIN, undefined, h.deps);
    assert.equal(cfBad.connected, false);
    assert.equal(cfBad.connectionStatus, 'error');
  });

  // TEST 3 & 4: Payment order creation, min/max validation & checkout redirection payload (no secret leakage)
  await runCase(
    3,
    'Order creation validates min/max limits, enforces active gateway, and returns safe checkout payloads',
    async () => {
      const h = createInMemoryHarness(BASE_DOCS);
      await savePayuAdminConfigServer(
        { environment: 'sandbox', merchantKey: 'gtKFFx', salt: 'SALT1234', minDeposit: 50, maxDeposit: 5000 },
        ADMIN,
        undefined,
        h.deps
      );
      await saveRazorpayAdminConfigServer(
        { environment: 'sandbox', keyId: 'rzp_test_KEY', keySecret: 'rzp_secret_123456', minDeposit: 100, maxDeposit: 10000 },
        ADMIN,
        undefined,
        h.deps
      );
      await saveCashfreeAdminConfigServer(
        { environment: 'sandbox', appId: 'CF_APP', secretKey: 'cf_secret_123456', minDeposit: 50, maxDeposit: 10000 },
        ADMIN,
        undefined,
        h.deps
      );

      // Disabled PayU cannot create orders
      const payuDisabled = await createPayuOrderServer({ userId: USER_ID, amount: 250 }, h.deps);
      assert.equal(payuDisabled.ok, false);
      assert.equal(payuDisabled.statusCode, 403);

      // Activate PayU
      switchActiveGatewayInStore(h.store, 'payu');
      const payuTooLow = await createPayuOrderServer({ userId: USER_ID, amount: 20 }, h.deps);
      assert.equal(payuTooLow.ok, false);
      assert.equal(payuTooLow.statusCode, 400);
      const payuTooHigh = await createPayuOrderServer({ userId: USER_ID, amount: 6000 }, h.deps);
      assert.equal(payuTooHigh.ok, false);
      assert.equal(payuTooHigh.statusCode, 400);

      const payuCreated = await createPayuOrderServer(
        { userId: USER_ID, userName: 'Arjun', userEmail: 'arjun@test.com', customerMobile: '9876543210', amount: 250 },
        h.deps
      );
      assert.equal(payuCreated.ok, true);
      assert.equal(payuCreated.checkoutMethod, 'POST_FORM');
      assert.equal(payuCreated.paymentUrl, 'https://test.payu.in/_payment');
      assert.ok(payuCreated.checkoutFields?.hash);
      assert.equal((payuCreated.checkoutFields as any).salt, undefined);
      const expectedPayuHash = generatePayuForwardHash({
        key: 'gtKFFx',
        txnid: payuCreated.orderId!,
        amount: '250.00',
        productinfo: 'Moin Battle Wallet Deposit',
        firstname: 'Arjun',
        email: 'arjun@test.com',
        udf1: USER_ID,
        udf2: payuCreated.internalTxnId,
        salt: 'SALT1234'
      });
      assert.equal(payuCreated.checkoutFields?.hash, expectedPayuHash);

      // Switch to Razorpay
      switchActiveGatewayInStore(h.store, 'razorpay');
      h.setFetchMock(async () => jsonResponse({ id: 'order_RZP_001', status: 'created', amount: 50000 }, 200));
      const rpCreated = await createRazorpayOrderServer(
        { userId: USER_ID, userName: 'Arjun', userEmail: 'arjun@test.com', amount: 500 },
        h.deps
      );
      assert.equal(rpCreated.ok, true);
      assert.equal(rpCreated.razorpayOrderId, 'order_RZP_001');
      assert.equal(rpCreated.keyId, 'rzp_test_KEY');
      assert.equal(rpCreated.amountPaise, 50000);
      assert.equal((rpCreated as any).keySecret, undefined);

      // Switch to Cashfree
      switchActiveGatewayInStore(h.store, 'cashfree');
      h.setFetchMock(async (_url, init) => {
        const body = JSON.parse(String(init?.body || '{}'));
        return jsonResponse({ cf_order_id: 'cf_ord_999', order_id: body.order_id, payment_session_id: 'session_abc_123', order_status: 'ACTIVE' }, 200);
      });
      const cfCreated = await createCashfreeOrderServer(
        { userId: USER_ID, userName: 'Arjun', customerMobile: '9876543210', amount: 300 },
        h.deps
      );
      assert.equal(cfCreated.ok, true);
      assert.equal(cfCreated.cfOrderId, 'cf_ord_999');
      assert.equal(cfCreated.paymentSessionId, 'session_abc_123');
      assert.ok(cfCreated.paymentUrl?.startsWith('https://payments-test.cashfree.com/order/#'));
      assert.equal((cfCreated as any).secretKey, undefined);
    }
  );

  // TEST 5: Successful payment verification & wallet credit across PayU, Razorpay, Cashfree
  await runCase(4, 'Successful payment verifies server-side with gateway API and credits wallet atomically', async () => {
    const h = createInMemoryHarness(BASE_DOCS);
    await savePayuAdminConfigServer({ environment: 'sandbox', merchantKey: 'gtKFFx', salt: 'SALT1234', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveRazorpayAdminConfigServer({ environment: 'sandbox', keyId: 'rzp_test_KEY', keySecret: 'rzp_secret_123456', webhookSecret: 'rp_wh_sec', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveCashfreeAdminConfigServer({ environment: 'sandbox', appId: 'CF_APP', secretKey: 'cf_secret_123456', webhookSecret: 'cf_wh_sec', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);

    // PayU (+200 => 300)
    switchActiveGatewayInStore(h.store, 'payu');
    const payuOrder = await createPayuOrderServer({ userId: USER_ID, userName: 'Arjun', userEmail: 'a@b.com', amount: 200 }, h.deps);
    const payuHash = computePayuReverseHash({
      salt: 'SALT1234',
      status: 'success',
      udf1: USER_ID,
      udf2: payuOrder.internalTxnId,
      email: 'a@b.com',
      firstname: 'Arjun',
      productinfo: 'Moin Battle Wallet Deposit',
      amount: '200.00',
      txnid: payuOrder.orderId!,
      key: 'gtKFFx'
    });
    h.setFetchMock(async () =>
      jsonResponse({
        status: 1,
        transaction_details: {
          [payuOrder.orderId!]: { status: 'success', mihpayid: 'MIH_9001', txnid: payuOrder.orderId!, transaction_amount: '200.00' }
        }
      })
    );
    const payuRes = await handlePayuCallbackOrWebhookServer(
      {
        body: {
          key: 'gtKFFx',
          txnid: payuOrder.orderId!,
          amount: '200.00',
          productinfo: 'Moin Battle Wallet Deposit',
          firstname: 'Arjun',
          email: 'a@b.com',
          udf1: USER_ID,
          udf2: payuOrder.internalTxnId,
          status: 'success',
          mihpayid: 'MIH_9001',
          hash: payuHash
        }
      },
      h.deps
    );
    assert.equal(payuRes.ok, true);
    assert.equal(payuRes.paymentStatus, 'SUCCESS');
    assert.equal(payuRes.creditedToWallet, true);
    assert.equal(h.getWalletBalance(USER_ID), 300);

    // Razorpay (+300 => 600)
    switchActiveGatewayInStore(h.store, 'razorpay');
    h.setFetchMock(async () => jsonResponse({ id: 'order_RP_555', status: 'created' }));
    const rpOrder = await createRazorpayOrderServer({ userId: USER_ID, amount: 300 }, h.deps);
    const rpSig = crypto.createHmac('sha256', 'rzp_secret_123456').update(`${rpOrder.razorpayOrderId}|pay_RP_555`).digest('hex');
    h.setFetchMock(async () =>
      jsonResponse({ id: 'pay_RP_555', order_id: rpOrder.razorpayOrderId, status: 'captured', amount: 30000, currency: 'INR' })
    );
    const rpRes = await verifyRazorpayPaymentServer(
      {
        orderId: rpOrder.orderId!,
        razorpayOrderId: rpOrder.razorpayOrderId!,
        razorpayPaymentId: 'pay_RP_555',
        razorpaySignature: rpSig,
        verifiedBy: USER_ID
      },
      h.deps
    );
    assert.equal(rpRes.ok, true);
    assert.equal(rpRes.paymentStatus, 'SUCCESS');
    assert.equal(h.getWalletBalance(USER_ID), 600);

    // Cashfree (+150 => 750)
    switchActiveGatewayInStore(h.store, 'cashfree');
    h.setFetchMock(async (_u, init) => {
      const b = JSON.parse(String(init?.body || '{}'));
      return jsonResponse({ cf_order_id: 'cf_ord_750', order_id: b.order_id, payment_session_id: 'sess_750' });
    });
    const cfOrder = await createCashfreeOrderServer({ userId: USER_ID, amount: 150 }, h.deps);
    const cfBodyObj = { type: 'PAYMENT_SUCCESS_WEBHOOK', data: { order: { order_id: cfOrder.orderId!, order_amount: 150 } } };
    const cfRawBody = JSON.stringify(cfBodyObj);
    const cfTs = '1700000000';
    const cfSig = crypto.createHmac('sha256', 'cf_wh_sec').update(`${cfTs}${cfRawBody}`).digest('base64');
    h.setFetchMock(async (url) => {
      if (String(url).endsWith('/payments')) {
        return jsonResponse([{ cf_payment_id: 'cf_pay_750', payment_status: 'SUCCESS', payment_amount: 150 }]);
      }
      return jsonResponse({ order_id: cfOrder.orderId!, cf_order_id: 'cf_ord_750', order_status: 'PAID', order_amount: 150 });
    });
    const cfRes = await handleCashfreeWebhookServer(
      { timestamp: cfTs, rawBody: cfRawBody, signatureHeader: cfSig, body: cfBodyObj },
      h.deps
    );
    assert.equal(cfRes.ok, true);
    assert.equal(cfRes.paymentStatus, 'SUCCESS');
    assert.equal(h.getWalletBalance(USER_ID), 750);
  });

  // TEST 6 & 7: Failed & Cancelled payments mark order accurately and NEVER credit wallet
  await runCase(5, 'Failed and cancelled payments across PayU, Razorpay, and Cashfree never credit wallet', async () => {
    const h = createInMemoryHarness(BASE_DOCS);
    await savePayuAdminConfigServer({ environment: 'sandbox', merchantKey: 'gtKFFx', salt: 'SALT1234', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveRazorpayAdminConfigServer({ environment: 'sandbox', keyId: 'rzp_test_KEY', keySecret: 'rzp_secret_123456', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveCashfreeAdminConfigServer({ environment: 'sandbox', appId: 'CF_APP', secretKey: 'cf_secret_123456', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);

    switchActiveGatewayInStore(h.store, 'payu');
    const pFail = await createPayuOrderServer({ userId: USER_ID, amount: 100 }, h.deps);
    h.setFetchMock(async () =>
      jsonResponse({ status: 1, transaction_details: { [pFail.orderId!]: { status: 'failure', txnid: pFail.orderId!, error_Message: 'Insufficient funds' } } })
    );
    const rFail = await verifyPayuPaymentServer({ orderId: pFail.orderId!, verifiedBy: USER_ID }, h.deps);
    assert.equal(rFail.paymentStatus, 'FAILED');
    assert.equal(rFail.creditedToWallet, false);

    const pCancel = await createPayuOrderServer({ userId: USER_ID, amount: 100 }, h.deps);
    h.setFetchMock(async () =>
      jsonResponse({ status: 1, transaction_details: { [pCancel.orderId!]: { status: 'userCancelled', txnid: pCancel.orderId! } } })
    );
    const rCancel = await verifyPayuPaymentServer({ orderId: pCancel.orderId!, verifiedBy: USER_ID }, h.deps);
    assert.equal(rCancel.paymentStatus, 'CANCELLED');
    assert.equal(rCancel.creditedToWallet, false);

    switchActiveGatewayInStore(h.store, 'razorpay');
    h.setFetchMock(async () => jsonResponse({ id: 'order_RP_FAIL', status: 'created' }));
    const rpFailOrder = await createRazorpayOrderServer({ userId: USER_ID, amount: 100 }, h.deps);
    h.setFetchMock(async () => jsonResponse({ items: [{ id: 'pay_RP_F1', order_id: 'order_RP_FAIL', status: 'failed', error_description: 'Bank declined' }] }));
    const rpFailRes = await verifyRazorpayPaymentServer({ orderId: rpFailOrder.orderId!, verifiedBy: USER_ID }, h.deps);
    assert.equal(rpFailRes.paymentStatus, 'FAILED');
    assert.equal(rpFailRes.creditedToWallet, false);

    switchActiveGatewayInStore(h.store, 'cashfree');
    h.setFetchMock(async (_u, init) => {
      const b = JSON.parse(String(init?.body || '{}'));
      return jsonResponse({ cf_order_id: 'cf_ord_c1', order_id: b.order_id, payment_session_id: 'sess_c1' });
    });
    const cfCancelOrder = await createCashfreeOrderServer({ userId: USER_ID, amount: 100 }, h.deps);
    h.setFetchMock(async (url) => {
      if (String(url).endsWith('/payments')) {
        return jsonResponse([{ cf_payment_id: 'cf_p_c1', payment_status: 'USER_DROPPED' }]);
      }
      return jsonResponse({ order_id: cfCancelOrder.orderId!, order_status: 'ACTIVE', order_amount: 100 });
    });
    const cfCancelRes = await verifyCashfreePaymentServer({ orderId: cfCancelOrder.orderId!, verifiedBy: USER_ID }, h.deps);
    assert.equal(cfCancelRes.paymentStatus, 'CANCELLED');
    assert.equal(cfCancelRes.creditedToWallet, false);

    assert.equal(h.getWalletBalance(USER_ID), 100);
  });

  // TEST 8: Invalid signature rejection across PayU, Razorpay, Cashfree
  await runCase(6, 'Invalid or forged signatures and webhook headers are rejected (HTTP 401)', async () => {
    const h = createInMemoryHarness(BASE_DOCS);
    await savePayuAdminConfigServer({ environment: 'sandbox', merchantKey: 'gtKFFx', salt: 'SALT1234', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveRazorpayAdminConfigServer({ environment: 'sandbox', keyId: 'rzp_test_KEY', keySecret: 'rzp_secret_123456', webhookSecret: 'rp_wh_sec', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveCashfreeAdminConfigServer({ environment: 'sandbox', appId: 'CF_APP', secretKey: 'cf_secret_123456', webhookSecret: 'cf_wh_sec', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);

    switchActiveGatewayInStore(h.store, 'payu');
    const payuOrd = await createPayuOrderServer({ userId: USER_ID, amount: 250 }, h.deps);
    const payuBadHash = await handlePayuCallbackOrWebhookServer(
      { body: { key: 'gtKFFx', txnid: payuOrd.orderId!, amount: '250.00', status: 'success', hash: '0'.repeat(128) } },
      h.deps
    );
    assert.equal(payuBadHash.ok, false);
    assert.equal(payuBadHash.statusCode, 401);

    switchActiveGatewayInStore(h.store, 'razorpay');
    h.setFetchMock(async () => jsonResponse({ id: 'order_RP_BADSIG', status: 'created' }));
    const rpOrd = await createRazorpayOrderServer({ userId: USER_ID, amount: 250 }, h.deps);
    const rpBadClientSig = await verifyRazorpayPaymentServer(
      {
        orderId: rpOrd.orderId!,
        razorpayOrderId: rpOrd.razorpayOrderId!,
        razorpayPaymentId: 'pay_FAKE',
        razorpaySignature: 'deadbeef'.repeat(8),
        verifiedBy: USER_ID
      },
      h.deps
    );
    assert.equal(rpBadClientSig.ok, false);
    assert.equal(rpBadClientSig.statusCode, 401);

    const rpBadWebhook = await handleRazorpayWebhookServer(
      { rawBody: '{"event":"payment.captured"}', signatureHeader: 'invalid_sig', body: { event: 'payment.captured' } },
      h.deps
    );
    assert.equal(rpBadWebhook.ok, false);
    assert.equal(rpBadWebhook.statusCode, 401);

    switchActiveGatewayInStore(h.store, 'cashfree');
    const cfBadWebhook = await handleCashfreeWebhookServer(
      { timestamp: '1700000000', rawBody: '{"type":"PAYMENT_SUCCESS_WEBHOOK"}', signatureHeader: 'ZmFrZQ==', body: {} },
      h.deps
    );
    assert.equal(cfBadWebhook.ok, false);
    assert.equal(cfBadWebhook.statusCode, 401);

    assert.equal(h.getWalletBalance(USER_ID), 100);
  });

  // TEST 9: Tampered/Invalid amount rejection across PayU, Razorpay, Cashfree
  await runCase(7, 'Tampered or mismatched payment amounts reject with HTTP 409 and zero wallet credit', async () => {
    const h = createInMemoryHarness(BASE_DOCS);
    await savePayuAdminConfigServer({ environment: 'sandbox', merchantKey: 'gtKFFx', salt: 'SALT1234', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveRazorpayAdminConfigServer({ environment: 'sandbox', keyId: 'rzp_test_KEY', keySecret: 'rzp_secret_123456', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveCashfreeAdminConfigServer({ environment: 'sandbox', appId: 'CF_APP', secretKey: 'cf_secret_123456', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);

    switchActiveGatewayInStore(h.store, 'payu');
    const pOrd = await createPayuOrderServer({ userId: USER_ID, amount: 500 }, h.deps);
    h.setFetchMock(async () =>
      jsonResponse({ status: 1, transaction_details: { [pOrd.orderId!]: { status: 'success', txnid: pOrd.orderId!, transaction_amount: '50.00', mihpayid: 'MIH_X' } } })
    );
    const pMismatch = await verifyPayuPaymentServer({ orderId: pOrd.orderId!, verifiedBy: 'admin' }, h.deps);
    assert.equal(pMismatch.ok, false);
    assert.equal(pMismatch.statusCode, 409);

    switchActiveGatewayInStore(h.store, 'razorpay');
    h.setFetchMock(async () => jsonResponse({ id: 'order_RP_AMT', status: 'created' }));
    const rpOrd = await createRazorpayOrderServer({ userId: USER_ID, amount: 500 }, h.deps);
    const validSig = crypto.createHmac('sha256', 'rzp_secret_123456').update(`${rpOrd.razorpayOrderId}|pay_RP_AMT`).digest('hex');
    h.setFetchMock(async () =>
      jsonResponse({ id: 'pay_RP_AMT', order_id: rpOrd.razorpayOrderId, status: 'captured', amount: 10000 })
    );
    const rpMismatch = await verifyRazorpayPaymentServer(
      { orderId: rpOrd.orderId!, razorpayOrderId: rpOrd.razorpayOrderId, razorpayPaymentId: 'pay_RP_AMT', razorpaySignature: validSig, verifiedBy: USER_ID },
      h.deps
    );
    assert.equal(rpMismatch.ok, false);
    assert.equal(rpMismatch.statusCode, 409);

    switchActiveGatewayInStore(h.store, 'cashfree');
    h.setFetchMock(async (_u, init) => {
      const b = JSON.parse(String(init?.body || '{}'));
      return jsonResponse({ cf_order_id: 'cf_amt', order_id: b.order_id, payment_session_id: 'sess_amt' });
    });
    const cfOrd = await createCashfreeOrderServer({ userId: USER_ID, amount: 500 }, h.deps);
    h.setFetchMock(async (url) => {
      if (String(url).endsWith('/payments')) {
        return jsonResponse([{ cf_payment_id: 'cf_p_amt', payment_status: 'SUCCESS', payment_amount: 10 }]);
      }
      return jsonResponse({ order_id: cfOrd.orderId!, cf_order_id: 'cf_amt', order_status: 'PAID', order_amount: 10 });
    });
    const cfMismatch = await verifyCashfreePaymentServer({ orderId: cfOrd.orderId!, verifiedBy: 'admin' }, h.deps);
    assert.equal(cfMismatch.ok, false);
    assert.equal(cfMismatch.statusCode, 409);

    assert.equal(h.getWalletBalance(USER_ID), 100);
  });

  // TEST 10 & 11: Duplicate webhook & duplicate/concurrent credit idempotency
  await runCase(8, 'Duplicate webhooks and double verification credit wallet strictly once via idempotency lock', async () => {
    const h = createInMemoryHarness(BASE_DOCS);
    await saveRazorpayAdminConfigServer({ environment: 'sandbox', keyId: 'rzp_test_KEY', keySecret: 'rzp_secret_123456', webhookSecret: 'rp_wh_sec', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    switchActiveGatewayInStore(h.store, 'razorpay');
    h.setFetchMock(async () => jsonResponse({ id: 'order_RP_DUP', status: 'created' }));
    const rpOrd = await createRazorpayOrderServer({ userId: USER_ID, amount: 400 }, h.deps);

    const webhookBody = {
      event: 'payment.captured',
      payload: {
        payment: { entity: { id: 'pay_RP_DUP', order_id: rpOrd.razorpayOrderId, notes: { orderId: rpOrd.orderId! } } }
      }
    };
    const rawBody = JSON.stringify(webhookBody);
    const sig = crypto.createHmac('sha256', 'rp_wh_sec').update(rawBody).digest('hex');

    h.setFetchMock(async () =>
      jsonResponse({ id: 'pay_RP_DUP', order_id: rpOrd.razorpayOrderId, status: 'captured', amount: 40000 })
    );

    const first = await handleRazorpayWebhookServer({ rawBody, signatureHeader: sig, body: webhookBody }, h.deps);
    const second = await handleRazorpayWebhookServer({ rawBody, signatureHeader: sig, body: webhookBody }, h.deps);
    assert.equal(first.ok, true);
    assert.equal(first.alreadyCredited, false);
    assert.equal(second.ok, true);
    assert.equal(second.alreadyCredited, true);

    // Stale order snapshot MUST NOT credit twice because paymentIdempotency lock exists
    const staleCredit = await creditGatewayOrderAtomically({
      provider: 'RAZORPAY',
      gatewayName: 'Razorpay',
      orderId: rpOrd.orderId!,
      orderDoc: { userId: USER_ID, amount: 400, creditedToWallet: false },
      providerReferenceId: 'pay_RP_DUP',
      verifiedBy: 'replay',
      verificationSource: 'razorpay_api_verify',
      rawStatus: 'CAPTURED',
      signatureVerified: true,
      deps: h.deps
    });
    assert.equal(staleCredit.alreadyCredited, true);
    assert.equal(h.getWalletBalance(USER_ID), 500);
  });

  // TEST 12 & 13 & 14: Gateway switching, pending order preservation, and 5-gateway transaction metadata
  await runCase(9, 'Gateway switching activates one gateway at a time while preserving existing pending transactions', async () => {
    const h = createInMemoryHarness(BASE_DOCS);
    await savePayuAdminConfigServer({ environment: 'sandbox', merchantKey: 'gtKFFx', salt: 'SALT1234', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);
    await saveCashfreeAdminConfigServer({ environment: 'sandbox', appId: 'CF_APP', secretKey: 'cf_secret_123456', minDeposit: 50, maxDeposit: 50000 }, ADMIN, undefined, h.deps);

    // Switch active to PayU and create a pending order
    switchActiveGatewayInStore(h.store, 'payu');
    const pendingPayu = await createPayuOrderServer({ userId: USER_ID, amount: 350 }, h.deps);
    assert.equal(pendingPayu.ok, true);

    // Admin switches active gateway to Cashfree
    switchActiveGatewayInStore(h.store, 'cashfree');
    const globalState = h.store.get('appSettings/global');
    assert.equal(globalState?.activePaymentGateway, 'cashfree');
    assert.equal(globalState?.payuEnabled, false);
    assert.equal(globalState?.cashfreeEnabled, true);

    // New PayU order is blocked because PayU is now inactive, while Cashfree works
    const blockedPayu = await createPayuOrderServer({ userId: USER_ID, amount: 350 }, h.deps);
    assert.equal(blockedPayu.ok, false);
    assert.equal(blockedPayu.statusCode, 403);

    h.setFetchMock(async (_u, init) => {
      const b = JSON.parse(String(init?.body || '{}'));
      return jsonResponse({ cf_order_id: 'cf_sw_1', order_id: b.order_id, payment_session_id: 'sess_sw_1' });
    });
    const newCashfree = await createCashfreeOrderServer({ userId: USER_ID, amount: 200 }, h.deps);
    assert.equal(newCashfree.ok, true);

    // Pre-existing pending PayU order STILL retains provider='PAYU' and completes verification via PayU!
    const storedPendingPayu = h.store.get(`paymentOrders/${pendingPayu.orderId!}`);
    assert.equal(storedPendingPayu?.provider, 'PAYU');
    assert.equal(storedPendingPayu?.gatewayName, 'PayU');

    h.setFetchMock(async () =>
      jsonResponse({ status: 1, transaction_details: { [pendingPayu.orderId!]: { status: 'success', txnid: pendingPayu.orderId!, transaction_amount: '350.00', mihpayid: 'MIH_PRESERVED' } } })
    );
    const verifyOldPayu = await verifyPayuPaymentServer({ orderId: pendingPayu.orderId!, verifiedBy: USER_ID }, h.deps);
    assert.equal(verifyOldPayu.ok, true);
    assert.equal(verifyOldPayu.paymentStatus, 'SUCCESS');
    assert.equal(h.getWalletBalance(USER_ID), 450);
  });

  // TEST 15: Cloud Functions & Firestore Rules & Zero Client Secret Leaks Static Verification
  await runCase(10, 'Cloud Functions (asia-south1), Firestore Rules, and client bundle boundaries are intact', () => {
    const fnSrc = fs.readFileSync(path.join(process.cwd(), 'functions/src/index.ts'), 'utf8');
    for (const fnName of [
      'createLumoupiOrder',
      'verifyLumoupiPayment',
      'lumoupiWebhook',
      'createPayuOrder',
      'verifyPayuPayment',
      'payuWebhook',
      'createRazorpayOrder',
      'verifyRazorpayPayment',
      'razorpayWebhook',
      'createCashfreeOrder',
      'verifyCashfreePayment',
      'cashfreeWebhook',
      'createPaymentOrder',
      'verifyPaymentOrder'
    ]) {
      assert.ok(fnSrc.includes(`export const ${fnName}`), `Missing Cloud Function export: ${fnName}`);
    }
    const regionMatches = fnSrc.match(/region:\s*'asia-south1'/g) || [];
    assert.ok(regionMatches.length >= 14, `Expected all 14+ Cloud Functions pinned to asia-south1, found ${regionMatches.length}`);

    const rulesSrc = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
    for (const gw of ["'manual_upi'", "'lumoupi'", "'payu'", "'razorpay'", "'cashfree'", "'none'"]) {
      assert.ok(rulesSrc.includes(gw), `firestore.rules missing allowed gateway ${gw}`);
    }
    for (const secKey of ["'salt'", "'webhookSecret'", "'keySecret'", "'secretKey'"]) {
      assert.ok(rulesSrc.includes(secKey), `firestore.rules missing forbidden public secret check ${secKey}`);
    }
    assert.ok(rulesSrc.includes('match /paymentSettingsSecrets/{settingId}'), 'firestore.rules missing paymentSettingsSecrets rule');
  });

  console.log('\nALL 10 GATEWAY TEST SUITES (COVERING ALL 14 SCENARIOS) PASSED SUCCESSFULLY.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
