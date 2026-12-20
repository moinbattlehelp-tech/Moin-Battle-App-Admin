import React, { useState } from 'react';
import { 
  UserCog, 
  Plus, 
  X, 
  UserCheck,
  Edit3,
  Check,
  CheckCircle2,
  Trophy,
  KeyRound,
  Award,
  Sparkles,
  CreditCard,
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  Users,
  LifeBuoy,
  BookOpen,
  LayoutDashboard,
  BarChart3,
  History,
  Bell,
  Trash2,
  Swords,
  Flame,
  Ticket,
  AlertTriangle,
  Images,
  Crosshair,
  QrCode,
  Megaphone,
  ShieldCheck,
  FileDown,
  FileEdit,
  Copy,
  Loader2
} from 'lucide-react';
import { AdminRole, AdminUser } from '../../types';
import { useAdminAuth, getAuthorizedAdminEntry } from '../../context/AdminAuthContext';
import {
  provisionStaffAdmin,
  deleteStaffAdmin,
  updateStaffPermissions,
  toggleAdminActiveStatus,
  recoverStaffAuthAccount,
  StaffAuthRecoveryResult
} from '../../services/adminService';

interface RoleManagementProps {
  currentAdmins: AdminUser[];
  onRefreshAdmins: () => void;
}

export interface PermissionFeature {
  id: string;
  name: string;
  description: string;
  icon: React.ElementType;
}

export interface PermissionCategory {
  id: string;
  title: string;
  color: string;
  badgeBg: string;
  badgeBorder: string;
  badgeText: string;
  features: PermissionFeature[];
}

