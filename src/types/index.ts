export type AdminRole = 
  | 'super_admin' 
  | 'admin'
  | 'tournament_manager' 
  | 'prize_manager'
  | 'finance_manager' 
  | 'support_manager' 
  | 'custom_staff'
  | 'staff';

export interface AdminUser {
  uid: string;
  email: string;
  name: string;
  role: AdminRole;
  active?: boolean;
  permissions: string[];
  twoStepCode?: string;
  createdAt: string;
}

export type AccountStatus = 'active' | 'blocked' | 'suspended';
export type KycStatus = 'not_submitted' | 'pending' | 'verified' | 'rejected';

export interface UserProfile {
  id?: string;
  uid: string;
  fullName: string;
  email: string;
  freeFireName: string;
  freeFireUid: string;
  ffName?: string;
  ffUid?: string;
  ign?: string;
  userName?: string;
  phone?: string;
  accountStatus: AccountStatus;
  kycStatus: KycStatus;
  totalMatches: number;
  blockReason?: string;
  blockedAt?: string;
  blockedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export type TournamentType = 'Solo' | 'Duo' | 'Squad' | '1v1' | 'CS' | 'Clash Squad' | 'Custom Match';

export type MatchFormat = 
  | 'BR Full map solo'
  | 'BR Full map duos'
  | 'BR Full map squads'
  | 'BR Full map 1vs squads'
  | 'BR Full map 1vs1'
  | 'BR Full map 2vs2'
  | 'BR Full map 4vs4'
  | 'CS 1vs1'
  | 'CS 2vs2'
  | 'CS 4vs4'
  | 'clash squad 1vs1'
  | 'clash squad 2vs2'
  | 'clash squad 4vs4'
  | 'lone wolf 1vs1'
  | 'lone wolf 2vs2'
  | 'BR Full Map Solo'
  | 'BR Full Map Duos'
  | 'BR Full Map Squads'
  | 'BR Full Map 1vs1'
  | 'BR Full Map 2vs2'
  | 'BR Full Map 4vs4'
  | 'Clash Squad 1vs1'
  | 'Clash Squad 2vs2'
  | 'Clash Squad 4vs4'
  | 'Lone Wolf 1vs1'
  | 'Lone Wolf 2vs2';

export type TournamentStatus = 
  | 'Draft' 
  | 'Upcoming' 
  | 'Registration Open' 
  | 'Full' 
  | 'Live' 
  | 'Completed' 
  | 'Cancelled';

export interface Tournament {
  id: string;
  tournamentName: string;
  description: string;
  posterUrl: string;
  gameName: string;
  gameTitle?: string;
  mode?: string;
  format?: MatchFormat | string;
  map?: string;
  mapName: string;
  tournamentType: TournamentType;
  matchNumber?: number;
  matchDate: string;
  matchTime: string;
  registrationDeadline: string;
  scheduledTime?: string;
  entryFee: number;
  prizePool: number;
  booyahPrize?: number;
  booyahPrizeEnabled?: boolean;
  booyahPrizeMode?: 'per_winner' | 'total_team';
  platformChargePerUser?: number;
  perKillReward: number;
  totalSlots: number;
  registeredCount: number;
  tournamentStatus: TournamentStatus;
  status?: string;
  matchStatus?: string;
  matchRules: string;
  roomId?: string;
  roomPassword?: string;
  isRoomReleased?: boolean;
  isFreeMatch?: boolean;
  isSundaySpecial?: boolean;
  matchCategory?: 'regular' | 'free_match' | 'sunday_special';
  specialTag?: string;
  cancellationReason?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export type SlideBannerTargetType = 'none' | 'tournament' | 'mode' | 'external_url';

export interface SlideBanner {
  id: string;
  bannerId: string;
  title: string;
  subtitle?: string;
  badgeText?: string;
  buttonText?: string;
  linkUrl?: string;
  imageUrl: string;
  targetType: SlideBannerTargetType;
  targetValue?: string;
  targetLabel?: string;
  displayOrder: number;
  isActive: boolean;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TournamentRoom {
  tournamentId: string;
  roomId: string;
  roomPassword: string;
  releaseDateTime: string;
  matchStartTime: string;
  isReleased: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface Registration {
  id: string;
  tournamentId: string;
  userId: string;
  playerName: string;
  freeFireUid: string;
  teamName?: string;
  slotNumber: number;
  entryFeePaid: number;
  paymentReference?: string;
  status: 'confirmed' | 'cancelled' | 'refunded';
  registeredAt: string;
}

export interface JoinedParticipant {
  id: string;
  tournamentId: string;
  userId: string;
  uid?: string;
  playerName: string;
  userName?: string;
  fullName?: string;
  freeFireName: string;
  ffName?: string;
  freeFireUid: string;
  ffUid?: string;
  email: string;
  joinedAt: string;
  matchName: string;
  entryFee: number;
  entryFeePaid?: number;
  status: string;
  slotNumber?: number;
  teamName?: string;
  kills?: number;
  totalPrize?: number;
}

export interface Wallet {
  userId: string;
  mainBalance: number;
  bonusBalance: number;
  winningBalance: number;
  totalDeposits: number;
  totalWithdrawals: number;
  updatedAt: string;
}

export type TransactionType = 
  | 'Deposit'
  | 'Entry Fee'
  | 'Prize Reward'
  | 'Kill Reward'
  | 'Referral Bonus'
  | 'Promo Code Reward'
  | 'Spin & Win Reward'
  | 'Withdrawal Reserve'
  | 'Withdrawal Payment'
  | 'Withdrawal Refund'
  | 'Deposit Refund'
  | 'Admin Adjustment';

export interface Transaction {
  id: string;
  transactionId: string;
  userId: string;
  userEmail?: string;
  amount: number;
  walletType: 'main' | 'bonus' | 'winning';
  transactionType: TransactionType;
  previousBalance: number;
  newBalance: number;
  status: 'successful' | 'pending' | 'failed' | 'reversed';
  reference: string;
  relatedId?: string;
  createdBy?: string;
  timestamp: string;
}

export function isCreditTransaction(
  txn: Pick<Transaction, 'transactionType' | 'reference' | 'previousBalance' | 'newBalance'> & { amount?: number }
): boolean {
  const typeStr = String(txn.transactionType || '').trim();
  const typeLower = typeStr.toLowerCase();
  const refLower = String(txn.reference || '').toLowerCase();

  // 1. Explicit refunds are always credits (+ green)
  if (
    typeStr === 'Withdrawal Refund' ||
    typeStr === 'Deposit Refund' ||
    typeLower.includes('refund') ||
    refLower.includes('refund')
  ) {
    return true;
  }

  // 2. Match Join / Entry Fee & Withdrawals are ALWAYS debits (- red)
  if (
    typeStr === 'Entry Fee' ||
    typeStr === 'Withdrawal Payment' ||
    typeStr === 'Withdrawal Reserve' ||
    typeLower.includes('entry') ||
    typeLower.includes('join') ||
    typeLower.includes('match_fee') ||
    typeLower.includes('withdraw') ||
    typeLower.includes('debit') ||
    typeLower.includes('deduct') ||
    refLower.includes('joined match') ||
    refLower.includes('match join') ||
    refLower.includes('entry fee') ||
    refLower.includes('joined tournament') ||
    refLower.includes('tournament join') ||
    refLower.includes('tournament entry') ||
    refLower.includes('withdraw')
  ) {
    return false;
  }

  // 3. Explicit credits (+ green) including Promo Code Reward, Deposit, Rewards & Bonuses
  if (
    [
      'Deposit',
      'Prize Reward',
      'Kill Reward',
      'Referral Bonus',
      'Promo Code Reward',
      'Spin & Win Reward'
    ].includes(typeStr) ||
    typeLower.includes('promo') ||
    typeLower.includes('reward') ||
    typeLower.includes('bonus') ||
    typeLower.includes('deposit') ||
    typeLower.includes('prize') ||
    typeLower.includes('kill') ||
    typeLower.includes('credit') ||
    refLower.includes('promo code')
  ) {
    return true;
  }

  // 4. Admin Adjustment: debit if negative/deducted, otherwise credit if balance increased
  if (typeStr === 'Admin Adjustment') {
    if (Number(txn.amount || 0) < 0) return false;
    if (
      refLower.includes('deduct') ||
      refLower.includes('debit') ||
      refLower.includes('penalty') ||
      refLower.includes('minus')
    ) {
      return false;
    }
    return Number(txn.newBalance || 0) >= Number(txn.previousBalance || 0);
  }

  return false;
}

export type PaymentOrderStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';

export interface PaymentOrder {
  id: string;
  internalTxnId: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  freeFireName?: string;
  freeFireUid?: string;
  provider?: 'MANUAL_UPI' | 'LUMOUPI' | 'PAYU' | 'RAZORPAY' | 'CASHFREE' | 'UPI' | string;
  gatewayName?: string;
  orderId: string;
  paymentId?: string;
  providerReferenceId?: string;
  utrNumber?: string;
  customerMobile?: string;
  paymentUrl?: string;
  cfOrderId?: string;
  paymentSessionId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  payuTxnId?: string;
  payuMihpayId?: string;
  checkoutPayload?: Record<string, unknown>;
  amount: number;
  currency: string;
  paymentMethod?: string;
  status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';
  orderStatus?: PaymentOrderStatus;
  rawStatus?: string;
  creditedToWallet?: boolean;
  verificationStatus?: 'UNVERIFIED' | 'VERIFIED' | 'FAILED' | 'ALREADY_CREDITED';
  failureReason?: string;
  signatureVerified: boolean;
  webhookProcessed: boolean;
  webhookEvent?: string;
  verificationSource?: string;
  createdAt: string;
  verifiedAt?: string;
  updatedAt?: string;
}

export interface DepositRequest {
  id: string;
  requestId: string;
  transactionId?: string;
  providerReferenceId?: string;
  userId: string;
  userEmail: string;
  userName?: string;
  userPhone?: string;
  freeFireName?: string;
  freeFireUid?: string;
  amount: number;
  utrNumber: string;
  screenshotUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  approvalStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  rawStatus?: string;
  adminRemark?: string;
  rejectionReason?: string;
  processedBy?: string;
  processedAt?: string;
  verifiedAt?: string;
  creditedAt?: string;
  verificationSource?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  approvedBy?: string;
  approvedByEmail?: string;
  approvedAt?: string;
  rejectedBy?: string;
  rejectedByEmail?: string;
  rejectedAt?: string;
  balanceCredited?: boolean;
  createdAt: string;
  updatedAt?: string;
  timestampMillis?: number;
  paymentMethod?: string;
  sourceCollection?: string;
  screenshotStoragePath?: string;
  raw?: Record<string, unknown>;
}

export type ActivePaymentGateway =
  | 'manual_upi'
  | 'lumoupi'
  | 'payu'
  | 'razorpay'
  | 'cashfree'
  | 'none';

export type PaymentGatewayEnvironment = 'sandbox' | 'production';

export type PaymentGatewayConnectionStatus = 'untested' | 'connected' | 'error';

export type LumoupiConnectionStatus = PaymentGatewayConnectionStatus;

export interface PaymentGatewayControlState {
  activePaymentGateway: ActivePaymentGateway;
  manualUpiEnabled: boolean;
  lumoupiEnabled?: boolean;
  payuEnabled?: boolean;
  razorpayEnabled?: boolean;
  cashfreeEnabled?: boolean;
  updatedAt?: string;
  updatedBy?: string;
}

export interface LumoupiSettings {
  enabled: boolean;
  lumoupiEnabled?: boolean;
  activePaymentGateway?: ActivePaymentGateway;
  merchantId: string;
  publicKey: string;
  hasSecretKey: boolean;
  secretKeyMasked?: string;
  redirectUrl: string;
  webhookUrl?: string;
  apiBaseUrl: string;
  minDeposit: number;
  maxDeposit: number;
  connectionStatus: PaymentGatewayConnectionStatus;
  connectionMessage?: string;
  lastTestedAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface PayuSettings {
  enabled: boolean;
  payuEnabled?: boolean;
  activePaymentGateway?: ActivePaymentGateway;
  environment: PaymentGatewayEnvironment;
  merchantKey: string;
  merchantId?: string;
  hasSecretKey: boolean;
  secretKeyMasked?: string;
  redirectUrl: string;
  callbackUrl?: string;
  webhookUrl?: string;
  apiBaseUrl: string;
  minDeposit: number;
  maxDeposit: number;
  connectionStatus: PaymentGatewayConnectionStatus;
  connectionMessage?: string;
  lastTestedAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface RazorpaySettings {
  enabled: boolean;
  razorpayEnabled?: boolean;
  activePaymentGateway?: ActivePaymentGateway;
  environment: PaymentGatewayEnvironment;
  keyId: string;
  hasSecretKey: boolean;
  secretKeyMasked?: string;
  hasWebhookSecret: boolean;
  webhookSecretMasked?: string;
  redirectUrl: string;
  webhookUrl?: string;
  apiBaseUrl: string;
  minDeposit: number;
  maxDeposit: number;
  connectionStatus: PaymentGatewayConnectionStatus;
  connectionMessage?: string;
  lastTestedAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface CashfreeSettings {
  enabled: boolean;
  cashfreeEnabled?: boolean;
  activePaymentGateway?: ActivePaymentGateway;
  environment: PaymentGatewayEnvironment;
  appId: string;
  hasSecretKey: boolean;
  secretKeyMasked?: string;
  hasWebhookSecret: boolean;
  webhookSecretMasked?: string;
  apiVersion: string;
  redirectUrl: string;
  webhookUrl?: string;
  apiBaseUrl: string;
  minDeposit: number;
  maxDeposit: number;
  connectionStatus: PaymentGatewayConnectionStatus;
  connectionMessage?: string;
  lastTestedAt?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ManualUpiDiagnosticError {
  message: string;
  detail?: string;
  httpStatus?: number;
  errorCode?: string;
  failedAt: string;
}

export interface ManualUpiSyncDiagnostics {
  projectId: string;
  databaseId: string;
  verifiedPaths: string[];
  manualUpiDocExists: boolean;
  globalDocExists: boolean;
  qrUrlIsHttps: boolean;
  lastVerifiedAt: string;
  savedMinDeposit?: number;
  savedMaxDeposit?: number;
  lastError?: ManualUpiDiagnosticError | null;
}

export interface ManualUpiSettings {
  upiId: string;
  upiName: string;
  accountName?: string;
  merchantName?: string;
  qrCodeUrl: string;
  qrImageUrl?: string;
  upiQrUrl?: string;
  qrImages?: string[];
  paymentInstructions: string;
  instructions?: string;
  supportEmail?: string;
  supportContact?: string;
  minDeposit: number;
  maxDeposit: number;
  enabled?: boolean;
  enableManualDeposit: boolean;
  manualUpiEnabled?: boolean;
  activePaymentGateway?: ActivePaymentGateway;
  updatedAt?: string;
  updatedBy?: string;
  syncDiagnostics?: ManualUpiSyncDiagnostics;
}

export interface WithdrawalRequest {
  id: string;
  requestId: string;
  userId: string;
  userEmail?: string;
  userName?: string;
  freeFireName?: string;
  freeFireUid?: string;
  amount: number;
  paymentMethod?: string;
  upiId: string;
  accountHolderName: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  bankName?: string;
  sourceCollection?: string;
  transactionId?: string;
  payoutProcessed?: boolean;
  refundProcessed?: boolean;
  kycVerified: boolean;
  status: 'pending' | 'processing' | 'approved' | 'paid' | 'rejected';
  paymentReference?: string;
  rejectionReason?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  createdAt: string;
}

export interface TournamentResult {
  id: string;
  resultId: string;
  tournamentId: string;
  userId: string;
  playerName: string;
  freeFireUid: string;
  submittedKills: number;
  verifiedKills: number;
  rank: number;
  screenshotUrl: string;
  tournamentName?: string;
  freeFireName?: string;
  perKillReward?: number;
  rankReward: number;
  killReward: number;
  totalReward: number;
  status: 'pending' | 'approved' | 'rejected';
  reviewNotes?: string;
  payoutProcessed: boolean;
  reviewedBy?: string;
  reviewedAt?: string;
  submittedAt: string;
}

export interface TournamentPlayerScore {
  userId: string;
  freeFireName: string;
  freeFireUid: string;
  kills: number;
  perKillReward: number;
  positionPrize: number;
  finalPrize: number;
  payoutStatus: 'Paid' | 'Unpaid' | 'Pending';
  rank?: number;
}


export interface LeaderboardEntry {
  id: string;
  userId: string;
  playerName: string;
  realName?: string;
  freeFireName?: string;
  freeFireUid: string;
  rank: number;
  totalMatches: number;
  totalWins: number;
  totalKills: number;
  totalEarnings: number;
  period: 'all_time' | 'monthly' | 'weekly' | 'daily';
  updatedAt: string;
}

export type AnnouncementType =
  | 'broadcast'
  | 'general'
  | 'tournament'
  | 'maintenance'
  | 'reward'
  | 'wallet'
  | 'system'
  | 'match';
export type AnnouncementTarget = 'all' | 'specific_user' | 'match_players';

export interface FcmPushResult {
  sentCount: number;
  failedCount: number;
  invalidTokenCount: number;
  tokensFound?: number;
  targetUserCount?: number;
  fcmError?: string;
}

export interface Announcement {
  id: string;
  announcementId: string;
  title: string;
  message: string;
  type: AnnouncementType;
  target?: AnnouncementTarget;
  targetUserId?: string;
  targetUserName?: string;
  targetTournamentId?: string;
  targetTournamentName?: string;
  targetScreen?: string;
  targetId?: string;
  tournamentId?: string;
  eventId?: string;
  priority: 'normal' | 'high' | 'urgent';
  status: 'draft' | 'published' | 'archived';
  isPublished?: boolean;
  isActive?: boolean;
  scheduledAt?: string;
  publishedAt?: string | null;
  expiresAt?: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt?: string;
}

export interface AppSettings {
  appName: string;
  logoUrl: string;
  primaryColor: string;
  secondaryColor: string;
  minDeposit: number;
  minWithdrawal: number;
  referralBonus?: number;
  supportEmail: string;
  supportTelegram: string;
  supportInstagram: string;
  appVersion: string;
  maintenanceMode: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface SupportTicketReply {
  id: string;
  sender: 'user' | 'admin';
  senderUid?: string;
  senderName: string;
  message: string;
  timestamp: string;
  isInternal?: boolean;
}

export interface SupportTicket {
  id: string;
  ticketId: string;
  sourceCollection?: string;
  userId: string;
  userEmail: string;
  userName?: string;
  freeFireName?: string;
  freeFireUid?: string;
  subject: string;
  category: 'Deposit Issue' | 'Withdrawal Issue' | 'Match Issue' | 'Account Issue' | 'Other';
  message: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  replies: SupportTicketReply[];
  adminReply?: string;
  repliedAt?: string;
  repliedBy?: string;
  closedAt?: string;
  closedBy?: string;
  lastMessageAt?: string;
  lastSender?: 'user' | 'admin';
  unreadByAdmin?: boolean;
  assignedTo?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminNotificationAlert {
  id: string;
  type: 'match_15min' | 'support_message' | 'support_ticket' | 'deposit_pending';
  title: string;
  message: string;
  tournamentId?: string;
  tournamentName?: string;
  scheduledStartTime?: string;
  ticketId?: string;
  userId?: string;
  userName?: string;
  read: boolean;
  createdAt: string;
  source?: 'server_scheduler' | 'firestore' | 'live';
}

export interface AuditLog {
  id: string;
  auditId: string;
  adminUid: string;
  adminEmail: string;
  actionType: string;
  targetRecordId: string;
  targetCollection: string;
  previousValues?: Record<string, unknown>;
  updatedValues?: Record<string, unknown>;
  reason?: string;
  timestamp: string;
}

// ----------------- DYNAMIC APP CONTENT (SUPPORT & POLICIES) -----------------
export type ContentSection = 'support' | 'legal';
export type ContentType = 'rich_text' | 'external_link' | 'internal_page' | 'contact';
export type ContentStatus = 'published' | 'draft' | 'hidden';
export type ContentOpenIn = 'app_screen' | 'browser' | 'external_link';

export interface AppContentItem {
  id: string;
  title: string;
  section: ContentSection;
  description?: string;
  icon: string;
  contentType: ContentType;
  content: string;
  externalUrl?: string;
  contactType?: 'whatsapp' | 'email' | 'telegram' | 'phone';
  contactValue?: string;
  status: ContentStatus;
  displayOrder: number;
  openIn: ContentOpenIn;
  createdAt: string;
  updatedAt: string;
  lastUpdatedByAdmin?: string;
}

// ----------------- DYNAMIC CONTENT MANAGEMENT -----------------
export type SupportActionType = 'chat' | 'ticket' | 'whatsapp' | 'email' | 'url' | 'internal';

export interface SupportItem {
  id: string;
  title: string;
  description: string;
  icon: string;
  logoUrl?: string;
  buttonText: string;
  actionType: SupportActionType;
  actionValue: string;
  enabled: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export type SocialChannelPlatform = 'telegram' | 'youtube' | 'instagram' | 'discord' | 'whatsapp' | 'facebook' | 'twitter' | 'custom';

export interface SocialChannel {
  id: string;
  name: string;
  description: string;
  platform: SocialChannelPlatform;
  icon: string;
  logoUrl?: string;
  buttonText: string;
  url: string;
  enabled: boolean;
  displayOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface LegalPolicy {
  id: string;
  title: string;
  description: string;
  icon: string;
  logoUrl?: string;
  content: string;
  enabled: boolean;
  displayOrder: number;
  lastUpdatedDate: string;
  createdAt: string;
  updatedAt: string;
}

// ----------------- PROMO CODE MANAGEMENT -----------------
export type PromoBalanceType = 'bonus' | 'main' | 'winning';
export type PromoEligibility = 'all' | 'new' | 'existing';
export type PromoAutoStatus = 'upcoming' | 'active' | 'disabled' | 'expired' | 'fully_used';

export interface PromoCode {
  id: string;
  code: string;
  normalizedCode: string;
  rewardType: 'fixed_amount';
  rewardAmount: number;
  balanceType: PromoBalanceType;
  maxRedemptions: number;
  redemptionCount: number;
  maxUsesPerUser: number;
  minimumDeposit: number;
  eligibility: PromoEligibility;
  startAt: string;
  expiresAt: string;
  enabled: boolean;
  description?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface PromoRedemption {
  id: string;
  promoCodeId: string;
  code: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  freeFireName?: string;
  freeFireUid?: string;
  rewardAmount: number;
  balanceType: PromoBalanceType;
  transactionId: string;
  status: 'successful' | 'failed' | 'reversed';
  redeemedAt: string;
}

export function getPromoAutoStatus(promo: PromoCode): PromoAutoStatus {
  if (!promo.enabled) return 'disabled';
  const now = Date.now();
  const startRaw = promo.startAt ? String(promo.startAt).trim() : '';
  const expiryRaw = promo.expiresAt ? String(promo.expiresAt).trim() : '';

  const startParsed = startRaw ? new Date(startRaw).getTime() : 0;
  const start = isNaN(startParsed) ? 0 : startParsed;

  const expiryIso = /^\d{4}-\d{2}-\d{2}$/.test(expiryRaw) ? `${expiryRaw}T23:59:59.999Z` : expiryRaw;
  const expiryParsed = expiryIso ? new Date(expiryIso).getTime() : Infinity;
  const expiry = isNaN(expiryParsed) ? Infinity : expiryParsed;

  if (promo.maxRedemptions > 0 && promo.redemptionCount >= promo.maxRedemptions) {
    return 'fully_used';
  }
  if (now > expiry) {
    return 'expired';
  }
  if (start > 0 && now + 60000 < start) {
    return 'upcoming';
  }
  return 'active';
}

// ----------------- TELEGRAM CHANNEL & PROMO CODE ANNOUNCEMENTS -----------------
export interface TelegramPromoAnnouncement {
  id: string;
  announcementId: string;
  message: string;
  isActive: boolean;
  active: boolean;
  enabled: boolean;
  status: 'active' | 'inactive';
  displayOrder: number;
  order: number;
  createdAt: string;
  updatedAt: string;
}

export interface TelegramPromoSettings {
  promotionEnabled: boolean;
  isActive: boolean;
  active: boolean;
  enabled: boolean;
  channelName: string;
  telegramChannelName: string;
  channelLink: string;
  telegramChannelLink: string;
  telegramUrl: string;
  announcements: TelegramPromoAnnouncement[];
  activeAnnouncements: TelegramPromoAnnouncement[];
  updatedAt: string;
  updatedBy: string;
}

// ----------------- GOOGLE ADMOB CONFIGURATION -----------------
export type AdMobBannerPosition = 'bottom' | 'top';

export interface AdMobSettings {
  adsEnabled: boolean;
  testMode: boolean;
  admobAppId: string;
  publisherId: string;

  bannerEnabled: boolean;
  bannerAdUnitId: string;
  bannerPosition: AdMobBannerPosition;

  interstitialEnabled: boolean;
  interstitialAdUnitId: string;
  interstitialIntervalSeconds: number;
  interstitialClickInterval: number;

  rewardedEnabled: boolean;
  rewardedAdUnitId: string;
  rewardedBonusAmount: number;
  dailyRewardedLimit: number;

  nativeEnabled: boolean;
  nativeAdUnitId: string;
  nativeAdFrequency: number;

  appOpenEnabled: boolean;
  appOpenAdUnitId: string;
  appOpenCooldownMinutes: number;

  // Screen-level placement controls
  showOnHome: boolean;
  showOnTournamentDetails: boolean;
  showInterstitialOnJoin: boolean;
  showOnWallet: boolean;
  showNativeInList: boolean;
  showRewardedForEarn: boolean;

  updatedAt: string;
  updatedBy: string;
}

// ----------------- DPDP PRIVACY & DATA REQUEST MANAGEMENT -----------------
export type PrivacyRequestType = 'ACCESS' | 'CORRECTION' | 'DELETION' | string;

export type PrivacyRequestStatus =
  | 'pending'
  | 'processing'
  | 'completed'
  | 'rejected'
  | 'clarification_requested';

export type PrivacyPermission =
  | 'privacy_view'
  | 'privacy_process'
  | 'privacy_export'
  | 'privacy_delete';

export interface PrivacyProcessingEvent {
  action: string;
  status?: PrivacyRequestStatus;
  adminId: string;
  adminEmail: string;
  timestamp: string;
  note?: string;
  reason?: string;
}

export interface DataRequest {
  id: string;
  requestId: string;
  userId: string;
  freeFireName: string;
  freeFireUid: string;
  userName?: string;
  userEmail?: string;
  requestType: PrivacyRequestType;
  status: PrivacyRequestStatus;
  description: string;
  reason?: string;
  correctionField?: string;
  currentValue?: string;
  requestedValue?: string;
  assignedAdmin?: string;
  assignedAdminUid?: string;
  rejectionReason?: string;
  clarificationNote?: string;
  exportGeneratedAt?: string;
  exportSummary?: Record<string, number>;
  deletionSummary?: {
    authDisabled: boolean;
    authStatusNote: string;
    erasedCollections: string[];
    retainedCategories: string[];
    processedAt: string;
  };
  processingHistory: PrivacyProcessingEvent[];
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface UserConsentRecord {
  id: string;
  userId: string;
  consentVersion: string;
  privacyPolicyAccepted: boolean;
  termsAccepted: boolean;
  marketingConsent: boolean;
  notificationConsent: boolean;
  acceptedAt: string;
  updatedAt: string;
  withdrawnAt?: string | null;
}

export type PrivacyAuditAction =
  | 'REQUEST_CREATED'
  | 'REQUEST_VIEWED'
  | 'REQUEST_PROCESSING'
  | 'REQUEST_COMPLETED'
  | 'REQUEST_REJECTED'
  | 'DATA_EXPORTED'
  | 'CORRECTION_APPROVED'
  | 'CORRECTION_REJECTED'
  | 'CORRECTION_CLARIFICATION_REQUESTED'
  | 'DELETION_APPROVED'
  | 'DELETION_COMPLETED'
  | 'DELETION_REJECTED'
  | 'CONSENT_VIEWED'
  | 'RETENTION_UPDATED'
  | 'PRIVACY_CMS_UPDATED';

export interface PrivacyAuditLog {
  id: string;
  logId: string;
  requestId: string;
  userId: string;
  adminId: string;
  adminEmail?: string;
  action: PrivacyAuditAction | string;
  timestamp: string;
  reason?: string;
  metadata?: Record<string, unknown>;
}

export interface RetentionCategoryRule {
  id: string;
  category: string;
  description: string;
  retentionPeriodDays: number;
  retentionLabel: string;
  legalBasis: string;
  autoDeleteEligible: boolean;
  protectedFinancialOrSecurity: boolean;
  documentedRuleConfirmed: boolean;
  updatedAt?: string;
}

export interface PrivacyRetentionConfig {
  grievanceContactEmail: string;
  categories: RetentionCategoryRule[];
  updatedAt: string;
  updatedBy: string;
}

export type PrivacyCmsSlug =
  | 'privacy_policy'
  | 'data_rights'
  | 'data_retention'
  | 'data_sharing'
  | 'grievance_contact';

export interface PrivacyCmsVersion {
  version: number;
  title: string;
  content: string;
  status: 'published' | 'draft' | 'unpublished';
  savedAt: string;
  savedBy: string;
  changeNote?: string;
}

export interface PrivacyCmsPage {
  id: string;
  slug: PrivacyCmsSlug;
  title: string;
  summary: string;
  content: string;
  status: 'published' | 'draft' | 'unpublished';
  version: number;
  grievanceEmail?: string;
  versions: PrivacyCmsVersion[];
  updatedAt: string;
  updatedBy: string;
  publishedAt?: string | null;
}


