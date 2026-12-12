import { DepositRequest, LeaderboardEntry, TournamentResult, UserProfile, WithdrawalRequest } from '../types';

export type LeaderboardPeriod = 'daily' | 'weekly' | 'monthly' | 'all_time';

const ADMIN_EMAILS = new Set(['moinbattlehelp@gmail.com', 'allgaming95110@gmail.com']);
const ADMIN_UIDS = new Set(['eezF2XrzTnbmxOhaYNRdaZwgl233', '4OW4PUFY6sZsT6mwRdpSVs38b7s1', 'caIhHZFviNYTIvdjpoZGDR2JPlb2']);

/**
 * Pure, dependency-free detector for test / dummy / sample / seed accounts.
 * Mirrors isTestOrSampleUser in adminService.ts so all frontend modules and tests
 * apply identical production filtering rules.
 */
export function isTestOrDummyRecord(record: Record<string, unknown> | null | undefined): boolean {
  if (!record || typeof record !== 'object') return false;
  if (
    record.isTestUser === true ||
    record.isSampleUser === true ||
    record.isDummy === true ||
    record.isSeedData === true ||
    record.isDemo === true ||
    record.testAccount === true
  ) {
    return true;
  }

  const uid = String(record.uid || record.userId || record.id || '').trim().toLowerCase();
  const email = String(record.email || record.userEmail || '').trim().toLowerCase();
  const fullName = String(
    record.fullName || record.name || record.userName || record.displayName || record.accountHolderName || ''
  )
    .trim()
    .toLowerCase();
  const ffName = String(
    record.freeFireName || record.ffName || record.ign || record.playerName || ''
  )
    .trim()
    .toLowerCase();

  if (
    /^u_(demo|test|sample|dummy|seed|fake)\b/.test(uid) ||
    /^(demo|test|sample|dummy|fake|seed)[_-]?(user|player|uid|account|0|\d)/i.test(uid)
  ) {
    return true;
  }

  if (
    email &&
    (email.endsWith('@example.com') ||
      email.endsWith('@test.com') ||
      email.endsWith('@demo.com') ||
      email.endsWith('@fake.com') ||
      email.endsWith('@sample.com') ||
      email.includes('testuser') ||
      email.includes('demouser') ||
      email.includes('dummyuser') ||
      email.includes('sampleuser') ||
      /^(test|demo|dummy|fake|sample)[._+-]?\d*@/i.test(email))
  ) {
    return true;
  }

  const nameChecks = [fullName, ffName].filter(Boolean);
  for (const n of nameChecks) {
    if (
      /^(test|demo|dummy|sample|fake)\s*(user|player|account|name|ign)?\s*\d*$/i.test(n) ||
      /\b(test\s*user|demo\s*user|dummy\s*user|sample\s*user|fake\s*user|test\s*player)\b/i.test(n)
    ) {
      return true;
    }
  }

  return false;
}

export function isAdminAccountRecord(record: Record<string, unknown> | null | undefined): boolean {
  if (!record || typeof record !== 'object') return false;
  const uid = String(record.uid || record.userId || record.id || '').trim();
  const email = String(record.email || record.userEmail || '').trim().toLowerCase();
  const role = String(record.role || '').trim().toLowerCase();
  if (ADMIN_UIDS.has(uid) || (email && ADMIN_EMAILS.has(email))) return true;
  if (record.isAdmin === true || record.isSuperAdmin === true) return true;
  if (role === 'admin' || role === 'super_admin') return true;
  return false;
}

/**
 * Determines whether a Deposit or Withdrawal request originates from a test/dummy account.
 * Used to exclude test user financial requests from genuine pending queues and dashboard counts.
 */
