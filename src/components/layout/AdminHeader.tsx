import React, { useState, useRef, useEffect } from 'react';
import { 
  Menu, 
  RefreshCw, 
  Bell, 
  Sparkles,
  Flame,
  LifeBuoy,
  CheckCheck,
  Clock
} from 'lucide-react';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { AdminTab } from './AdminSidebar';
import { MoinBattleLogo } from '../common/MoinBattleLogo';
import { AdminNotificationAlert } from '../../types';
import { formatISTDateTime } from '../../utils/dateUtils';

interface AdminHeaderProps {
  currentTab: AdminTab;
  onOpenMobileSidebar: () => void;
  onRefreshData: () => void;
  isRefreshing: boolean;
  onSeedData: () => void;
  isSeeding: boolean;
  logoUrl?: string;
  adminAlerts?: AdminNotificationAlert[];
  onSelectAdminAlert?: (alert: AdminNotificationAlert) => void;
  onMarkAllAlertsRead?: () => void;
}

const tabTitles: Record<AdminTab, { title: string; subtitle: string }> = {
  dashboard: { title: 'Executive Overview', subtitle: 'Live esports statistics & financial health' },
  users: { title: 'User Management', subtitle: 'Search, review and moderate Free Fire players' },
  tournaments: { title: 'Tournament Management', subtitle: 'Schedule matches, configure rewards and slots' },
  rooms: { title: 'Room Credentials Manager', subtitle: 'Secure Room ID and password release to players' },
  prizes: { title: 'Prize Management & Payouts', subtitle: 'Calculate kill bounties and execute atomic payouts' },
  manual_upi: { title: 'Payment Gateway', subtitle: 'Payment Management → Payment Gateway — Manual UPI & Lumoupi UPI' },
  wallets: { title: 'Wallet & Ledger', subtitle: 'Immutable balance transactions and adjustments' },
  promocodes: { title: 'Promo Codes Management', subtitle: 'Create coupon codes, manage rewards and view redemption audits' },
  deposits: { title: 'Manual UPI Deposits', subtitle: 'Review UTR submissions and approve funds' },
  withdrawals: { title: 'Withdrawal Payouts', subtitle: 'Process user payouts to UPI/Bank accounts' },
  leaderboard: { title: 'Esports Leaderboard', subtitle: 'Top player rankings and verified match stats' },
  announcements: { title: 'Announcements & Banners', subtitle: 'Broadcast alerts to tournament participants' },
  support: { title: 'Support Tickets', subtitle: 'Player Support Tickets & Dispute Inquiries' },
  reports: { title: 'Reports & Revenue', subtitle: 'Financial reconciliation and CSV export' },
  audit: { title: 'Security Audit Trail', subtitle: 'Immutable log of administrative operations' },
  settings: { title: 'Platform Settings', subtitle: 'Global configurations, app limits and modes' },
  roles: { title: 'Staff Roles & Permissions', subtitle: 'Manage administrative RBAC access' },
  content_support: { title: 'Customer Support & Help', subtitle: 'Configure Live Chat, WhatsApp Helpline, Email & Help Desk options' },
  content_social: { title: 'Official Social Channels', subtitle: 'Manage Telegram, YouTube, Instagram & Discord community links' },
  content_legal: { title: 'Legal & Policies', subtitle: 'Manage Fair Play, Terms, Privacy & Refund policy documents live' },
  banners: { title: 'Banner Management', subtitle: 'Manage Home Screen carousel banners, CTA buttons, links & order' },
  admob: { title: 'Google AdMob Ads', subtitle: 'Manage AdMob App ID, Ad Unit IDs, Test Mode & screen placements' },
  privacy: { title: 'Privacy & Data Requests', subtitle: 'DPDP access, correction, deletion workflows, consents & retention policy' },
  results: { title: 'Kill Proofs & Results', subtitle: 'Verify match end screenshots and disburse prizes' },
};

