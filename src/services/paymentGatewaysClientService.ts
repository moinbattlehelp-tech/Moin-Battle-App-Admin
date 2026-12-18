import { auth } from '../firebase/config';
import {
  CashfreeSettings,
  PaymentGatewayConnectionStatus,
  PaymentGatewayEnvironment,
  PayuSettings,
  RazorpaySettings
} from '../types';
import { logAdminAction } from './adminService';
import { buildAdminApiHeaders, notifyTwoStepSessionExpired } from './adminSessionClient';

export const DEFAULT_PAYU_SETTINGS: PayuSettings = {
  enabled: false,
  payuEnabled: false,
  activePaymentGateway: 'manual_upi',
  environment: 'sandbox',
  merchantKey: '',
  merchantId: '',
  hasSecretKey: false,
  secretKeyMasked: '',
  redirectUrl: '',
  apiBaseUrl: 'https://test.payu.in/_payment',
  minDeposit: 50,
  maxDeposit: 50000,
  connectionStatus: 'untested'
};

export const DEFAULT_RAZORPAY_SETTINGS: RazorpaySettings = {
  enabled: false,
  razorpayEnabled: false,
  activePaymentGateway: 'manual_upi',
  environment: 'sandbox',
  keyId: '',
  hasSecretKey: false,
  secretKeyMasked: '',
  hasWebhookSecret: false,
  webhookSecretMasked: '',
  redirectUrl: '',
  apiBaseUrl: 'https://api.razorpay.com/v1',
  minDeposit: 50,
  maxDeposit: 50000,
  connectionStatus: 'untested'
};

export const DEFAULT_CASHFREE_SETTINGS: CashfreeSettings = {
  enabled: false,
  cashfreeEnabled: false,
  activePaymentGateway: 'manual_upi',
  environment: 'sandbox',
  appId: '',
  hasSecretKey: false,
  secretKeyMasked: '',
  hasWebhookSecret: false,
  webhookSecretMasked: '',
  apiVersion: '2023-08-01',
  redirectUrl: '',
  apiBaseUrl: 'https://sandbox.cashfree.com/pg',
  minDeposit: 50,
  maxDeposit: 50000,
  connectionStatus: 'untested'
};

async function getAdminBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Admin session not authenticated. Please sign in again.');
  }
  return await user.getIdToken();
}

