import { Tournament } from '../types';

export type TournamentModeTab = 'BR' | 'CS' | 'Lone Wolf';
export type TournamentSectionTab = TournamentModeTab | 'Free Match' | 'Sunday Special';
export type CreateContextMode = TournamentModeTab | 'Free Match' | 'Sunday Special';
export type RoomModeTab = TournamentModeTab | 'Free Match' | 'Sunday Special';

/**
 * Classifies any tournament document (both legacy "Clash Squad" and new "CS")
 * into one of the 3 primary Esports modes: 'BR', 'CS', or 'Lone Wolf'.
 */
export function getTournamentModeTab(t: Partial<Tournament> | null | undefined): TournamentModeTab {
  if (!t) return 'BR';

  const modeLower = String(t.mode || '').toLowerCase().trim();
  const fmtLower = String(t.format || '').toLowerCase().trim();
  const nameLower = String(t.tournamentName || '').toLowerCase().trim();
  const typeLower = String(t.tournamentType || '').toLowerCase().trim();

  // 1. Check Lone Wolf first
  if (
    modeLower === 'lone wolf' ||
    modeLower === 'lonewolf' ||
    fmtLower.includes('lone wolf') ||
    fmtLower.includes('lonewolf') ||
    fmtLower.includes('lone_wolf') ||
    nameLower.includes('lone wolf') ||
    nameLower.includes('lonewolf')
  ) {
    return 'Lone Wolf';
  }

  // 2. Check CS (Clash Squad)
  if (
    modeLower === 'cs' ||
    modeLower === 'clash squad' ||
    modeLower === 'clash_squad' ||
    typeLower === 'cs' ||
    typeLower === 'clash squad' ||
    fmtLower.includes('clash squad') ||
    fmtLower.includes('clash_squad') ||
    /^cs(\b|_|-)/.test(fmtLower) ||
    /\bcs\s*(1v1|1vs1|2v2|2vs2|4v4|4vs4)\b/.test(fmtLower) ||
    /^cs(\b|_|-)/.test(nameLower) ||
    nameLower.includes('clash squad') ||
    /\bcs\s*(1v1|1vs1|2v2|2vs2|4v4|4vs4)\b/.test(nameLower)
  ) {
    return 'CS';
  }

  // 3. Fallback: 1v1 without BR/Full Map is Lone Wolf
  if (
    typeLower === '1v1' &&
    !fmtLower.includes('br') &&
    !fmtLower.includes('full map') &&
    !nameLower.includes('br') &&
    !nameLower.includes('full map')
  ) {
    return 'Lone Wolf';
  }

  // 4. Default to BR (Battle Royale)
  return 'BR';
}

/**
 * Determines whether a match awards Booyah-only team/solo prizes (no per-kill bounty).
 * Applies to CS and Lone Wolf matches.
 */
export function isBooyahPrizeMatch(t: Partial<Tournament> | null | undefined): boolean {
  if (!t) return false;
  const modeTab = getTournamentModeTab(t);
  if (modeTab === 'CS' || modeTab === 'Lone Wolf') return true;
  return t.perKillReward === 0 && Boolean(t.booyahPrize);
}

/**
 * Returns the number of winning players on a team for CS / Lone Wolf formats:
 * - 1vs1 -> 1 winner
 * - 2vs2 -> 2 winners (prize split 50/50)
 * - 4vs4 -> 4 winners (prize split 25/25/25/25)
 */