export const AdminHeader: React.FC<AdminHeaderProps> = ({
  currentTab,
  onOpenMobileSidebar,
  onRefreshData,
  isRefreshing,
  onSeedData,
  isSeeding,
  logoUrl,
  adminAlerts = [],
  onSelectAdminAlert,
  onMarkAllAlertsRead,
}) => {
  const { adminProfile, isSuperAdmin } = useAdminAuth();
  const currentInfo = tabTitles[currentTab] || { title: 'Admin Console', subtitle: 'MOIN BATTLE Platform' };
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);

  const unreadCount = adminAlerts.filter((a) => !a.read).length;
  const hasUnreadUrgentMatch = adminAlerts.some((a) => !a.read && a.type === 'match_15min');

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (notifContainerRef.current && !notifContainerRef.current.contains(e.target as Node)) {
        setIsNotifOpen(false);
      }
    };
    if (isNotifOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isNotifOpen]);

  return (
    <header className="sticky top-0 z-30 h-16 bg-[#0a0d14]/90 backdrop-blur-md border-b border-slate-800/80 px-4 sm:px-6 flex items-center justify-between gap-4">
      {/* Left: Mobile Toggle + Official Logo + Breadcrumb */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          onClick={onOpenMobileSidebar}
          className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 lg:hidden cursor-pointer shrink-0"
          aria-label="Open sidebar"
        >
          <Menu className="w-5 h-5" />
        </button>

        <MoinBattleLogo logoUrl={logoUrl} size="sm" />

        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs text-slate-400 font-medium">
            <span className="font-bold text-slate-200">MOIN BATTLE</span>
            <span aria-hidden="true" className="text-slate-600">/</span>
            <span className="text-emerald-400 font-semibold truncate">{currentInfo.title}</span>
          </div>
          <h1 className="text-sm font-bold text-white tracking-wide truncate hidden sm:block">
            {currentInfo.subtitle}
          </h1>
        </div>
      </div>

      {/* Right Actions */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Quick Seed helper for Super Admins */}
        {isSuperAdmin && (
          <button
            onClick={onSeedData}
            disabled={isSeeding}
            title="Seed Initial Realistic Esports Data & Users"
            className="hidden md:flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-purple-300 bg-purple-500/10 hover:bg-purple-500/20 border border-purple-500/30 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3.5 h-3.5 text-purple-400" />
            <span>{isSeeding ? 'Seeding Data...' : 'Seed Sample Esports'}</span>
          </button>
        )}

        {/* Admin Notification Center (15-Min Match Alerts & Support Notifications) */}
        <div className="relative" ref={notifContainerRef}>
          <button
            type="button"
            onClick={() => setIsNotifOpen((prev) => !prev)}
            aria-label="Admin notifications"
            title="15-Min Upcoming Match & Live Support Alerts"
            className={`relative p-2 rounded-lg border transition-colors cursor-pointer ${
              hasUnreadUrgentMatch
                ? 'bg-red-500/15 border-red-500/50 text-red-300 hover:bg-red-500/25'
                : 'bg-slate-800/80 border-slate-700 text-slate-300 hover:text-white hover:bg-slate-700/80'
            }`}
          >
            <Bell className={`w-4 h-4 ${hasUnreadUrgentMatch ? 'animate-pulse text-red-400' : ''}`} />
            {unreadCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-black flex items-center justify-center shadow-lg font-mono">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          {isNotifOpen && (
            <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-2xl bg-[#0f131c] border border-slate-700 shadow-2xl overflow-hidden z-50">
              <div className="px-4 py-3 bg-[#090c13] border-b border-slate-800 flex items-center justify-between">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Bell className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Admin Alerts</span>
                  {unreadCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 text-[10px] font-mono">
                      {unreadCount} unread
                    </span>
                  )}
                </div>
                {unreadCount > 0 && onMarkAllAlertsRead && (
                  <button
                    type="button"
                    onClick={() => onMarkAllAlertsRead()}
                    className="text-[11px] text-emerald-400 hover:text-emerald-300 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Mark all read</span>
                  </button>
                )}
              </div>

              <div className="max-h-96 overflow-y-auto divide-y divide-slate-800/70">
                {adminAlerts.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500">
                    No active match or support alerts right now.
                  </div>
                ) : (
                  adminAlerts.slice(0, 25).map((alert) => {
                    const isMatch = alert.type === 'match_15min';
                    return (
                      <button
                        key={alert.id}
                        type="button"
                        onClick={() => {
                          setIsNotifOpen(false);
                          if (onSelectAdminAlert) onSelectAdminAlert(alert);
                        }}
                        className={`w-full text-left p-3.5 transition-colors cursor-pointer flex items-start gap-3 ${
                          !alert.read
                            ? isMatch
                              ? 'bg-red-500/10 hover:bg-red-500/15'
                              : 'bg-blue-500/10 hover:bg-blue-500/15'
                            : 'hover:bg-slate-800/40 opacity-75'
                        }`}
                      >
                        <div
                          className={`p-2 rounded-xl shrink-0 ${
                            isMatch
                              ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                              : 'bg-blue-500/20 text-blue-400 border border-blue-500/30'
                          }`}
                        >
                          {isMatch ? <Flame className="w-4 h-4" /> : <LifeBuoy className="w-4 h-4" />}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`text-[11px] font-black uppercase tracking-wide truncate ${
                                isMatch ? 'text-red-300' : 'text-blue-300'
                              }`}
                            >
                              {alert.title}
                            </span>
                            {!alert.read && (
                              <span className="w-2 h-2 rounded-full bg-red-400 shrink-0" />
                            )}
                          </div>
                          {alert.tournamentName && (
                            <div className="text-xs font-bold text-white truncate">
                              {alert.tournamentName}
                            </div>
                          )}
                          <p className="text-[11px] text-slate-300 leading-snug line-clamp-2">
                            {alert.message}
                          </p>
                          <div className="text-[10px] text-slate-500 font-mono flex items-center gap-1.5 pt-0.5">
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>
                              {alert.scheduledStartTime || formatISTDateTime(alert.createdAt)}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Refresh button */}
        <button
          onClick={onRefreshData}
          disabled={isRefreshing}
          title="Refresh Data from Firestore"
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-300 bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${isRefreshing ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">{isRefreshing ? 'Syncing...' : 'Sync Data'}</span>
        </button>

        {/* Admin status chip */}
        <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 bg-slate-900/90 border border-slate-800 rounded-lg text-xs font-mono">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          <span className="text-slate-300">{adminProfile?.email || 'admin'}</span>
        </div>
      </div>
    </header>
  );
};
