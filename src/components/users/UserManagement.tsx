import React, { useState, useEffect, useMemo } from 'react';
import { 
  Search, 
  Ban, 
  CheckCircle, 
  CheckCircle2,
  AlertCircle,
  Eye, 
  X, 
  Wallet as WalletIcon, 
  Gamepad2, 
  ChevronLeft, 
  ChevronRight, 
  Copy,
  Check,
  Edit3,
  Save,
  Trophy,
  History,
  Lock,
  Phone,
  ShieldCheck,
  AlertTriangle,
  Plus,
  Minus
} from 'lucide-react';
import { UserProfile, Wallet, Tournament, Transaction, JoinedParticipant, DepositRequest, isCreditTransaction } from '../../types';
import {
  updateUserAccountStatus,
  updateUserPermittedDetails,
  fetchAllWallets,
  fetchUserWallet,
  formatUserFacingError,
  deduplicateDepositTransactions
} from '../../services/adminService';
import { buildAccountAuditContext, auditUserAccount, AccountClassification } from '../../utils/accountAuditUtils';
import { formatISTDate, formatISTDateTime } from '../../utils/dateUtils';
import { BalanceAdjustmentModal } from '../wallet/BalanceAdjustmentModal';

interface UserManagementProps {
  users: UserProfile[];
  tournaments?: Tournament[];
  transactions?: Transaction[];
  deposits?: DepositRequest[];
  authUids?: string[] | null;
  registrations?: JoinedParticipant[];
  onRefreshUsers: () => void;
  onOpenWalletAdjustment: (userId: string, email: string) => void;
}