async function callAdminGatewayApi<T>(url: string, options?: { method?: 'GET' | 'POST'; body?: unknown }): Promise<T> {
  const token = await getAdminBearerToken();
  const resp = await fetch(url, {
    method: options?.method || 'GET',
    credentials: 'include',
    headers: buildAdminApiHeaders(
      token,
      options?.body ? { 'Content-Type': 'application/json' } : undefined
    ),
    body: options?.body ? JSON.stringify(options.body) : undefined
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    if (resp.status === 403 && data?.errorCode === 'TWO_STEP_SESSION_REQUIRED') {
      notifyTwoStepSessionExpired();
    }
    throw new Error(data?.message || `Gateway request failed (HTTP ${resp.status}).`);
  }
  return data as T;
}

// ----------------- PAYU -----------------
export async function fetchPayuSettings(): Promise<PayuSettings> {
  const data = await callAdminGatewayApi<PayuSettings>('/api/payments/payu/config');
  return { ...DEFAULT_PAYU_SETTINGS, ...data };
}

export async function savePayuSettings(input: {
  environment: PaymentGatewayEnvironment;
  merchantKey: string;
  merchantId?: string;
  salt?: string;
  redirectUrl?: string;
  minDeposit: number;
  maxDeposit: number;
  enabled?: boolean;
}): Promise<PayuSettings> {
  const data = await callAdminGatewayApi<PayuSettings>('/api/payments/payu/config', {
    method: 'POST',
    body: input
  });
  await logAdminAction(
    'UPDATE_PAYU_GATEWAY_CONFIG',
    'paymentSettings',
    'payu',
    `Updated PayU config (env=${data.environment}, Min: ₹${data.minDeposit}, Max: ₹${data.maxDeposit}, Enabled: ${Boolean(data.enabled)})`
  ).catch(() => {});
  return { ...DEFAULT_PAYU_SETTINGS, ...data };
}

export async function testPayuConnection(input: {
  environment?: PaymentGatewayEnvironment;
  merchantKey?: string;
  salt?: string;
}): Promise<{
  connected: boolean;
  connectionStatus: PaymentGatewayConnectionStatus;
  message: string;
  httpStatus?: number;
  lastTestedAt: string;
}> {
  return await callAdminGatewayApi('/api/payments/payu/test', {
    method: 'POST',
    body: input
  });
}

// ----------------- RAZORPAY -----------------
export async function fetchRazorpaySettings(): Promise<RazorpaySettings> {
  const data = await callAdminGatewayApi<RazorpaySettings>('/api/payments/razorpay/config');
  return { ...DEFAULT_RAZORPAY_SETTINGS, ...data };
}

export async function saveRazorpaySettings(input: {
  environment: PaymentGatewayEnvironment;
  keyId: string;
  keySecret?: string;
  webhookSecret?: string;
  redirectUrl?: string;
  minDeposit: number;
  maxDeposit: number;
  enabled?: boolean;
}): Promise<RazorpaySettings> {
  const data = await callAdminGatewayApi<RazorpaySettings>('/api/payments/razorpay/config', {
    method: 'POST',
    body: input
  });
  await logAdminAction(
    'UPDATE_RAZORPAY_GATEWAY_CONFIG',
    'paymentSettings',
    'razorpay',
    `Updated Razorpay config (env=${data.environment}, Min: ₹${data.minDeposit}, Max: ₹${data.maxDeposit}, Enabled: ${Boolean(data.enabled)})`
  ).catch(() => {});
  return { ...DEFAULT_RAZORPAY_SETTINGS, ...data };
}

export async function testRazorpayConnection(input: {
  keyId?: string;
  keySecret?: string;
}): Promise<{
  connected: boolean;
  connectionStatus: PaymentGatewayConnectionStatus;
  message: string;
  httpStatus?: number;
  lastTestedAt: string;
}> {
  return await callAdminGatewayApi('/api/payments/razorpay/test', {
    method: 'POST',
    body: input
  });
}

// ----------------- CASHFREE -----------------
export async function fetchCashfreeSettings(): Promise<CashfreeSettings> {
  const data = await callAdminGatewayApi<CashfreeSettings>('/api/payments/cashfree/config');
  return { ...DEFAULT_CASHFREE_SETTINGS, ...data };
}

export async function saveCashfreeSettings(input: {
  environment: PaymentGatewayEnvironment;
  appId: string;
  secretKey?: string;
  webhookSecret?: string;
  redirectUrl?: string;
  minDeposit: number;
  maxDeposit: number;
  enabled?: boolean;
}): Promise<CashfreeSettings> {
  const data = await callAdminGatewayApi<CashfreeSettings>('/api/payments/cashfree/config', {
    method: 'POST',
    body: input
  });
  await logAdminAction(
    'UPDATE_CASHFREE_GATEWAY_CONFIG',
    'paymentSettings',
    'cashfree',
    `Updated Cashfree config (env=${data.environment}, Min: ₹${data.minDeposit}, Max: ₹${data.maxDeposit}, Enabled: ${Boolean(data.enabled)})`
  ).catch(() => {});
  return { ...DEFAULT_CASHFREE_SETTINGS, ...data };
}

export async function testCashfreeConnection(input: {
  environment?: PaymentGatewayEnvironment;
  appId?: string;
  secretKey?: string;
}): Promise<{
  connected: boolean;
  connectionStatus: PaymentGatewayConnectionStatus;
  message: string;
  httpStatus?: number;
  lastTestedAt: string;
}> {
  return await callAdminGatewayApi('/api/payments/cashfree/test', {
    method: 'POST',
    body: input
  });
}

// ----------------- UNIFIED SERVER VERIFICATION FOR ONLINE ORDERS -----------------
export async function verifyGatewayOrderViaApi(params: {
  provider: 'LUMOUPI' | 'PAYU' | 'RAZORPAY' | 'CASHFREE';
  orderId: string;
  utr?: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
}): Promise<{
  ok: boolean;
  orderId: string;
  paymentStatus: 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';
  creditedToWallet: boolean;
  alreadyCredited?: boolean;
  providerReferenceId?: string;
  utrNumber?: string;
  amount?: number;
  newBalance?: number;
  message: string;
}> {
  const endpoint =
    params.provider === 'PAYU'
      ? '/api/payments/payu/verify'
      : params.provider === 'RAZORPAY'
      ? '/api/payments/razorpay/verify'
      : params.provider === 'CASHFREE'
      ? '/api/payments/cashfree/verify'
      : '/api/payments/lumoupi/verify';

  const data = await callAdminGatewayApi<any>(endpoint, {
    method: 'POST',
    body: params
  });

  await logAdminAction(
    `VERIFY_${params.provider}_PAYMENT`,
    'paymentOrders',
    params.orderId,
    `Official ${params.provider} verification for ${params.orderId}: status=${data.paymentStatus}, credited=${Boolean(data.creditedToWallet)}`
  ).catch(() => {});

  return data;
}