export function getWinnerTeamSize(t: Partial<Tournament> | null | undefined): number {
  if (!t) return 1;
  const modeTab = getTournamentModeTab(t);
  if (modeTab === 'BR') return 1;

  const combined = `${t.format || ''} ${t.tournamentName || ''} ${t.tournamentType || ''}`.toLowerCase();

  if (combined.includes('1vs1') || combined.includes('1v1') || combined.includes('solo')) {
    return 1;
  }
  if (combined.includes('2vs2') || combined.includes('2v2') || combined.includes('duo')) {
    return 2;
  }
  if (combined.includes('4vs4') || combined.includes('4v4') || combined.includes('squad')) {
    // Wait: if tournamentType is 'Clash Squad' without 1v1/2v2 in format, check totalSlots
    if (combined.includes('4vs4') || combined.includes('4v4')) return 4;
    if (t.totalSlots === 2) return 1;
    if (t.totalSlots === 4) return 2;
    if (t.totalSlots === 8) return 4;
    return modeTab === 'CS' ? 4 : 2;
  }

  if (t.totalSlots === 2) return 1;
  if (t.totalSlots === 4) return 2;
  if (t.totalSlots === 8) return 4;

  return 1;
}

/**
 * Calculates per-winner share from the total Booyah prize pool.
 * Example: 500 total prize in 2vs2 -> 250 each.
 */
export function calculatePerWinnerPrize(totalPrize: number, winnerCount: number): number {
  const safePrize = Math.max(0, Number(totalPrize) || 0);
  const safeCount = Math.max(1, Number(winnerCount) || 1);
  return Math.round((safePrize / safeCount) * 100) / 100;
}

export interface CsBooyahMetrics {
  autoPrizePool: number;
  effectivePrizePool: number;
  winnerCount: number;
  grossPerWinner: number;
  chargePerUser: number;
  totalCharge: number;
  netWinnerPool: number;
  booyahPrizePerWinner: number;
}

/**
 * Calculator for CS & Lone Wolf matches:
 * - Auto Prize Pool = Entry Fee × Total Slots (editable via customPrizePool)
 * - Winning team size = Total Slots / 2 (e.g. 8 slots -> 4 winners, 4 -> 2, 2 -> 1)
 * - Gross per winner = Effective Prize Pool / Winners (e.g. 400 / 4 = 100)
 * - Total Admin Charge = Charge Per User × Total Slots (e.g. 10 × 8 = 80)
 * - Net Winner Pool = max(0, Effective Prize Pool - Total Charge) (e.g. 400 - 80 = 320)
 * - Booyah Prize (per winner) = Net Winner Pool / Winners (e.g. 320 / 4 = 80)
 */
export function calculateCsBooyahMetrics(params: {
  entryFee: number;
  totalSlots: number;
  winnerCount?: number;
  chargePerUser: number;
  customPrizePool?: number;
}): CsBooyahMetrics {
  const safeEntryFee = Math.max(0, Number(params.entryFee) || 0);
  const safeSlots = Math.max(0, Number(params.totalSlots) || 0);
  const derivedWinners =
    params.winnerCount !== undefined && params.winnerCount > 0
      ? Math.max(1, Math.floor(params.winnerCount))
      : safeSlots >= 2
      ? Math.max(1, Math.floor(safeSlots / 2))
      : 1;
  const safeCharge = Math.max(0, Number(params.chargePerUser) || 0);
  const autoPrizePool = Math.round(safeEntryFee * safeSlots * 100) / 100;
  const effectivePrizePool =
    params.customPrizePool !== undefined
      ? Math.max(0, Number(params.customPrizePool) || 0)
      : autoPrizePool;
  const grossPerWinner = Math.round((effectivePrizePool / derivedWinners) * 100) / 100;
  const totalCharge = Math.round(safeCharge * safeSlots * 100) / 100;
  const netWinnerPool = Math.max(0, Math.round((effectivePrizePool - totalCharge) * 100) / 100);
  const booyahPrizePerWinner = Math.round((netWinnerPool / derivedWinners) * 100) / 100;

  return {
    autoPrizePool,
    effectivePrizePool,
    winnerCount: derivedWinners,
    grossPerWinner,
    chargePerUser: safeCharge,
    totalCharge,
    netWinnerPool,
    booyahPrizePerWinner
  };
}