export const PERMISSION_SECTIONS: PermissionCategory[] = [
  {
    id: 'format_access',
    title: 'FORMAT-SPECIFIC ACCESS (BR / CS / LONE WOLF)',
    color: 'cyan',
    badgeBg: 'bg-cyan-500/10',
    badgeBorder: 'border-cyan-500/30',
    badgeText: 'text-cyan-300',
    features: [
      { id: 'format_br_solo', name: 'BR Solo Only', description: 'Strictly BR Solo matches, BR Solo Room ID/Pass & BR Solo prizes only (no Duo/Squad/CS/LW)', icon: Trophy },
      { id: 'format_br_duo', name: 'BR Duo Only', description: 'Strictly BR Duo matches, BR Duo Room ID/Pass & BR Duo prizes only (no Solo/Squad/CS/LW)', icon: Trophy },
      { id: 'format_br_squad', name: 'BR Squad Only', description: 'Strictly BR Squad matches, BR Squad Room ID/Pass & BR Squad prizes only (no Solo/Duo/CS/LW)', icon: Trophy },
      { id: 'format_cs_1v1', name: 'CS 1vs1 Only', description: 'Strictly CS 1vs1 matches, CS 1vs1 Room ID/Pass & CS 1vs1 prizes only', icon: Swords },
      { id: 'format_cs_2v2', name: 'CS 2vs2 Only', description: 'Strictly CS 2vs2 matches, CS 2vs2 Room ID/Pass & CS 2vs2 prizes only', icon: Swords },
      { id: 'format_cs_4v4', name: 'CS 4vs4 Only', description: 'Strictly CS 4vs4 matches, CS 4vs4 Room ID/Pass & CS 4vs4 prizes only', icon: Swords },
      { id: 'format_lw_1v1', name: 'Lone Wolf 1vs1 Only', description: 'Strictly Lone Wolf 1vs1 matches, Room ID/Pass & prizes only', icon: Flame },
      { id: 'format_lw_2v2', name: 'Lone Wolf 2vs2 Only', description: 'Strictly Lone Wolf 2vs2 matches, Room ID/Pass & prizes only', icon: Flame },
    ]
  },
  {
    id: 'room_format_access',
    title: 'ROOM ID & PASSWORD ACCESS ONLY (BY FORMAT)',
    color: 'purple',
    badgeBg: 'bg-purple-500/10',
    badgeBorder: 'border-purple-500/30',
    badgeText: 'text-purple-300',
    features: [
      { id: 'room_br_solo', name: 'BR Solo Room Pass Only', description: 'Unlocks ONLY Room ID & Password tab strictly for BR Solo matches (all other formats hidden & blocked)', icon: KeyRound },
      { id: 'room_br_duo', name: 'BR Duo Room Pass Only', description: 'Unlocks ONLY Room ID & Password tab strictly for BR Duo matches (all other formats hidden & blocked)', icon: KeyRound },
      { id: 'room_br_squad', name: 'BR Squad Room Pass Only', description: 'Unlocks ONLY Room ID & Password tab strictly for BR Squad matches (all other formats hidden & blocked)', icon: KeyRound },
      { id: 'room_cs_1v1', name: 'CS 1vs1 Room Pass Only', description: 'Unlocks ONLY Room ID & Password tab strictly for CS 1vs1 matches (all other formats hidden & blocked)', icon: KeyRound },
      { id: 'room_cs_2v2', name: 'CS 2vs2 Room Pass Only', description: 'Unlocks ONLY Room ID & Password tab strictly for CS 2vs2 matches (all other formats hidden & blocked)', icon: KeyRound },
      { id: 'room_cs_4v4', name: 'CS 4vs4 Room Pass Only', description: 'Unlocks ONLY Room ID & Password tab strictly for CS 4vs4 matches (all other formats hidden & blocked)', icon: KeyRound },
      { id: 'room_lw_1v1', name: 'Lone Wolf 1vs1 Room Pass Only', description: 'Unlocks ONLY Room ID & Password tab strictly for Lone Wolf 1vs1 matches', icon: KeyRound },
      { id: 'room_lw_2v2', name: 'Lone Wolf 2vs2 Room Pass Only', description: 'Unlocks ONLY Room ID & Password tab strictly for Lone Wolf 2vs2 matches', icon: KeyRound },
    ]
  },
  {
    id: 'esports',
    title: 'ESPORTS OPERATIONS',
    color: 'emerald',
    badgeBg: 'bg-emerald-500/10',
    badgeBorder: 'border-emerald-500/30',
    badgeText: 'text-emerald-400',
    features: [
      { id: 'manage_tournaments', name: 'Tournaments Tab', description: 'Create, schedule & edit matches (combine with a Format above to restrict to that format only)', icon: Trophy },
      { id: 'manage_rooms', name: 'Room ID & Passwords Tab', description: 'Enter & release Room ID/Pass (combine with BR Solo/Duo/CS/LW above for Room-Only format access)', icon: KeyRound },
      { id: 'manage_prizes', name: 'Prize Management Tab', description: 'Update kills, verify ranks & pay winners (combine with a Format above to restrict to that format)', icon: Award },
      { id: 'mode_br', name: 'All BR Formats (Solo, Duo & Squad)', description: 'Access all BR formats: BR Solo, BR Duo & BR Squad matches, Room ID/Pass & prizes', icon: Trophy },
      { id: 'mode_cs', name: 'All CS Formats (1vs1, 2vs2 & 4vs4)', description: 'Access all CS formats: CS 1vs1, CS 2vs2 & CS 4vs4 matches, Room ID/Pass & prizes', icon: Swords },
      { id: 'mode_lone_wolf', name: 'All Lone Wolf Formats (1vs1 & 2vs2)', description: 'Access all Lone Wolf formats: 1vs1 & 2vs2 matches, Room ID/Pass & prizes', icon: Flame },
      { id: 'manage_leaderboard', name: 'Leaderboard', description: 'Real-time player leaderboards, kill counts & points table rankings', icon: Sparkles },
      { id: 'manage_results', name: 'Kill Proofs & Results', description: 'Audit match end screenshots and disburse verified payouts', icon: Crosshair },
    ]
  },
  {
    id: 'finance',
    title: 'FINANCE & LEDGER',
    color: 'amber',
    badgeBg: 'bg-amber-500/10',
    badgeBorder: 'border-amber-500/30',
    badgeText: 'text-amber-400',
    features: [
      { id: 'manage_manual_upi', name: 'Manual UPI Gateway', description: 'Configure Manual UPI ID/VPA, QR code, deposit limits, support email & payment instructions', icon: QrCode },
      { id: 'manage_wallets', name: 'Wallet & Ledger', description: 'View user wallets, adjust balances & audit ledger transaction logs', icon: Wallet },
      { id: 'manage_promocodes', name: 'Promo Codes', description: 'Create, toggle & monitor promo codes and voucher redemptions', icon: Ticket },
      { id: 'manage_deposits', name: 'Deposit Requests', description: 'Review Manual UPI payments, verify UTR numbers & approve/reject credits', icon: ArrowDownLeft },
      { id: 'manage_withdrawals', name: 'Withdrawals', description: 'Review withdrawal requests, approve UPI payouts or refund balances', icon: ArrowUpRight },
    ]
  },
  {
    id: 'user_security',
    title: 'USER & SECURITY',
    color: 'sky',
    badgeBg: 'bg-sky-500/10',
    badgeBorder: 'border-sky-500/30',
    badgeText: 'text-sky-400',
    features: [
      { id: 'manage_users', name: 'User Directory', description: 'Player directory, Free Fire UID/IGN lookups & block/unblock', icon: Users },
      { id: 'manage_support', name: 'Support Tickets', description: 'View & reply to user support tickets, in-game issues & dispute queries', icon: LifeBuoy },
      { id: 'privacy_view', name: 'Privacy: View Requests & Consents', description: 'Read-only access to DPDP data requests, consent records, retention policy & privacy audit logs', icon: ShieldCheck },
      { id: 'privacy_process', name: 'Privacy: Process Requests & CMS', description: 'Mark processing, approve/reject corrections, update retention schedule & Privacy Policy CMS', icon: FileEdit },
      { id: 'privacy_export', name: 'Privacy: Export User Data', description: 'Generate & download temporary protected user data exports via trusted backend', icon: FileDown },
      { id: 'privacy_delete', name: 'Privacy: High-Risk Account Deletion', description: 'Execute verified DPDP account erasure workflow (requires re-auth & confirmation)', icon: Trash2 },
    ]
  },
  {
    id: 'content_channels',
    title: 'CONTENT & CHANNELS',
    color: 'purple',
    badgeBg: 'bg-purple-500/10',
    badgeBorder: 'border-purple-500/30',
    badgeText: 'text-purple-400',
    features: [
      { id: 'manage_banners', name: 'Banner Management', description: 'Add, edit, delete, reorder & enable/disable Home Screen carousel banners', icon: Images },
      { id: 'manage_content', name: 'Content Management', description: 'Manage live Customer Support, Official Social Channels & Policies in Firebase', icon: BookOpen },
      { id: 'manage_admob', name: 'Google AdMob Ads', description: 'Configure AdMob App ID, Banner/Interstitial/Rewarded/Native/App Open Ad Unit IDs & placements', icon: Megaphone },
    ]
  },
  {
    id: 'core_system',
    title: 'CORE OVERVIEW & SYSTEM',
    color: 'slate',
    badgeBg: 'bg-slate-500/10',
    badgeBorder: 'border-slate-500/30',
    badgeText: 'text-slate-400',
    features: [
      { id: 'view_dashboard', name: 'Dashboard Overview', description: 'Top-level business KPIs, player signups & operational charts', icon: LayoutDashboard },
      { id: 'view_reports', name: 'Reports & Revenue', description: 'Financial analytics, match revenue breakdown & profit margins', icon: BarChart3 },
      { id: 'view_audit_logs', name: 'Audit Trail', description: 'Tamper-proof logs of administrative actions & financial payouts', icon: History },
      { id: 'manage_announcements', name: 'Announcements', description: 'Send in-app broadcast alerts & push notifications to all users', icon: Bell },
    ]
  }
];

