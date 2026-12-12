import React, { useEffect, useState } from 'react';
import {
  Settings,
  Save,
  AlertTriangle,
  CheckCircle2,
  Power,
  RefreshCw,
  Gift,
  Headphones
} from 'lucide-react';
import { AppSettings } from '../../types';
import { fetchAppSettings, saveAppSettings, formatUserFacingError } from '../../services/adminService';
import { formatISTDateTime } from '../../utils/dateUtils';

interface AppSettingsViewProps {
  settings: AppSettings;
  onRefreshSettings: () => void;
}

function normalizeAppSettings(settings: AppSettings): AppSettings {
  return {
    ...settings,
    appName: settings.appName ?? 'MOIN BATTLE',
    logoUrl: settings.logoUrl ?? '',
    primaryColor: settings.primaryColor ?? '#00e676',
    secondaryColor: settings.secondaryColor ?? '#8b5cf6',
    minDeposit:
      typeof settings.minDeposit === 'number' && !Number.isNaN(settings.minDeposit)
        ? Math.trunc(settings.minDeposit)
        : 50,
    minWithdrawal:
      typeof settings.minWithdrawal === 'number' && !Number.isNaN(settings.minWithdrawal)
        ? Math.trunc(settings.minWithdrawal)
        : 100,
    referralBonus:
      typeof settings.referralBonus === 'number' && !Number.isNaN(settings.referralBonus)
        ? Math.trunc(Math.max(0, settings.referralBonus))
        : 0,
    appVersion: settings.appVersion ?? '2.4.0',
    maintenanceMode: Boolean(settings.maintenanceMode),
    supportEmail: settings.supportEmail ?? 'moinbattlehelp@gmail.com',
    supportTelegram: settings.supportTelegram ?? '',
    supportInstagram: settings.supportInstagram ?? ''
  };
}

const sanitizeNumericString = (raw: string, allowZero = false): string => {
  const digits = raw.replace(/[^\d]/g, '');
  if (!digits) return '';
  const stripped = digits.replace(/^0+(?=\d)/, '');
  if (!allowZero && stripped === '0') return '';
  return stripped;
};