/**
 * Resolves per-winner Booyah prize and total winning-team payout for both:
 * - New CS/Lone Wolf matches (`booyahPrizeMode === 'per_winner'`), where `booyahPrize` is per-winner (e.g. ₹80)
 * - Legacy CS/Lone Wolf matches (no `booyahPrizeMode`), where `booyahPrize` stored total team prize
 */
export function getBooyahPayoutBreakdown(t: Partial<Tournament> | null | undefined): {
  winnerCount: number;
  prizePool: number;
  perWinner: number;
  totalPayout: number;
  isPerWinnerStored: boolean;
} {
  if (!t) {
    return { winnerCount: 1, prizePool: 0, perWinner: 0, totalPayout: 0, isPerWinnerStored: false };
  }
  const winnerCount = getWinnerTeamSize(t);
  const prizePool = Math.max(0, Number(t.prizePool) || 0);
  const rawBooyah = Math.max(0, Number(t.booyahPrize) || 0);

  if (t.booyahPrizeMode === 'per_winner') {
    const perWinner = rawBooyah;
    const totalPayout = Math.round(perWinner * winnerCount * 100) / 100;
    return { winnerCount, prizePool, perWinner, totalPayout, isPerWinnerStored: true };
  }

  const totalPayout = rawBooyah || prizePool;
  const perWinner = calculatePerWinnerPrize(totalPayout, winnerCount);
  return { winnerCount, prizePool, perWinner, totalPayout, isPerWinnerStored: false };
}

/**
 * Replaces legacy "Clash Squad" strings with "CS" for clean display in UI.
 */
export function formatDisplayName(text?: string | null): string {
  if (!text) return '';
  return String(text).replace(/clash\s*squad/gi, 'CS');
}

export const ALL_TOURNAMENT_MODES: TournamentModeTab[] = ['BR', 'CS', 'Lone Wolf'];

export type TournamentFormatPerm =
  | 'format_br_solo'
  | 'format_br_duo'
  | 'format_br_squad'
  | 'format_cs_1v1'
  | 'format_cs_2v2'
  | 'format_cs_4v4'
  | 'format_lw_1v1'
  | 'format_lw_2v2';

export const ALL_TOURNAMENT_FORMAT_PERMS: TournamentFormatPerm[] = [
  'format_br_solo',
  'format_br_duo',
  'format_br_squad',
  'format_cs_1v1',
  'format_cs_2v2',
  'format_cs_4v4',
  'format_lw_1v1',
  'format_lw_2v2'
];

export type RoomFormatPerm =
  | 'room_br_solo'
  | 'room_br_duo'
  | 'room_br_squad'
  | 'room_cs_1v1'
  | 'room_cs_2v2'
  | 'room_cs_4v4'
  | 'room_lw_1v1'
  | 'room_lw_2v2';

export const ALL_ROOM_FORMAT_PERMS: RoomFormatPerm[] = [
  'room_br_solo',
  'room_br_duo',
  'room_br_squad',
  'room_cs_1v1',
  'room_cs_2v2',
  'room_cs_4v4',
  'room_lw_1v1',
  'room_lw_2v2'
];

export const ROOM_PERM_TO_FORMAT: Record<RoomFormatPerm, TournamentFormatPerm> = {
  room_br_solo: 'format_br_solo',
  room_br_duo: 'format_br_duo',
  room_br_squad: 'format_br_squad',
  room_cs_1v1: 'format_cs_1v1',
  room_cs_2v2: 'format_cs_2v2',
  room_cs_4v4: 'format_cs_4v4',
  room_lw_1v1: 'format_lw_1v1',
  room_lw_2v2: 'format_lw_2v2'
};

export const FORMAT_PERM_META: Record<
  TournamentFormatPerm,
  {
    label: string;
    shortLabel: string;
    mode: TournamentModeTab;
    canonicalFormat: string;
  }