// Helper to look up a feature by permission ID
export function getFeatureInfo(permId: string) {
  for (const cat of PERMISSION_SECTIONS) {
    const feat = cat.features.find(f => f.id === permId);
    if (feat) {
      return { ...feat, category: cat };
    }
  }
  // Fallback
  return {
    id: permId,
    name: permId.replace('manage_', '').replace('view_', '').replace(/_/g, ' '),
    description: '',
    icon: ShieldCheckIcon,
    category: {
      id: 'other',
      title: 'OTHER',
      color: 'slate',
      badgeBg: 'bg-slate-500/10',
      badgeBorder: 'border-slate-500/30',
      badgeText: 'text-slate-400',
      features: []
    }
  };
}

function ShieldCheckIcon(props: React.SVGProps<SVGSVGElement>) {
  return <UserCheck className="w-3.5 h-3.5" {...(props as any)} />;
}

export const RoleManagement: React.FC<RoleManagementProps> = ({
  currentAdmins,
  onRefreshAdmins
}) => {
  const { adminProfile, isSuperAdmin } = useAdminAuth();
  
  // Provisioning Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminTwoStepCode, setNewAdminTwoStepCode] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<AdminRole>('staff');
  const [selectedPerms, setSelectedPerms] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Edit Permissions Modal State
  const [editAdmin, setEditAdmin] = useState<AdminUser | null>(null);
  const [editRole, setEditRole] = useState<AdminRole>('staff');
  const [editPerms, setEditPerms] = useState<string[]>([]);
  const [editTwoStepCode, setEditTwoStepCode] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Revoke Dialog State
  const [deleteConfirmAdmin, setDeleteConfirmAdmin] = useState<AdminUser | null>(null);
  // Staff Auth Recovery Modal State (inspect providers / generate real reset link without changing UID)
  const [recoveryAdmin, setRecoveryAdmin] = useState<AdminUser | null>(null);
  const [recoveryData, setRecoveryData] = useState<StaffAuthRecoveryResult | null>(null);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [isLoadingRecovery, setIsLoadingRecovery] = useState(false);
  const [isGeneratingResetLink, setIsGeneratingResetLink] = useState(false);
  const [copiedResetLink, setCopiedResetLink] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const generateRandomTwoStepCode = (baseName?: string) => {
    const cleanPrefix = (baseName || 'Staff')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 6) || 'Staff';
    const capPrefix = cleanPrefix.charAt(0).toUpperCase() + cleanPrefix.slice(1);
    const digits = Math.floor(100 + Math.random() * 900);
    return `${capPrefix}${digits}`;
  };

  const showToast = (msg: string) => {
    setErrorBanner(null);
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  };

  const showError = (msg: string) => {
    setToastMessage(null);
    setErrorBanner(msg);
    setTimeout(() => setErrorBanner(null), 6000);
  };

  // Toggle permission in Provision form
  const handleTogglePerm = (permId: string) => {
    setSelectedPerms(prev => 
      prev.includes(permId) ? prev.filter(p => p !== permId) : [...prev, permId]
    );
  };

  // Select Single Feature Only in Provision form
  const handleSelectSingleFeature = (permId: string) => {
    setSelectedPerms([permId]);
    setNewAdminRole('staff');
  };

  // Toggle permission in Edit form
  const handleToggleEditPerm = (permId: string) => {
    setEditPerms(prev => 
      prev.includes(permId) ? prev.filter(p => p !== permId) : [...prev, permId]
    );
  };

  // Select Single Feature Only in Edit form
  const handleSelectSingleFeatureEdit = (permId: string) => {
    setEditPerms([permId]);
    setEditRole('staff');
  };

  // Open Edit Modal for a staff member
  const handleOpenEdit = (admin: AdminUser) => {
    setEditAdmin(admin);
    setEditRole(admin.role || 'staff');
    setEditPerms(Array.isArray(admin.permissions) ? [...admin.permissions] : []);
    // Leave blank unless rotating the staff member's server-hashed 2-Step Verification secret
    setEditTwoStepCode('');
  };

  // Save updated permissions & optional rotated 2-Step Verification Code (hashed server-side)
  const handleSaveEditPermissions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editAdmin) return;

    const trimmedCode = editTwoStepCode.trim();
    if (trimmedCode && trimmedCode.length < 6) {
      showError('New 2-Step Verification Code must be at least 6 characters.');
      return;
    }

    if (editRole !== 'super_admin' && editPerms.length === 0) {
      showError('Please select at least 1 feature permission for this staff member.');
      return;
    }

    setIsSavingEdit(true);
    try {
      const finalPerms = editRole === 'super_admin' ? ['all'] : editPerms;
      await updateStaffPermissions(editAdmin.uid, editRole, finalPerms, trimmedCode || undefined);
      
      showToast(
        trimmedCode
          ? `Permissions & server-hashed 2-Step secret updated for ${editAdmin.email}!`
          : `Permissions updated for ${editAdmin.email}!`
      );
      setEditAdmin(null);
      setEditTwoStepCode('');
      onRefreshAdmins();
    } catch (err) {
      showError(`Failed to update permissions: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSavingEdit(false);
    }
  };

  // Provision new staff member
  const handleAddAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAdminEmail.trim() || !newAdminUid.trim()) {
      showError('Email and Firebase Auth UID are required.');
      return;
    }

    if (newAdminTwoStepCode.trim().length < 6) {
      showError('Please create a 2-Step Verification Code of at least 6 characters for this staff member.');
      return;
    }

    if (newAdminRole !== 'super_admin' && selectedPerms.length === 0) {
      showError('Please select at least 1 feature permission for this staff member.');
      return;
    }

    setIsSubmitting(true);
    try {
      const finalPerms = newAdminRole === 'super_admin' ? ['all'] : selectedPerms;

      const adminData: AdminUser = {
        uid: newAdminUid.trim(),
        email: newAdminEmail.trim().toLowerCase(),
        name: newAdminName.trim() || newAdminEmail.split('@')[0],
        role: newAdminRole,
        active: true,
        permissions: finalPerms,
        twoStepCode: newAdminTwoStepCode.trim(),
        createdAt: new Date().toISOString()
      };

      await provisionStaffAdmin(adminData);

      setModalOpen(false);
      setNewAdminEmail('');
      setNewAdminName('');
      setNewAdminUid('');
      setNewAdminTwoStepCode('');
      setSelectedPerms([]);
      showToast(`Staff member ${adminData.email} provisioned with a server-hashed 2-Step Verification secret!`);
      onRefreshAdmins();
    } catch (err) {
      showError(`Error provisioning admin: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Revoke staff member
  const handleRevokeStaff = async (admin: AdminUser) => {
    if (getAuthorizedAdminEntry(admin.email, admin.uid, true)) {
      showError('The designated Super Admin account cannot be revoked.');
      return;
    }

    setIsSubmitting(true);
    try {
      await deleteStaffAdmin(admin.uid);
      setDeleteConfirmAdmin(null);
      showToast(`Staff access revoked for ${admin.email}`);
      onRefreshAdmins();
    } catch (err) {
      showError(`Failed to revoke staff access: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  // Toggle admin active/disabled status
  const handleToggleStatus = async (admin: AdminUser) => {
    const isMasterSuperAdmin = Boolean(getAuthorizedAdminEntry(admin.email, admin.uid, true));
    if (isMasterSuperAdmin) {
      showError('The designated Super Admin account cannot be disabled.');
      return;
    }

    const newActive = admin.active === false;
    try {
      await toggleAdminActiveStatus(admin.uid, newActive);
      showToast(`Admin ${admin.email} is now ${newActive ? 'Enabled' : 'Disabled'}`);
      onRefreshAdmins();
    } catch (err) {
      showError(`Failed to update status: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleCloseRecoveryModal = () => {
    setRecoveryAdmin(null);
    setRecoveryData(null);
    setRecoveryError(null);
    setCopiedResetLink(false);
  };

  const handleOpenRecovery = async (admin: AdminUser) => {
    setRecoveryAdmin(admin);
    setRecoveryData(null);
    setRecoveryError(null);
    setCopiedResetLink(false);
    setIsLoadingRecovery(true);
    try {
      const result = await recoverStaffAuthAccount(admin.uid, 'inspect');
      setRecoveryData(result);
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoadingRecovery(false);
    }
  };

  const handleGenerateResetLink = async () => {
    if (!recoveryAdmin) return;
    setRecoveryError(null);
    setCopiedResetLink(false);
    setIsGeneratingResetLink(true);
    try {
      const result = await recoverStaffAuthAccount(recoveryAdmin.uid, 'generate_reset_link');
      setRecoveryData(result);
    } catch (err) {
      setRecoveryError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsGeneratingResetLink(false);
    }
  };

  const handleCopyResetLink = async () => {
    if (!recoveryData?.resetLink) return;
    try {
      await navigator.clipboard.writeText(recoveryData.resetLink);
      setCopiedResetLink(true);
      setTimeout(() => setCopiedResetLink(false), 3000);
    } catch {
      setRecoveryError('Could not copy automatically. Please select and copy the link manually.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-6 z-50 px-4 py-3 rounded-xl bg-emerald-950/90 border border-emerald-500/40 text-emerald-300 shadow-xl flex items-center gap-2 text-xs font-semibold animate-in fade-in slide-in-from-top-4">
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          <span>{toastMessage}</span>
        </div>
      )}

      {errorBanner && (
        <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-red-300 text-xs font-semibold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorBanner}</span>
          </div>
          <button type="button" onClick={() => setErrorBanner(null)} className="text-red-300 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header Banner */}
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <UserCog className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-white flex items-center gap-2">
                <span>Staff Roles & Permissions</span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 uppercase tracking-wider">
                  Single Feature Access
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Staff ko jis feature ka access denge, login karne par unhe <strong>sirf wahi tab dikhega aur kuch nahi</strong>.
              </p>
            </div>
          </div>
        </div>

        {isSuperAdmin && (
          <button
            onClick={() => {
              setSelectedPerms([]);
              setNewAdminRole('staff');
              setModalOpen(true);
            }}
            className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] flex items-center gap-2 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Staff Member</span>
          </button>
        )}
      </div>

      {/* Feature Architecture Overview (The 4 Primary Groups) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {PERMISSION_SECTIONS.slice(0, 4).map((section) => (
          <div 
            key={section.id} 
            className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-3 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between pb-2 border-b border-slate-800/80">
                <span className="text-xs font-extrabold text-white tracking-wide">
                  {section.title}
                </span>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${section.badgeBg} ${section.badgeText} border ${section.badgeBorder}`}>
                  {section.features.length} Features
                </span>
              </div>
              <div className="mt-3 space-y-1.5">
                {section.features.map((feat) => {
                  const Icon = feat.icon;
                  return (
                    <div 
                      key={feat.id} 
                      className="flex items-center gap-2 p-1.5 rounded-lg bg-[#090c13] border border-slate-800/60 text-xs text-slate-300"
                    >
                      <Icon className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-semibold truncate">{feat.name}</span>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="pt-2 text-[10px] text-slate-500 font-mono">
              Individual 1-to-1 Tab Isolation
            </div>
          </div>
        ))}
      </div>

      {/* Active Provisioned Staff List */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden">
        <div className="p-4 border-b border-slate-800 bg-[#090c13]/60 flex items-center justify-between">
          <div>
            <h3 className="text-xs font-extrabold text-white uppercase tracking-wider">
              Active Administrative Staff Accounts ({currentAdmins.length})
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Har staff account ke pas specific features hain. Aap kabhi bhi permissions edit kar sakte hain.
            </p>
          </div>
        </div>

        <div className="divide-y divide-slate-800/60 font-sans text-xs">
          {currentAdmins.length === 0 ? (
            <div className="p-8 text-center text-slate-500">
              No staff members recorded in database yet. Click "Add Staff Member" to provision someone.
            </div>
          ) : (
            currentAdmins.map((adm, idx) => {
              const adminName = adm?.name || adm?.email?.split('@')[0] || 'Staff Member';
              const initial = adminName ? adminName.charAt(0).toUpperCase() : 'A';
              const authorizedEntry = getAuthorizedAdminEntry(adm?.email, adm?.uid, true);
              const isMasterSuperAdmin = Boolean(authorizedEntry);
              const hasAllAccess = isMasterSuperAdmin || adm?.role === 'super_admin' || adm?.permissions?.includes('all');
              const assignedPerms = Array.isArray(adm?.permissions) ? adm.permissions : [];

              return (
                <div 
                  key={adm?.uid || adm?.email || `admin-user-${idx}`} 
                  className="p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-slate-800/20 transition-colors"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center font-extrabold text-sm shrink-0">
                      {initial}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-white font-bold text-sm">{adminName}</span>
                        {authorizedEntry && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30 uppercase">
                            {authorizedEntry.tier === 'primary' ? 'Primary Super Admin' : 'Secondary Super Admin'}
                          </span>
                        )}
                        {!isMasterSuperAdmin && hasAllAccess && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-500/15 text-purple-300 border border-purple-500/30 uppercase">
                            Super Admin (All Tabs)
                          </span>
                        )}
                        {!hasAllAccess && assignedPerms.length === 1 && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                            Single Feature Staff
                          </span>
                        )}
                        {!hasAllAccess && assignedPerms.length > 1 && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                            {assignedPerms.length} Features Granted
                          </span>
                        )}
                        {adm.active === false ? (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-500/15 text-red-400 border border-red-500/30 uppercase">
                            Disabled
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 uppercase">
                            Active
                          </span>
                        )}
                      </div>

                      <div className="text-[11px] text-slate-400 font-mono mt-0.5 truncate flex items-center gap-2 flex-wrap">
                        <span>{adm?.email || 'No email registered'} · UID: {adm?.uid || 'N/A'}</span>
                        {isSuperAdmin && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold">
                            <KeyRound className="w-3 h-3 text-emerald-400" />
                            <span>2-Step Secret: <strong className="text-white">Server-Hashed</strong></span>
                          </span>
                        )}
                      </div>

                      {/* Display Human-Readable Granted Features Badges */}
                      <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                        {hasAllAccess ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-500/10 text-purple-300 border border-purple-500/30">
                            ⭐ Full Access to All Current & Future Features
                          </span>
                        ) : assignedPerms.length === 0 ? (
                          <span className="text-[10px] text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-md border border-amber-500/20">
                            No active features assigned yet
                          </span>
                        ) : (
                          assignedPerms.map((p) => {
                            const feat = getFeatureInfo(p);
                            const Icon = feat.icon;
                            return (
                              <span 
                                key={p} 
                                className={`inline-flex items-center gap-1.5 text-[10px] font-bold px-2 py-0.5 rounded-md ${feat.category.badgeBg} ${feat.category.badgeText} border ${feat.category.badgeBorder}`}
                                title={feat.description || feat.name}
                              >
                                <Icon className="w-3 h-3 shrink-0" />
                                <span>{feat.name}</span>
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Actions for Staff */}
                  <div className="flex items-center gap-2 shrink-0 self-end md:self-center">
                    {isSuperAdmin && !isMasterSuperAdmin && (
                      <>
                        <button
                          onClick={() => handleToggleStatus(adm)}
                          className={`px-2.5 py-1.5 text-xs font-bold rounded-xl transition-all border cursor-pointer ${
                            adm.active === false
                              ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30 hover:bg-emerald-500/20'
                              : 'bg-amber-500/10 text-amber-400 border-amber-500/30 hover:bg-amber-500/20'
                          }`}
                          title={adm.active === false ? 'Enable Admin Access' : 'Disable Admin Access'}
                        >
                          {adm.active === false ? 'Enable' : 'Disable'}
                        </button>

                        <button
                          onClick={() => handleOpenRecovery(adm)}
                          className="px-2.5 py-1.5 text-xs font-bold text-sky-400 hover:text-white bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                          title="Inspect sign-in providers & generate a real password reset link (same UID)"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span>Recover Login</span>
                        </button>

                        <button
                          onClick={() => handleOpenEdit(adm)}
                          className="px-3 py-1.5 text-xs font-bold text-emerald-400 hover:text-white bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
                          title="Change features/permissions or 2-step code"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit Permissions</span>
                        </button>

                        <button
                          onClick={() => setDeleteConfirmAdmin(adm)}
                          className="p-1.5 text-red-400 hover:text-white hover:bg-red-500/20 rounded-xl border border-red-500/20 transition-colors cursor-pointer text-xs"
                          title="Revoke Staff Access"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* PROVISION STAFF MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-2xl p-6 shadow-2xl space-y-5 my-8 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                  <UserCheck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">Add Staff Member</h3>
                  <p className="text-[11px] text-slate-400">2-Step Verification Code banayein aur feature permissions assign karein</p>
                </div>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddAdmin} className="space-y-4 flex-1 overflow-y-auto pr-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Staff Email Address *
                  </label>
                  <input
                    type="email"
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    placeholder="staff@moinbattle.com"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Staff Full Name
                  </label>
                  <input
                    type="text"
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    placeholder="e.g. Rahul Operations"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Firebase Authentication UID *
                  </label>
                  <input
                    type="text"
                    value={newAdminUid}
                    onChange={(e) => setNewAdminUid(e.target.value)}
                    placeholder="Firebase Console > Authentication > User UID"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
                    required
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold text-emerald-400 uppercase tracking-wider">
                      Create 2-Step Verification Code *
                    </label>
                    <button
                      type="button"
                      onClick={() => setNewAdminTwoStepCode(generateRandomTwoStepCode(newAdminName || newAdminEmail.split('@')[0]))}
                      className="text-[10px] font-bold text-emerald-400 hover:text-emerald-300 underline cursor-pointer"
                    >
                      Auto-Generate
                    </button>
                  </div>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-emerald-400">
                      <KeyRound className="w-3.5 h-3.5" />
                    </div>
                    <input
                      type="text"
                      value={newAdminTwoStepCode}
                      onChange={(e) => setNewAdminTwoStepCode(e.target.value)}
                      placeholder="Create 2-step code for staff (e.g. Rahul123)"
                      className="w-full pl-8 pr-3 py-2 bg-[#090c13] border border-emerald-500/40 rounded-xl text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
                      required
                    />
                  </div>
                </div>
              </div>

              {/* Role Preset Selector */}
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Account Type
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setNewAdminRole('staff');
                      if (selectedPerms.includes('all')) setSelectedPerms([]);
                    }}
                    className={`p-2 rounded-xl text-xs font-bold border text-left cursor-pointer transition-all ${
                      newAdminRole !== 'super_admin'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#090c13] border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    🎯 Single / Custom Feature Staff
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setNewAdminRole('super_admin');
                      setSelectedPerms(['all']);
                    }}
                    className={`p-2 rounded-xl text-xs font-bold border text-left cursor-pointer transition-all ${
                      newAdminRole === 'super_admin'
                        ? 'bg-purple-500/15 border-purple-500/40 text-purple-300'
                        : 'bg-[#090c13] border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    ⚡ Super Admin (Full Access)
                  </button>
                </div>
              </div>

              {/* SINGLE FEATURE / GRANULAR PERMISSIONS PICKER */}
              {newAdminRole !== 'super_admin' ? (
                <div className="space-y-4 pt-1">
                  <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                    <div>
                      <span className="text-xs font-bold text-white uppercase tracking-wider">
                        Feature Permissions Matrix
                      </span>
                      <p className="text-[11px] text-slate-400">
                        Staff ko <strong>Single Feature</strong> dene ke liye kisi bhi feature par click karein ya "Select Only This" dabayein.
                      </p>
                    </div>
                    <span className="text-xs font-mono font-bold text-emerald-400 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 shrink-0">
                      {selectedPerms.length} Selected
                    </span>
                  </div>

                  {/* Render the 4 Sections */}
                  {PERMISSION_SECTIONS.map((section) => (
                    <div 
                      key={section.id} 
                      className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-extrabold text-white tracking-wide">
                            {section.title}
                          </span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${section.badgeBg} ${section.badgeText} border ${section.badgeBorder}`}>
                            {section.features.length}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const secIds = section.features.map(f => f.id);
                              setSelectedPerms(prev => Array.from(new Set([...prev, ...secIds])));
                            }}
                            className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
                          >
                            Select All
                          </button>
                          <span className="text-slate-600">|</span>
                          <button
                            type="button"
                            onClick={() => {
                              const secIds = new Set(section.features.map(f => f.id));
                              setSelectedPerms(prev => prev.filter(id => !secIds.has(id)));
                            }}
                            className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      {section.id === 'format_access' && (
                        <div className="px-2.5 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-[10px] text-cyan-200 leading-relaxed">
                          <strong>Strict Format Lock:</strong> Staff ko jo format denge (e.g. <strong>BR Solo Only</strong> ya <strong>BR Duo Only</strong>), woh sirf usi format ka Match aur Room ID/Pass de payega. Sirf Room ID/Pass tab ke liye <strong>Room ID &amp; Passwords Tab + Format</strong> select karein.
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {section.features.map((feat) => {
                          const Icon = feat.icon;
                          const isChecked = selectedPerms.includes(feat.id);

                          return (
                            <div
                              key={feat.id}
                              className={`p-2.5 rounded-xl border transition-all flex flex-col justify-between gap-1.5 ${
                                isChecked
                                  ? `${section.badgeBg} ${section.badgeBorder} ring-1 ring-emerald-500/20`
                                  : 'bg-slate-900/40 border-slate-800/80 hover:border-slate-700'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <label 
                                  onClick={() => handleTogglePerm(feat.id)}
                                  className="flex items-start gap-2.5 cursor-pointer flex-1"
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => {}}
                                    className="mt-0.5 rounded border-slate-700 text-emerald-500 focus:ring-0 shrink-0 cursor-pointer"
                                  />
                                  <div>
                                    <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                                      <Icon className={`w-3.5 h-3.5 ${isChecked ? section.badgeText : 'text-slate-400'}`} />
                                      <span>{feat.name}</span>
                                    </div>
                                    <p className="text-[10px] text-slate-400 leading-tight mt-0.5 line-clamp-2">
                                      {feat.description}
                                    </p>
                                  </div>
                                </label>
                              </div>

                              {/* Single Feature Quick Click Button */}
                              <button
                                type="button"
                                onClick={() => handleSelectSingleFeature(feat.id)}
                                className={`self-end text-[10px] font-bold px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                                  isChecked && selectedPerms.length === 1
                                    ? 'bg-emerald-500 text-black shadow-sm'
                                    : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/60'
                                }`}
                              >
                                {isChecked && selectedPerms.length === 1 ? '✓ Only This Granted' : 'Select Only This'}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-purple-500/10 border border-purple-500/30 text-xs text-purple-300 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-purple-400" />
                    <span>Super Administrator Full Privileges</span>
                  </div>
                  <p className="text-[11px] text-purple-300/80">
                    This user will have unrestricted master control over all tournaments, wallets, withdrawals, payments, content, and system configuration.
                  </p>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? 'Saving Staff...' : 'Save & Provision Staff'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* EDIT STAFF PERMISSIONS MODAL */}
      {editAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-2xl p-6 shadow-2xl space-y-5 my-8 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center border border-emerald-500/30">
                  <Edit3 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Edit Permissions: {editAdmin.name || editAdmin.email}
                  </h3>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {editAdmin.email} · {editAdmin.uid}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setEditAdmin(null)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEditPermissions} className="space-y-4 flex-1 overflow-y-auto pr-1">
              {/* Staff 2-Step Verification Code Editor */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold text-emerald-400 uppercase tracking-wider">
                    Rotate Staff 2-Step Verification Code (Optional)
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditTwoStepCode(generateRandomTwoStepCode(editAdmin.name || editAdmin.email.split('@')[0]))}
                    className="text-[10px] font-bold text-emerald-400 hover:text-emerald-300 underline cursor-pointer"
                  >
                    Auto-Generate New Code
                  </button>
                </div>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-emerald-400">
                    <KeyRound className="w-3.5 h-3.5" />
                  </div>
                  <input
                    type="password"
                    value={editTwoStepCode}
                    onChange={(e) => setEditTwoStepCode(e.target.value)}
                    placeholder="Leave blank to keep existing server-hashed secret (min 6 chars to rotate)"
                    className="w-full pl-8 pr-3 py-2 bg-[#090c13] border border-emerald-500/40 rounded-xl text-xs font-bold text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  Entered code is hashed securely on the server (scrypt) and never stored in plaintext.
                </p>
              </div>

              {/* Account Type Toggle */}
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Account Access Level
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditRole('staff');
                      if (editPerms.includes('all')) {
                        setEditPerms([]);
                      }
                    }}
                    className={`p-2 rounded-xl text-xs font-bold border text-left cursor-pointer transition-all ${
                      editRole !== 'super_admin'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#090c13] border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    🎯 Single / Custom Feature Staff
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditRole('super_admin');
                      setEditPerms(['all']);
                    }}
                    className={`p-2 rounded-xl text-xs font-bold border text-left cursor-pointer transition-all ${
                      editRole === 'super_admin'
                        ? 'bg-purple-500/15 border-purple-500/40 text-purple-300'
                        : 'bg-[#090c13] border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    ⚡ Super Admin (Full Access)
                  </button>
                </div>
              </div>

              {/* Single Feature / Granular Permissions Matrix */}
              {editRole !== 'super_admin' ? (
                <div className="space-y-4 pt-1">
                  <div className="flex items-center justify-between pb-1 border-b border-slate-800">
                    <div>
                      <span className="text-xs font-bold text-white uppercase tracking-wider">
                        Feature Permissions
                      </span>
                      <p className="text-[11px] text-slate-400">
                        Staff ko jo feature denge, login par <strong>sirf wahi tab dikhega</strong>.
                      </p>
                    </div>
                    <span className="text-xs font-mono font-bold text-emerald-400 px-2 py-0.5 rounded-md bg-emerald-500/10 border border-emerald-500/30 shrink-0">
                      {editPerms.length} Selected
                    </span>
                  </div>

                  {PERMISSION_SECTIONS.map((section) => (
                    <div 
                      key={section.id} 
                      className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-extrabold text-white tracking-wide">
                            {section.title}
                          </span>
                          <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${section.badgeBg} ${section.badgeText} border ${section.badgeBorder}`}>
                            {section.features.length}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const secIds = section.features.map(f => f.id);
                              setEditPerms(prev => Array.from(new Set([...prev, ...secIds])));
                            }}
                            className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
                          >
                            Select All
                          </button>
                          <span className="text-slate-600">|</span>
                          <button
                            type="button"
                            onClick={() => {
                              const secIds = new Set(section.features.map(f => f.id));
                              setEditPerms(prev => prev.filter(id => !secIds.has(id)));
                            }}
                            className="text-[10px] text-slate-400 hover:text-white cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>

                      {section.id === 'format_access' && (
                        <div className="px-2.5 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/25 text-[10px] text-cyan-200 leading-relaxed">
                          <strong>Strict Format Lock:</strong> Staff ko jo format denge (e.g. <strong>BR Solo Only</strong> ya <strong>BR Duo Only</strong>), woh sirf usi format ka Match aur Room ID/Pass de payega. Sirf Room ID/Pass tab ke liye <strong>Room ID &amp; Passwords Tab + Format</strong> select karein.
                        </div>
                      )}

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {section.features.map((feat) => {
                          const Icon = feat.icon;
                          const isChecked = editPerms.includes(feat.id);

                          return (
                            <div
                              key={feat.id}
                              className={`p-2.5 rounded-xl border transition-all flex flex-col justify-between gap-1.5 ${
                                isChecked
                                  ? `${section.badgeBg} ${section.badgeBorder} ring-1 ring-emerald-500/20`
                                  : 'bg-slate-900/40 border-slate-800/80 hover:border-slate-700'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <label 
                                  onClick={() => handleToggleEditPerm(feat.id)}
                                  className="flex items-start gap-2.5 cursor-pointer flex-1"
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => {}}
                                    className="mt-0.5 rounded border-slate-700 text-emerald-500 focus:ring-0 shrink-0 cursor-pointer"
                                  />
                                  <div>
                                    <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                                      <Icon className={`w-3.5 h-3.5 ${isChecked ? section.badgeText : 'text-slate-400'}`} />
                                      <span>{feat.name}</span>
                                    </div>
                                    <p className="text-[10px] text-slate-400 leading-tight mt-0.5 line-clamp-2">
                                      {feat.description}
                                    </p>
                                  </div>
                                </label>
                              </div>

                              {/* Single Feature Quick Click Button */}
                              <button
                                type="button"
                                onClick={() => handleSelectSingleFeatureEdit(feat.id)}
                                className={`self-end text-[10px] font-bold px-2 py-0.5 rounded-md transition-all cursor-pointer ${
                                  isChecked && editPerms.length === 1
                                    ? 'bg-emerald-500 text-black shadow-sm'
                                    : 'bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700/60'
                                }`}
                              >
                                {isChecked && editPerms.length === 1 ? '✓ Only This Granted' : 'Select Only This'}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-4 rounded-xl bg-purple-500/10 border border-purple-500/30 text-xs text-purple-300 space-y-1">
                  <div className="font-bold flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-purple-400" />
                    <span>Super Administrator Full Privileges</span>
                  </div>
                  <p className="text-[11px] text-purple-300/80">
                    This staff user has unrestricted master access to all platform modules and controls.
                  </p>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditAdmin(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] disabled:opacity-50 cursor-pointer"
                >
                  {isSavingEdit ? 'Saving Changes...' : 'Save Permissions'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Revoke Confirmation Dialog */}
      {deleteConfirmAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-red-500/30 rounded-2xl p-6 max-w-sm w-full space-y-4 shadow-2xl">
            <div className="text-center">
              <h3 className="text-base font-bold text-white">Revoke Staff Access?</h3>
              <p className="text-xs text-slate-400 mt-1">
                Are you sure you want to remove <strong>{deleteConfirmAdmin.email}</strong> from administrative staff? They will immediately lose access to the Admin Web panel.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                onClick={() => setDeleteConfirmAdmin(null)}
                className="w-1/2 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() => handleRevokeStaff(deleteConfirmAdmin)}
                className="w-1/2 py-2 bg-red-500 hover:bg-red-400 text-white font-bold text-xs rounded-xl transition-colors cursor-pointer"
              >
                Yes, Revoke
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Staff Login & Password Recovery Modal */}
      {recoveryAdmin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
          onClick={handleCloseRecoveryModal}
        >
          <div
            className="bg-[#0f131c] border border-slate-800 rounded-2xl p-6 max-w-lg w-full space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Staff Account Recovery</h3>
                <p className="text-xs text-slate-400 mt-0.5 font-mono break-all">
                  {recoveryAdmin.email} · UID: {recoveryAdmin.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseRecoveryModal}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isLoadingRecovery && (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                <span>Inspecting Firebase Auth providers...</span>
              </div>
            )}

            {recoveryError && (
              <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-200 leading-relaxed">
                {recoveryError}
              </div>
            )}

            {!isLoadingRecovery && recoveryData?.account && (
              <div className="space-y-3 text-xs">
                <div className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Linked Sign-In Methods</span>
                    <span className="font-mono font-bold text-white">
                      {recoveryData.account.providers.length > 0
                        ? recoveryData.account.providers.join(', ')
                        : 'None'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Email Verified</span>
                    <span className={recoveryData.account.emailVerified ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                      {recoveryData.account.emailVerified ? 'Yes' : 'No'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-400">Auth Status</span>
                    <span className={recoveryData.account.disabled ? 'text-red-400 font-bold' : 'text-emerald-400 font-bold'}>
                      {recoveryData.account.disabled ? 'Disabled' : 'Active'}
                    </span>
                  </div>
                </div>

                {!recoveryData.account.hasPasswordProvider && (
                  <div className="p-3.5 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 leading-relaxed">
                    <strong>Root Cause Detected:</strong> This existing account does <strong>not</strong> currently have an Email/Password provider linked ({recoveryData.account.hasGoogleProvider ? 'Google Sign-In only' : 'no password set'}). That is why Forgot Password can silently show &quot;Email Sent&quot; without delivering an email. Generating a reset link below lets them set a password on the <strong>exact same UID</strong> without deleting or resetting any wallet/match data.
                  </div>
                )}

                {recoveryData.message && (
                  <div className="p-3 rounded-xl bg-sky-950/40 border border-sky-500/30 text-sky-200 leading-relaxed">
                    {recoveryData.message}
                  </div>
                )}

                {recoveryData.resetLink && (
                  <div className="space-y-2">
                    <label className="block text-[11px] font-bold text-slate-300">
                      One-Time Password Reset Link (No email was sent by this server)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={recoveryData.resetLink}
                        className="flex-1 px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-[11px] font-mono text-slate-200 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={handleCopyResetLink}
                        className="px-3 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{copiedResetLink ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Share privately only with this staff member. The link is cleared when you close this modal and is never logged.
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={handleCloseRecoveryModal}
                className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl cursor-pointer"
              >
                Close
              </button>
              {recoveryData?.account && !recoveryData.account.disabled && (
                <button
                  type="button"
                  disabled={isGeneratingResetLink}
                  onClick={handleGenerateResetLink}
                  className="px-4 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isGeneratingResetLink ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Generating...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Generate Password Reset Link</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