export const AppSettingsView: React.FC<AppSettingsViewProps> = ({
  settings,
  onRefreshSettings
}) => {
  const [formData, setFormData] = useState<AppSettings>(() => normalizeAppSettings(settings));
  const [minDepositInput, setMinDepositInput] = useState<string>(() =>
    String(normalizeAppSettings(settings).minDeposit)
  );
  const [minWithdrawalInput, setMinWithdrawalInput] = useState<string>(() =>
    String(normalizeAppSettings(settings).minWithdrawal)
  );
  const [referralBonusInput, setReferralBonusInput] = useState<string>(() =>
    String(normalizeAppSettings(settings).referralBonus ?? 0)
  );

  const [isLoadingServer, setIsLoadingServer] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const applyNormalized = (incoming: AppSettings) => {
    const norm = normalizeAppSettings(incoming);
    setFormData(norm);
    setMinDepositInput(norm.minDeposit > 0 ? String(norm.minDeposit) : '');
    setMinWithdrawalInput(norm.minWithdrawal > 0 ? String(norm.minWithdrawal) : '');
    setReferralBonusInput(String(norm.referralBonus ?? 0));
  };

  useEffect(() => {
    applyNormalized(settings);
  }, [settings]);

  const handleReloadFromServer = async () => {
    if (isLoadingServer || isSaving) return;
    setIsLoadingServer(true);
    setSaveError(null);
    setSaveSuccessMsg(null);
    try {
      const fresh = await fetchAppSettings(true);
      applyNormalized(fresh);
      onRefreshSettings();
    } catch (err) {
      setSaveError(`Failed to reload settings from Firestore: ${formatUserFacingError(err)}`);
    } finally {
      setIsLoadingServer(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setSaveSuccessMsg(null);
    setSaveError(null);

    const parsedMinDeposit = Number(minDepositInput);
    const parsedMinWithdrawal = Number(minWithdrawalInput);
    const parsedReferralBonus = referralBonusInput === '' ? 0 : Number(referralBonusInput);

    if (!minDepositInput || !Number.isInteger(parsedMinDeposit) || parsedMinDeposit < 1) {
      setSaveError('Minimum Deposit must be a positive whole number (at least ₹1).');
      return;
    }
    if (!minWithdrawalInput || !Number.isInteger(parsedMinWithdrawal) || parsedMinWithdrawal < 1) {
      setSaveError('Minimum Withdrawal must be a positive whole number (at least ₹1).');
      return;
    }
    if (!Number.isInteger(parsedReferralBonus) || parsedReferralBonus < 0) {
      setSaveError('Referral Reward must be ₹0 or a positive whole number.');
      return;
    }
    if (!formData.appName.trim()) {
      setSaveError('Application Display Name cannot be empty.');
      return;
    }

    setIsSaving(true);
    try {
      const verified = await saveAppSettings({
        ...formData,
        appName: formData.appName.trim(),
        minDeposit: parsedMinDeposit,
        minWithdrawal: parsedMinWithdrawal,
        referralBonus: parsedReferralBonus
      });
      applyNormalized(verified);
      setSaveSuccessMsg(
        `Saved & verified from Firestore (Min Deposit: ₹${verified.minDeposit} · Min Withdrawal: ₹${verified.minWithdrawal} · Referral Reward: ₹${verified.referralBonus ?? 0} · Maintenance: ${verified.maintenanceMode ? 'ON' : 'OFF'}).`
      );
      setTimeout(() => setSaveSuccessMsg(null), 6000);
      onRefreshSettings();
    } catch (err) {
      setSaveError(`Failed to save settings: ${formatUserFacingError(err)}`);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="p-4 sm:p-5 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Settings className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>MOIN BATTLE Platform Configuration</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Controls Minimum Deposit, Minimum Withdrawal, Referral Rewards, Maintenance Mode, and Brand Identity (synced to appSettings/config &amp; appSettings/global)
          </p>
          {formData.updatedAt && (
            <p className="text-[10px] text-slate-500 font-mono mt-1">
              Last saved: {formatISTDateTime(formData.updatedAt)}{' '}
              {formData.updatedBy ? `by ${formData.updatedBy}` : ''}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={handleReloadFromServer}
          disabled={isLoadingServer || isSaving}
          className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${isLoadingServer ? 'animate-spin' : ''}`} />
          <span>{isLoadingServer ? 'Reloading...' : 'Reload from Firestore'}</span>
        </button>
      </div>

      {saveSuccessMsg && (
        <div className="p-4 bg-emerald-950/40 border border-emerald-500/40 rounded-2xl text-xs text-emerald-300 font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="break-words">{saveSuccessMsg}</span>
        </div>
      )}

      {saveError && (
        <div className="p-4 bg-red-950/40 border border-red-500/40 rounded-2xl text-xs text-red-300 font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          <span className="break-words">{saveError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Maintenance Mode Alert Box */}
        <div
          className={`p-5 rounded-2xl border transition-colors ${
            formData.maintenanceMode ? 'bg-red-950/20 border-red-500/40' : 'bg-[#0f131c] border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-xl shrink-0 ${
                  formData.maintenanceMode ? 'bg-red-500/20 text-red-400' : 'bg-slate-800 text-slate-400'
                }`}
              >
                <Power className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <span>Emergency Maintenance Mode</span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                      formData.maintenanceMode
                        ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                        : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    }`}
                  >
                    {formData.maintenanceMode ? 'ACTIVE' : 'OFF (LIVE)'}
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  When enabled, all tournament registrations and deposit/withdrawal submissions on the user app are halted.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setFormData({ ...formData, maintenanceMode: !formData.maintenanceMode })}
              aria-label="Toggle Maintenance Mode"
              className={`w-14 h-7 flex items-center rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                formData.maintenanceMode ? 'bg-red-500 justify-end' : 'bg-slate-700 justify-start'
              }`}
            >
              <div className="w-5 h-5 bg-white rounded-full shadow-md" />
            </button>
          </div>
        </div>

        {/* Financial Controls & Referral Rewards */}
        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
          <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
            <Gift className="w-4 h-4 text-emerald-400" />
            <span>Financial Limits &amp; Referral Rewards</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Minimum Deposit (₹) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={minDepositInput}
                onChange={(e) => {
                  const clean = sanitizeNumericString(e.target.value, false);
                  setMinDepositInput(clean);
                  setFormData((prev) => ({ ...prev, minDeposit: clean ? Number(clean) : 0 }));
                }}
                placeholder="e.g. 20, 50, 100"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-white focus:outline-none focus:border-emerald-500"
                required
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Synced with Manual UPI Gateway &amp; User App
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Minimum Withdrawal (₹) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={minWithdrawalInput}
                onChange={(e) => {
                  const clean = sanitizeNumericString(e.target.value, false);
                  setMinWithdrawalInput(clean);
                  setFormData((prev) => ({ ...prev, minWithdrawal: clean ? Number(clean) : 0 }));
                }}
                placeholder="e.g. 50, 100, 200"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-emerald-400 focus:outline-none focus:border-emerald-500"
                required
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Minimum winning balance to request payout
              </p>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Referral Reward Bonus (₹) *
              </label>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={referralBonusInput}
                onChange={(e) => {
                  const clean = sanitizeNumericString(e.target.value, true);
                  setReferralBonusInput(clean);
                  setFormData((prev) => ({ ...prev, referralBonus: clean ? Number(clean) : 0 }));
                }}
                placeholder="e.g. 10, 25, 50"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono font-bold text-purple-400 focus:outline-none focus:border-emerald-500"
                required
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Bonus credited per verified player referral (₹0 to disable)
              </p>
            </div>
          </div>
        </div>

        {/* Brand & Theme */}
        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
          <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
            Brand Identity &amp; Appearance
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Application Display Name *
              </label>
              <input
                type="text"
                value={formData.appName ?? ''}
                onChange={(e) => setFormData({ ...formData, appName: e.target.value })}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Primary Neon Accent
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={formData.primaryColor || '#00e676'}
                  onChange={(e) => setFormData({ ...formData, primaryColor: e.target.value })}
                  className="w-8 h-8 rounded-lg bg-transparent border-0 cursor-pointer shrink-0"
                />
                <input
                  type="text"
                  value={formData.primaryColor ?? ''}
                  onChange={(e) => setFormData({ ...formData, primaryColor: e.target.value })}
                  className="flex-1 min-w-0 px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Current App Version
              </label>
              <input
                type="text"
                value={formData.appVersion ?? ''}
                onChange={(e) => setFormData({ ...formData, appVersion: e.target.value })}
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        {/* Support Contact Links */}
        <div className="p-5 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-4">
          <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
            <Headphones className="w-4 h-4 text-cyan-400" />
            <span>Support Contact Details</span>
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Support Email
              </label>
              <input
                type="email"
                value={formData.supportEmail ?? ''}
                onChange={(e) => setFormData({ ...formData, supportEmail: e.target.value })}
                placeholder="moinbattlehelp@gmail.com"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Telegram Support URL
              </label>
              <input
                type="text"
                value={formData.supportTelegram ?? ''}
                onChange={(e) => setFormData({ ...formData, supportTelegram: e.target.value })}
                placeholder="https://t.me/moinbattle"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-300 uppercase tracking-wider mb-1">
                Instagram URL
              </label>
              <input
                type="text"
                value={formData.supportInstagram ?? ''}
                onChange={(e) => setFormData({ ...formData, supportInstagram: e.target.value })}
                placeholder="https://instagram.com/moinbattle"
                className="w-full px-3 py-2 bg-[#090c13] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={isSaving}
            className="px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs rounded-xl transition-all shadow-[0_0_20px_rgba(16,185,129,0.3)] flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? 'Saving & Verifying...' : 'Save App Settings'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