export const UserManagement: React.FC<UserManagementProps> = ({
  users,
  tournaments = [],
  transactions = [],
  deposits = [],
  authUids = null,
  registrations = [],
  onRefreshUsers,
  onOpenWalletAdjustment
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'blocked' | 'suspended'>('all');
  const [accountTab, setAccountTab] = useState<'genuine' | 'needs_review' | 'test_probe' | 'all'>('genuine');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [copiedUid, setCopiedUid] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Wallets map { [userId]: Wallet }
  const [walletsMap, setWalletsMap] = useState<Record<string, Wallet>>({});

  // Selected User Modal / Drawer State
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const [drawerTab, setDrawerTab] = useState<'profile' | 'tournaments' | 'transactions'>('profile');
  const [drawerWallet, setDrawerWallet] = useState<Wallet | null>(null);
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [editForm, setEditForm] = useState({
    fullName: '',
    freeFireName: '',
    freeFireUid: '',
    phone: ''
  });

  // Block Action Modal
  const [blockModalOpen, setBlockModalOpen] = useState(false);
  const [blockReason, setBlockReason] = useState('');
  const [blockError, setBlockError] = useState<string | null>(null);
  const [targetStatus, setTargetStatus] = useState<'blocked' | 'suspended' | 'active'>('blocked');
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // Direct Wallet Balance Adjustment Modal
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [targetAdjustUser, setTargetAdjustUser] = useState<{ id: string; email: string; name?: string; ffName?: string } | null>(null);

  const showFeedback = (type: 'success' | 'error', text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  const handleOpenAdjust = (userId: string, email: string, name?: string, ffName?: string) => {
    setTargetAdjustUser({ id: userId, email, name, ffName });
    setAdjustModalOpen(true);
    if (onOpenWalletAdjustment) {
      onOpenWalletAdjustment(userId, email);
    }
  };

  // Load all user wallets on mount / refresh
  useEffect(() => {
    let isMounted = true;
    fetchAllWallets()
      .then((map) => {
        if (isMounted) setWalletsMap(map);
      });
    return () => { isMounted = false; };
  }, [users]);

  // Evidence-based account audit (separates genuine, needs review, and test/probe accounts; NEVER auto-deletes)
  const { auditByUid, classificationCounts } = useMemo(() => {
    const ctx = buildAccountAuditContext(users, deposits, authUids);
    const map = new Map<string, ReturnType<typeof auditUserAccount>>();
    const counts: Record<AccountClassification | 'all', number> = {
      genuine: 0,
      needs_review: 0,
      test_probe: 0,
      all: users.length
    };
    for (const u of users) {
      const uid = String(u.uid || u.id || '').trim();
      const result = auditUserAccount(u, ctx);
      if (uid) map.set(uid, result);
      counts[result.classification] += 1;
    }
    return { auditByUid: map, classificationCounts: counts };
  }, [users, deposits, authUids]);

  // Multi-field search by FF Name, FF UID, Mobile Number, Name, Gmail, UID
  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      const uidKey = String(u.uid || u.id || '').trim();
      const audit = uidKey ? auditByUid.get(uidKey) : undefined;
      const cls: AccountClassification = audit?.classification || 'genuine';
      if (accountTab !== 'all' && cls !== accountTab) return false;

      const q = searchQuery.toLowerCase().trim();
      const raw = u as any;
      const mobileVal = String(
        u.phone || raw.phoneNumber || raw.mobile || raw.mobileNumber || raw.whatsapp || ''
      ).toLowerCase();
      const matchesSearch =
        !q ||
        (u.fullName && u.fullName.toLowerCase().includes(q)) ||
        (u.userName && u.userName.toLowerCase().includes(q)) ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        (u.freeFireName && u.freeFireName.toLowerCase().includes(q)) ||
        (u.ffName && u.ffName.toLowerCase().includes(q)) ||
        (u.freeFireUid && String(u.freeFireUid).toLowerCase().includes(q)) ||
        (u.ffUid && String(u.ffUid).toLowerCase().includes(q)) ||
        (mobileVal && mobileVal.includes(q)) ||
        (u.uid && u.uid.toLowerCase().includes(q)) ||
        (u.id && u.id.toLowerCase().includes(q));

      const matchesStatus = statusFilter === 'all' || u.accountStatus === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [users, auditByUid, accountTab, searchQuery, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const paginatedUsers = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredUsers.slice(start, start + pageSize);
  }, [filteredUsers, currentPage, pageSize]);

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedUid(text);
    setTimeout(() => setCopiedUid(null), 2000);
  };

  const handleOpenUserDetail = async (user: UserProfile) => {
    setSelectedUser(user);
    setDrawerTab('profile');
    setIsEditingProfile(false);
    setEditForm({
      fullName: user.fullName || user.userName || '',
      freeFireName: user.freeFireName || user.ffName || user.ign || '',
      freeFireUid: user.freeFireUid || user.ffUid || '',
      phone: user.phone || ''
    });
    try {
      const w = await fetchUserWallet(user.uid);
      setDrawerWallet(w);
    } catch (e) {
      console.warn('Failed to fetch wallet:', e);
      setDrawerWallet(null);
    }
  };

  const handleSaveProfileEdits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;
    setIsSavingProfile(true);
    try {
      await updateUserPermittedDetails(selectedUser.uid, {
        fullName: editForm.fullName.trim(),
        freeFireName: editForm.freeFireName.trim(),
        freeFireUid: editForm.freeFireUid.trim(),
        phone: editForm.phone.trim()
      });
      setSelectedUser({
        ...selectedUser,
        fullName: editForm.fullName.trim(),
        freeFireName: editForm.freeFireName.trim(),
        freeFireUid: editForm.freeFireUid.trim(),
        phone: editForm.phone.trim()
      });
      setIsEditingProfile(false);
      showFeedback('success', `Updated profile details for ${editForm.fullName || selectedUser.email}.`);
      onRefreshUsers();
    } catch (err) {
      showFeedback('error', `Failed to update user details: ${formatUserFacingError(err)}`);
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handleTriggerStatusChange = (status: 'blocked' | 'suspended' | 'active') => {
    setTargetStatus(status);
    setBlockReason('');
    setBlockError(null);
    setBlockModalOpen(true);
  };

  const handleConfirmStatusChange = async () => {
    if (!selectedUser) return;
    if (targetStatus !== 'active' && !blockReason.trim()) {
      setBlockError('A specific reason is strictly required to block or suspend a user account.');
      return;
    }

    setIsUpdatingStatus(true);
    setBlockError(null);
    try {
      await updateUserAccountStatus(selectedUser.uid, targetStatus, blockReason.trim());
      setBlockModalOpen(false);
      setSelectedUser({
        ...selectedUser,
        accountStatus: targetStatus,
        blockReason: targetStatus !== 'active' ? blockReason.trim() : ''
      });
      showFeedback(
        'success',
        `Account ${selectedUser.email || selectedUser.uid} is now ${targetStatus.toUpperCase()}.`
      );
      onRefreshUsers();
    } catch (err) {
      setBlockError(`Failed to update account status: ${formatUserFacingError(err)}`);
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  // Selected user's tournament registrations & transactions
  const selectedUserRegistrations = useMemo(() => {
    if (!selectedUser) return [];
    return registrations.filter(
      (r) =>
        r.userId === selectedUser.uid ||
        (selectedUser.freeFireUid && r.freeFireUid === selectedUser.freeFireUid)
    );
  }, [selectedUser, registrations]);

  const selectedUserTransactions = useMemo(() => {
    if (!selectedUser) return [];
    const matched = transactions.filter(
      (t) =>
        t.userId === selectedUser.uid ||
        (selectedUser.email && t.userEmail?.toLowerCase() === selectedUser.email.toLowerCase())
    );
    return deduplicateDepositTransactions(matched, { singleUserScope: true });
  }, [selectedUser, transactions]);

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between text-xs font-bold shadow-lg ${
            feedback.type === 'success'
              ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
              : 'bg-red-950/40 border-red-500/40 text-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="p-1 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Account Classification Tabs (Evidence-Based — Never Auto-Deletes) */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-2xl bg-[#0f131c] border border-slate-800">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'genuine', label: 'Genuine Players', count: classificationCounts.genuine, color: 'emerald' },
              { id: 'needs_review', label: 'Needs Review', count: classificationCounts.needs_review, color: 'amber' },
              { id: 'test_probe', label: 'Test / Probe', count: classificationCounts.test_probe, color: 'rose' },
              { id: 'all', label: 'All Records', count: classificationCounts.all, color: 'slate' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setAccountTab(tab.id);
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                accountTab === tab.id
                  ? tab.color === 'emerald'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                    : tab.color === 'amber'
                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    : tab.color === 'rose'
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    : 'bg-slate-800 text-white border border-slate-700'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>{tab.label}</span>
              <span className="px-1.5 py-0.5 rounded-md bg-slate-900/90 text-[10px] font-mono">
                {tab.count}
              </span>
            </button>
          ))}
        </div>
        <div className="text-[11px] text-slate-500 px-2">
          {authUids && authUids.length > 0
            ? `Firebase Auth verified (${authUids.length} UIDs synced)`
            : 'Evidence audit active · No records auto-deleted'}
        </div>
      </div>

      {/* Search and Filters Bar */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Search by Free Fire Name, FF UID, Mobile Number, Real Name, Gmail, or UID..."
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500 transition-colors"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as any);
              setCurrentPage(1);
            }}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
          >
            <option value="all">All Account Statuses</option>
            <option value="active">Active Only</option>
            <option value="blocked">Blocked Only</option>
            <option value="suspended">Suspended Only</option>
          </select>

          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setCurrentPage(1);
            }}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 focus:outline-none focus:border-emerald-500"
          >
            <option value={15}>15 per page</option>
            <option value={30}>30 per page</option>
            <option value={50}>50 per page</option>
          </select>
        </div>
      </div>

      {/* Users Data Grid */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">Player &amp; Account</th>
                <th className="py-3.5 px-4">Mobile Number</th>
                <th className="py-3.5 px-4">Free Fire In-Game Name</th>
                <th className="py-3.5 px-4">Free Fire UID</th>
                <th className="py-3.5 px-4">Firebase UID</th>
                <th className="py-3.5 px-4 text-right">Main Bal.</th>
                <th className="py-3.5 px-4 text-right">Winning Bal.</th>
                <th className="py-3.5 px-4 text-right">Bonus Bal.</th>
                <th className="py-3.5 px-4 text-right text-amber-300">All Balance</th>
                <th className="py-3.5 px-4 text-center">Status</th>
                <th className="py-3.5 px-4">Registered (IST)</th>
                <th className="py-3.5 px-4 text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {paginatedUsers.length === 0 ? (
                <tr>
                  <td colSpan={12} className="py-12 text-center text-slate-500">
                    No users matching the search or filter criteria.
                  </td>
                </tr>
              ) : (
                paginatedUsers.map((user, idx) => {
                  const wallet = walletsMap[user.uid] || { mainBalance: 0, winningBalance: 0, bonusBalance: 0 };
                  const regDate = formatISTDate(user.createdAt);
                  const rawUser = user as any;
                  const mobileNumber = String(
                    user.phone ||
                    rawUser.phoneNumber ||
                    rawUser.mobile ||
                    rawUser.mobileNumber ||
                    rawUser.whatsapp ||
                    ''
                  ).trim();

                  const audit = auditByUid.get(String(user.uid || user.id || '').trim());
                  return (
                    <tr 
                      key={user.uid || user.id || user.email || `user-row-${idx}`}
                      className="hover:bg-slate-800/25 transition-colors group cursor-pointer"
                      onClick={() => handleOpenUserDetail(user)}
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-white truncate max-w-[180px] flex items-center gap-1.5">
                          <span className="truncate">{user.fullName || user.userName || user.ffName || user.freeFireName || 'Player'}</span>
                          {audit?.authVerified === true && (
                            <span title="Verified in Firebase Auth">
                              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate max-w-[180px]">
                          {user.email || '—'}
                        </div>
                        {audit && audit.evidence.length > 0 && (
                          <div
                            className={`mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold ${
                              audit.classification === 'test_probe'
                                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            }`}
                            title={audit.evidence.join(' • ')}
                          >
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate max-w-[155px]">{audit.evidence[0]}</span>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {mobileNumber ? (
                          <button
                            type="button"
                            onClick={() => handleCopy(mobileNumber)}
                            className="font-mono text-xs font-semibold text-sky-300 hover:text-emerald-400 flex items-center gap-1.5 transition-colors cursor-pointer group"
                            title="Click to copy Mobile Number"
                          >
                            <Phone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            <span>{mobileNumber}</span>
                            {copiedUid === mobileNumber ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3 text-slate-500 group-hover:text-emerald-400" />
                            )}
                          </button>
                        ) : (
                          <span className="text-slate-500 text-[11px] font-mono">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <div className="font-bold text-emerald-400 flex items-center gap-1.5">
                          <Gamepad2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                          <span>{user.freeFireName || user.ffName || user.ign || 'Not Set'}</span>
                        </div>
                      </td>

                      <td className="py-3 px-4 font-mono font-bold text-slate-200" onClick={(e) => e.stopPropagation()}>
                        {user.freeFireUid || user.ffUid ? (
                          <button
                            onClick={() => handleCopy(user.freeFireUid || user.ffUid || '')}
                            className="font-mono text-xs text-slate-200 hover:text-emerald-400 flex items-center gap-1.5 transition-colors cursor-pointer group"
                            title="Click to copy Free Fire UID"
                          >
                            <span>{user.freeFireUid || user.ffUid}</span>
                            {copiedUid === (user.freeFireUid || user.ffUid) ? (
                              <Check className="w-3 h-3 text-emerald-400" />
                            ) : (
                              <Copy className="w-3 h-3 text-slate-500 group-hover:text-emerald-400" />
                            )}
                          </button>
                        ) : (
                          <span className="text-slate-500 font-normal">—</span>
                        )}
                      </td>

                      <td className="py-3 px-4" onClick={(e) => e.stopPropagation()}>
                        <button
                          onClick={() => handleCopy(user.uid)}
                          className="font-mono text-[11px] text-slate-400 hover:text-emerald-400 flex items-center gap-1 transition-colors cursor-pointer"
                          title="Click to copy Firebase UID"
                        >
                          <span>{user.uid ? `${user.uid.substring(0, 8)}...` : '—'}</span>
                          {copiedUid === user.uid ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3 text-slate-500" />
                          )}
                        </button>
                      </td>

                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-200 tabular-nums">
                        ₹{wallet.mainBalance ?? 0}
                      </td>

                      <td className="py-3 px-4 text-right font-mono font-bold text-emerald-400 tabular-nums">
                        ₹{wallet.winningBalance ?? 0}
                      </td>

                      <td className="py-3 px-4 text-right font-mono font-bold text-purple-400 tabular-nums">
                        ₹{wallet.bonusBalance ?? 0}
                      </td>

                      <td className="py-3 px-4 text-right font-mono font-extrabold text-amber-300 tabular-nums">
                        ₹{(Number(wallet.mainBalance || 0) + Number(wallet.winningBalance || 0) + Number(wallet.bonusBalance || 0)).toLocaleString('en-IN')}
                      </td>

                      <td className="py-3 px-4 text-center">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          user.accountStatus === 'active' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                          user.accountStatus === 'blocked' ? 'bg-red-500/10 text-red-400 border border-red-500/20' :
                          'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                        }`}>
                          {user.accountStatus || 'active'}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-slate-400 font-mono text-[11px] whitespace-nowrap">
                        {regDate}
                      </td>

                      <td className="py-3 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            onClick={() => handleOpenAdjust(user.uid, user.email, user.fullName, user.freeFireName)}
                            title="Adjust Player Balance"
                            className="px-2 py-1 bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/30 rounded-lg text-[10px] font-bold transition-colors cursor-pointer flex items-center gap-1 shadow-sm"
                          >
                            <WalletIcon className="w-3 h-3" />
                            <span>Adjust</span>
                          </button>

                          <button
                            onClick={() => handleOpenUserDetail(user)}
                            title="View Full Profile, History & Edit"
                            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        <div className="p-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#090c13]/50 text-xs">
          <div className="text-slate-400">
            Showing <span className="font-bold text-white">{Math.min(filteredUsers.length, (currentPage - 1) * pageSize + 1)}</span> to{' '}
            <span className="font-bold text-white">{Math.min(filteredUsers.length, currentPage * pageSize)}</span> of{' '}
            <span className="font-bold text-white">{filteredUsers.length}</span> players
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage <= 1}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono text-slate-300 font-semibold px-2">
              Page {currentPage} of {totalPages}
            </span>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage >= totalPages}
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* User Detail Slide-over Drawer */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-black/75 backdrop-blur-sm">
          <div className="bg-[#0f131c] border-l border-slate-800 w-full max-w-lg h-full p-6 flex flex-col justify-between overflow-y-auto shadow-2xl">
            <div className="space-y-5">
              {/* Drawer Header */}
              <div className="flex items-center justify-between pb-4 border-b border-slate-800">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-base">
                    {selectedUser.fullName?.charAt(0) || 'P'}
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">{selectedUser.fullName || 'Player'}</h3>
                    <p className="text-xs text-slate-400 font-mono">{selectedUser.email}</p>
                  </div>
                </div>
                <button 
                  onClick={() => setSelectedUser(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Drawer Sub-Navigation Tabs */}
              <div className="grid grid-cols-3 gap-1 p-1 bg-[#090c13] rounded-xl border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setDrawerTab('profile')}
                  className={`py-2 rounded-lg font-bold transition-all cursor-pointer ${
                    drawerTab === 'profile'
                      ? 'bg-emerald-500 text-black'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Profile &amp; Edit
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('tournaments')}
                  className={`py-2 rounded-lg font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                    drawerTab === 'tournaments'
                      ? 'bg-emerald-500 text-black'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Trophy className="w-3.5 h-3.5" />
                  <span>Matches ({selectedUserRegistrations.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawerTab('transactions')}
                  className={`py-2 rounded-lg font-bold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                    drawerTab === 'transactions'
                      ? 'bg-emerald-500 text-black'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Ledger ({selectedUserTransactions.length})</span>
                </button>
              </div>

              {drawerTab === 'profile' && (
                <>
                  {/* Protected Identity Section */}
                  <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                        <Lock className="w-3 h-3 text-amber-400" />
                        <span>Protected Identity Fields (Read-Only)</span>
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Firebase Auth UID:</span>
                      <div className="flex items-center gap-1.5 font-mono text-slate-300 text-[11px]">
                        <span>{selectedUser.uid}</span>
                        <button
                          onClick={() => handleCopy(selectedUser.uid)}
                          className="p-1 hover:text-emerald-400 text-slate-400 rounded cursor-pointer"
                          title="Copy Firebase UID"
                        >
                          {copiedUid === selectedUser.uid ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Account Email:</span>
                      <span className="font-mono text-slate-300 text-[11px]">{selectedUser.email || '—'}</span>
                    </div>
                  </div>

                  {/* Editable Player & Free Fire Details */}
                  <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        Player &amp; Free Fire Details
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsEditingProfile(!isEditingProfile)}
                        className="text-[11px] text-emerald-400 hover:text-emerald-300 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{isEditingProfile ? 'Cancel Edit' : 'Edit Permitted Details'}</span>
                      </button>
                    </div>

                    {isEditingProfile ? (
                      <form onSubmit={handleSaveProfileEdits} className="space-y-3 text-xs">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                            Player Name
                          </label>
                          <input
                            type="text"
                            value={editForm.fullName}
                            onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                            className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-lg text-white focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                              Free Fire IGN
                            </label>
                            <input
                              type="text"
                              value={editForm.freeFireName}
                              onChange={(e) => setEditForm({ ...editForm, freeFireName: e.target.value })}
                              className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-lg text-emerald-300 font-bold focus:outline-none focus:border-emerald-500"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                              Free Fire UID
                            </label>
                            <input
                              type="text"
                              value={editForm.freeFireUid}
                              onChange={(e) => setEditForm({ ...editForm, freeFireUid: e.target.value })}
                              className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-lg text-white font-mono focus:outline-none focus:border-emerald-500"
                            />
                          </div>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                            Phone / Mobile
                          </label>
                          <input
                            type="text"
                            value={editForm.phone}
                            onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                            className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-lg text-white font-mono focus:outline-none focus:border-emerald-500"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={isSavingProfile}
                          className="w-full py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>{isSavingProfile ? 'Saving...' : 'Save Player Details'}</span>
                        </button>
                      </form>
                    ) : (
                      <div className="space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Player Name:</span>
                          <span className="font-semibold text-white">{selectedUser.fullName || '—'}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">IGN (In-Game Name):</span>
                          <span className="font-bold text-emerald-400 flex items-center gap-1">
                            <Gamepad2 className="w-3.5 h-3.5" />
                            <span>{selectedUser.freeFireName || selectedUser.ffName || selectedUser.ign || 'Not Set'}</span>
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Free Fire UID:</span>
                          <div className="flex items-center gap-1.5 font-mono font-bold text-white">
                            <span>{selectedUser.freeFireUid || selectedUser.ffUid || '—'}</span>
                            {(selectedUser.freeFireUid || selectedUser.ffUid) && (
                              <button
                                onClick={() => handleCopy(selectedUser.freeFireUid || selectedUser.ffUid || '')}
                                className="p-1 hover:text-emerald-400 text-slate-400 rounded cursor-pointer"
                                title="Copy Free Fire UID"
                              >
                                {copiedUid === (selectedUser.freeFireUid || selectedUser.ffUid) ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-400">Mobile Number:</span>
                          <div className="flex items-center gap-1.5 font-mono font-semibold text-sky-300">
                            <span>{selectedUser.phone || '—'}</span>
                            {selectedUser.phone && (
                              <button
                                type="button"
                                onClick={() => handleCopy(selectedUser.phone || '')}
                                className="p-1 hover:text-emerald-400 text-slate-400 rounded cursor-pointer"
                                title="Copy Mobile Number"
                              >
                                {copiedUid === selectedUser.phone ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Wallet Balances */}
                  <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        Wallet Balances
                      </span>
                      <button
                        onClick={() => {
                          handleOpenAdjust(selectedUser.uid, selectedUser.email, selectedUser.fullName, selectedUser.freeFireName);
                          setSelectedUser(null);
                        }}
                        className="text-[11px] text-purple-400 hover:text-purple-300 font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <WalletIcon className="w-3 h-3" />
                        <span>Adjust Balance</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                      <div className="p-2 rounded-lg bg-[#0f131c] border border-slate-800">
                        <div className="text-[10px] text-slate-500 font-bold uppercase">Main</div>
                        <div className="text-sm font-bold text-white font-mono mt-0.5">
                          ₹{drawerWallet?.mainBalance ?? 0}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-[#0f131c] border border-slate-800">
                        <div className="text-[10px] text-slate-500 font-bold uppercase">Winning</div>
                        <div className="text-sm font-bold text-emerald-400 font-mono mt-0.5">
                          ₹{drawerWallet?.winningBalance ?? 0}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-[#0f131c] border border-slate-800">
                        <div className="text-[10px] text-slate-500 font-bold uppercase">Bonus</div>
                        <div className="text-sm font-bold text-purple-400 font-mono mt-0.5">
                          ₹{drawerWallet?.bonusBalance ?? 0}
                        </div>
                      </div>
                      <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30">
                        <div className="text-[10px] text-amber-300 font-bold uppercase">All Balance</div>
                        <div className="text-sm font-extrabold text-amber-300 font-mono mt-0.5">
                          ₹{(
                            Number(drawerWallet?.mainBalance || 0) +
                            Number(drawerWallet?.winningBalance || 0) +
                            Number(drawerWallet?.bonusBalance || 0)
                          ).toLocaleString('en-IN')}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Account Metadata */}
                  <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Account Status:</span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                        selectedUser.accountStatus === 'active' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-red-500/20 text-red-400'
                      }`}>
                        {selectedUser.accountStatus}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Registered (IST):</span>
                      <span className="font-mono text-slate-300">{formatISTDateTime(selectedUser.createdAt)}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Total Matches Joined:</span>
                      <span className="font-mono font-bold text-white">
                        {Math.max(selectedUser.totalMatches || 0, selectedUserRegistrations.length)}
                      </span>
                    </div>
                    {selectedUser.blockReason && (
                      <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-500/30 text-[11px] text-red-300 mt-2">
                        <strong>Block Reason:</strong> {selectedUser.blockReason}
                      </div>
                    )}
                  </div>
                </>
              )}

              {drawerTab === 'tournaments' && (
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-slate-300">
                    Joined Tournament History ({selectedUserRegistrations.length})
                  </div>
                  {selectedUserRegistrations.length === 0 ? (
                    <div className="p-8 rounded-xl bg-[#090c13] border border-slate-800 text-center text-xs text-slate-500">
                      This player has not joined any recorded tournaments yet.
                    </div>
                  ) : (
                    selectedUserRegistrations.map((reg) => {
                      const match = tournaments.find((t) => t.id === reg.tournamentId);
                      return (
                        <div
                          key={reg.id}
                          className="p-3 rounded-xl bg-[#090c13] border border-slate-800 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-white truncate">
                              {match ? match.tournamentName : `Tournament #${reg.tournamentId}`}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                              Slot #{reg.slotNumber || 1} · Kills: {reg.kills || 0} · Prize: ₹{reg.totalPrize || 0}
                            </div>
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono shrink-0">
                            {formatISTDate(reg.joinedAt)}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {drawerTab === 'transactions' && (
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-slate-300">
                    Wallet Transaction History ({selectedUserTransactions.length})
                  </div>
                  {selectedUserTransactions.length === 0 ? (
                    <div className="p-8 rounded-xl bg-[#090c13] border border-slate-800 text-center text-xs text-slate-500">
                      No wallet transactions recorded for this player yet.
                    </div>
                  ) : (
                    selectedUserTransactions.map((txn) => {
                      const isCredit = isCreditTransaction(txn);
                      return (
                        <div
                          key={txn.id}
                          className="p-3 rounded-xl bg-[#090c13] border border-slate-800 flex items-center justify-between gap-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                                isCredit
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                                  : 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                              }`}
                            >
                              {isCredit ? (
                                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                              ) : (
                                <Minus className="w-3.5 h-3.5 stroke-[2.5]" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-white truncate">
                                {txn.reference || txn.transactionType}
                              </div>
                              <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                                {(txn.walletType || 'main').toUpperCase()} · {formatISTDateTime(txn.timestamp)}
                              </div>
                            </div>
                          </div>
                          <div className={`font-mono font-bold shrink-0 inline-flex items-center gap-0.5 ${isCredit ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {isCredit ? (
                              <Plus className="w-3 h-3 stroke-[3]" />
                            ) : (
                              <Minus className="w-3 h-3 stroke-[3]" />
                            )}
                            <span>₹{Math.abs(Number(txn.amount || 0)).toLocaleString('en-IN')}</span>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Status Change Buttons at bottom */}
            <div className="pt-6 border-t border-slate-800 space-y-2">
              {selectedUser.accountStatus === 'active' ? (
                <button
                  type="button"
                  onClick={() => handleTriggerStatusChange('blocked')}
                  className="w-full py-2.5 px-4 bg-red-950/40 hover:bg-red-950/70 border border-red-500/40 text-red-300 text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Ban className="w-4 h-4 text-red-400" />
                  <span>Block / Ban Account</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleTriggerStatusChange('active')}
                  className="w-full py-2.5 px-4 bg-emerald-950/40 hover:bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <CheckCircle className="w-4 h-4 text-emerald-400" />
                  <span>Unblock &amp; Restore Account</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Block Confirmation Modal */}
      {blockModalOpen && selectedUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-white">
              {targetStatus === 'active' ? 'Restore User Account' : 'Block / Suspend User Account'}
            </h3>
            <p className="text-xs text-slate-400">
              Target Player: <strong>{selectedUser.fullName}</strong> ({selectedUser.freeFireName || selectedUser.email})
            </p>

            {blockError && (
              <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-xs text-red-300">
                {blockError}
              </div>
            )}

            {targetStatus !== 'active' && (
              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Reason for Suspension / Ban *
                </label>
                <textarea
                  rows={3}
                  required
                  value={blockReason}
                  onChange={(e) => setBlockReason(e.target.value)}
                  placeholder="e.g. Exploiting bug or teaming in tournament #101"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-600 focus:outline-none focus:border-red-500"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setBlockModalOpen(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUpdatingStatus}
                onClick={handleConfirmStatusChange}
                className={`px-5 py-2 text-xs font-bold rounded-xl transition-all cursor-pointer ${
                  targetStatus === 'active'
                    ? 'bg-emerald-500 hover:bg-emerald-400 text-black'
                    : 'bg-red-500 hover:bg-red-400 text-white'
                }`}
              >
                {isUpdatingStatus ? 'Updating...' : targetStatus === 'active' ? 'Confirm Restore' : 'Confirm Block'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Direct Balance Adjustment Modal */}
      {adjustModalOpen && (
        <BalanceAdjustmentModal
          isOpen={adjustModalOpen}
          onClose={() => setAdjustModalOpen(false)}
          targetUser={targetAdjustUser || undefined}
          usersList={users}
          onAdjustmentComplete={() => {
            fetchAllWallets().then((map) => {
              if (map) setWalletsMap(map);
            });
            onRefreshUsers();
            setAdjustModalOpen(false);
          }}
        />
      )}
    </div>
  );
};
