import React from 'react';
import { 
  LayoutDashboard, 
  Users, 
  Trophy, 
  KeyRound, 
  CreditCard, 
  Wallet, 
  ArrowDownLeft, 
  ArrowUpRight, 
  Crosshair, 
  BarChart3, 
  Bell, 
  Settings, 
  LifeBuoy, 
  FileText, 
  History, 
  UserCog,
  LogOut,
  X,
  Sparkles, 
  Award,
  BookOpen,
  Ticket,
  Swords,
  Flame,
  Plus,
  Images,
  Gift,
  QrCode,
  Headphones,
  Globe,
  Megaphone,
  ShieldCheck
} from 'lucide-react';
import { useAdminAuth } from '../../context/AdminAuthContext';
import {
  getAllowedTournamentModes,
  getAllowedRoomModes,
  ALL_TOURNAMENT_FORMAT_PERMS,
  ALL_ROOM_FORMAT_PERMS,
  isFormatScopedStaff,
  isRoomFormatScopedStaff,
  getAllowedFormatLabelsSummary,
  getAllowedRoomFormatLabelsSummary,
  TournamentModeTab,
  TournamentSectionTab,
  CreateContextMode,
  RoomModeTab
} from '../../utils/tournamentUtils';
import { MoinBattleLogo } from '../common/MoinBattleLogo';

export type AdminTab = 
  | 'dashboard'
  | 'users'
  | 'tournaments'
  | 'rooms'
  | 'prizes'
  | 'results'
  | 'manual_upi'
  | 'wallets'
  | 'deposits'
  | 'withdrawals'
  | 'promocodes'
  | 'leaderboard'
  | 'announcements'
  | 'support'
  | 'reports'
  | 'audit'
  | 'settings'
  | 'roles'
  | 'content_support'
  | 'content_social'
  | 'content_legal'
  | 'banners'
  | 'admob'
  | 'privacy';

const ESPORTS_SCOPE_PERMS: string[] = [
  'mode_br',
  'mode_cs',
  'mode_lone_wolf',
  ...ALL_TOURNAMENT_FORMAT_PERMS
];

const EXPLICIT_ESPORTS_ACTION_PERMS: string[] = [
  'manage_tournaments',
  'tournaments',
  'manage_rooms',
  'rooms',
  'manage_prizes',
  'prizes',
  'manage_results'
];

export const TAB_PERMISSIONS: Record<AdminTab, string[]> = {
  dashboard: ['view_dashboard', 'dashboard', 'all'],
  reports: ['view_reports', 'manage_reports', 'reports', 'all'],
  audit: ['view_audit_logs', 'view_audit', 'audit', 'all'],
  tournaments: ['manage_tournaments', 'tournaments', ...ESPORTS_SCOPE_PERMS, 'all'],
  rooms: ['manage_rooms', 'rooms', ...ALL_ROOM_FORMAT_PERMS, ...ESPORTS_SCOPE_PERMS, 'all'],
  prizes: ['manage_prizes', 'prizes', ...ESPORTS_SCOPE_PERMS, 'all'],
  results: ['manage_results', 'manage_prizes', 'prizes', 'all'],
  leaderboard: ['manage_leaderboard', 'leaderboard', 'all'],
  manual_upi: ['manage_manual_upi', 'manage_deposits', 'deposits', 'all'],
  wallets: ['manage_wallets', 'wallets', 'view_ledger', 'all'],
  deposits: ['manage_deposits', 'deposits', 'all'],
  withdrawals: ['manage_withdrawals', 'withdrawals', 'all'],
  promocodes: ['manage_promocodes', 'promocodes', 'manage_wallets', 'all'],
  banners: ['manage_banners', 'banners', 'manage_content', 'manage_announcements', 'manage_tournaments', 'all'],
  users: ['manage_users', 'view_users', 'users', 'all'],
  support: ['manage_support', 'support', 'all'],
  announcements: ['manage_announcements', 'announcements', 'all'],
  content_support: ['manage_content', 'content', 'all'],
  content_social: ['manage_content', 'content', 'all'],
  content_legal: ['manage_content', 'content', 'all'],
  admob: ['manage_admob', 'admob', 'all'],
  privacy: ['privacy_view', 'privacy_process', 'privacy_export', 'privacy_delete', 'all'],
  settings: ['super_admin'],
  roles: ['super_admin']
};