> = {
  format_br_solo: { label: 'BR Solo', shortLabel: 'BR Solo', mode: 'BR', canonicalFormat: 'BR Full Map Solo' },
  format_br_duo: { label: 'BR Duo', shortLabel: 'BR Duo', mode: 'BR', canonicalFormat: 'BR Full Map Duos' },
  format_br_squad: { label: 'BR Squad', shortLabel: 'BR Squad', mode: 'BR', canonicalFormat: 'BR Full Map Squads' },
  format_cs_1v1: { label: 'CS 1vs1', shortLabel: 'CS 1v1', mode: 'CS', canonicalFormat: 'CS 1vs1' },
  format_cs_2v2: { label: 'CS 2vs2', shortLabel: 'CS 2v2', mode: 'CS', canonicalFormat: 'CS 2vs2' },
  format_cs_4v4: { label: 'CS 4vs4', shortLabel: 'CS 4v4', mode: 'CS', canonicalFormat: 'CS 4vs4' },
  format_lw_1v1: { label: 'Lone Wolf 1vs1', shortLabel: 'LW 1v1', mode: 'Lone Wolf', canonicalFormat: 'Lone Wolf 1vs1' },
  format_lw_2v2: { label: 'Lone Wolf 2vs2', shortLabel: 'LW 2v2', mode: 'Lone Wolf', canonicalFormat: 'Lone Wolf 2vs2' }
};

/**
 * Classifies any tournament into its exact granular format permission key:
 * BR Solo / BR Duo / BR Squad / CS 1vs1 / CS 2vs2 / CS 4vs4 / Lone Wolf 1vs1 / Lone Wolf 2vs2.
 */
export function getTournamentFormatKey(t: Partial<Tournament> | null | undefined): TournamentFormatPerm {
  const modeTab = getTournamentModeTab(t);
  const fmtLower = String(t?.format || '').toLowerCase().trim();
  const typeLower = String(t?.tournamentType || '').toLowerCase().trim();
  const nameLower = String(t?.tournamentName || '').toLowerCase().trim();

  if (modeTab === 'Lone Wolf') {
    if (
      fmtLower.includes('2vs2') ||
      fmtLower.includes('2v2') ||
      fmtLower.includes('duo')
    ) {
      return 'format_lw_2v2';
    }
    if (
      fmtLower.includes('1vs1') ||
      fmtLower.includes('1v1') ||
      fmtLower.includes('solo')
    ) {
      return 'format_lw_1v1';
    }
    if (nameLower.includes('2vs2') || nameLower.includes('2v2') || nameLower.includes('duo')) {
      return 'format_lw_2v2';
    }
    if (nameLower.includes('1vs1') || nameLower.includes('1v1') || nameLower.includes('solo')) {
      return 'format_lw_1v1';
    }
    if (typeLower === 'duo' || t?.totalSlots === 4) {
      return 'format_lw_2v2';
    }
    return 'format_lw_1v1';
  }

  if (modeTab === 'CS') {
    if (fmtLower.includes('1vs1') || fmtLower.includes('1v1') || fmtLower.includes('solo')) {
      return 'format_cs_1v1';
    }
    if (fmtLower.includes('2vs2') || fmtLower.includes('2v2') || fmtLower.includes('duo')) {
      return 'format_cs_2v2';
    }
    if (fmtLower.includes('4vs4') || fmtLower.includes('4v4') || fmtLower.includes('squad')) {
      return 'format_cs_4v4';
    }
    if (nameLower.includes('1vs1') || nameLower.includes('1v1')) {
      return 'format_cs_1v1';
    }
    if (nameLower.includes('2vs2') || nameLower.includes('2v2')) {
      return 'format_cs_2v2';
    }
    if (nameLower.includes('4vs4') || nameLower.includes('4v4')) {
      return 'format_cs_4v4';
    }
    if (typeLower === '1v1' || typeLower === 'solo' || t?.totalSlots === 2) {
      return 'format_cs_1v1';
    }
    if (typeLower === 'duo' || t?.totalSlots === 4) {
      return 'format_cs_2v2';
    }
    return 'format_cs_4v4';
  }

  // BR mode: check format string first, then tournamentType, then tournamentName
  if (fmtLower.includes('squad')) return 'format_br_squad';
  if (fmtLower.includes('duo')) return 'format_br_duo';
  if (fmtLower.includes('solo')) return 'format_br_solo';

  if (typeLower === 'solo') return 'format_br_solo';
  if (typeLower === 'duo') return 'format_br_duo';
  if (typeLower === 'squad') return 'format_br_squad';

  if (nameLower.includes('solo')) return 'format_br_solo';
  if (nameLower.includes('duo')) return 'format_br_duo';
  if (nameLower.includes('squad')) return 'format_br_squad';

  return 'format_br_squad';
}

