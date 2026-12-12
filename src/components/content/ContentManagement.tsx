import React, { useState, useEffect } from 'react';
import { 
  Headphones, 
  MessageCircle, 
  Send, 
  Video, 
  Camera, 
  FileText, 
  ShieldAlert, 
  Scale, 
  RefreshCw, 
  AlertTriangle, 
  AlertCircle,
  Mail, 
  Phone, 
  CheckCircle2, 
  X, 
  Plus, 
  Trash2, 
  Edit2, 
  ArrowUp, 
  ArrowDown, 
  Eye, 
  EyeOff, 
  Smartphone, 
  Sparkles, 
  ExternalLink, 
  ChevronRight, 
  Search, 
  Filter, 
  Save, 
  MessageSquare, 
  Clock, 
  User, 
  Tag, 
  HelpCircle,
  Share2,
  Gamepad2,
  Globe
} from 'lucide-react';
import { 
  SupportItem, 
  SocialChannel, 
  LegalPolicy, 
  SupportActionType, 
  SocialChannelPlatform 
} from '../../types';
import { 
  fetchSupportItems, 
  subscribeToSupportItems, 
  saveSupportItem, 
  deleteSupportItem, 
  toggleSupportItemEnabled, 
  reorderSupportItems,
  fetchSocialChannels, 
  subscribeToSocialChannels, 
  saveSocialChannel, 
  deleteSocialChannel, 
  toggleSocialChannelEnabled, 
  reorderSocialChannels,
  fetchLegalPolicies, 
  subscribeToLegalPolicies, 
  saveLegalPolicy, 
  deleteLegalPolicy, 
  toggleLegalPolicyEnabled, 
  reorderLegalPolicies,
  formatUserFacingError
} from '../../services/adminService';
import {
  ContentLogoBadge,
  ContentLogoPicker,
  resolveLogoOption
} from './ContentLogoRegistry';

export type ContentTab = 'support' | 'social' | 'legal';

interface ContentManagementProps {
  section?: ContentTab;
  onRefreshAll?: () => void;
}

const SECTION_META: Record<ContentTab, { title: string; subtitle: string }> = {
  support: {
    title: 'Customer Support & Help',
    subtitle: 'Configure 24/7 Live Chat, WhatsApp Helpline, Official Email & Help options synced live to the User App'
  },
  social: {
    title: 'Official Social Channels',
    subtitle: 'Manage Telegram, YouTube, Instagram & Discord community channels synced live to the User App'
  },
  legal: {
    title: 'Legal & Policies',
    subtitle: 'Publish and update Fair Play, Terms, Privacy & Refund policies without requiring an app update'
  }
};