export function canAccessTab(
  tab: AdminTab,
  isSuperAdmin: boolean,
  hasPermission: (perm: string) => boolean,
  adminRole?: string,
  userEmail?: string | null
): boolean {
  if (isSuperAdmin) return true;
  if (adminRole === 'super_admin') return true;
  const emailLower = (userEmail || '').toLowerCase();
  if (emailLower === 'allgaming95110@gmail.com' || emailLower === 'moinbattlehelp@gmail.com') return true;
  if (tab === 'settings' || tab === 'roles') return false;
  if (hasPermission('all')) return true;

  // Dedicated Room-Format permissions (room_br_solo, room_br_duo, etc.) unlock ONLY the Rooms tab
  if (tab === 'rooms' && ALL_ROOM_FORMAT_PERMS.some((p) => hasPermission(p))) {
    return true;
  }

  // Smart Esports Action + Format/Mode Scoping:
  // - If staff has explicit action tab permission(s) (e.g. manage_rooms + format_br_solo),
  //   unlock ONLY those explicit tabs (strictly filtered to their format/mode).
  // - If staff ONLY has format/mode permission(s) (e.g. format_br_solo alone),
  //   unlock Tournaments, Rooms, and Prizes tabs strictly filtered to that format/mode.
  if (tab === 'tournaments' || tab === 'rooms' || tab === 'prizes') {
    const hasExplicitEsportsAction = EXPLICIT_ESPORTS_ACTION_PERMS.some((p) => hasPermission(p));
    if (hasExplicitEsportsAction) {
      const explicitTabPerms: Record<'tournaments' | 'rooms' | 'prizes', string[]> = {
        tournaments: ['manage_tournaments', 'tournaments'],
        rooms: ['manage_rooms', 'rooms'],
        prizes: ['manage_prizes', 'prizes']
      };
      return explicitTabPerms[tab].some((p) => hasPermission(p));
    }
    return ESPORTS_SCOPE_PERMS.some((p) => hasPermission(p));
  }

  const requiredPerms = TAB_PERMISSIONS[tab];
  if (!requiredPerms) return false;

  return requiredPerms.some((perm) => hasPermission(perm));
}

interface AdminSidebarProps {
  currentTab: AdminTab;
  onSelectTab: (tab: AdminTab) => void;
  onCreateMatchByMode?: (mode: CreateContextMode) => void;
  activeTournamentMode?: TournamentSectionTab;
  onOpenRoomManagerByMode?: (mode: RoomModeTab) => void;
  activeRoomMode?: RoomModeTab;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  logoUrl?: string;
  pendingCounts?: {
    deposits: number;
    withdrawals: number;
    tickets: number;
    privacyRequests?: number;
  };
}