export function isTestFinancialRequest(
  req: Partial<DepositRequest> | Partial<WithdrawalRequest> | Record<string, unknown> | null | undefined,
  usersById?: Map<string, UserProfile>
): boolean {
  if (!req) return false;
  if (isTestOrDummyRecord(req as unknown as Record<string, unknown>)) return true;
  const uid = String((req as Record<string, unknown>).userId || '').trim();
  if (uid && usersById) {
    const linked = usersById.get(uid);
    if (linked && isTestOrDummyRecord(linked as unknown as Record<string, unknown>)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if a match result is verified/approved and eligible for leaderboard aggregation.
 */
export function isVerifiedMatchResult(r: Partial<TournamentResult> & Record<string, any>): boolean {
  if (!r) return false;
  const status = String(r.status || '').toLowerCase();
  if (status === 'rejected' || status === 'cancelled' || status === 'canceled') return false;
  return (
    status === 'approved' ||
    status === 'verified' ||
    status === 'completed' ||
    status === 'paid' ||
    r.payoutProcessed === true
  );
}

/**
 * Parses timestamp strings / numbers / Firestore Timestamp objects to epoch ms safely.
 */
export function parseSafeTimestampMs(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val <= 0) return 0;
    return val > 1e11 ? val : val * 1000;
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, any>;
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.toDate === 'function') {
      const ms = obj.toDate().getTime();
      return Number.isFinite(ms) ? ms : 0;
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000;
    }
    if (typeof obj._seconds === 'number') {
      return obj._seconds * 1000;
    }
  }
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    return Number.isNaN(ms) ? 0 : ms;
  }
  return 0;
}

export interface AggregatedLeaderboardEntry extends LeaderboardEntry {
  realName: string;
  freeFireName: string;
  winRate: number;
}

/**
 * Computes exact cumulative per-user leaderboard entries across all periods
 * from verified match results. Guarantees:
 *  - Exactly ONE cumulative entry per user per period (zero duplicate players)
 *  - Cumulative kills & earnings across matches (e.g., Match 1: 2 kills × ₹2 = ₹4 + Match 2: 3 kills × ₹5 = ₹15 => 5 Kills | ₹19)
 *  - Excludes test/sample users and rejected/pending results
 */