export const ContentManagement: React.FC<ContentManagementProps> = ({
  section,
  onRefreshAll
}) => {
  const [internalTab, setInternalTab] = useState<ContentTab>(section ?? 'support');
  const activeTab: ContentTab = section ?? internalTab;
  const setActiveTab = setInternalTab;
  const sectionMeta = section ? SECTION_META[section] : null;

  // Data states
  const [supportItems, setSupportItems] = useState<SupportItem[]>([]);
  const [socialChannels, setSocialChannels] = useState<SocialChannel[]>([]);
  const [legalPolicies, setLegalPolicies] = useState<LegalPolicy[]>([]);
  const [statusFeedback, setStatusFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    tone?: 'danger' | 'primary';
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [isConfirmRunning, setIsConfirmRunning] = useState(false);

  // Subscriptions
  useEffect(() => {
    const unsubSupport = subscribeToSupportItems((items) => setSupportItems(items));
    const unsubSocial = subscribeToSocialChannels((channels) => setSocialChannels(channels));
    const unsubLegal = subscribeToLegalPolicies((policies) => setLegalPolicies(policies));

    return () => {
      unsubSupport();
      unsubSocial();
      unsubLegal();
    };
  }, []);

  const showNotification = (msg: string, type: 'success' | 'error' = 'success') => {
    setStatusFeedback({ type, text: msg });
    if (type === 'success') {
      setTimeout(() => {
        setStatusFeedback((prev) => (prev?.text === msg ? null : prev));
      }, 4500);
    }
  };

  // ==========================================================================
  // SECTION 1: CUSTOMER SUPPORT & HELP MODAL & ACTIONS
  // ==========================================================================
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
  const [editingSupportItem, setEditingSupportItem] = useState<Partial<SupportItem> | null>(null);
  const [isDeletingSupportId, setIsDeletingSupportId] = useState<string | null>(null);

  const handleOpenAddSupport = () => {
    setModalError(null);
    setEditingSupportItem({
      title: '',
      description: '',
      icon: 'whatsapp',
      logoUrl: '',
      buttonText: 'CHAT',
      actionType: 'whatsapp',
      actionValue: '',
      enabled: true,
      displayOrder: supportItems.length + 1
    });
    setIsSupportModalOpen(true);
  };

  const handleOpenEditSupport = (item: SupportItem) => {
    setModalError(null);
    setEditingSupportItem({ ...item });
    setIsSupportModalOpen(true);
  };

  const handleSaveSupportItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!editingSupportItem?.title?.trim()) {
      setModalError('Title is required.');
      return;
    }
    try {
      await saveSupportItem(editingSupportItem);
      setIsSupportModalOpen(false);
      showNotification(`Support item "${editingSupportItem.title}" saved successfully.`, 'success');
    } catch (e) {
      setModalError(formatUserFacingError(e));
    }
  };

  const handleToggleSupport = async (item: SupportItem) => {
    try {
      await toggleSupportItemEnabled(item.id, !item.enabled);
      showNotification(`"${item.title}" ${!item.enabled ? 'Enabled' : 'Disabled'}.`, 'success');
    } catch (e) {
      showNotification(formatUserFacingError(e), 'error');
    }
  };

  const handleDeleteSupport = (item: SupportItem) => {
    setConfirmDialog({
      title: 'Delete Support Item',
      message: `Are you sure you want to permanently delete support item "${item.title}"?`,
      confirmLabel: 'Delete Item',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await deleteSupportItem(item.id);
          showNotification(`Support item "${item.title}" deleted.`, 'success');
        } catch (e) {
          showNotification(formatUserFacingError(e), 'error');
        }
      }
    });
  };

  const handleMoveSupport = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= supportItems.length) return;
    const newItems = [...supportItems];
    const [moved] = newItems.splice(index, 1);
    newItems.splice(targetIndex, 0, moved);
    try {
      await reorderSupportItems(newItems.map(i => i.id));
    } catch (e) {
      showNotification(formatUserFacingError(e), 'error');
    }
  };

  // ==========================================================================
  // SECTION 2: OFFICIAL SOCIAL CHANNELS MODAL & ACTIONS
  // ==========================================================================
  const [isSocialModalOpen, setIsSocialModalOpen] = useState(false);
  const [editingSocialChannel, setEditingSocialChannel] = useState<Partial<SocialChannel> | null>(null);

  const handleOpenAddSocial = () => {
    setModalError(null);
    setEditingSocialChannel({
      name: '',
      description: '',
      platform: 'youtube',
      icon: 'youtube',
      logoUrl: '',
      buttonText: 'WATCH',
      url: '',
      enabled: true,
      displayOrder: socialChannels.length + 1
    });
    setIsSocialModalOpen(true);
  };

  const handleOpenEditSocial = (ch: SocialChannel) => {
    setModalError(null);
    setEditingSocialChannel({ ...ch });
    setIsSocialModalOpen(true);
  };

  const handleSaveSocialChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!editingSocialChannel?.name?.trim()) {
      setModalError('Channel name is required.');
      return;
    }
    if (!editingSocialChannel?.url?.trim()) {
      setModalError('Channel URL is required.');
      return;
    }
    try {
      await saveSocialChannel(editingSocialChannel);
      setIsSocialModalOpen(false);
      showNotification(`Social channel "${editingSocialChannel.name}" saved.`, 'success');
    } catch (e) {
      setModalError(formatUserFacingError(e));
    }
  };

  const handleToggleSocial = async (ch: SocialChannel) => {
    try {
      await toggleSocialChannelEnabled(ch.id, !ch.enabled);
      showNotification(`"${ch.name}" ${!ch.enabled ? 'Enabled' : 'Disabled'}.`, 'success');
    } catch (e) {
      showNotification(formatUserFacingError(e), 'error');
    }
  };

  const handleDeleteSocial = (ch: SocialChannel) => {
    setConfirmDialog({
      title: 'Delete Social Channel',
      message: `Are you sure you want to permanently delete social channel "${ch.name}"?`,
      confirmLabel: 'Delete Channel',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await deleteSocialChannel(ch.id);
          showNotification(`Social channel "${ch.name}" deleted.`, 'success');
        } catch (e) {
          showNotification(formatUserFacingError(e), 'error');
        }
      }
    });
  };

  const handleMoveSocial = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= socialChannels.length) return;
    const newItems = [...socialChannels];
    const [moved] = newItems.splice(index, 1);
    newItems.splice(targetIndex, 0, moved);
    try {
      await reorderSocialChannels(newItems.map(i => i.id));
    } catch (e) {
      showNotification(formatUserFacingError(e), 'error');
    }
  };

  // ==========================================================================
  // SECTION 3: LEGAL & POLICIES MODAL & ACTIONS
  // ==========================================================================
  const [isLegalModalOpen, setIsLegalModalOpen] = useState(false);
  const [editingLegalPolicy, setEditingLegalPolicy] = useState<Partial<LegalPolicy> | null>(null);
  const [legalPreviewMode, setLegalPreviewMode] = useState<'write' | 'preview'>('write');

  const handleOpenAddLegal = () => {
    setModalError(null);
    setEditingLegalPolicy({
      title: '',
      description: '',
      icon: 'refund',
      logoUrl: '',
      content: '# POLICY TITLE\n\nWrite your rich formatted policy guidelines here.',
      enabled: true,
      displayOrder: legalPolicies.length + 1,
      lastUpdatedDate: new Date().toISOString().split('T')[0]
    });
    setLegalPreviewMode('write');
    setIsLegalModalOpen(true);
  };

  const handleOpenEditLegal = (pol: LegalPolicy) => {
    setModalError(null);
    setEditingLegalPolicy({ ...pol });
    setLegalPreviewMode('write');
    setIsLegalModalOpen(true);
  };

  const handleSaveLegalPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!editingLegalPolicy?.title?.trim()) {
      setModalError('Policy title is required.');
      return;
    }
    if (!editingLegalPolicy?.content?.trim()) {
      setModalError('Policy content is required.');
      return;
    }
    try {
      await saveLegalPolicy({
        ...editingLegalPolicy,
        lastUpdatedDate: new Date().toISOString().split('T')[0]
      });
      setIsLegalModalOpen(false);
      showNotification(`Policy "${editingLegalPolicy.title}" saved successfully.`, 'success');
    } catch (e) {
      setModalError(formatUserFacingError(e));
    }
  };

  const handleToggleLegal = async (pol: LegalPolicy) => {
    try {
      await toggleLegalPolicyEnabled(pol.id, !pol.enabled);
      showNotification(`"${pol.title}" ${!pol.enabled ? 'Enabled' : 'Disabled'}.`, 'success');
    } catch (e) {
      showNotification(formatUserFacingError(e), 'error');
    }
  };

  const handleDeleteLegal = (pol: LegalPolicy) => {
    setConfirmDialog({
      title: 'Delete Legal Policy',
      message: `Are you sure you want to permanently delete policy "${pol.title}"?`,
      confirmLabel: 'Delete Policy',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await deleteLegalPolicy(pol.id);
          showNotification(`Policy "${pol.title}" deleted.`, 'success');
        } catch (e) {
          showNotification(formatUserFacingError(e), 'error');
        }
      }
    });
  };

  const handleMoveLegal = async (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= legalPolicies.length) return;
    const newItems = [...legalPolicies];
    const [moved] = newItems.splice(index, 1);
    newItems.splice(targetIndex, 0, moved);
    try {
      await reorderLegalPolicies(newItems.map(i => i.id));
    } catch (e) {
      showNotification(formatUserFacingError(e), 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Banner */}
      <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="p-2.5 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <Sparkles className="w-6 h-6" />
            </span>
            <div>
              <h2 className="text-base font-bold text-white flex items-center gap-2">
                <span>{sectionMeta ? sectionMeta.title : 'MOIN BATTLE Content Management'}</span>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-black uppercase font-mono">
                  LIVE FIRESTORE SYNC
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {sectionMeta
                  ? sectionMeta.subtitle
                  : 'Dynamically manage Customer Support, Official Social Channels & Legal Policies without app release'}
              </p>
            </div>
          </div>
        </div>

        {/* Tab navigation (hidden when rendered as an individual sidebar tab) */}
        {!section && (
          <div className="flex flex-wrap items-center gap-1.5 pt-3 border-t border-slate-800/80">
            <button
              onClick={() => setActiveTab('support')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                activeTab === 'support'
                  ? 'bg-emerald-500 text-black shadow-md'
                  : 'bg-[#090c13] text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              <Headphones className="w-4 h-4" />
              <span>Customer Support & Help ({supportItems.length})</span>
            </button>

            <button
              onClick={() => setActiveTab('social')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                activeTab === 'social'
                  ? 'bg-purple-600 text-white shadow-md'
                  : 'bg-[#090c13] text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              <Share2 className="w-4 h-4" />
              <span>Official Social Channels ({socialChannels.length})</span>
            </button>

            <button
              onClick={() => setActiveTab('legal')}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${
                activeTab === 'legal'
                  ? 'bg-amber-500 text-black shadow-md'
                  : 'bg-[#090c13] text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>Legal & Policies ({legalPolicies.length})</span>
            </button>
          </div>
        )}
      </div>

      {statusFeedback && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center justify-between animate-fadeIn ${
            statusFeedback.type === 'error'
              ? 'bg-red-950/40 border-red-500/40 text-red-200'
              : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {statusFeedback.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span>{statusFeedback.text}</span>
          </div>
          <button onClick={() => setStatusFeedback(null)} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* =====================================================================
          TAB 1: CUSTOMER SUPPORT & HELP (supportItems)
          ===================================================================== */}
      {activeTab === 'support' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Headphones className="w-4 h-4 text-emerald-400" />
                <span>Customer Support Options</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Configure 24/7 Live Chat, WhatsApp Helpline number, Official Email, and Support Tickets shown to players.
              </p>
            </div>

            <button
              type="button"
              onClick={handleOpenAddSupport}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition-colors shadow flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ Add Support Item</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {supportItems.length === 0 ? (
              <div className="col-span-full py-16 text-center text-xs text-slate-500 bg-[#0f131c] rounded-2xl border border-slate-800 space-y-3">
                <Headphones className="w-8 h-8 text-slate-600 mx-auto" />
                <div className="font-bold text-white text-sm">No Customer Support items configured yet.</div>
                <p className="text-slate-500 max-w-sm mx-auto">
                  Click "+ Add Support Item" above to add Live Chat, WhatsApp, and Email options.
                </p>
              </div>
            ) : (
              supportItems.map((item, idx) => (
                <div 
                  key={item.id}
                  className={`p-5 rounded-2xl bg-[#0f131c] border transition-all flex flex-col justify-between shadow-lg ${
                    item.enabled ? 'border-slate-800 hover:border-slate-700' : 'border-slate-800/40 opacity-60'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <ContentLogoBadge
                          category="support"
                          icon={item.icon}
                          logoUrl={item.logoUrl}
                          fallbackKey={item.actionType}
                          size="md"
                        />
                        <div>
                          <div className="font-bold text-white text-sm">{item.title}</div>
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            Order #{item.displayOrder} · Type: {item.actionType.toUpperCase()}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          item.enabled ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500'
                        }`}>
                          {item.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">
                      {item.description}
                    </p>

                    <div className="p-2.5 rounded-xl bg-[#090c13] border border-slate-800/80 flex items-center justify-between text-xs font-mono text-slate-400">
                      <span className="text-[10px] text-slate-500 uppercase tracking-wider font-sans font-bold">Action Value:</span>
                      <span className="text-white font-medium truncate max-w-[200px]" title={item.actionValue}>
                        {item.actionValue || 'Default App Action'}
                      </span>
                    </div>
                  </div>

                  {/* Actions Toolbar */}
                  <div className="pt-4 mt-4 border-t border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleMoveSupport(idx, 'up')}
                        disabled={idx === 0}
                        className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 rounded-lg hover:bg-slate-800 cursor-pointer"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveSupport(idx, 'down')}
                        disabled={idx === supportItems.length - 1}
                        className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 rounded-lg hover:bg-slate-800 cursor-pointer"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleSupport(item)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          item.enabled ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {item.enabled ? 'Disable' : 'Enable'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenEditSupport(item)}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <Edit2 className="w-3 h-3 text-emerald-400" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteSupport(item)}
                        className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                        title="Delete Support Item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 2: OFFICIAL SOCIAL CHANNELS (socialChannels)
          ===================================================================== */}
      {activeTab === 'social' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <Share2 className="w-4 h-4 text-purple-400" />
                <span>Official Social Media & Community Channels</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Update Telegram, YouTube, and Instagram links anytime. Changes reflect instantly in the User App.
              </p>
            </div>

            <button
              type="button"
              onClick={handleOpenAddSocial}
              className="px-4 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-bold transition-colors shadow flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ Add Social Channel</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {socialChannels.length === 0 ? (
              <div className="col-span-full py-16 text-center text-xs text-slate-500 bg-[#0f131c] rounded-2xl border border-slate-800 space-y-3">
                <Share2 className="w-8 h-8 text-slate-600 mx-auto" />
                <div className="font-bold text-white text-sm">No Social Channels configured yet.</div>
                <p className="text-slate-500 max-w-sm mx-auto">
                  Click "+ Add Social Channel" above to set up Telegram, YouTube, and Instagram channels.
                </p>
              </div>
            ) : (
              socialChannels.map((ch, idx) => (
                <div 
                  key={ch.id}
                  className={`p-5 rounded-2xl bg-[#0f131c] border transition-all flex flex-col justify-between shadow-lg ${
                    ch.enabled ? 'border-slate-800 hover:border-slate-700' : 'border-slate-800/40 opacity-60'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <ContentLogoBadge
                          category="social"
                          icon={ch.icon}
                          logoUrl={ch.logoUrl}
                          fallbackKey={ch.platform}
                          size="md"
                        />
                        <div>
                          <div className="font-bold text-white text-sm">{ch.name}</div>
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            Order #{ch.displayOrder} · {ch.platform.toUpperCase()}
                          </div>
                        </div>
                      </div>

                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                        ch.enabled ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500'
                      }`}>
                        {ch.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">
                      {ch.description}
                    </p>

                    <div className="p-2.5 rounded-xl bg-[#090c13] border border-slate-800/80 flex items-center justify-between text-xs">
                      <span className="text-[10px] text-slate-500 uppercase tracking-wider font-bold">Button:</span>
                      <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 font-bold font-mono text-[11px]">
                        {ch.buttonText || 'JOIN'}
                      </span>
                    </div>

                    <div className="p-2 rounded-lg bg-[#090c13] text-[11px] font-mono text-slate-400 truncate" title={ch.url}>
                      {ch.url}
                    </div>
                  </div>

                  {/* Actions Toolbar */}
                  <div className="pt-4 mt-4 border-t border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleMoveSocial(idx, 'up')}
                        disabled={idx === 0}
                        className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 rounded-lg hover:bg-slate-800 cursor-pointer"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveSocial(idx, 'down')}
                        disabled={idx === socialChannels.length - 1}
                        className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 rounded-lg hover:bg-slate-800 cursor-pointer"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleSocial(ch)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          ch.enabled ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {ch.enabled ? 'Disable' : 'Enable'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenEditSocial(ch)}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <Edit2 className="w-3 h-3 text-purple-400" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteSocial(ch)}
                        className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                        title="Delete Social Channel"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 4: LEGAL & POLICIES (legalPolicies)
          ===================================================================== */}
      {activeTab === 'legal' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="font-bold text-white text-sm flex items-center gap-2">
                <FileText className="w-4 h-4 text-amber-400" />
                <span>Legal & Policies Management</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Manage Fair Play rules, Terms & Conditions, Refund Policies, and 18+ Responsible Gaming notices with rich formatted content.
              </p>
            </div>

            <button
              type="button"
              onClick={handleOpenAddLegal}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-black rounded-xl text-xs font-bold transition-colors shadow flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>+ Add Policy Page</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {legalPolicies.length === 0 ? (
              <div className="col-span-full py-16 text-center text-xs text-slate-500 bg-[#0f131c] rounded-2xl border border-slate-800 space-y-3">
                <FileText className="w-8 h-8 text-slate-600 mx-auto" />
                <div className="font-bold text-white text-sm">No Legal Policies configured yet.</div>
                <p className="text-slate-500 max-w-sm mx-auto">
                  Click "+ Add Policy Page" above to set up Fair Play, Terms, and Refund policies.
                </p>
              </div>
            ) : (
              legalPolicies.map((pol, idx) => (
                <div 
                  key={pol.id}
                  className={`p-5 rounded-2xl bg-[#0f131c] border transition-all flex flex-col justify-between shadow-lg ${
                    pol.enabled ? 'border-slate-800 hover:border-slate-700' : 'border-slate-800/40 opacity-60'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <ContentLogoBadge
                          category="legal"
                          icon={pol.icon}
                          logoUrl={pol.logoUrl}
                          fallbackKey={pol.id || pol.title}
                          size="md"
                        />
                        <div>
                          <div className="font-bold text-white text-sm">{pol.title}</div>
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            Order #{pol.displayOrder} · Updated: {pol.lastUpdatedDate || 'Recent'}
                          </div>
                        </div>
                      </div>

                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                        pol.enabled ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500'
                      }`}>
                        {pol.enabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-300 leading-relaxed">
                      {pol.description}
                    </p>

                    <div className="p-2 rounded-lg bg-[#090c13] text-[11px] font-mono text-slate-400 line-clamp-3">
                      {pol.content.substring(0, 150)}...
                    </div>
                  </div>

                  {/* Actions Toolbar */}
                  <div className="pt-4 mt-4 border-t border-slate-800 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleMoveLegal(idx, 'up')}
                        disabled={idx === 0}
                        className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 rounded-lg hover:bg-slate-800 cursor-pointer"
                        title="Move Up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMoveLegal(idx, 'down')}
                        disabled={idx === legalPolicies.length - 1}
                        className="p-1.5 text-slate-400 hover:text-white disabled:opacity-30 rounded-lg hover:bg-slate-800 cursor-pointer"
                        title="Move Down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleLegal(pol)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                          pol.enabled ? 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30' : 'bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                        }`}
                      >
                        {pol.enabled ? 'Disable' : 'Enable'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenEditLegal(pol)}
                        className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-bold transition-colors cursor-pointer flex items-center gap-1"
                      >
                        <Edit2 className="w-3 h-3 text-amber-400" />
                        <span>Edit Policy</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteLegal(pol)}
                        className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer"
                        title="Delete Policy"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: EDIT / ADD CUSTOMER SUPPORT ITEM
          ===================================================================== */}
      {isSupportModalOpen && editingSupportItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-xl bg-[#0f131c] border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-[#090c13]">
              <div className="flex items-center gap-2.5">
                <ContentLogoBadge
                  category="support"
                  icon={editingSupportItem.icon}
                  logoUrl={editingSupportItem.logoUrl}
                  fallbackKey={editingSupportItem.actionType}
                  size="sm"
                />
                <h3 className="font-bold text-white text-sm">
                  {editingSupportItem.id ? 'Edit Customer Support Option' : 'Add New Customer Support Option'}
                </h3>
              </div>
              <button 
                onClick={() => setIsSupportModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSupportItem} className="p-5 overflow-y-auto space-y-4 text-xs">
              {modalError && (
                <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{modalError}</span>
                </div>
              )}

              <ContentLogoPicker
                category="support"
                selectedIcon={editingSupportItem.icon}
                logoUrl={editingSupportItem.logoUrl}
                fallbackKey={editingSupportItem.actionType}
                accent="emerald"
                onSelectIcon={(opt) => {
                  const nextAction = (opt.platformOrAction as SupportActionType | undefined) || editingSupportItem.actionType || 'chat';
                  const defaultBtn =
                    opt.key === 'whatsapp'
                      ? 'CHAT'
                      : opt.key === 'email'
                        ? 'EMAIL'
                        : opt.key === 'ticket'
                          ? 'CREATE'
                          : opt.key === 'headset'
                            ? 'ONLINE'
                            : opt.key === 'phone'
                              ? 'CALL'
                              : 'OPEN';
                  setEditingSupportItem({
                    ...editingSupportItem,
                    icon: opt.key,
                    actionType: nextAction,
                    buttonText: !editingSupportItem.id ? defaultBtn : editingSupportItem.buttonText || defaultBtn
                  });
                }}
                onChangeLogoUrl={(url) => setEditingSupportItem({ ...editingSupportItem, logoUrl: url })}
              />

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Title (e.g. 24/7 Live Support Chat, WhatsApp Helpline) *
                </label>
                <input
                  type="text"
                  required
                  value={editingSupportItem.title || ''}
                  onChange={(e) => setEditingSupportItem({ ...editingSupportItem, title: e.target.value })}
                  placeholder="e.g. WhatsApp Official Helpline"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-medium focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Description / Subtitle *
                </label>
                <input
                  type="text"
                  required
                  value={editingSupportItem.description || ''}
                  onChange={(e) => setEditingSupportItem({ ...editingSupportItem, description: e.target.value })}
                  placeholder="e.g. Instant responses from our support operators"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-medium focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Action Type *
                  </label>
                  <select
                    value={editingSupportItem.actionType || 'chat'}
                    onChange={(e) => {
                      const actionType = e.target.value as SupportActionType;
                      const matchedLogo = resolveLogoOption('support', undefined, actionType);
                      setEditingSupportItem({
                        ...editingSupportItem,
                        actionType,
                        icon: matchedLogo.key
                      });
                    }}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-medium capitalize"
                  >
                    <option value="chat">24/7 Live Support Chat</option>
                    <option value="whatsapp">WhatsApp Direct Chat</option>
                    <option value="email">Official Support Email</option>
                    <option value="ticket">Open Support Ticket</option>
                    <option value="url">External Helpdesk URL</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Button Text *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingSupportItem.buttonText || ''}
                    onChange={(e) => setEditingSupportItem({ ...editingSupportItem, buttonText: e.target.value.toUpperCase() })}
                    placeholder="ONLINE, CHAT, EMAIL"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono font-bold focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Action Value (Phone number, Email, or Chat URL)
                </label>
                <input
                  type="text"
                  value={editingSupportItem.actionValue || ''}
                  onChange={(e) => setEditingSupportItem({ ...editingSupportItem, actionValue: e.target.value })}
                  placeholder={
                    editingSupportItem.actionType === 'whatsapp' ? 'e.g. 919511000000 (with country code, no + or spaces)' :
                    editingSupportItem.actionType === 'email' ? 'e.g. support@moinbattle.com' :
                    'e.g. https://support.moinbattle.com/live-chat'
                  }
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono focus:outline-none focus:border-emerald-500"
                />
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {editingSupportItem.actionType === 'whatsapp' ? 'WhatsApp number with 91 prefix. Players tap button to open WhatsApp chat directly.' :
                   editingSupportItem.actionType === 'email' ? 'Player taps to open email client targeting this support inbox.' :
                   'Direct configuration or URL.'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 items-center pt-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Display Order
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={editingSupportItem.displayOrder ?? 1}
                    onChange={(e) => setEditingSupportItem({ ...editingSupportItem, displayOrder: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono"
                  />
                </div>

                <div className="pt-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingSupportItem.enabled ?? true}
                      onChange={(e) => setEditingSupportItem({ ...editingSupportItem, enabled: e.target.checked })}
                      className="w-4 h-4 rounded text-emerald-500 focus:ring-0 cursor-pointer accent-emerald-500"
                    />
                    <span className="text-xs font-bold text-white">Enabled in User App</span>
                  </label>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsSupportModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold shadow flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Support Item</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: EDIT / ADD OFFICIAL SOCIAL CHANNEL
          ===================================================================== */}
      {isSocialModalOpen && editingSocialChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-xl bg-[#0f131c] border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-[#090c13]">
              <div className="flex items-center gap-2.5">
                <ContentLogoBadge
                  category="social"
                  icon={editingSocialChannel.icon}
                  logoUrl={editingSocialChannel.logoUrl}
                  fallbackKey={editingSocialChannel.platform}
                  size="sm"
                />
                <h3 className="font-bold text-white text-sm">
                  {editingSocialChannel.id ? 'Edit Social Channel' : 'Add New Social Channel'}
                </h3>
              </div>
              <button 
                onClick={() => setIsSocialModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSocialChannel} className="p-5 overflow-y-auto space-y-4 text-xs">
              {modalError && (
                <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{modalError}</span>
                </div>
              )}

              <ContentLogoPicker
                category="social"
                selectedIcon={editingSocialChannel.icon}
                logoUrl={editingSocialChannel.logoUrl}
                fallbackKey={editingSocialChannel.platform}
                accent="purple"
                onSelectIcon={(opt) => {
                  const nextPlat = (opt.platformOrAction as SocialChannelPlatform | undefined) || editingSocialChannel.platform || 'custom';
                  const defaultBtn =
                    nextPlat === 'youtube'
                      ? 'WATCH'
                      : nextPlat === 'instagram'
                        ? 'FOLLOW'
                        : 'JOIN';
                  setEditingSocialChannel({
                    ...editingSocialChannel,
                    icon: opt.key,
                    platform: nextPlat,
                    buttonText: !editingSocialChannel.id ? defaultBtn : editingSocialChannel.buttonText || defaultBtn
                  });
                }}
                onChangeLogoUrl={(url) => setEditingSocialChannel({ ...editingSocialChannel, logoUrl: url })}
              />

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Channel Name (e.g. YouTube Channel, Instagram Profile, Telegram Channel) *
                </label>
                <input
                  type="text"
                  required
                  value={editingSocialChannel.name || ''}
                  onChange={(e) => setEditingSocialChannel({ ...editingSocialChannel, name: e.target.value })}
                  placeholder="e.g. YouTube Gaming Channel"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-medium focus:outline-none focus:border-purple-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Description / Tagline *
                </label>
                <input
                  type="text"
                  required
                  value={editingSocialChannel.description || ''}
                  onChange={(e) => setEditingSocialChannel({ ...editingSocialChannel, description: e.target.value })}
                  placeholder="e.g. Live tournament streams, highlights & clutches"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-medium focus:outline-none focus:border-purple-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Platform *
                  </label>
                  <select
                    value={editingSocialChannel.platform || 'telegram'}
                    onChange={(e) => {
                      const plat = e.target.value as SocialChannelPlatform;
                      const matchedLogo = resolveLogoOption('social', undefined, plat);
                      const btn = plat === 'telegram' ? 'JOIN' : plat === 'youtube' ? 'WATCH' : plat === 'instagram' ? 'FOLLOW' : 'JOIN';
                      setEditingSocialChannel({ 
                        ...editingSocialChannel, 
                        platform: plat,
                        icon: matchedLogo.key,
                        buttonText: editingSocialChannel.buttonText || btn
                      });
                    }}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-medium capitalize"
                  >
                    <option value="youtube">YouTube Channel</option>
                    <option value="instagram">Instagram Profile</option>
                    <option value="telegram">Telegram Channel</option>
                    <option value="whatsapp">WhatsApp Channel</option>
                    <option value="discord">Discord Server</option>
                    <option value="facebook">Facebook Page</option>
                    <option value="twitter">X / Twitter</option>
                    <option value="custom">Custom Link</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Button Text (e.g. JOIN, WATCH, FOLLOW) *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingSocialChannel.buttonText || ''}
                    onChange={(e) => setEditingSocialChannel({ ...editingSocialChannel, buttonText: e.target.value.toUpperCase() })}
                    placeholder="JOIN, WATCH, FOLLOW"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono font-bold focus:outline-none focus:border-purple-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                  Destination URL *
                </label>
                <input
                  type="url"
                  required
                  value={editingSocialChannel.url || ''}
                  onChange={(e) => setEditingSocialChannel({ ...editingSocialChannel, url: e.target.value })}
                  placeholder="https://t.me/moinbattle or https://youtube.com/@moinbattle"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono focus:outline-none focus:border-purple-500"
                />
                <span className="text-[10px] text-slate-500 mt-1 block">
                  Admin can change this URL at any time without requiring an APK update.
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 items-center pt-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Display Order
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={editingSocialChannel.displayOrder ?? 1}
                    onChange={(e) => setEditingSocialChannel({ ...editingSocialChannel, displayOrder: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono"
                  />
                </div>

                <div className="pt-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingSocialChannel.enabled ?? true}
                      onChange={(e) => setEditingSocialChannel({ ...editingSocialChannel, enabled: e.target.checked })}
                      className="w-4 h-4 rounded text-purple-500 focus:ring-0 cursor-pointer accent-purple-500"
                    />
                    <span className="text-xs font-bold text-white">Enabled in User App</span>
                  </label>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsSocialModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-purple-600 hover:bg-purple-500 text-white rounded-xl font-bold shadow flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Social Channel</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: EDIT / ADD LEGAL & POLICY DOCUMENT (Rich Markdown Editor)
          ===================================================================== */}
      {isLegalModalOpen && editingLegalPolicy && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-3xl bg-[#0f131c] border border-slate-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-[#090c13]">
              <div className="flex items-center gap-2.5">
                <ContentLogoBadge
                  category="legal"
                  icon={editingLegalPolicy.icon}
                  logoUrl={editingLegalPolicy.logoUrl}
                  fallbackKey={editingLegalPolicy.id || editingLegalPolicy.title}
                  size="sm"
                />
                <h3 className="font-bold text-white text-sm">
                  {editingLegalPolicy.id ? 'Edit Legal Policy Page' : 'Add New Legal Policy Page'}
                </h3>
              </div>
              <button 
                onClick={() => setIsLegalModalOpen(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLegalPolicy} className="p-5 overflow-y-auto space-y-4 text-xs">
              {modalError && (
                <div className="p-3 rounded-xl bg-red-950/40 border border-red-500/40 text-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{modalError}</span>
                </div>
              )}

              <ContentLogoPicker
                category="legal"
                selectedIcon={editingLegalPolicy.icon}
                logoUrl={editingLegalPolicy.logoUrl}
                fallbackKey={editingLegalPolicy.id || editingLegalPolicy.title}
                accent="amber"
                onSelectIcon={(opt) => setEditingLegalPolicy({ ...editingLegalPolicy, icon: opt.key })}
                onChangeLogoUrl={(url) => setEditingLegalPolicy({ ...editingLegalPolicy, logoUrl: url })}
              />

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Policy Title (e.g. Fair Play & Anti-Cheat Rules) *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingLegalPolicy.title || ''}
                    onChange={(e) => setEditingLegalPolicy({ ...editingLegalPolicy, title: e.target.value })}
                    placeholder="e.g. Terms & Conditions"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-medium focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Short Description *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingLegalPolicy.description || ''}
                    onChange={(e) => setEditingLegalPolicy({ ...editingLegalPolicy, description: e.target.value })}
                    placeholder="e.g. Official tournament rules and participant agreement"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-medium focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              {/* Rich Markdown Editor Toolbar & Switcher */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-semibold text-slate-400">
                    Full Policy Document Content (Markdown Supported) *
                  </label>
                  <div className="flex items-center gap-1 p-0.5 bg-[#090c13] rounded-lg border border-slate-800">
                    <button
                      type="button"
                      onClick={() => setLegalPreviewMode('write')}
                      className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        legalPreviewMode === 'write' ? 'bg-amber-500 text-black' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Write Editor
                    </button>
                    <button
                      type="button"
                      onClick={() => setLegalPreviewMode('preview')}
                      className={`px-3 py-1 rounded-md text-[11px] font-bold cursor-pointer ${
                        legalPreviewMode === 'preview' ? 'bg-amber-500 text-black' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Live Preview
                    </button>
                  </div>
                </div>

                {legalPreviewMode === 'write' ? (
                  <textarea
                    rows={12}
                    required
                    value={editingLegalPolicy.content || ''}
                    onChange={(e) => setEditingLegalPolicy({ ...editingLegalPolicy, content: e.target.value })}
                    placeholder="Write Markdown with headings (# H1, ## H2), bold (**text**), bullet lists (- item), numbered lists (1. item)..."
                    className="w-full p-3.5 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono text-xs focus:outline-none focus:border-amber-500 leading-relaxed"
                  />
                ) : (
                  <div className="p-4 bg-[#090c13] border border-slate-800 rounded-xl max-h-[300px] overflow-y-auto text-slate-200 text-xs leading-relaxed space-y-3 prose prose-invert prose-xs">
                    <pre className="whitespace-pre-wrap font-sans">
                      {editingLegalPolicy.content || 'No content written yet.'}
                    </pre>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 items-center pt-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Display Order
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={editingLegalPolicy.displayOrder ?? 1}
                    onChange={(e) => setEditingLegalPolicy({ ...editingLegalPolicy, displayOrder: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-white font-mono"
                  />
                </div>

                <div className="pt-4">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingLegalPolicy.enabled ?? true}
                      onChange={(e) => setEditingLegalPolicy({ ...editingLegalPolicy, enabled: e.target.checked })}
                      className="w-4 h-4 rounded text-amber-500 focus:ring-0 cursor-pointer accent-amber-500"
                    />
                    <span className="text-xs font-bold text-white">Enabled in User App</span>
                  </label>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsLegalModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-amber-500 hover:bg-amber-400 text-black rounded-xl font-bold shadow flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Policy Document</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =====================================================================
          MODAL: CONFIRMATION DIALOG (Replaces window.confirm for iframe safety)
          ===================================================================== */}
      {confirmDialog && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm animate-fadeIn">
          <div className="w-full max-w-md bg-[#0f131c] border border-slate-800 rounded-2xl shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-[#090c13]">
              <div className="flex items-center gap-2">
                <AlertTriangle className={`w-4 h-4 ${confirmDialog.tone === 'danger' ? 'text-red-400' : 'text-emerald-400'}`} />
                <h3 className="font-bold text-white text-sm">{confirmDialog.title}</h3>
              </div>
              <button
                type="button"
                disabled={isConfirmRunning}
                onClick={() => setConfirmDialog(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 text-xs text-slate-300 leading-relaxed">
              {confirmDialog.message}
            </div>
            <div className="p-4 border-t border-slate-800 bg-[#090c13] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isConfirmRunning}
                onClick={() => setConfirmDialog(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isConfirmRunning}
                onClick={async () => {
                  setIsConfirmRunning(true);
                  try {
                    await confirmDialog.onConfirm();
                  } finally {
                    setIsConfirmRunning(false);
                    setConfirmDialog(null);
                  }
                }}
                className={`px-4 py-2 rounded-xl text-xs font-bold text-white cursor-pointer disabled:opacity-50 ${
                  confirmDialog.tone === 'danger'
                    ? 'bg-red-600 hover:bg-red-500'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {isConfirmRunning ? 'Processing...' : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