/**
 * Resolves which granular match formats a staff member is authorized to access.
 * - Super Admins or 'all' permission -> all 8 formats.
 * - If any 'mode_*' or 'format_*' permission is assigned -> strictly scoped to ONLY those formats/modes.
 * - Otherwise (legacy staff with generic esports permissions) -> all 8 formats.
 */
export function getAllowedTournamentFormats(
  isSuperAdmin: boolean,
  permissions: string[] = []
): TournamentFormatPerm[] {
  if (isSuperAdmin || permissions.includes('all')) {
    return ALL_TOURNAMENT_FORMAT_PERMS;
  }

  const scoped = new Set<TournamentFormatPerm>();

  // Whole-mode permissions expand to all formats in that mode
  if (permissions.includes('mode_br')) {
    scoped.add('format_br_solo');
    scoped.add('format_br_duo');
    scoped.add('format_br_squad');
  }
  if (permissions.includes('mode_cs')) {
    scoped.add('format_cs_1v1');
    scoped.add('format_cs_2v2');
    scoped.add('format_cs_4v4');
  }
  if (permissions.includes('mode_lone_wolf')) {
    scoped.add('format_lw_1v1');
    scoped.add('format_lw_2v2');
  }

  // Granular format-specific permissions grant ONLY the exact format assigned
  for (const fmtPerm of ALL_TOURNAMENT_FORMAT_PERMS) {
    if (permissions.includes(fmtPerm)) {
      scoped.add(fmtPerm);
    }
  }

  if (scoped.size > 0) {
    return ALL_TOURNAMENT_FORMAT_PERMS.filter((p) => scoped.has(p));
  }

  return ALL_TOURNAMENT_FORMAT_PERMS;
}

/**
 * Returns true if the staff member is restricted to a subset of match formats/modes.
 */
export function isFormatScopedStaff(
  isSuperAdmin: boolean,
  permissions: string[] = []
): boolean {
  if (isSuperAdmin || permissions.includes('all')) return false;
  const allowed = getAllowedTournamentFormats(isSuperAdmin, permissions);
  return allowed.length < ALL_TOURNAMENT_FORMAT_PERMS.length;
}

/**
 * Resolves which Esports modes ('BR' | 'CS' | 'Lone Wolf') a staff member can access,
 * derived from both whole-mode ('mode_*') and granular format ('format_*') permissions.
 */
export function getAllowedTournamentModes(
  isSuperAdmin: boolean,
  permissions: string[] = []
): TournamentModeTab[] {
  if (isSuperAdmin || permissions.includes('all')) {
    return ALL_TOURNAMENT_MODES;
  }

  const allowedFormats = getAllowedTournamentFormats(isSuperAdmin, permissions);
  const modeSet = new Set<TournamentModeTab>(allowedFormats.map((f) => FORMAT_PERM_META[f].mode));
  const modes = ALL_TOURNAMENT_MODES.filter((m) => modeSet.has(m));
  return modes.length > 0 ? modes : ALL_TOURNAMENT_MODES;
}

/**
 * Checks whether the current staff member is authorized to view/edit/manage Room ID & Pass
 * or distribute prizes for the given tournament.
 */