export function aggregateCumulativeLeaderboard(
  results: Array<Partial<TournamentResult> & Record<string, any>>,
  users: UserProfile[] = [],
  nowMs: number = Date.now()
): Record<LeaderboardPeriod, AggregatedLeaderboardEntry[]> {
  const userLookup = new Map<string, UserProfile>();
  for (const u of users) {
    const uid = String(u.uid || u.id || '').trim();
    if (uid) userLookup.set(uid, u);
  }

  const ONE_DAY_MS = 24 * 60 * 60 * 1000;
  const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
  const THIRTY_DAYS_MS = 30 * ONE_DAY_MS;

  type Acc = {
    userId: string;
    realName: string;
    freeFireName: string;
    freeFireUid: string;
    totalMatches: number;
    totalWins: number;
    totalKills: number;
    totalEarnings: number;
    latestAtMs: number;
    seenMatchKeys: Set<string>;
  };

  const buckets: Record<LeaderboardPeriod, Map<string, Acc>> = {
    daily: new Map(),
    weekly: new Map(),
    monthly: new Map(),
    all_time: new Map()
  };

  for (const raw of results || []) {
    if (!isVerifiedMatchResult(raw)) continue;

    const uid = String(raw.userId || raw.uid || '').trim();
    if (!uid) continue;

    const profile = userLookup.get(uid);
    if (isTestOrDummyRecord(raw) || isTestOrDummyRecord(profile as unknown as Record<string, unknown>)) {
      continue;
    }
    if (isAdminAccountRecord(raw) || isAdminAccountRecord(profile as unknown as Record<string, unknown>)) {
      continue;
    }

    const kills = Math.max(0, Number(raw.verifiedKills ?? raw.kills ?? raw.submittedKills ?? 0) || 0);
    const perKill = Math.max(0, Number(raw.perKillReward ?? 0) || 0);
    const rank = Math.max(0, Number(raw.rank ?? 0) || 0);
    const rankReward = Math.max(0, Number(raw.rankReward ?? raw.positionPrize ?? 0) || 0);
    const killReward =
      raw.killReward !== undefined && raw.killReward !== null
        ? Math.max(0, Number(raw.killReward) || 0)
        : kills * perKill;
    const computedEarnings =
      raw.totalReward !== undefined && raw.totalReward !== null
        ? Math.max(0, Number(raw.totalReward) || 0)
        : raw.finalPrize !== undefined && raw.finalPrize !== null
        ? Math.max(0, Number(raw.finalPrize) || 0)
        : killReward + rankReward;

    const isWin = rank === 1 || rankReward > 0;
    const realName = String(
      profile?.fullName || raw.realName || raw.userName || raw.playerName || raw.freeFireName || 'Player'
    ).trim();
    const freeFireName = String(
      profile?.freeFireName || profile?.ffName || raw.freeFireName || raw.ffName || raw.playerName || realName || 'Player'
    ).trim();
    const freeFireUid = String(
      profile?.freeFireUid || profile?.ffUid || raw.freeFireUid || raw.ffUid || '—'
    ).trim();

    const tsMs = parseSafeTimestampMs(raw.reviewedAt || raw.updatedAt || raw.submittedAt || raw.createdAt);
    const ageMs = tsMs > 0 ? Math.max(0, nowMs - tsMs) : Infinity;

    const applicablePeriods: LeaderboardPeriod[] = ['all_time'];
    if (ageMs <= THIRTY_DAYS_MS) applicablePeriods.push('monthly');
    if (ageMs <= SEVEN_DAYS_MS) applicablePeriods.push('weekly');
    if (ageMs <= ONE_DAY_MS) applicablePeriods.push('daily');

    const matchKey = String(raw.tournamentId || raw.matchId || raw.id || '').trim();

    for (const period of applicablePeriods) {
      const bucket = buckets[period];
      const existing = bucket.get(uid) || {
        userId: uid,
        realName,
        freeFireName,
        freeFireUid,
        totalMatches: 0,
        totalWins: 0,
        totalKills: 0,
        totalEarnings: 0,
        latestAtMs: 0,
        seenMatchKeys: new Set<string>()
      };

      // Guard against duplicate result docs for the exact same (user, tournament)
      if (matchKey && existing.seenMatchKeys.has(matchKey)) {
        continue;
      }
      if (matchKey) existing.seenMatchKeys.add(matchKey);

      existing.totalMatches += 1;
      if (isWin) existing.totalWins += 1;
      existing.totalKills += kills;
      existing.totalEarnings += computedEarnings;
      if (tsMs > existing.latestAtMs) existing.latestAtMs = tsMs;
      if (realName && realName !== 'Player') existing.realName = realName;
      if (freeFireName && freeFireName !== 'Player') existing.freeFireName = freeFireName;
      if (freeFireUid && freeFireUid !== '—') existing.freeFireUid = freeFireUid;

      bucket.set(uid, existing);
    }
  }

  const nowIso = new Date(nowMs).toISOString();
  const output: Record<LeaderboardPeriod, AggregatedLeaderboardEntry[]> = {
    daily: [],
    weekly: [],
    monthly: [],
    all_time: []
  };

  (['daily', 'weekly', 'monthly', 'all_time'] as const).forEach((period) => {
    const sorted = Array.from(buckets[period].values()).sort((a, b) => {
      if (b.totalEarnings !== a.totalEarnings) return b.totalEarnings - a.totalEarnings;
      if (b.totalKills !== a.totalKills) return b.totalKills - a.totalKills;
      if (b.totalWins !== a.totalWins) return b.totalWins - a.totalWins;
      if (b.totalMatches !== a.totalMatches) return b.totalMatches - a.totalMatches;
      return a.freeFireName.localeCompare(b.freeFireName);
    });

    output[period] = sorted.map((acc, idx) => ({
      id: period === 'all_time' ? `lb_${acc.userId}` : `lb_${period}_${acc.userId}`,
      userId: acc.userId,
      playerName: acc.freeFireName || acc.realName || 'Player',
      realName: acc.realName || acc.freeFireName || 'Player',
      freeFireName: acc.freeFireName || acc.realName || 'Player',
      freeFireUid: acc.freeFireUid || '—',
      rank: idx + 1,
      totalMatches: acc.totalMatches,
      totalWins: acc.totalWins,
      totalKills: acc.totalKills,
      totalEarnings: acc.totalEarnings,
      winRate: acc.totalMatches > 0 ? Math.round((acc.totalWins / acc.totalMatches) * 100) : 0,
      period,
      updatedAt: acc.latestAtMs > 0 ? new Date(acc.latestAtMs).toISOString() : nowIso
    }));
  });

  return output;
}

