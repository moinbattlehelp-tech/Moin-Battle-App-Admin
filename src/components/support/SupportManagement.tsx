import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  LifeBuoy,
  Search,
  CheckCircle2,
  AlertCircle,
  Send,
  X,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck
} from 'lucide-react';
import { SupportTicket, SupportTicketReply, UserProfile } from '../../types';
import {
  replyToSupportTicket,
  updateSupportTicketStatus,
  createSupportTicket,
  subscribeToSupportTicketMessages,
  formatUserFacingError
} from '../../services/adminService';
import { formatISTDateTime } from '../../utils/dateUtils';

interface SupportManagementProps {
  tickets: SupportTicket[];
  users?: UserProfile[];
  focusTicketId?: string | null;
  onClearFocusTicket?: () => void;
  onRefreshTickets: () => void;
}

const TICKET_CATEGORIES: SupportTicket['category'][] = [
  'Deposit Issue',
  'Withdrawal Issue',
  'Match Issue',
  'Account Issue',
  'Other'
];

export const SupportManagement: React.FC<SupportManagementProps> = ({
  tickets,
  users = [],
  focusTicketId,
  onClearFocusTicket,
  onRefreshTickets
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'in_progress' | 'resolved' | 'closed'>('all');
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [liveMessages, setLiveMessages] = useState<SupportTicketReply[]>([]);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Inline feedback banner (replaces browser alert)
  const [actionFeedback, setActionFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [modalFeedback, setModalFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Reply Form
  const [replyMessage, setReplyMessage] = useState('');
  const [targetStatus, setTargetStatus] = useState<'open' | 'in_progress' | 'resolved' | 'closed'>('in_progress');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // New Ticket Modal
  const [isNewTicketOpen, setIsNewTicketOpen] = useState(false);
  const [isCreatingTicket, setIsCreatingTicket] = useState(false);
  const [newTicketError, setNewTicketError] = useState<string | null>(null);
  const [newTicketForm, setNewTicketForm] = useState<{
    userId: string;
    userEmail: string;
    userName: string;
    subject: string;
    category: SupportTicket['category'];
    message: string;
  }>({
    userId: '',
    userEmail: '',
    userName: '',
    subject: '',
    category: 'Deposit Issue',
    message: ''
  });

  const userById = useMemo(() => {
    const map = new Map<string, UserProfile>();
    (users || []).forEach((u) => {
      const uid = String(u.uid || u.id || '').trim();
      if (uid) map.set(uid, u);
    });
    return map;
  }, [users]);

  const enrichedTickets = useMemo(() => {
    return (tickets || []).map((t) => {
      const linked = t.userId ? userById.get(t.userId) : undefined;
      if (!linked) return t;
      return {
        ...t,
        userName: t.userName || linked.fullName || linked.freeFireName || linked.ffName || 'Player',
        userEmail: t.userEmail || linked.email || ''
      };
    });
  }, [tickets, userById]);

  const ticketCounts = useMemo(() => {
    let open = 0;
    let inProgress = 0;
    let resolved = 0;
    let closed = 0;
    let unread = 0;
    for (const t of enrichedTickets) {
      if (t.status === 'open') open++;
      else if (t.status === 'in_progress') inProgress++;
      else if (t.status === 'resolved') resolved++;
      else if (t.status === 'closed') closed++;
      if ((t.status === 'open' || t.status === 'in_progress') && (t.unreadByAdmin || t.lastSender === 'user')) {
        unread++;
      }
    }
    return { open, inProgress, resolved, closed, unread };
  }, [enrichedTickets]);

  // Keep selectedTicket synchronized with live Firestore updates
  useEffect(() => {
    if (!selectedTicket) return;
    const latest = enrichedTickets.find((t) => t.id === selectedTicket.id);
    if (latest) {
      setSelectedTicket(latest);
    }
  }, [enrichedTickets, selectedTicket?.id]);

  // Auto-open focused ticket from Admin Header notification click
  useEffect(() => {
    if (!focusTicketId) return;
    const match = enrichedTickets.find((t) => t.id === focusTicketId || t.ticketId === focusTicketId);
    if (match) {
      handleOpenTicket(match);
      if (onClearFocusTicket) onClearFocusTicket();
    }
  }, [focusTicketId, enrichedTickets]);

  // Real-time chat stream merging BOTH `replies` array AND `messages` subcollection
  useEffect(() => {
    if (!selectedTicket) {
      setLiveMessages([]);
      return;
    }
    setLiveMessages(selectedTicket.replies || []);
    const unsub = subscribeToSupportTicketMessages(
      selectedTicket,
      (mergedMessages) => {
        setLiveMessages(mergedMessages);
      },
      (err) => {
        console.warn('[SupportManagement] Real-time chat listener warning:', err);
      }
    );
    return () => unsub();
  }, [selectedTicket?.id, selectedTicket?.sourceCollection]);

  // Auto-scroll to latest message when chat updates
  useEffect(() => {
    if (selectedTicket && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [liveMessages.length, selectedTicket?.id]);

  const showBanner = (type: 'success' | 'error', text: string) => {
    setActionFeedback({ type, text });
    if (type === 'success') {
      setTimeout(() => {
        setActionFeedback((prev) => (prev?.text === text ? null : prev));
      }, 4000);
    }
  };

  const filteredTickets = useMemo(() => {
    return enrichedTickets.filter((t) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        t.ticketId.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.message.toLowerCase().includes(q) ||
        (t.userName && t.userName.toLowerCase().includes(q)) ||
        t.userEmail.toLowerCase().includes(q) ||
        t.userId.toLowerCase().includes(q);

      const matchesStatus = statusFilter === 'all' || t.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [enrichedTickets, searchQuery, statusFilter]);

  const handleOpenTicket = (t: SupportTicket) => {
    setSelectedTicket(t);
    setLiveMessages(t.replies || []);
    setReplyMessage('');
    setTargetStatus(t.status === 'open' ? 'in_progress' : t.status);
    setIsInternalNote(false);
    setModalFeedback(null);
  };

  const handleQuickStatusChange = async (newStatus: SupportTicket['status']) => {
    if (!selectedTicket) return;
    setIsUpdatingStatus(true);
    setModalFeedback(null);
    try {
      await updateSupportTicketStatus(selectedTicket.id, newStatus, selectedTicket.sourceCollection);
      setTargetStatus(newStatus);
      const nowIso = new Date().toISOString();
      setSelectedTicket({
        ...selectedTicket,
        status: newStatus,
        ...(newStatus === 'closed' ? { closedAt: nowIso } : {})
      });
      setModalFeedback({
        type: 'success',
        text:
          newStatus === 'closed'
            ? 'Ticket closed by Admin. User can no longer send new messages; full history is preserved.'
            : `Ticket status updated to ${newStatus.replace('_', ' ')}.`
      });
      onRefreshTickets();
    } catch (err) {
      setModalFeedback({ type: 'error', text: formatUserFacingError(err) });
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || !replyMessage.trim()) return;

    const trimmedReply = replyMessage.trim();
    const effectiveStatus =
      selectedTicket.status === 'closed' && !isInternalNote ? 'closed' : targetStatus;

    setIsSending(true);
    setModalFeedback(null);
    try {
      await replyToSupportTicket(
        selectedTicket.id,
        trimmedReply,
        effectiveStatus,
        isInternalNote,
        selectedTicket.sourceCollection
      );
      setReplyMessage('');
      onRefreshTickets();
      setModalFeedback({
        type: 'success',
        text: isInternalNote
          ? 'Internal staff note saved.'
          : 'Reply sent to player in real-time and notification delivered.'
      });
    } catch (err) {
      setModalFeedback({ type: 'error', text: formatUserFacingError(err) });
    } finally {
      setIsSending(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewTicketError(null);
    if (!newTicketForm.userEmail.trim() || !newTicketForm.subject.trim() || !newTicketForm.message.trim()) {
      setNewTicketError('Player email, subject, and message are required.');
      return;
    }
    setIsCreatingTicket(true);
    try {
      const createdId = await createSupportTicket({
        userId: newTicketForm.userId.trim() || newTicketForm.userEmail.trim(),
        userEmail: newTicketForm.userEmail.trim(),
        userName: newTicketForm.userName.trim() || undefined,
        subject: newTicketForm.subject.trim(),
        category: newTicketForm.category,
        message: newTicketForm.message.trim()
      });
      setIsNewTicketOpen(false);
      setNewTicketForm({
        userId: '',
        userEmail: '',
        userName: '',
        subject: '',
        category: 'Deposit Issue',
        message: ''
      });
      showBanner('success', `Support ticket ${createdId} created.`);
      onRefreshTickets();
    } catch (err) {
      setNewTicketError(formatUserFacingError(err));
    } finally {
      setIsCreatingTicket(false);
    }
  };

  const isSelectedClosed = selectedTicket?.status === 'closed';

  return (
    <div className="space-y-6">
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <LifeBuoy className="w-5 h-5 text-blue-400" />
            <span>Player Support Tickets & Dispute Inquiries</span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live Chat Sync
            </span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Real-time Admin &amp; Player support chat across all ticket collections. Only Admins can close tickets; closed chat history is always preserved.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 bg-red-500/10 border border-red-500/30 text-red-300 text-xs font-bold rounded-xl font-mono">
            {ticketCounts.open} Open
          </span>
          <span className="px-2.5 py-1 bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold rounded-xl font-mono">
            {ticketCounts.inProgress} In Progress
          </span>
          <span className="px-2.5 py-1 bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold rounded-xl font-mono">
            {ticketCounts.closed} Closed
          </span>
          <button
            type="button"
            onClick={() => {
              setNewTicketError(null);
              setIsNewTicketOpen(true);
            }}
            className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Ticket</span>
          </button>
          <button
            type="button"
            onClick={onRefreshTickets}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {actionFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between gap-3 ${
            actionFeedback.type === 'error'
              ? 'bg-red-950/40 border-red-500/40 text-red-200'
              : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionFeedback.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span>{actionFeedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionFeedback(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filters and Search */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute inset-y-0 left-3.5 my-auto pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by ticket ID, subject, player name, email, or UID..."
            className="w-full pl-10 pr-4 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
          />
        </div>

        <div className="flex items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'open' | 'in_progress' | 'resolved' | 'closed')}
            className="px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-slate-300 font-semibold focus:outline-none focus:border-blue-500"
          >
            <option value="all">All Ticket Statuses ({enrichedTickets.length})</option>
            <option value="open">Open ({ticketCounts.open})</option>
            <option value="in_progress">In Progress ({ticketCounts.inProgress})</option>
            <option value="resolved">Resolved ({ticketCounts.resolved})</option>
            <option value="closed">Closed ({ticketCounts.closed})</option>
          </select>
        </div>
      </div>

      {/* Tickets Table */}
      <div className="rounded-2xl bg-[#0f131c] border border-slate-800 overflow-hidden shadow-lg">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#090c13]/60 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">Ticket ID & Subject</th>
                <th className="py-3.5 px-4">Player & Free Fire Identity</th>
                <th className="py-3.5 px-4">Category</th>
                <th className="py-3.5 px-4">Created / Updated (IST)</th>
                <th className="py-3.5 px-4 text-center">Status</th>
                <th className="py-3.5 px-4">Latest Message</th>
                <th className="py-3.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {filteredTickets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-500 font-sans">
                    No support tickets matching search or status filter.
                  </td>
                </tr>
              ) : (
                filteredTickets.map((t) => {
                  const isUnread = (t.status === 'open' || t.status === 'in_progress') && (t.unreadByAdmin || t.lastSender === 'user');
                  const linkedUser = t.userId ? userById.get(t.userId) : undefined;
                  return (
                    <tr
                      key={`${t.sourceCollection || 'supportTickets'}_${t.id}`}
                      onClick={() => handleOpenTicket(t)}
                      className={`hover:bg-slate-800/30 transition-colors cursor-pointer ${
                        isUnread ? 'bg-blue-500/[0.04]' : ''
                      }`}
                    >
                      <td className="py-3 px-4 font-sans max-w-[230px]">
                        <div className="font-bold text-white text-xs truncate flex items-center gap-1.5" title={t.subject}>
                          {isUnread && (
                            <span className="w-2 h-2 rounded-full bg-blue-400 shrink-0" title="New player message" />
                          )}
                          <span className="truncate">{t.subject}</span>
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          ID: {t.ticketId || (t.id ? t.id.substring(0, 10) : '—')}
                        </div>
                      </td>

                      <td className="py-3 px-4 font-sans">
                        <div className="font-bold text-slate-200 text-xs">
                          {t.userName || 'Player'}
                        </div>
                        <div className="text-[11px] text-emerald-400 font-mono truncate max-w-[200px]">
                          {t.userEmail || '—'}
                        </div>
                        {(linkedUser?.freeFireUid || t.userId) && (
                          <div className="text-[9px] text-slate-500 font-mono">
                            {linkedUser?.freeFireUid ? `FF UID: ${linkedUser.freeFireUid} · ` : ''}UID: {t.userId || '—'}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 font-sans">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-slate-800 text-slate-300">
                          {t.category || 'General'}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-slate-400 text-[11px] whitespace-nowrap">
                        <div>{formatISTDateTime(t.createdAt)}</div>
                        {t.lastMessageAt && t.lastMessageAt !== t.createdAt && (
                          <div className="text-[9px] text-slate-500 mt-0.5">
                            Last msg: {formatISTDateTime(t.lastMessageAt)}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center font-sans">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          t.status === 'open' ? 'bg-red-500/10 text-red-400 border border-red-500/20 animate-pulse' :
                          t.status === 'in_progress' ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                          t.status === 'resolved' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                          'bg-slate-800 text-slate-400 border border-slate-700'
                        }`}>
                          {t.status === 'closed' && <Lock className="w-2.5 h-2.5" />}
                          {t.status.replace('_', ' ')}
                        </span>
                      </td>

                      <td className="py-3 px-4 font-sans text-xs max-w-[210px]">
                        {t.adminReply ? (
                          <div className="text-emerald-300 truncate font-medium" title={t.adminReply}>
                            ✓ {t.adminReply}
                          </div>
                        ) : (
                          <span className="text-amber-400/80 italic text-[11px]">Awaiting Admin Response</span>
                        )}
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          {(t.replies?.length || 0)} {(t.replies?.length || 0) === 1 ? 'reply' : 'replies'}
                          {isUnread ? ' · Unread' : ''}
                        </div>
                      </td>

                      <td className="py-3 px-4 text-right font-sans">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenTicket(t);
                          }}
                          className="px-3 py-1 bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                        >
                          {t.status === 'closed' ? 'View History' : t.adminReply ? 'Open Chat' : 'Reply'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Real-Time Support Chat & Ticket Modal */}
      {selectedTicket && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
            {/* Header */}
            <div className="p-5 border-b border-slate-800 flex items-center justify-between bg-[#090c13]/80 gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-mono font-bold text-slate-500 uppercase">{selectedTicket.ticketId}</span>
                  <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase rounded bg-slate-800 text-slate-300">{selectedTicket.category}</span>
                  <span className={`px-1.5 py-0.5 text-[10px] font-bold uppercase rounded ${
                    selectedTicket.status === 'closed'
                      ? 'bg-slate-800 text-slate-300 border border-slate-700'
                      : selectedTicket.status === 'open'
                        ? 'bg-red-500/15 text-red-300 border border-red-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  }`}>
                    {selectedTicket.status.replace('_', ' ')}
                  </span>
                </div>
                <h3 className="text-base font-bold text-white mt-0.5 truncate">{selectedTicket.subject}</h3>
                <p className="text-xs text-slate-400 truncate">
                  {selectedTicket.userName || 'Player'} · {selectedTicket.userEmail || selectedTicket.userId}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!isSelectedClosed && (
                  <button
                    type="button"
                    disabled={isUpdatingStatus}
                    onClick={() => handleQuickStatusChange('closed')}
                    title="Close this ticket (Admin Only — user cannot send new messages, history preserved)"
                    className="px-2.5 py-1.5 bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-red-300 rounded-lg text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Lock className="w-3 h-3" />
                    <span>Close Ticket</span>
                  </button>
                )}
                <select
                  value={selectedTicket.status}
                  disabled={isUpdatingStatus}
                  onChange={(e) => handleQuickStatusChange(e.target.value as SupportTicket['status'])}
                  aria-label="Quick update ticket status"
                  className="px-2.5 py-1.5 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-blue-500 disabled:opacity-50"
                >
                  <option value="open">Open</option>
                  <option value="in_progress">In Progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
                <button
                  type="button"
                  onClick={() => setSelectedTicket(null)}
                  className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {modalFeedback && (
              <div
                className={`mx-5 mt-4 p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                  modalFeedback.type === 'error'
                    ? 'bg-red-950/40 border-red-500/40 text-red-200'
                    : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
                }`}
              >
                <div className="flex items-center gap-2">
                  {modalFeedback.type === 'error' ? (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                  <span>{modalFeedback.text}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setModalFeedback(null)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Conversation Thread (Real-Time Synced from parent doc + messages subcollection) */}
            <div className="flex-1 overflow-y-auto p-5 space-y-3.5 max-h-[380px]">
              {/* Initial message */}
              {selectedTicket.message && (
                <div className="p-4 rounded-xl bg-[#090c13] border border-slate-800 space-y-1 mr-6">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span className="font-bold text-slate-200">
                      {selectedTicket.userName || selectedTicket.userEmail || 'Player'} (Player)
                    </span>
                    <span>{formatISTDateTime(selectedTicket.createdAt)}</span>
                  </div>
                  <p className="text-xs text-slate-200 leading-relaxed whitespace-pre-line pt-1">
                    {selectedTicket.message}
                  </p>
                </div>
              )}

              {/* Live Replies & Subcollection Messages */}
              {liveMessages.map((rep) => (
                <div
                  key={rep.id}
                  className={`p-4 rounded-xl border text-xs space-y-1 ${
                    rep.isInternal
                      ? 'bg-amber-950/20 border-amber-500/30 text-amber-200'
                      : rep.sender === 'admin'
                        ? 'bg-blue-950/25 border-blue-500/30 text-slate-200 ml-6'
                        : 'bg-[#090c13] border-slate-800 text-slate-200 mr-6'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span className="font-bold flex items-center gap-1 text-slate-300">
                      {rep.isInternal && <Lock className="w-3 h-3 text-amber-400" />}
                      {rep.sender === 'admin' && !rep.isInternal && <ShieldCheck className="w-3 h-3 text-blue-400" />}
                      <span>
                        {rep.senderName || (rep.sender === 'admin' ? 'Admin Support' : 'Player')}
                        {rep.isInternal ? ' (Internal Staff Note)' : rep.sender === 'admin' ? ' (Admin)' : ' (Player)'}
                      </span>
                    </span>
                    <span>{formatISTDateTime(rep.timestamp)}</span>
                  </div>
                  <p className="leading-relaxed whitespace-pre-line pt-1">{rep.message}</p>
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>

            {/* Closed Ticket Lock Banner OR Reply Input */}
            {isSelectedClosed ? (
              <div className="p-4 bg-[#090c13] border-t border-slate-800 space-y-2.5">
                <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-700 text-xs text-slate-300 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-amber-400 shrink-0" />
                    <div>
                      <div className="font-bold text-white">Ticket Closed by Admin</div>
                      <div className="text-[11px] text-slate-400">
                        User cannot send new messages. Full chat history is permanently preserved and will not auto-reopen.
                        {selectedTicket.closedAt ? ` Closed: ${formatISTDateTime(selectedTicket.closedAt)}` : ''}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isUpdatingStatus}
                    onClick={() => handleQuickStatusChange('in_progress')}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold rounded-lg shrink-0 cursor-pointer"
                  >
                    Reopen (Admin)
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSendReply} className="p-4 bg-[#090c13] border-t border-slate-800 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-3">
                    <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isInternalNote}
                        onChange={(e) => setIsInternalNote(e.target.checked)}
                        className="rounded bg-slate-800 border-slate-700 text-emerald-500 focus:ring-0"
                      />
                      <span>Internal Staff Note (Hidden from player)</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400">After Reply:</span>
                    <select
                      value={targetStatus}
                      onChange={(e) => setTargetStatus(e.target.value as SupportTicket['status'])}
                      className="px-2 py-1 bg-[#0f131c] border border-slate-700 rounded-lg text-xs text-white"
                    >
                      <option value="in_progress">In Progress</option>
                      <option value="resolved">Resolved</option>
                      <option value="closed">Close Ticket</option>
                      <option value="open">Keep Open</option>
                    </select>
                  </div>
                </div>

                <div className="flex gap-2">
                  <textarea
                    rows={2}
                    value={replyMessage}
                    onChange={(e) => setReplyMessage(e.target.value)}
                    placeholder={isInternalNote ? 'Add private internal note for staff...' : 'Type real-time response to player...'}
                    className="flex-1 p-2.5 bg-[#0f131c] border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                    required
                  />
                  <button
                    type="submit"
                    disabled={isSending}
                    className="px-4 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 self-end py-3"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isSending ? 'Sending...' : 'Send'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* New Ticket Modal */}
      {isNewTicketOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-[#090c13]">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <LifeBuoy className="w-4 h-4 text-blue-400" />
                <span>Log New Support Ticket</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsNewTicketOpen(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateTicket} className="p-5 space-y-3.5 text-xs">
              {newTicketError && (
                <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{newTicketError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">Player Email *</label>
                  <input
                    type="email"
                    required
                    value={newTicketForm.userEmail}
                    onChange={(e) => setNewTicketForm({ ...newTicketForm, userEmail: e.target.value })}
                    placeholder="player@example.com"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">Player UID (Optional)</label>
                  <input
                    type="text"
                    value={newTicketForm.userId}
                    onChange={(e) => setNewTicketForm({ ...newTicketForm, userId: e.target.value })}
                    placeholder="Firebase UID"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">Player Name (Optional)</label>
                  <input
                    type="text"
                    value={newTicketForm.userName}
                    onChange={(e) => setNewTicketForm({ ...newTicketForm, userName: e.target.value })}
                    placeholder="In-game or account name"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">Category *</label>
                  <select
                    value={newTicketForm.category}
                    onChange={(e) => setNewTicketForm({ ...newTicketForm, category: e.target.value as SupportTicket['category'] })}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white focus:outline-none focus:border-blue-500"
                  >
                    {TICKET_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Subject *</label>
                <input
                  type="text"
                  required
                  value={newTicketForm.subject}
                  onChange={(e) => setNewTicketForm({ ...newTicketForm, subject: e.target.value })}
                  placeholder="Summary of the player's issue"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">Issue Details *</label>
                <textarea
                  rows={4}
                  required
                  value={newTicketForm.message}
                  onChange={(e) => setNewTicketForm({ ...newTicketForm, message: e.target.value })}
                  placeholder="Describe UTR, match ID, or account details..."
                  className="w-full p-3 bg-[#090c13] border border-slate-800 rounded-xl text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewTicketOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreatingTicket}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isCreatingTicket ? 'Creating...' : 'Create Ticket'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