export function canStaffAccessTournament(
  t: Partial<Tournament> | null | undefined,
  isSuperAdmin: boolean,
  permissions: string[] = []
): boolean {
  if (isSuperAdmin || permissions.includes('all')) return true;
  const allowedFormats = getAllowedTournamentFormats(isSuperAdmin, permissions);
  const fmtKey = getTournamentFormatKey(t);
  return allowedFormats.includes(fmtKey);
}

/**
 * Checks whether a format dropdown string (e.g. 'BR Full Map Solo', 'CS 2vs2') is allowed.
 */
export function canStaffAccessFormatValue(
  formatValue: string,
  isSuperAdmin: boolean,
  permissions: string[] = []
): boolean {
  return canStaffAccessTournament({ format: formatValue }, isSuperAdmin, permissions);
}

/**
 * Picks the default canonical format string for a given mode respecting allowedFormats.
 */
export function getDefaultFormatForMode(
  mode: TournamentModeTab,
  allowedFormats: TournamentFormatPerm[]
): string {
  const modeFormats = allowedFormats.filter((f) => FORMAT_PERM_META[f].mode === mode);
  if (mode === 'BR') {
    if (modeFormats.includes('format_br_squad')) return 'BR Full Map Squads';
    if (modeFormats.length > 0) return FORMAT_PERM_META[modeFormats[0]].canonicalFormat;
    return 'BR Full Map Squads';
  }
  if (mode === 'CS') {
    if (modeFormats.includes('format_cs_2v2')) return 'CS 2vs2';
    if (modeFormats.length > 0) return FORMAT_PERM_META[modeFormats[0]].canonicalFormat;
    return 'CS 2vs2';
  }
  if (modeFormats.includes('format_lw_1v1')) return 'Lone Wolf 1vs1';
  if (modeFormats.length > 0) return FORMAT_PERM_META[modeFormats[0]].canonicalFormat;
  return 'Lone Wolf 1vs1';
}

/**
 * Human-readable summary of a staff member's assigned format permissions (e.g., "BR Solo Only" or "BR Solo, CS 2vs2").
 */
export function getAllowedFormatLabelsSummary(
  isSuperAdmin: boolean,
  permissions: string[] = []
): string {
  const allowed = getAllowedTournamentFormats(isSuperAdmin, permissions);
  if (allowed.length === ALL_TOURNAMENT_FORMAT_PERMS.length) {
    return 'All Formats';
  }
  const labels = allowed.map((f) => FORMAT_PERM_META[f].label);
  return labels.length === 1 ? `${labels[0]} Only` : labels.join(', ');
}

/**
 * Resolves which granular match formats a staff member is authorized to manage Room ID & Password for.
 * - Super Admins or 'all' permission -> all 8 formats.
 * - If any explicit 'room_*' format permission is assigned (e.g., 'room_br_solo', 'room_cs_2v2') ->
 *   strictly scoped to ONLY those assigned room format(s).
 * - Otherwise -> inherits from getAllowedTournamentFormats (supporting 'manage_rooms' + 'format_*' / 'mode_*').
 */
export function getAllowedRoomFormats(
  isSuperAdmin: boolean,
  permissions: string[] = []
): TournamentFormatPerm[] {
  if (isSuperAdmin || permissions.includes('all')) {
    return ALL_TOURNAMENT_FORMAT_PERMS;
  }

  const roomScoped = new Set<TournamentFormatPerm>();
  for (const roomPerm of ALL_ROOM_FORMAT_PERMS) {
    if (permissions.includes(roomPerm)) {
      roomScoped.add(ROOM_PERM_TO_FORMAT[roomPerm]);
    }
  }

  if (roomScoped.size > 0) {
    return ALL_TOURNAMENT_FORMAT_PERMS.filter((f) => roomScoped.has(f));
  }

  return getAllowedTournamentFormats(isSuperAdmin, permissions);
}

/**
 * Resolves which Esports modes ('BR' | 'CS' | 'Lone Wolf') a staff member can access in Room ID & Passwords.
 */