/**
 * Defensive frontend deduplication & enrichment for Firestore `leaderboard` documents.
 * Guarantees only one entry per user within the selected period, enriches real name + FF IGN + FF UID,
 * filters out test/admin users, and recalculates clean display ranks.
 */
export function buildCleanLeaderboardRows(
  entries: LeaderboardEntry[],
  period: LeaderboardPeriod,
  users: UserProfile[] = []
): AggregatedLeaderboardEntry[] {
  const userLookup = new Map<string, UserProfile>();
  for (const u of users) {
    const uid = String(u.uid || u.id || '').trim();
    if (uid) userLookup.set(uid, u);
  }

  const deduped = new Map<string, AggregatedLeaderboardEntry>();

  for (const e of entries || []) {
    if (!e) continue;
    if ((e.period || 'all_time') !== period) continue;

    const uid = String(e.userId || '').trim();
    const profile = uid ? userLookup.get(uid) : undefined;
    if (
      isTestOrDummyRecord(e as unknown as Record<string, unknown>) ||
      isTestOrDummyRecord(profile as unknown as Record<string, unknown>)
    ) {
      continue;
    }
    if (
      isAdminAccountRecord(e as unknown as Record<string, unknown>) ||
      isAdminAccountRecord(profile as unknown as Record<string, unknown>)
    ) {
      continue;
    }

    const ffUid = String(profile?.freeFireUid || profile?.ffUid || e.freeFireUid || '—').trim();
    const canonicalKey =
      uid && !uid.startsWith('lb_')
        ? `uid:${uid}`
        : ffUid && ffUid !== '—'
        ? `ff:${ffUid.toLowerCase()}`
        : `id:${e.id}`;

    const realName = String(
      profile?.fullName || e.realName || e.playerName || e.freeFireName || 'Player'
    ).trim();
    const freeFireName = String(
      profile?.freeFireName || profile?.ffName || e.freeFireName || e.playerName || realName || 'Player'
    ).trim();

    const totalMatches = Math.max(0, Number(e.totalMatches || 0) || 0);
    const totalWins = Math.max(0, Number(e.totalWins || 0) || 0);
    const totalKills = Math.max(0, Number(e.totalKills || 0) || 0);
    const totalEarnings = Math.max(0, Number(e.totalEarnings || 0) || 0);

    const candidate: AggregatedLeaderboardEntry = {
      ...e,
      userId: uid || e.id,
      playerName: freeFireName || realName || 'Player',
      realName: realName || freeFireName || 'Player',
      freeFireName: freeFireName || realName || 'Player',
      freeFireUid: ffUid || '—',
      totalMatches,
      totalWins,
      totalKills,
      totalEarnings,
      winRate: totalMatches > 0 ? Math.round((totalWins / totalMatches) * 100) : 0,
      period
    };

    const existing = deduped.get(canonicalKey);
    if (!existing) {
      deduped.set(canonicalKey, candidate);
    } else {
      // Keep the record with higher cumulative earnings/kills/matches or newer timestamp
      const existingScore =
        existing.totalEarnings * 10000 + existing.totalKills * 100 + existing.totalMatches;
      const candidateScore =
        candidate.totalEarnings * 10000 + candidate.totalKills * 100 + candidate.totalMatches;
      if (
        candidateScore > existingScore ||
        (candidateScore === existingScore &&
          parseSafeTimestampMs(candidate.updatedAt) > parseSafeTimestampMs(existing.updatedAt))
      ) {
        deduped.set(canonicalKey, candidate);
      }
    }
  }

  return Array.from(deduped.values())
    .sort((a, b) => {
      if (b.totalEarnings !== a.totalEarnings) return b.totalEarnings - a.totalEarnings;
      if (b.totalKills !== a.totalKills) return b.totalKills - a.totalKills;
      if (b.totalWins !== a.totalWins) return b.totalWins - a.totalWins;
      if (b.totalMatches !== a.totalMatches) return b.totalMatches - a.totalMatches;
      return a.freeFireName.localeCompare(b.freeFireName);
    })
    .map((row, idx) => ({
      ...row,
      rank: idx + 1
    }));
}