export const AdminSidebar: React.FC<AdminSidebarProps> = ({
  currentTab,
  onSelectTab,
  onCreateMatchByMode,
  activeTournamentMode,
  onOpenRoomManagerByMode,
  activeRoomMode,
  isOpenMobile,
  onCloseMobile,
  logoUrl,
  pendingCounts = { deposits: 0, withdrawals: 0, tickets: 0 }
}) => {
  const { adminProfile, logout, isSuperAdmin, hasPermission, currentUser } = useAdminAuth();

  const navGroups: {
    title: string;
    items: {
      id: AdminTab;
      label: string;
      icon: React.ElementType;
      badge?: number;
      superOnly?: boolean;
    }[];
  }[] = [
    {
      title: 'CORE OVERVIEW',
      items: [
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'reports', label: 'Reports & Revenue', icon: BarChart3 },
        { id: 'audit', label: 'Audit Trail', icon: History },
      ]
    },
    {
      title: 'ESPORTS OPERATIONS',
      items: [
        { id: 'tournaments', label: 'Tournaments', icon: Trophy },
        { id: 'rooms', label: 'Room ID & Passwords', icon: KeyRound },
        { id: 'prizes', label: 'Prize Management', icon: Award },
        { id: 'leaderboard', label: 'Leaderboard', icon: Sparkles },
        { id: 'results', label: 'Kill Proofs & Results', icon: Crosshair },
      ]
    },
    {
      title: 'FINANCE & LEDGER',
      items: [
        { id: 'manual_upi', label: 'Payment Gateway', icon: CreditCard },
        { id: 'wallets', label: 'Wallet & Ledger', icon: Wallet },
        { id: 'promocodes', label: 'Promo Codes', icon: Ticket },
        { id: 'deposits', label: '💰 Deposits', icon: ArrowDownLeft, badge: pendingCounts.deposits },
        { id: 'withdrawals', label: 'Withdrawals', icon: ArrowUpRight, badge: pendingCounts.withdrawals },
      ]
    },
    {
      title: 'USER & SECURITY',
      items: [
        { id: 'users', label: 'User Directory', icon: Users },
        { id: 'support', label: 'Support Tickets', icon: LifeBuoy, badge: pendingCounts.tickets },
        { id: 'privacy', label: 'Privacy & Data Requests', icon: ShieldCheck, badge: pendingCounts.privacyRequests },
      ]
    },
    {
      title: 'CONTENT & CHANNELS',
      items: [
        { id: 'banners', label: 'Banner Management', icon: Images },
        { id: 'content_support', label: 'Customer Support & Help', icon: Headphones },
        { id: 'content_social', label: 'Official Social Channels', icon: Globe },
        { id: 'content_legal', label: 'Legal & Policies', icon: FileText },
        { id: 'admob', label: 'Google AdMob', icon: Megaphone },
      ]
    },
    {
      title: 'SYSTEM CONFIG',
      items: [
        { id: 'announcements', label: 'Announcements', icon: Bell },
        { id: 'settings', label: 'App Settings', icon: Settings, superOnly: true },
        { id: 'roles', label: 'Staff Roles & Access', icon: UserCog, superOnly: true },
      ]
    }
  ];

  const handleTabClick = (tab: AdminTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  const handleCreateModeClick = (mode: CreateContextMode) => {
    if (onCreateMatchByMode) {
      onCreateMatchByMode(mode);
    } else {
      onSelectTab('tournaments');
    }
    onCloseMobile();
  };

  const handleRoomModeClick = (mode: RoomModeTab) => {
    if (onOpenRoomManagerByMode) {
      onOpenRoomManagerByMode(mode);
    } else {
      onSelectTab('rooms');
    }
    onCloseMobile();
  };

  const canManageTournaments = canAccessTab('tournaments', isSuperAdmin, hasPermission, adminProfile?.role, currentUser?.email);
  const canManageRooms = canAccessTab('rooms', isSuperAdmin, hasPermission, adminProfile?.role, currentUser?.email);
  const staffPerms = adminProfile?.permissions || [];
  const allowedModes = getAllowedTournamentModes(isSuperAdmin, staffPerms);
  const allowedRoomModes = getAllowedRoomModes(isSuperAdmin, staffPerms);
  const isFormatScoped = isFormatScopedStaff(isSuperAdmin, staffPerms);
  const isRoomScoped = isRoomFormatScopedStaff(isSuperAdmin, staffPerms);
  const assignedFormatLabel = getAllowedFormatLabelsSummary(isSuperAdmin, staffPerms);
  const assignedRoomLabel = getAllowedRoomFormatLabelsSummary(isSuperAdmin, staffPerms);

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpenMobile && (
        <div 
          onClick={onCloseMobile}
          className="fixed inset-0 bg-black/70 backdrop-blur-sm z-40 lg:hidden"
        />
      )}

      {/* Sidebar Container */}
      <aside 
        className={`fixed top-0 bottom-0 left-0 z-50 w-64 bg-[#0a0d14] border-r border-slate-800/80 flex flex-col transition-transform duration-300 ease-in-out lg:translate-x-0 ${
          isOpenMobile ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Lockup */}
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800/80 bg-[#090b10]">
          <div className="flex items-center gap-2.5">
            <MoinBattleLogo logoUrl={logoUrl} size="sm" />
            <div>
              <span className="text-sm font-extrabold tracking-tight text-white block">
                MOIN BATTLE
              </span>
              <span className="text-[10px] font-medium tracking-wide text-emerald-400 block -mt-0.5">
                ADMIN CONSOLE
              </span>
            </div>
          </div>
          <button 
            onClick={onCloseMobile}
            className="p-1 text-slate-400 hover:text-white lg:hidden"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation list */}
        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          {navGroups.map((group) => {
            const filteredItems = group.items.filter(item => {
              if (item.superOnly && !isSuperAdmin) return false;
              return canAccessTab(item.id, isSuperAdmin, hasPermission, adminProfile?.role, currentUser?.email);
            });
            if (filteredItems.length === 0) return null;

            return (
              <div key={group.title}>
                <div className="px-3 mb-1.5 text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                  {group.title}
                </div>
                <div className="space-y-0.5">
                  {filteredItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = currentTab === item.id;

                    return (
                      <button
                        key={item.id}
                        onClick={() => handleTabClick(item.id)}
                        className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                          isActive
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 shadow-[0_0_12px_rgba(16,185,129,0.15)]'
                            : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <Icon className={`w-4 h-4 ${isActive ? 'text-emerald-400' : 'text-slate-400'}`} />
                          <span className="whitespace-nowrap">{item.label}</span>
                        </div>
                        {Boolean(item.badge && item.badge > 0) && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded-md tabular-nums">
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}

                  {/* Dedicated Separate Match Create Shortcuts under ESPORTS OPERATIONS */}
                  {group.title === 'ESPORTS OPERATIONS' && canManageTournaments && (
                    <div className="mt-2 pt-2 border-t border-slate-800/70 space-y-1">
                      <div className="px-3 py-0.5 text-[9px] font-bold tracking-wider text-slate-500 uppercase">
                        Match Create (By Mode)
                      </div>
                      {allowedModes.includes('BR') && (
                        <button
                          type="button"
                          onClick={() => handleCreateModeClick('BR')}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                            currentTab === 'tournaments' && activeTournamentMode === 'BR'
                              ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/25'
                              : 'text-slate-400 hover:text-emerald-300 hover:bg-emerald-500/10 border border-transparent'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Trophy className="w-3.5 h-3.5 text-emerald-400" />
                            <span>BR Match Create</span>
                          </span>
                          <Plus className="w-3.5 h-3.5 text-emerald-400" />
                        </button>
                      )}
                      {allowedModes.includes('CS') && (
                        <button
                          type="button"
                          onClick={() => handleCreateModeClick('CS')}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                            currentTab === 'tournaments' && activeTournamentMode === 'CS'
                              ? 'bg-purple-500/10 text-purple-300 border border-purple-500/25'
                              : 'text-slate-400 hover:text-purple-300 hover:bg-purple-500/10 border border-transparent'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Swords className="w-3.5 h-3.5 text-purple-400" />
                            <span>CS Match Create</span>
                          </span>
                          <Plus className="w-3.5 h-3.5 text-purple-400" />
                        </button>
                      )}
                      {allowedModes.includes('Lone Wolf') && (
                        <button
                          type="button"
                          onClick={() => handleCreateModeClick('Lone Wolf')}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                            currentTab === 'tournaments' && activeTournamentMode === 'Lone Wolf'
                              ? 'bg-amber-500/10 text-amber-300 border border-amber-500/25'
                              : 'text-slate-400 hover:text-amber-300 hover:bg-amber-500/10 border border-transparent'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <Flame className="w-3.5 h-3.5 text-amber-400" />
                            <span>Lone Wolf Create</span>
                          </span>
                          <Plus className="w-3.5 h-3.5 text-amber-400" />
                        </button>
                      )}
                      {allowedModes.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCreateModeClick('Free Match')}
                            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                              currentTab === 'tournaments' && activeTournamentMode === 'Free Match'
                                ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                                : 'text-slate-400 hover:text-teal-300 hover:bg-teal-500/10 border border-transparent'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Gift className="w-3.5 h-3.5 text-teal-400" />
                              <span>Free Match Create</span>
                            </span>
                            <Plus className="w-3.5 h-3.5 text-teal-400" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCreateModeClick('Sunday Special')}
                            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                              currentTab === 'tournaments' && activeTournamentMode === 'Sunday Special'
                                ? 'bg-orange-500/15 text-orange-300 border border-orange-500/30'
                                : 'text-slate-400 hover:text-orange-300 hover:bg-orange-500/10 border border-transparent'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Sparkles className="w-3.5 h-3.5 text-orange-400" />
                              <span>Sunday Special</span>
                            </span>
                            <Plus className="w-3.5 h-3.5 text-orange-400" />
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {/* Dedicated Separate Room Credentials Shortcuts (BR / CS / Lone Wolf / Sunday Special) */}
                  {group.title === 'ESPORTS OPERATIONS' && canManageRooms && (
                    <div className="mt-2 pt-2 border-t border-slate-800/70 space-y-1">
                      <div className="px-3 py-0.5 text-[9px] font-bold tracking-wider text-slate-500 uppercase">
                        Room Pass (By Mode)
                      </div>
                      {allowedRoomModes.includes('BR') && (
                        <button
                          type="button"
                          onClick={() => handleRoomModeClick('BR')}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                            currentTab === 'rooms' && activeRoomMode === 'BR'
                              ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/25'
                              : 'text-slate-400 hover:text-emerald-300 hover:bg-emerald-500/10 border border-transparent'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                            <span>BR Room Pass</span>
                          </span>
                        </button>
                      )}
                      {allowedRoomModes.includes('CS') && (
                        <button
                          type="button"
                          onClick={() => handleRoomModeClick('CS')}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                            currentTab === 'rooms' && activeRoomMode === 'CS'
                              ? 'bg-purple-500/10 text-purple-300 border border-purple-500/25'
                              : 'text-slate-400 hover:text-purple-300 hover:bg-purple-500/10 border border-transparent'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <KeyRound className="w-3.5 h-3.5 text-purple-400" />
                            <span>CS Room Pass</span>
                          </span>
                        </button>
                      )}
                      {allowedRoomModes.includes('Lone Wolf') && (
                        <button
                          type="button"
                          onClick={() => handleRoomModeClick('Lone Wolf')}
                          className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                            currentTab === 'rooms' && activeRoomMode === 'Lone Wolf'
                              ? 'bg-amber-500/10 text-amber-300 border border-amber-500/25'
                              : 'text-slate-400 hover:text-amber-300 hover:bg-amber-500/10 border border-transparent'
                          }`}
                        >
                          <span className="flex items-center gap-2">
                            <KeyRound className="w-3.5 h-3.5 text-amber-400" />
                            <span>Lone Wolf Room Pass</span>
                          </span>
                        </button>
                      )}
                      {allowedRoomModes.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleRoomModeClick('Free Match')}
                            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                              currentTab === 'rooms' && activeRoomMode === 'Free Match'
                                ? 'bg-teal-500/15 text-teal-300 border border-teal-500/30'
                                : 'text-slate-400 hover:text-teal-300 hover:bg-teal-500/10 border border-transparent'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Gift className="w-3.5 h-3.5 text-teal-400" />
                              <span>Free Match Room Pass</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRoomModeClick('Sunday Special')}
                            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                              currentTab === 'rooms' && activeRoomMode === 'Sunday Special'
                                ? 'bg-orange-500/15 text-orange-300 border border-orange-500/30'
                                : 'text-slate-400 hover:text-orange-300 hover:bg-orange-500/10 border border-transparent'
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Sparkles className="w-3.5 h-3.5 text-orange-400" />
                              <span>Sunday Special Room Pass</span>
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Current Admin Profile Footer */}
        <div className="p-3 border-t border-slate-800/80 bg-[#07090e]">
          <div className="flex items-center justify-between p-2 rounded-xl bg-slate-900/60 border border-slate-800">
            <div className="flex items-center gap-2.5 overflow-hidden">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/20 text-emerald-400 font-bold text-xs flex items-center justify-center shrink-0 uppercase">
                {adminProfile?.name?.charAt(0) || 'A'}
              </div>
              <div className="truncate">
                <div className="text-xs font-bold text-white truncate">
                  {adminProfile?.name || 'Administrator'}
                </div>
                <div className="text-[10px] text-emerald-400 font-mono tracking-tight uppercase truncate">
                  {isRoomScoped && !canManageTournaments
                    ? `${assignedRoomLabel} (Room)`
                    : isFormatScoped
                    ? assignedFormatLabel
                    : (adminProfile?.role?.replace('_', ' ') || 'Super Admin')}
                </div>
              </div>
            </div>
            <button
              onClick={() => logout()}
              title="Sign Out"
              className="p-1.5 text-slate-400 hover:text-red-400 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
};
