import React, { useMemo, useState } from 'react';
import {
  Bell,
  Plus,
  Send,
  Clock,
  AlertTriangle,
  CheckCircle2,
  X,
  Radio,
  Edit3,
  Trash2,
  Power,
  Users,
  UserCheck,
  Trophy,
  Search,
  Calendar
} from 'lucide-react';
import {
  Announcement,
  AnnouncementTarget,
  AnnouncementType,
  Tournament,
  UserProfile
} from '../../types';
import {
  createAnnouncement,
  deleteAnnouncement,
  formatUserFacingError,
  toggleAnnouncementPublish,
  updateAnnouncement
} from '../../services/adminService';

interface NotificationManagementProps {
  announcements: Announcement[];
  users?: UserProfile[];
  tournaments?: Tournament[];
  onRefreshAnnouncements: () => void;
}

export const NotificationManagement: React.FC<NotificationManagementProps> = ({
  announcements,
  users = [],
  tournaments = [],
  onRefreshAnnouncements
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Announcement | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Announcement | null>(null);

  // Form states
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [type, setType] = useState<AnnouncementType>('broadcast');
  const [priority, setPriority] = useState<'normal' | 'high' | 'urgent'>('normal');
  const [target, setTarget] = useState<AnnouncementTarget>('all');
  const [targetUserId, setTargetUserId] = useState('');
  const [targetTournamentId, setTargetTournamentId] = useState('');
  const [tournamentSearchQuery, setTournamentSearchQuery] = useState('');
  const [expiresAtInput, setExpiresAtInput] = useState('');
  const [isPublishedToggle, setIsPublishedToggle] = useState(true);

  // Operational UI feedback states
  const [isPublishing, setIsPublishing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [modalErrorMsg, setModalErrorMsg] = useState<string | null>(null);

  // List filtering
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'inactive'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const showSuccess = (msg: string) => {
    setErrorMsg(null);
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(null), 5000);
  };

  const resetForm = () => {
    setEditingAnnouncement(null);
    setTitle('');
    setMessage('');
    setType('broadcast');
    setPriority('normal');
    setTarget('all');
    setTargetUserId('');
    setTargetTournamentId('');
    setTournamentSearchQuery('');
    setExpiresAtInput('');
    setIsPublishedToggle(true);
    setModalErrorMsg(null);
  };

  const handleOpenCreate = () => {
    resetForm();
    setModalOpen(true);
  };

  const handleOpenEdit = (ann: Announcement) => {
    setEditingAnnouncement(ann);
    setTitle(ann.title || '');
    setMessage(ann.message || '');
    setType(ann.type || 'general');
    setPriority(ann.priority || 'normal');
    setTarget(ann.target || 'all');
    setTargetUserId(ann.targetUserId || '');
    setTargetTournamentId(ann.targetTournamentId || '');
    setTournamentSearchQuery('');
    setExpiresAtInput(
      ann.expiresAt ? new Date(ann.expiresAt).toISOString().slice(0, 16) : ''
    );
    setIsPublishedToggle(ann.isPublished !== false && ann.isActive !== false && ann.status === 'published');
    setModalErrorMsg(null);
    setModalOpen(true);
  };

  const filteredTournaments = useMemo(() => {
    const q = tournamentSearchQuery.trim().toLowerCase();
    if (!q) return tournaments;
    return tournaments.filter((t) => {
      const haystack = [
        t.tournamentName,
        t.id,
        t.mode,
        t.format,
        t.mapName,
        t.map,
        t.tournamentType,
        t.tournamentStatus,
        t.matchDate,
        t.matchTime,
        t.matchNumber != null ? `#${t.matchNumber} ${t.matchNumber}` : '',
        t.isFreeMatch ? 'free match' : '',
        t.isSundaySpecial ? 'sunday special' : '',
        t.specialTag,
        String(t.entryFee ?? '')
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [tournaments, tournamentSearchQuery]);

  const selectedTargetTournament = useMemo(
    () => tournaments.find((t) => t.id === targetTournamentId) || null,
    [tournaments, targetTournamentId]
  );

  const formatDeliveryMessage = (
    prefix: string,
    deliveredCount: number,
    fcmResult?: { sentCount: number; failedCount: number; fcmError?: string }
  ) => {
    if (!fcmResult) {
      return `${prefix} Firestore records: ${deliveredCount}`;
    }
    const baseSummary = `${prefix} Firestore records: ${deliveredCount} | Push sent: ${fcmResult.sentCount} | Failed: ${fcmResult.failedCount}`;
    if (fcmResult.fcmError) {
      return `${baseSummary} | Reason: ${fcmResult.fcmError}`;
    }
    return baseSummary;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalErrorMsg(null);

    if (!title.trim() || !message.trim()) {
      setModalErrorMsg('Title and message body are required.');
      return;
    }
    if (target === 'specific_user' && !targetUserId.trim()) {
      setModalErrorMsg('Please select a user or enter a valid User UID.');
      return;
    }
    if (target === 'match_players' && !targetTournamentId.trim()) {
      setModalErrorMsg('Please select a match/tournament for match players targeting.');
      return;
    }

    const matchedUser = users.find((u) => u.uid === targetUserId.trim());
    const matchedTournament = tournaments.find((t) => t.id === targetTournamentId.trim());

    const payload = {
      title: title.trim(),
      message: message.trim(),
      type,
      priority,
      target,
      targetUserId: target === 'specific_user' ? targetUserId.trim() : undefined,
      targetUserName:
        target === 'specific_user'
          ? matchedUser?.fullName || matchedUser?.freeFireName || matchedUser?.email
          : undefined,
      targetTournamentId: target === 'match_players' ? targetTournamentId.trim() : undefined,
      targetTournamentName:
        target === 'match_players' ? matchedTournament?.tournamentName : undefined,
      status: (isPublishedToggle ? 'published' : 'draft') as 'published' | 'draft',
      isPublished: isPublishedToggle,
      isActive: isPublishedToggle,
      expiresAt: expiresAtInput ? new Date(expiresAtInput).toISOString() : null
    };

    setIsPublishing(true);
    try {
      if (editingAnnouncement) {
        const res = await updateAnnouncement(editingAnnouncement.id, payload);
        setModalOpen(false);
        resetForm();
        onRefreshAnnouncements();
        showSuccess(
          isPublishedToggle
            ? formatDeliveryMessage('Notification updated & published successfully.', res.deliveredCount, res.fcmResult)
            : 'Broadcast saved as inactive draft.'
        );
      } else {
        const res = await createAnnouncement(payload);
        setModalOpen(false);
        resetForm();
        onRefreshAnnouncements();
        showSuccess(
          isPublishedToggle
            ? formatDeliveryMessage('Notification published successfully.', res.deliveredCount, res.fcmResult)
            : 'Broadcast saved as draft.'
        );
      }
    } catch (err) {
      setModalErrorMsg(formatUserFacingError(err));
    } finally {
      setIsPublishing(false);
    }
  };

  const handleTogglePublish = async (ann: Announcement) => {
    const currentlyLive =
      (ann.isPublished ?? ann.status === 'published') &&
      (ann.isActive ?? ann.status !== 'archived');
    const nextState = !currentlyLive;

    setBusyId(ann.id);
    setErrorMsg(null);
    try {
      const res = await toggleAnnouncementPublish(ann.id, nextState);
      onRefreshAnnouncements();
      showSuccess(
        nextState
          ? formatDeliveryMessage('Notification published successfully.', res.deliveredCount, res.fcmResult)
          : `Broadcast "${ann.title}" deactivated and removed from active player feeds.`
      );
    } catch (err) {
      setErrorMsg(`Failed to update broadcast status: ${formatUserFacingError(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    setErrorMsg(null);
    try {
      await deleteAnnouncement(deleteTarget.id);
      const removedTitle = deleteTarget.title;
      setDeleteTarget(null);
      onRefreshAnnouncements();
      showSuccess(`Broadcast "${removedTitle}" deleted.`);
    } catch (err) {
      setErrorMsg(`Failed to delete broadcast: ${formatUserFacingError(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const filteredAnnouncements = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return announcements.filter((ann) => {
      const isLive =
        (ann.isPublished ?? ann.status === 'published') &&
        (ann.isActive ?? ann.status !== 'archived');
      if (statusFilter === 'published' && !isLive) return false;
      if (statusFilter === 'inactive' && isLive) return false;
      if (!q) return true;
      return (
        ann.title.toLowerCase().includes(q) ||
        ann.message.toLowerCase().includes(q) ||
        (ann.type || '').toLowerCase().includes(q) ||
        (ann.target || '').toLowerCase().includes(q)
      );
    });
  }, [announcements, statusFilter, searchQuery]);

  const liveCount = useMemo(
    () =>
      announcements.filter(
        (a) =>
          (a.isPublished ?? a.status === 'published') &&
          (a.isActive ?? a.status !== 'archived')
      ).length,
    [announcements]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Bell className="w-5 h-5 text-purple-400" />
            <span>Broadcast Notifications & In-App Announcements</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Publishes directly to Firestore <span className="font-mono text-emerald-400">announcements</span> &amp;{' '}
            <span className="font-mono text-emerald-400">notifications</span> collections for instant User App delivery
          </p>
        </div>

        <button
          type="button"
          onClick={handleOpenCreate}
          className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] flex items-center gap-2 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>New Announcement</span>
        </button>
      </div>

      {/* Feedback Banners */}
      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-xs text-emerald-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="font-semibold">{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)} className="text-emerald-300 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-500/40 text-xs text-red-300 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
            <span className="font-semibold">{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-red-300 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Status Tabs */}
      <div className="p-3.5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-[#090c13] rounded-xl border border-slate-800 text-xs">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
              statusFilter === 'all' ? 'bg-purple-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            All ({announcements.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('published')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
              statusFilter === 'published' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Published &amp; Active ({liveCount})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('inactive')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
              statusFilter === 'inactive' ? 'bg-slate-700 text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            Inactive / Draft ({announcements.length - liveCount})
          </button>
        </div>

        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search broadcasts by title, message, type..."
            className="w-full pl-9 pr-3 py-1.5 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
          />
        </div>
      </div>

      {/* Announcements Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filteredAnnouncements.length === 0 ? (
          <div className="col-span-full py-16 text-center text-xs text-slate-500 bg-[#0f131c] rounded-2xl border border-slate-800">
            No announcements match the current filter. Create one to notify players.
          </div>
        ) : (
          filteredAnnouncements.map((ann) => {
            const isLive =
              (ann.isPublished ?? ann.status === 'published') &&
              (ann.isActive ?? ann.status !== 'archived');
            const isExpired = Boolean(ann.expiresAt && new Date(ann.expiresAt).getTime() < Date.now());
            const isBusy = busyId === ann.id;
            const targetLabel =
              ann.target === 'specific_user'
                ? `User: ${ann.targetUserName || ann.targetUserId || 'Specific'}`
                : ann.target === 'match_players'
                ? `Match: ${ann.targetTournamentName || ann.targetTournamentId || 'Players'}`
                : 'All Users';

            return (
              <div
                key={ann.id}
                className={`p-5 rounded-2xl bg-[#0f131c] border flex flex-col justify-between space-y-4 transition-all ${
                  isLive && !isExpired
                    ? 'border-emerald-500/30 shadow-[0_0_20px_rgba(16,185,129,0.08)]'
                    : 'border-slate-800 opacity-90'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 text-[10px] font-bold uppercase rounded ${
                          ann.type === 'tournament'
                            ? 'bg-purple-500/15 text-purple-400'
                            : ann.type === 'reward'
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : ann.type === 'maintenance'
                            ? 'bg-amber-500/15 text-amber-400'
                            : 'bg-blue-500/15 text-blue-400'
                        }`}
                      >
                        {ann.type}
                      </span>

                      {isExpired ? (
                        <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-red-500/15 text-red-400 border border-red-500/30">
                          Expired
                        </span>
                      ) : isLive ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                          <Radio className="w-2.5 h-2.5 animate-pulse" />
                          <span>Live</span>
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 text-[10px] font-bold uppercase rounded bg-slate-800 text-slate-400 border border-slate-700">
                          Inactive
                        </span>
                      )}
                    </div>

                    <span
                      className={`text-[10px] font-bold uppercase ${
                        ann.priority === 'urgent'
                          ? 'text-red-400 font-mono'
                          : ann.priority === 'high'
                          ? 'text-amber-400'
                          : 'text-slate-500'
                      }`}
                    >
                      {ann.priority} Priority
                    </span>
                  </div>

                  <h3 className="text-sm font-bold text-white line-clamp-1" title={ann.title}>
                    {ann.title}
                  </h3>
                  <p className="text-xs text-slate-300 mt-1.5 leading-relaxed line-clamp-3">
                    {ann.message}
                  </p>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-400">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#090c13] border border-slate-800">
                      <Users className="w-3 h-3 text-purple-400" />
                      <span className="truncate max-w-[180px]">{targetLabel}</span>
                    </span>
                    {ann.expiresAt && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#090c13] border border-slate-800">
                        <Clock className="w-3 h-3 text-amber-400" />
                        <span>Exp: {new Date(ann.expiresAt).toLocaleString()}</span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-800 space-y-2.5">
                  <div className="text-[10px] text-slate-500 flex items-center justify-between">
                    <span className="truncate max-w-[160px]">By: {ann.createdBy}</span>
                    <span>{new Date(ann.createdAt).toLocaleString()}</span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleTogglePublish(ann)}
                      className={`flex-1 py-1.5 px-2.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer disabled:opacity-50 ${
                        isLive
                          ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/30'
                          : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                      }`}
                    >
                      <Power className="w-3 h-3" />
                      <span>{isBusy ? 'Updating...' : isLive ? 'Deactivate' : 'Publish Live'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleOpenEdit(ann)}
                      className="py-1.5 px-2.5 rounded-lg text-[11px] font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      title="Edit announcement"
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setDeleteTarget(ann)}
                      className="py-1.5 px-2 rounded-lg text-[11px] font-bold bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 cursor-pointer disabled:opacity-50"
                      title="Delete announcement"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md overflow-y-auto">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-xl p-6 shadow-2xl space-y-4 my-8">
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Send className="w-5 h-5 text-emerald-400" />
                <span>{editingAnnouncement ? 'Edit Broadcast Announcement' : 'Publish In-App Broadcast'}</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  resetForm();
                }}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalErrorMsg && (
              <div className="p-3 rounded-xl bg-red-950/60 border border-red-500/40 text-xs text-red-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{modalErrorMsg}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Announcement Title *
                </label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Registration Open for Squad Cup"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Type
                  </label>
                  <select
                    value={type}
                    onChange={(e) => setType(e.target.value as AnnouncementType)}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="broadcast">Broadcast</option>
                    <option value="general">General</option>
                    <option value="tournament">Tournament Alert</option>
                    <option value="match">Match</option>
                    <option value="reward">Reward Credited</option>
                    <option value="wallet">Wallet</option>
                    <option value="system">System</option>
                    <option value="maintenance">Maintenance</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Priority
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as 'normal' | 'high' | 'urgent')}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Target Audience
                  </label>
                  <select
                    value={target}
                    onChange={(e) => setTarget(e.target.value as AnnouncementTarget)}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="all">All Users</option>
                    <option value="specific_user">Specific User</option>
                    <option value="match_players">Match Players</option>
                  </select>
                </div>
              </div>

              {/* Conditional Target Pickers */}
              {target === 'specific_user' && (
                <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 space-y-2">
                  <label className="block text-[11px] font-bold text-purple-300 uppercase tracking-wider flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Select Target Player or Enter User UID *</span>
                  </label>
                  {users.length > 0 && (
                    <select
                      value={users.some((u) => u.uid === targetUserId) ? targetUserId : ''}
                      onChange={(e) => setTargetUserId(e.target.value)}
                      className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-purple-500"
                    >
                      <option value="">-- Choose Registered User --</option>
                      {users.map((u) => (
                        <option key={u.uid} value={u.uid}>
                          {u.freeFireName || u.fullName || u.email} ({u.email || u.uid})
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="text"
                    value={targetUserId}
                    onChange={(e) => setTargetUserId(e.target.value)}
                    placeholder="Or paste Firebase User UID directly..."
                    className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-purple-500"
                    required
                  />
                </div>
              )}

              {target === 'match_players' && (
                <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-bold text-purple-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Trophy className="w-3.5 h-3.5" />
                      <span>Select Target Match / Tournament *</span>
                    </label>
                    <span className="text-[10px] text-slate-400 font-mono">
                      {filteredTournaments.length} / {tournaments.length} matches
                    </span>
                  </div>

                  {/* Search Input */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute inset-y-0 left-3 my-auto pointer-events-none" />
                    <input
                      type="text"
                      value={tournamentSearchQuery}
                      onChange={(e) => setTournamentSearchQuery(e.target.value)}
                      placeholder="Search match by name, #number, mode, map, status, or ID..."
                      className="w-full pl-9 pr-8 py-2 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-purple-500"
                    />
                    {tournamentSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setTournamentSearchQuery('')}
                        aria-label="Clear match search"
                        className="absolute inset-y-0 right-2.5 my-auto text-slate-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Selected Match Summary */}
                  {selectedTargetTournament && (
                    <div className="px-3 py-2 rounded-lg bg-purple-500/10 border border-purple-500/30 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-purple-200 truncate flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          <span className="truncate">{selectedTargetTournament.tournamentName}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono truncate">
                          [{selectedTargetTournament.tournamentStatus}] {selectedTargetTournament.registeredCount}/{selectedTargetTournament.totalSlots} slots · ID: {selectedTargetTournament.id}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTargetTournamentId('')}
                        className="text-[10px] font-bold text-slate-400 hover:text-white px-2 py-1 rounded bg-slate-800/80 hover:bg-slate-700 cursor-pointer shrink-0"
                      >
                        Change
                      </button>
                    </div>
                  )}

                  {/* Searchable Match List */}
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-800 bg-[#0f131c] divide-y divide-slate-800/70">
                    {filteredTournaments.length === 0 ? (
                      <div className="py-6 px-3 text-center text-xs text-slate-500 space-y-1.5">
                        <div>No matches found for &ldquo;{tournamentSearchQuery}&rdquo;</div>
                        {tournamentSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setTournamentSearchQuery('')}
                            className="text-purple-400 hover:text-purple-300 font-semibold underline cursor-pointer"
                          >
                            Clear search
                          </button>
                        )}
                      </div>
                    ) : (
                      filteredTournaments.map((t) => {
                        const isSelected = targetTournamentId === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setTargetTournamentId(t.id)}
                            className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              isSelected
                                ? 'bg-purple-500/20 text-white'
                                : 'hover:bg-slate-800/60 text-slate-300'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                {t.matchNumber != null && (
                                  <span className="text-[10px] font-mono font-bold text-purple-300 shrink-0">
                                    #{t.matchNumber}
                                  </span>
                                )}
                                <span className="text-xs font-bold truncate">{t.tournamentName}</span>
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono truncate mt-0.5">
                                {t.mode || t.tournamentType} · {t.mapName || t.map || 'Map'} · {t.registeredCount}/{t.totalSlots} slots{t.matchDate ? ` · ${t.matchDate}` : ''}{t.matchTime ? ` ${t.matchTime}` : ''}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                                  String(t.tournamentStatus || '').toLowerCase() === 'live' ||
                                  String(t.tournamentStatus || '').toLowerCase() === 'ongoing'
                                    ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                                    : String(t.tournamentStatus || '').toLowerCase() === 'upcoming'
                                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {t.tournamentStatus}
                              </span>
                              {isSelected && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Message Body *
                </label>
                <textarea
                  rows={4}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Enter broadcast message text for players..."
                  className="w-full p-3 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1 flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    <span>Optional Expiration Date</span>
                  </label>
                  <input
                    type="datetime-local"
                    value={expiresAtInput}
                    onChange={(e) => setExpiresAtInput(e.target.value)}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <label className="flex items-center justify-between p-3 rounded-xl bg-[#090c13] border border-slate-800 cursor-pointer mt-4 sm:mt-0">
                  <div>
                    <div className="text-xs font-bold text-white">Publish Immediately</div>
                    <div className="text-[10px] text-slate-400">
                      {isPublishedToggle ? 'Active & visible in User App' : 'Saved as inactive draft'}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={isPublishedToggle}
                    onChange={(e) => setIsPublishedToggle(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500 cursor-pointer"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    resetForm();
                  }}
                  className="px-4 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isPublishing}
                  className="px-5 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] disabled:opacity-50 cursor-pointer"
                >
                  {isPublishing
                    ? 'Saving & Syncing...'
                    : editingAnnouncement
                    ? 'Save Broadcast Changes'
                    : isPublishedToggle
                    ? 'Publish to Players'
                    : 'Save as Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-red-500/30 rounded-2xl p-6 max-w-sm w-full space-y-4 shadow-2xl">
            <div className="text-center space-y-1.5">
              <h3 className="text-base font-bold text-white">Delete Broadcast?</h3>
              <p className="text-xs text-slate-400">
                This will permanently remove <strong className="text-white">{deleteTarget.title}</strong> from both{' '}
                <span className="font-mono">announcements</span> and <span className="font-mono">notifications</span>.
              </p>
            </div>
            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="w-1/2 py-2 text-xs font-semibold text-slate-400 hover:text-white rounded-xl bg-slate-800/60 hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget.id}
                onClick={handleConfirmDelete}
                className="w-1/2 py-2 bg-red-500 hover:bg-red-400 text-white font-bold text-xs rounded-xl cursor-pointer disabled:opacity-50"
              >
                {busyId === deleteTarget.id ? 'Deleting...' : 'Yes, Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
