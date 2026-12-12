import React, { useEffect, useRef, useState } from 'react';
import {
  Megaphone,
  Save,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  FlaskConical,
  Radio,
  Smartphone,
  LayoutTemplate,
  Maximize2,
  Gift,
  Layers,
  AppWindow,
  Sliders,
  Code2,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ShieldCheck
} from 'lucide-react';
import { AdMobBannerPosition, AdMobSettings } from '../../types';
import {
  DEFAULT_ADMOB_SETTINGS,
  GOOGLE_TEST_ADMOB_IDS,
  fetchAdMobSettings,
  saveAdMobSettings,
  subscribeToAdMobSettings,
  formatUserFacingError
} from '../../services/adminService';

const ADMOB_APP_ID_REGEX = /^ca-app-pub-\d{16}~\d{10}$/;
const ADMOB_UNIT_ID_REGEX = /^ca-app-pub-\d{16}\/\d{10}$/;

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  color?: 'emerald' | 'amber' | 'cyan' | 'purple';
  label?: string;
}

const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  checked,
  onChange,
  color = 'emerald',
  label
}) => {
  const activeBg =
    color === 'amber'
      ? 'bg-amber-500 border-amber-400'
      : color === 'cyan'
        ? 'bg-cyan-500 border-cyan-400'
        : color === 'purple'
          ? 'bg-purple-500 border-purple-400'
          : 'bg-emerald-500 border-emerald-400';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
        checked ? activeBg : 'bg-slate-800 border-slate-700'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-1'
        }`}
      />
    </button>
  );
};

export const AdMobManagement: React.FC = () => {
  const [form, setForm] = useState<AdMobSettings>({ ...DEFAULT_ADMOB_SETTINGS });
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [remoteUpdatedNotice, setRemoteUpdatedNotice] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showJsonPreview, setShowJsonPreview] = useState(false);

  const isDirtyRef = useRef(false);
  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  useEffect(() => {
    let isMounted = true;
    const unsubscribe = subscribeToAdMobSettings(
      (liveSettings) => {
        if (!isMounted) return;
        setIsLoading(false);
        if (!isDirtyRef.current) {
          setForm(liveSettings);
          setRemoteUpdatedNotice(false);
        } else {
          setRemoteUpdatedNotice(true);
        }
      },
      (err) => {
        if (!isMounted) return;
        setIsLoading(false);
        setStatusBanner({
          type: 'error',
          text: `Unable to load AdMob settings: ${formatUserFacingError(err)}`
        });
      }
    );
    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  const updateField = <K extends keyof AdMobSettings>(key: K, value: AdMobSettings[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setIsDirty(true);
    setStatusBanner(null);
  };

  const handleNumberInput = (
    key:
      | 'interstitialIntervalSeconds'
      | 'interstitialClickInterval'
      | 'rewardedBonusAmount'
      | 'dailyRewardedLimit'
      | 'nativeAdFrequency'
      | 'appOpenCooldownMinutes',
    rawValue: string,
    min: number,
    max: number
  ) => {
    const cleaned = rawValue.replace(/[^\d]/g, '');
    if (cleaned === '') {
      updateField(key, min);
      return;
    }
    const parsed = parseInt(cleaned, 10);
    if (!Number.isNaN(parsed)) {
      updateField(key, Math.min(max, Math.max(min, parsed)));
    }
  };

  const handleFillGoogleTestIds = () => {
    setForm((prev) => ({
      ...prev,
      testMode: true,
      admobAppId: GOOGLE_TEST_ADMOB_IDS.admobAppId,
      bannerAdUnitId: GOOGLE_TEST_ADMOB_IDS.bannerAdUnitId,
      interstitialAdUnitId: GOOGLE_TEST_ADMOB_IDS.interstitialAdUnitId,
      rewardedAdUnitId: GOOGLE_TEST_ADMOB_IDS.rewardedAdUnitId,
      nativeAdUnitId: GOOGLE_TEST_ADMOB_IDS.nativeAdUnitId,
      appOpenAdUnitId: GOOGLE_TEST_ADMOB_IDS.appOpenAdUnitId
    }));
    setIsDirty(true);
    setStatusBanner({
      type: 'success',
      text: 'Official Google AdMob Test IDs filled in. Click "Save AdMob Settings" to sync to Firestore.'
    });
  };

  const handleReloadFromFirestore = async () => {
    setIsLoading(true);
    setStatusBanner(null);
    try {
      const fresh = await fetchAdMobSettings();
      setForm(fresh);
      setIsDirty(false);
      setRemoteUpdatedNotice(false);
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: `Reload failed: ${formatUserFacingError(err)}`
      });
    } finally {
      setIsLoading(false);
    }
  };

  const handleCopy = (key: string, text: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setStatusBanner(null);

    // Basic validation when Live Mode is active with Ads ON
    if (form.adsEnabled && !form.testMode) {
      if (!form.admobAppId.trim()) {
        setStatusBanner({
          type: 'error',
          text: 'AdMob App ID is required when Ads are enabled in Live Mode.'
        });
        return;
      }
      if (form.bannerEnabled && !form.bannerAdUnitId.trim()) {
        setStatusBanner({
          type: 'error',
          text: 'Banner Ad Unit ID is required while Banner Ads are enabled in Live Mode.'
        });
        return;
      }
      if (form.interstitialEnabled && !form.interstitialAdUnitId.trim()) {
        setStatusBanner({
          type: 'error',
          text: 'Interstitial Ad Unit ID is required while Interstitial Ads are enabled in Live Mode.'
        });
        return;
      }
      if (form.rewardedEnabled && !form.rewardedAdUnitId.trim()) {
        setStatusBanner({
          type: 'error',
          text: 'Rewarded Ad Unit ID is required while Rewarded Ads are enabled in Live Mode.'
        });
        return;
      }
      if (form.nativeEnabled && !form.nativeAdUnitId.trim()) {
        setStatusBanner({
          type: 'error',
          text: 'Native Ad Unit ID is required while Native Ads are enabled in Live Mode.'
        });
        return;
      }
      if (form.appOpenEnabled && !form.appOpenAdUnitId.trim()) {
        setStatusBanner({
          type: 'error',
          text: 'App Open Ad Unit ID is required while App Open Ads are enabled in Live Mode.'
        });
        return;
      }
    }

    setIsSaving(true);
    try {
      const saved = await saveAdMobSettings(form);
      setForm(saved);
      setIsDirty(false);
      setRemoteUpdatedNotice(false);
      setStatusBanner({
        type: 'success',
        text: `AdMob configuration saved and synced live to Firestore (${saved.adsEnabled ? 'Ads ON' : 'Ads OFF'} · ${saved.testMode ? 'Test Mode' : 'Live Mode'}).`
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: `Failed to save AdMob settings: ${formatUserFacingError(err)}`
      });
    } finally {
      setIsSaving(false);
    }
  };

  const activeFormatsCount = [
    form.bannerEnabled,
    form.interstitialEnabled,
    form.rewardedEnabled,
    form.nativeEnabled,
    form.appOpenEnabled
  ].filter(Boolean).length;

  const activePlacementsCount = [
    form.showOnHome,
    form.showOnTournamentDetails,
    form.showInterstitialOnJoin,
    form.showOnWallet,
    form.showNativeInList,
    form.showRewardedForEarn
  ].filter(Boolean).length;

  const effectivePreview = {
    adsEnabled: form.adsEnabled,
    testMode: form.testMode,
    effectiveAppId: form.testMode ? GOOGLE_TEST_ADMOB_IDS.admobAppId : form.admobAppId,
    effectiveBannerId: form.testMode ? GOOGLE_TEST_ADMOB_IDS.bannerAdUnitId : form.bannerAdUnitId,
    effectiveInterstitialId: form.testMode
      ? GOOGLE_TEST_ADMOB_IDS.interstitialAdUnitId
      : form.interstitialAdUnitId,
    effectiveRewardedId: form.testMode
      ? GOOGLE_TEST_ADMOB_IDS.rewardedAdUnitId
      : form.rewardedAdUnitId,
    effectiveNativeId: form.testMode ? GOOGLE_TEST_ADMOB_IDS.nativeAdUnitId : form.nativeAdUnitId,
    effectiveAppOpenId: form.testMode
      ? GOOGLE_TEST_ADMOB_IDS.appOpenAdUnitId
      : form.appOpenAdUnitId,
    bannerEnabled: form.bannerEnabled,
    bannerPosition: form.bannerPosition,
    interstitialEnabled: form.interstitialEnabled,
    interstitialIntervalSeconds: form.interstitialIntervalSeconds,
    interstitialClickInterval: form.interstitialClickInterval,
    rewardedEnabled: form.rewardedEnabled,
    rewardedBonusAmount: form.rewardedBonusAmount,
    dailyRewardedLimit: form.dailyRewardedLimit,
    nativeEnabled: form.nativeEnabled,
    nativeAdFrequency: form.nativeAdFrequency,
    appOpenEnabled: form.appOpenEnabled,
    appOpenCooldownMinutes: form.appOpenCooldownMinutes,
    placements: {
      showOnHome: form.showOnHome,
      showOnTournamentDetails: form.showOnTournamentDetails,
      showInterstitialOnJoin: form.showInterstitialOnJoin,
      showOnWallet: form.showOnWallet,
      showNativeInList: form.showNativeInList,
      showRewardedForEarn: form.showRewardedForEarn
    }
  };

  const renderFormatHint = (val: string, isAppId = false) => {
    const trimmed = (val || '').trim();
    if (!trimmed) return null;
    const valid = isAppId ? ADMOB_APP_ID_REGEX.test(trimmed) : ADMOB_UNIT_ID_REGEX.test(trimmed);
    return valid ? (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
        <CheckCircle2 className="w-3 h-3" /> Valid format
      </span>
    ) : (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-400">
        <AlertTriangle className="w-3 h-3" /> Expected{' '}
        {isAppId ? 'ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY' : 'ca-app-pub-XXXXXXXXXXXXXXXX/YYYYYYYYYY'}
      </span>
    );
  };

  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-slate-400 gap-3">
        <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
        <p className="text-xs font-semibold">Loading Google AdMob configuration from Firestore...</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6 pb-12">
      {/* Feedback Banner */}
      {statusBanner && (
        <div
          className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-semibold ${
            statusBanner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-300'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-slate-400 hover:text-white text-xs cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {remoteUpdatedNotice && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-semibold">
          <span>AdMob settings were updated remotely in Firestore while you have unsaved edits.</span>
          <button
            type="button"
            onClick={handleReloadFromFirestore}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Reload Latest
          </button>
        </div>
      )}

      {/* Top Master Control Bar */}
      <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 sm:p-6 shadow-xl space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <Megaphone className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-white tracking-tight">
                  Google AdMob Monetization
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border ${
                    form.adsEnabled
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-slate-800 text-slate-400 border-slate-700'
                  }`}
                >
                  {form.adsEnabled ? 'Ads Live' : 'Ads Paused'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border ${
                    form.testMode
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                  }`}
                >
                  {form.testMode ? 'Test Mode' : 'Production Mode'}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Control AdMob App ID, Ad Unit IDs, frequency caps & screen placements in real time for the Moin Battle Android App.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleFillGoogleTestIds}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-bold transition-colors cursor-pointer"
            >
              <FlaskConical className="w-4 h-4" />
              Fill Google Test IDs
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-extrabold text-xs shadow-[0_0_20px_rgba(16,185,129,0.25)] transition-all cursor-pointer"
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              {isSaving ? 'Saving...' : isDirty ? 'Save AdMob Settings *' : 'Save AdMob Settings'}
            </button>
          </div>
        </div>

        {/* Master Switches & KPI Strip */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-800/80">
          {/* Master Ads Switch */}
          <div className="bg-[#090c13] border border-slate-800/90 rounded-xl p-3.5 flex items-center justify-between gap-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Master Ad Switch
              </div>
              <div className="text-sm font-bold text-white mt-0.5">
                {form.adsEnabled ? 'Enabled (ON)' : 'Disabled (OFF)'}
              </div>
            </div>
            <ToggleSwitch
              checked={form.adsEnabled}
              onChange={(val) => updateField('adsEnabled', val)}
              color="emerald"
              label="Enable Google AdMob Ads"
            />
          </div>

          {/* Test Mode Switch */}
          <div className="bg-[#090c13] border border-slate-800/90 rounded-xl p-3.5 flex items-center justify-between gap-3">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Delivery Environment
              </div>
              <div className="text-sm font-bold text-white mt-0.5 flex items-center gap-1.5">
                {form.testMode ? (
                  <>
                    <FlaskConical className="w-3.5 h-3.5 text-amber-400" />
                    <span className="text-amber-300">Test Ads</span>
                  </>
                ) : (
                  <>
                    <Radio className="w-3.5 h-3.5 text-cyan-400" />
                    <span className="text-cyan-300">Live Ads</span>
                  </>
                )}
              </div>
            </div>
            <ToggleSwitch
              checked={form.testMode}
              onChange={(val) => updateField('testMode', val)}
              color="amber"
              label="Toggle AdMob Test Mode"
            />
          </div>

          {/* Active Formats */}
          <div className="bg-[#090c13] border border-slate-800/90 rounded-xl p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Active Ad Formats
            </div>
            <div className="text-lg font-extrabold text-white mt-0.5 tabular-nums">
              {activeFormatsCount} <span className="text-xs font-semibold text-slate-500">/ 5 formats</span>
            </div>
          </div>

          {/* Active Placements */}
          <div className="bg-[#090c13] border border-slate-800/90 rounded-xl p-3.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Active Screen Placements
            </div>
            <div className="text-lg font-extrabold text-white mt-0.5 tabular-nums">
              {activePlacementsCount}{' '}
              <span className="text-xs font-semibold text-slate-500">/ 6 screens</span>
            </div>
          </div>
        </div>

        {form.testMode && (
          <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-200 text-xs">
            <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              <strong>Test Mode is ON:</strong> Firestore automatically publishes Google&apos;s official test unit IDs in{' '}
              <code className="font-mono text-amber-300">effective*Id</code> fields so your AdMob account stays safe from invalid click penalties during testing. Turn Test Mode OFF when launching production ads.
            </span>
          </div>
        )}
      </div>

      {/* App & Publisher Identity Card */}
      <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
            <Smartphone className="w-4 h-4 text-cyan-400" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-white">App &amp; Publisher Credentials</h3>
            <p className="text-[11px] text-slate-400">
              From your Google AdMob Console &rarr; Apps &rarr; App Settings
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-300">
                AdMob App ID <span className="text-slate-500 font-normal">(Android)</span>
              </label>
              {renderFormatHint(form.admobAppId, true)}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={form.admobAppId || ''}
                onChange={(e) => updateField('admobAppId', e.target.value)}
                placeholder="ca-app-pub-3940256099942544~3347511713"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#090c13] border border-slate-800 focus:border-cyan-500/60 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600"
              />
              <button
                type="button"
                onClick={() => handleCopy('appId', form.admobAppId)}
                title="Copy App ID"
                className="p-2.5 rounded-xl bg-[#090c13] border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                {copiedKey === 'appId' ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-300 block">
              Publisher ID <span className="text-slate-500 font-normal">(Optional, for app-ads.txt)</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={form.publisherId || ''}
                onChange={(e) => updateField('publisherId', e.target.value)}
                placeholder="pub-0000000000000000"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#090c13] border border-slate-800 focus:border-cyan-500/60 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600"
              />
              <button
                type="button"
                onClick={() => handleCopy('pubId', form.publisherId)}
                title="Copy Publisher ID"
                className="p-2.5 rounded-xl bg-[#090c13] border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white cursor-pointer shrink-0"
              >
                {copiedKey === 'pubId' ? (
                  <Check className="w-4 h-4 text-emerald-400" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Ad Unit Formats Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 1. Banner Ad */}
        <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                <LayoutTemplate className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">Banner Ad</h3>
                <p className="text-[11px] text-slate-400">Adaptive banner docked at bottom or top</p>
              </div>
            </div>
            <ToggleSwitch
              checked={form.bannerEnabled}
              onChange={(val) => updateField('bannerEnabled', val)}
              color="emerald"
              label="Enable Banner Ad"
            />
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-300">Banner Ad Unit ID</label>
                {renderFormatHint(form.bannerAdUnitId)}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={form.bannerAdUnitId || ''}
                  onChange={(e) => updateField('bannerAdUnitId', e.target.value)}
                  placeholder="ca-app-pub-3940256099942544/6300978111"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-emerald-500/60 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600"
                />
                <button
                  type="button"
                  onClick={() => handleCopy('banner', form.bannerAdUnitId)}
                  className="p-2 rounded-xl bg-[#090c13] border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white cursor-pointer"
                >
                  {copiedKey === 'banner' ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-300 block">Banner Position</label>
              <div className="grid grid-cols-2 gap-2">
                {(['bottom', 'top'] as AdMobBannerPosition[]).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => updateField('bannerPosition', pos)}
                    className={`px-3 py-2 rounded-xl text-xs font-bold border capitalize transition-colors cursor-pointer ${
                      form.bannerPosition === pos
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                        : 'bg-[#090c13] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {pos} of Screen
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 2. Interstitial Ad */}
        <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
                <Maximize2 className="w-4 h-4 text-cyan-400" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">Interstitial Ad</h3>
                <p className="text-[11px] text-slate-400">Full-screen ads between screen transitions</p>
              </div>
            </div>
            <ToggleSwitch
              checked={form.interstitialEnabled}
              onChange={(val) => updateField('interstitialEnabled', val)}
              color="cyan"
              label="Enable Interstitial Ad"
            />
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-300">Interstitial Ad Unit ID</label>
                {renderFormatHint(form.interstitialAdUnitId)}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={form.interstitialAdUnitId || ''}
                  onChange={(e) => updateField('interstitialAdUnitId', e.target.value)}
                  placeholder="ca-app-pub-3940256099942544/1033173712"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-cyan-500/60 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600"
                />
                <button
                  type="button"
                  onClick={() => handleCopy('interstitial', form.interstitialAdUnitId)}
                  className="p-2 rounded-xl bg-[#090c13] border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white cursor-pointer"
                >
                  {copiedKey === 'interstitial' ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300 block">Cooldown (Seconds)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={String(form.interstitialIntervalSeconds ?? 60)}
                  onChange={(e) =>
                    handleNumberInput('interstitialIntervalSeconds', e.target.value, 0, 3600)
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-cyan-500/60 focus:outline-none text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300 block">Show Every N Clicks</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={String(form.interstitialClickInterval ?? 3)}
                  onChange={(e) =>
                    handleNumberInput('interstitialClickInterval', e.target.value, 1, 50)
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-cyan-500/60 focus:outline-none text-xs font-mono text-white"
                />
              </div>
            </div>
          </div>
        </div>

        {/* 3. Rewarded Video Ad */}
        <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                <Gift className="w-4 h-4 text-amber-400" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">Rewarded Video Ad</h3>
                <p className="text-[11px] text-slate-400">Watch &amp; Earn bonus coin/cash rewards</p>
              </div>
            </div>
            <ToggleSwitch
              checked={form.rewardedEnabled}
              onChange={(val) => updateField('rewardedEnabled', val)}
              color="amber"
              label="Enable Rewarded Ad"
            />
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-300">Rewarded Ad Unit ID</label>
                {renderFormatHint(form.rewardedAdUnitId)}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={form.rewardedAdUnitId || ''}
                  onChange={(e) => updateField('rewardedAdUnitId', e.target.value)}
                  placeholder="ca-app-pub-3940256099942544/5224354917"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-amber-500/60 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600"
                />
                <button
                  type="button"
                  onClick={() => handleCopy('rewarded', form.rewardedAdUnitId)}
                  className="p-2 rounded-xl bg-[#090c13] border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white cursor-pointer"
                >
                  {copiedKey === 'rewarded' ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300 block">Reward Per Video (₹)</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={String(form.rewardedBonusAmount ?? 2)}
                  onChange={(e) => handleNumberInput('rewardedBonusAmount', e.target.value, 0, 500)}
                  className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-amber-500/60 focus:outline-none text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-300 block">Daily Watch Limit / User</label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={String(form.dailyRewardedLimit ?? 5)}
                  onChange={(e) => handleNumberInput('dailyRewardedLimit', e.target.value, 0, 100)}
                  className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-amber-500/60 focus:outline-none text-xs font-mono text-white"
                />
              </div>
            </div>
          </div>
        </div>

        {/* 4. Native Ad */}
        <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center">
                <Layers className="w-4 h-4 text-purple-400" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">Native Advanced Ad</h3>
                <p className="text-[11px] text-slate-400">Blended ad cards inside tournament lists</p>
              </div>
            </div>
            <ToggleSwitch
              checked={form.nativeEnabled}
              onChange={(val) => updateField('nativeEnabled', val)}
              color="purple"
              label="Enable Native Ad"
            />
          </div>

          <div className="space-y-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-300">Native Ad Unit ID</label>
                {renderFormatHint(form.nativeAdUnitId)}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={form.nativeAdUnitId || ''}
                  onChange={(e) => updateField('nativeAdUnitId', e.target.value)}
                  placeholder="ca-app-pub-3940256099942544/2247696110"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-purple-500/60 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600"
                />
                <button
                  type="button"
                  onClick={() => handleCopy('native', form.nativeAdUnitId)}
                  className="p-2 rounded-xl bg-[#090c13] border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white cursor-pointer"
                >
                  {copiedKey === 'native' ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-300 block">
                Insert Native Ad Every N Match Cards
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={String(form.nativeAdFrequency ?? 4)}
                onChange={(e) => handleNumberInput('nativeAdFrequency', e.target.value, 1, 50)}
                className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-purple-500/60 focus:outline-none text-xs font-mono text-white"
              />
            </div>
          </div>
        </div>

        {/* 5. App Open Ad */}
        <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 space-y-4 lg:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center">
                <AppWindow className="w-4 h-4 text-sky-400" />
              </div>
              <div>
                <h3 className="text-sm font-extrabold text-white">App Open Ad</h3>
                <p className="text-[11px] text-slate-400">
                  Displayed when players launch or return to the Moin Battle app
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={form.appOpenEnabled}
              onChange={(val) => updateField('appOpenEnabled', val)}
              color="cyan"
              label="Enable App Open Ad"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="lg:col-span-2 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-300">App Open Ad Unit ID</label>
                {renderFormatHint(form.appOpenAdUnitId)}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={form.appOpenAdUnitId || ''}
                  onChange={(e) => updateField('appOpenAdUnitId', e.target.value)}
                  placeholder="ca-app-pub-3940256099942544/9257395921"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-sky-500/60 focus:outline-none text-xs font-mono text-white placeholder:text-slate-600"
                />
                <button
                  type="button"
                  onClick={() => handleCopy('appOpen', form.appOpenAdUnitId)}
                  className="p-2 rounded-xl bg-[#090c13] border border-slate-800 hover:border-slate-700 text-slate-400 hover:text-white cursor-pointer"
                >
                  {copiedKey === 'appOpen' ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-300 block">
                Cooldown Between Opens (Minutes)
              </label>
              <input
                type="text"
                inputMode="numeric"
                value={String(form.appOpenCooldownMinutes ?? 30)}
                onChange={(e) =>
                  handleNumberInput('appOpenCooldownMinutes', e.target.value, 0, 1440)
                }
                className="w-full px-3 py-2 rounded-xl bg-[#090c13] border border-slate-800 focus:border-sky-500/60 focus:outline-none text-xs font-mono text-white"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Screen-Level Placement Controls */}
      <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
            <Sliders className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-white">Screen Placement Controls</h3>
            <p className="text-[11px] text-slate-400">
              Choose exactly which User App screens are allowed to display ads
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            {
              key: 'showOnHome' as const,
              title: 'Home Screen Banner',
              desc: 'Show adaptive banner on main tournament lobby'
            },
            {
              key: 'showOnTournamentDetails' as const,
              title: 'Match Details Screen',
              desc: 'Show banner inside match rules & slot details'
            },
            {
              key: 'showInterstitialOnJoin' as const,
              title: 'Interstitial After Match Join',
              desc: 'Display full-screen ad after slot registration'
            },
            {
              key: 'showOnWallet' as const,
              title: 'Wallet & Transactions',
              desc: 'Show banner on wallet & payout screens'
            },
            {
              key: 'showNativeInList' as const,
              title: 'Native Ads in Match Feed',
              desc: 'Inject native ad cards inside tournament lists'
            },
            {
              key: 'showRewardedForEarn' as const,
              title: 'Watch & Earn Rewarded Ads',
              desc: 'Allow players to watch videos for bonus rewards'
            }
          ].map((item) => (
            <div
              key={item.key}
              className="bg-[#090c13] border border-slate-800/90 rounded-xl p-3.5 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">{item.title}</div>
                <div className="text-[11px] text-slate-400 mt-0.5">{item.desc}</div>
              </div>
              <ToggleSwitch
                checked={Boolean(form[item.key])}
                onChange={(val) => updateField(item.key, val)}
                color="emerald"
                label={item.title}
              />
            </div>
          ))}
        </div>
      </div>

      {/* Firestore Sync Info & Live Payload Preview */}
      <div className="bg-[#0f131c] border border-slate-800/90 rounded-2xl p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="text-xs font-bold text-slate-300 flex items-center gap-2">
              <Code2 className="w-4 h-4 text-emerald-400" />
              <span>Firestore Live Sync Paths</span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
              <span className="px-2 py-0.5 rounded bg-[#090c13] border border-slate-800 text-emerald-300">
                appSettings/admob
              </span>
              <span className="px-2 py-0.5 rounded bg-[#090c13] border border-slate-800 text-cyan-300">
                admobConfig/config
              </span>
              {form.updatedAt && (
                <span className="text-slate-500 font-sans">
                  Last saved {new Date(form.updatedAt).toLocaleString()}
                  {form.updatedBy ? ` by ${form.updatedBy}` : ''}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowJsonPreview((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#090c13] border border-slate-800 hover:border-slate-700 text-xs font-semibold text-slate-300 cursor-pointer self-start sm:self-auto"
          >
            {showJsonPreview ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" /> Hide Android JSON
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" /> View Android JSON
              </>
            )}
          </button>
        </div>

        {showJsonPreview && (
          <pre className="p-4 rounded-xl bg-[#07090e] border border-slate-800 text-[11px] font-mono text-emerald-300 overflow-x-auto leading-relaxed">
            {JSON.stringify(effectivePreview, null, 2)}
          </pre>
        )}
      </div>
    </form>
  );
};
