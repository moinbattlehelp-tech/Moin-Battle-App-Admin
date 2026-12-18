/**
 * In-memory Admin Two-Step Verification session state for browser API calls.
 *
 * Security invariants:
 * - Never writes session tokens or verification flags to localStorage or sessionStorage.
 * - Attaches X-Admin-2FA-Session, X-CSRF-Token, and X-Requested-With headers along with
 *   credentials: 'include' (so the HttpOnly server cookie is always sent too).
 */

interface InMemoryTwoStepSession {
  sessionToken: string;
  csrfToken: string;
  expiresAt: number;
  uid: string;
}

let currentSession: InMemoryTwoStepSession | null = null;

export function setInMemoryAdminSession(session: InMemoryTwoStepSession | null): void {
  currentSession = session;
}

export function getInMemoryAdminSession(): InMemoryTwoStepSession | null {
  if (!currentSession) return null;
  if (currentSession.expiresAt <= Date.now()) {
    currentSession = null;
    return null;
  }
  return currentSession;
}

export const ADMIN_2SV_EXPIRED_EVENT = 'moin-admin-2sv-expired';

export function clearInMemoryAdminSession(): void {
  currentSession = null;
}

export function notifyTwoStepSessionExpired(): void {
  clearInMemoryAdminSession();
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(ADMIN_2SV_EXPIRED_EVENT));
  }
}

export function buildAdminApiHeaders(
  idToken: string,
  extraHeaders: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    'X-Requested-With': 'XMLHttpRequest',
    ...extraHeaders
  };

  const session = getInMemoryAdminSession();
  if (session?.sessionToken) {
    headers['X-Admin-2FA-Session'] = session.sessionToken;
  }
  if (session?.csrfToken) {
    headers['X-CSRF-Token'] = session.csrfToken;
  }

  return headers;
}