export function getAllowedRoomModes(
  isSuperAdmin: boolean,
  permissions: string[] = []
): TournamentModeTab[] {
  if (isSuperAdmin || permissions.includes('all')) {
    return ALL_TOURNAMENT_MODES;
  }
  const allowedFormats = getAllowedRoomFormats(isSuperAdmin, permissions);
  const modeSet = new Set<TournamentModeTab>(allowedFormats.map((f) => FORMAT_PERM_META[f].mode));
  const modes = ALL_TOURNAMENT_MODES.filter((m) => modeSet.has(m));
  return modes.length > 0 ? modes : ALL_TOURNAMENT_MODES;
}

/**
 * Checks whether the current staff member is authorized to view/edit/release Room ID & Password for a tournament.
 */
export function canStaffAccessRoomTournament(
  t: Partial<Tournament> | null | undefined,
  isSuperAdmin: boolean,
  permissions: string[] = []
): boolean {
  if (isSuperAdmin || permissions.includes('all')) return true;
  const allowedFormats = getAllowedRoomFormats(isSuperAdmin, permissions);
  const fmtKey = getTournamentFormatKey(t);
  return allowedFormats.includes(fmtKey);
}

/**
 * Returns true if the staff member's Room ID & Password access is scoped to a subset of formats.
 */
export function isRoomFormatScopedStaff(
  isSuperAdmin: boolean,
  permissions: string[] = []
): boolean {
  if (isSuperAdmin || permissions.includes('all')) return false;
  const allowed = getAllowedRoomFormats(isSuperAdmin, permissions);
  return allowed.length < ALL_TOURNAMENT_FORMAT_PERMS.length;
}

/**
 * Human-readable summary of a staff member's Room ID & Password format scope.
 */
export function getAllowedRoomFormatLabelsSummary(
  isSuperAdmin: boolean,
  permissions: string[] = []
): string {
  const allowed = getAllowedRoomFormats(isSuperAdmin, permissions);
  if (allowed.length === ALL_TOURNAMENT_FORMAT_PERMS.length) {
    return 'All Formats';
  }
  const labels = allowed.map((f) => FORMAT_PERM_META[f].label);
  return labels.length === 1 ? `${labels[0]} Only` : labels.join(', ');
}


/**
 * Checks whether a tournament belongs to the Free Match category
 * (explicit isFreeMatch / matchCategory === 'free_match', or entryFee === 0).
 */
export function isFreeMatchTournament(t: Partial<Tournament> | null | undefined): boolean {
  if (!t) return false;
  if (t.isFreeMatch === true) return true;
  const cat = String(t.matchCategory || '').toLowerCase().trim();
  if (cat === 'free_match' || cat === 'free') return true;
  const fee = Number(t.entryFee);
  if (!isNaN(fee) && fee === 0) return true;
  const tag = String(t.specialTag || '').toLowerCase();
  if (tag.includes('free match')) return true;
  return false;
}

/**
 * Checks whether a tournament belongs to the Sunday Special category.
 */
export function isSundaySpecialTournament(t: Partial<Tournament> | null | undefined): boolean {
  if (!t) return false;
  if (t.isSundaySpecial === true) return true;
  const cat = String(t.matchCategory || '').toLowerCase().trim();
  if (cat === 'sunday_special' || cat === 'sunday') return true;
  const tag = String(t.specialTag || '').toLowerCase();
  const name = String(t.tournamentName || '').toLowerCase();
  const mode = String(t.mode || '').toLowerCase();
  return (
    tag.includes('sunday') ||
    name.includes('sunday special') ||
    name.includes('sunday spisal') ||
    mode.includes('sunday')
  );
}

/**
 * Only Free Match or Sunday Special matches can be set LIVE without Room ID & Password.
 * Regular Paid Matches must always have Room ID & Password before going LIVE.
 */
export function canGoLiveWithoutRoom(t: Partial<Tournament> | null | undefined): boolean {
  return isFreeMatchTournament(t) || isSundaySpecialTournament(t);
}

