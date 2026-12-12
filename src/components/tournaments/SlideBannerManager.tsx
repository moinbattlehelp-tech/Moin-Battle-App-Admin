import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Images,
  Plus,
  Edit,
  Trash2,
  Eye,
  EyeOff,
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  ArrowDown,
  Link2,
  Trophy,
  ExternalLink,
  Upload,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  Sparkles,
  Layers,
  RefreshCw
} from 'lucide-react';
import { SlideBanner, SlideBannerTargetType, Tournament } from '../../types';
import {
  saveSlideBanner,
  toggleSlideBannerStatus,
  reorderSlideBanner,
  deleteSlideBanner,
  uploadBannerImageToStorage,
  formatUserFacingError
} from '../../services/adminService';
import { formatDisplayName } from '../../utils/tournamentUtils';

interface SlideBannerManagerProps {
  banners: SlideBanner[];
  tournaments: Tournament[];
  onRefreshBanners: () => void;
}

const BADGE_PRESETS = ['FEATURED', 'SUNDAY SPECIAL', 'FREE MATCH', 'MEGA PRIZE', 'LIVE NOW'];

function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

async function compressBannerFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file selected.'));
      img.onload = () => {
        const maxWidth = 1024;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const targetWidth = Math.max(1, Math.round(img.width * scale));
        const targetHeight = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);
        let dataUrl = canvas.toDataURL('image/webp', 0.78);
        if (dataUrl.length > 220000) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.68);
        }
        if (dataUrl.length > 260000) {
          const smallCanvas = document.createElement('canvas');
          const smallScale = 768 / Math.max(1, img.width);
          smallCanvas.width = Math.max(1, Math.round(img.width * Math.min(1, smallScale)));
          smallCanvas.height = Math.max(1, Math.round(img.height * Math.min(1, smallScale)));
          const smallCtx = smallCanvas.getContext('2d');
          if (smallCtx) {
            smallCtx.drawImage(img, 0, 0, smallCanvas.width, smallCanvas.height);
            dataUrl = smallCanvas.toDataURL('image/jpeg', 0.65);
          }
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const SlideBannerManager: React.FC<SlideBannerManagerProps> = ({
  banners,
  tournaments,
  onRefreshBanners
}) => {
  const [previewIndex, setPreviewIndex] = useState(0);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingBanner, setEditingBanner] = useState<SlideBanner | null>(null);
  const [bannerToDelete, setBannerToDelete] = useState<SlideBanner | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isUploadingImg, setIsUploadingImg] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [formState, setFormState] = useState<{
    title: string;
    subtitle: string;
    buttonText: string;
    linkUrl: string;
    badgeText: string;
    imageUrl: string;
    targetType: SlideBannerTargetType;
    targetValue: string;
    targetLabel: string;
    displayOrder: string;
    isActive: boolean;
  }>({
    title: '',
    subtitle: '',
    buttonText: '',
    linkUrl: '',
    badgeText: '',
    imageUrl: '',
    targetType: 'external_url',
    targetValue: '',
    targetLabel: '',
    displayOrder: '',
    isActive: true
  });

  const sortedBanners = useMemo(
    () => [...banners].sort((a, b) => (a.displayOrder || 1) - (b.displayOrder || 1)),
    [banners]
  );

  const activeBanners = useMemo(
    () => sortedBanners.filter((b) => b.isActive && b.imageUrl),
    [sortedBanners]
  );

  const linkableTournaments = useMemo(
    () =>
      tournaments.filter((t) => {
        const st = (t.tournamentStatus || '').toLowerCase();
        return st !== 'cancelled' && st !== 'completed';
      }),
    [tournaments]
  );

  useEffect(() => {
    if (previewIndex >= activeBanners.length && activeBanners.length > 0) {
      setPreviewIndex(0);
    }
  }, [activeBanners.length, previewIndex]);

  useEffect(() => {
    if (activeBanners.length <= 1) return;
    const timer = setInterval(() => {
      setPreviewIndex((prev) => (prev + 1) % activeBanners.length);
    }, 4500);
    return () => clearInterval(timer);
  }, [activeBanners.length]);

  const showFeedback = (type: 'success' | 'error', text: string) => {
    setFeedbackBanner({ type, text });
    setTimeout(() => setFeedbackBanner(null), 4500);
  };

  const openCreateModal = () => {
    setEditingBanner(null);
    setFormError(null);
    setFormState({
      title: '',
      subtitle: '',
      buttonText: '',
      linkUrl: '',
      badgeText: '',
      imageUrl: '',
      targetType: 'external_url',
      targetValue: '',
      targetLabel: '',
      displayOrder: '',
      isActive: true
    });
    setIsModalOpen(true);
  };

  const openEditModal = (banner: SlideBanner) => {
    const resolvedLink =
      banner.linkUrl ||
      (banner.targetType === 'external_url' ? banner.targetValue || '' : '');
    setEditingBanner(banner);
    setFormError(null);
    setFormState({
      title: banner.title || '',
      subtitle: banner.subtitle || '',
      buttonText: banner.buttonText || '',
      linkUrl: resolvedLink,
      badgeText: banner.badgeText || '',
      imageUrl: banner.imageUrl,
      targetType:
        banner.targetType === 'tournament' || banner.targetType === 'mode' || banner.targetType === 'none'
          ? banner.targetType
          : 'external_url',
      targetValue: banner.targetValue || resolvedLink,
      targetLabel: banner.targetLabel || '',
      displayOrder: banner.displayOrder ? String(banner.displayOrder) : '',
      isActive: banner.isActive !== false
    });
    setIsModalOpen(true);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError(null);
    const allowedTypes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
    if (!allowedTypes.has(file.type.toLowerCase())) {
      setFormError('Please select a PNG, JPG, WebP, or GIF banner image (SVG uploads are disabled for security).');
      e.target.value = '';
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFormError('Banner image must be smaller than 5 MB.');
      e.target.value = '';
      return;
    }
    setIsUploadingImg(true);
    try {
      let uploadedUrl = '';
      try {
        uploadedUrl = await Promise.race([
          uploadBannerImageToStorage(file),
          new Promise<string>((_, reject) =>
            setTimeout(() => reject(new Error('Storage upload timeout')), 3500)
          )
        ]);
      } catch (storageErr) {
        console.warn('Firebase Storage direct upload fell back to optimized image URL:', storageErr);
        uploadedUrl = await compressBannerFileToDataUrl(file);
      }
      setFormState((prev) => ({ ...prev, imageUrl: uploadedUrl }));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsUploadingImg(false);
      e.target.value = '';
    }
  };

  const handleRemoveImage = () => {
    setFormState((prev) => ({ ...prev, imageUrl: '' }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setFormError(null);

    if (!formState.imageUrl.trim()) {
      setFormError('Please upload a 16:9 banner image or paste an image URL.');
      return;
    }

    const trimmedLinkUrl = formState.linkUrl.trim();
    if (trimmedLinkUrl && !isValidHttpUrl(trimmedLinkUrl)) {
      setFormError('Please enter a valid URL starting with https:// or http:// (e.g. https://example.com).');
      return;
    }

    let finalTargetType: SlideBannerTargetType = formState.targetType;
    let finalTargetValue = formState.targetValue.trim();
    let computedLabel = formState.targetLabel.trim();

    if (finalTargetType === 'tournament' && finalTargetValue) {
      const found = tournaments.find((t) => t.id === finalTargetValue);
      if (found) computedLabel = formatDisplayName(found.tournamentName);
    } else if (finalTargetType === 'mode' && finalTargetValue) {
      computedLabel = `${finalTargetValue} Matches`;
    } else if (trimmedLinkUrl) {
      finalTargetType = 'external_url';
      finalTargetValue = trimmedLinkUrl;
      computedLabel = trimmedLinkUrl;
    } else {
      finalTargetType = 'none';
      finalTargetValue = '';
      computedLabel = '';
    }

    const parsedOrder = formState.displayOrder.trim()
      ? Math.max(1, Number(formState.displayOrder))
      : null;

    setIsSaving(true);
    try {
      const saved = await saveSlideBanner({
        id: editingBanner?.id,
        title: formState.title.trim(),
        subtitle: formState.subtitle.trim(),
        buttonText: formState.buttonText.trim(),
        linkUrl: trimmedLinkUrl,
        badgeText: formState.badgeText.trim(),
        imageUrl: formState.imageUrl.trim(),
        targetType: finalTargetType,
        targetValue: finalTargetValue,
        targetLabel: computedLabel,
        displayOrder: parsedOrder,
        isActive: formState.isActive
      });
      setIsModalOpen(false);
      onRefreshBanners();
      const label = formState.title.trim() || (parsedOrder ? `Order #${parsedOrder}` : `Banner #${saved.slice(0, 6)}`);
      showFeedback(
        'success',
        editingBanner
          ? `Banner (${label}) updated in Firebase & synced to User App!`
          : `New banner (${label}) saved to Firebase & published to User App!`
      );
    } catch (err) {
      setFormError(formatUserFacingError(err));
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (banner: SlideBanner) => {
    setBusyId(banner.id);
    try {
      await toggleSlideBannerStatus(banner.id, !banner.isActive);
      onRefreshBanners();
      showFeedback(
        'success',
        `Banner ${banner.title ? `"${banner.title}"` : `#${banner.displayOrder}`} is now ${!banner.isActive ? 'ACTIVE' : 'INACTIVE'} in User App.`
      );
    } catch (err) {
      showFeedback('error', formatUserFacingError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleMoveOrder = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sortedBanners.length) return;
    const current = sortedBanners[index];
    const swap = sortedBanners[targetIndex];
    setBusyId(current.id);
    try {
      await Promise.all([
        reorderSlideBanner(current.id, targetIndex + 1),
        reorderSlideBanner(swap.id, index + 1)
      ]);
      onRefreshBanners();
    } catch (err) {
      showFeedback('error', formatUserFacingError(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!bannerToDelete || isDeleting) return;
    setIsDeleting(true);
    try {
      await deleteSlideBanner(bannerToDelete.id);
      showFeedback(
        'success',
        `Banner ${bannerToDelete.title ? `"${bannerToDelete.title}"` : `#${bannerToDelete.displayOrder}`} permanently deleted.`
      );
      setBannerToDelete(null);
      onRefreshBanners();
    } catch (err) {
      showFeedback('error', formatUserFacingError(err));
    } finally {
      setIsDeleting(false);
    }
  };

  const currentSlide = activeBanners[previewIndex] || null;
  const currentSlideUrl =
    currentSlide?.linkUrl ||
    (currentSlide?.targetType === 'external_url' ? currentSlide?.targetValue : '') ||
    '';

  const currentSlideHasOverlay = Boolean(
    currentSlide &&
      (currentSlide.title ||
        currentSlide.subtitle ||
        currentSlide.badgeText ||
        currentSlide.buttonText ||
        currentSlide.targetLabel)
  );

  const formHasOverlay = Boolean(
    formState.title.trim() ||
      formState.subtitle.trim() ||
      formState.badgeText.trim() ||
      formState.buttonText.trim()
  );

  return (
    <div className="space-y-5">
      {feedbackBanner && (
        <div
          className={`p-4 rounded-xl border flex items-center justify-between text-xs font-bold shadow-lg ${
            feedbackBanner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-red-950/40 border-red-500/40 text-red-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackBanner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            className="p-1 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Header & Add Banner Action */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-400">
            <Images className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
              <span>Banner Management</span>
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-mono">
                {activeBanners.length} Active
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-mono">
                {sortedBanners.length} Total
              </span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Supports full image-only banners or custom text overlays synced live via Firebase <code className="text-sky-300">banners</code>.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="px-4 py-2.5 bg-sky-500 hover:bg-sky-400 text-black font-bold text-xs rounded-xl shadow-[0_0_15px_rgba(14,165,233,0.3)] transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>Add Banner</span>
        </button>
      </div>

      {/* Live Home Carousel Preview */}
      <div className="p-4 rounded-2xl bg-[#0f131c] border border-slate-800 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-300 uppercase tracking-wider">
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>User App Home Carousel Live Preview (16:9)</span>
          </div>
          {activeBanners.length > 0 && (
            <span className="text-[11px] font-mono text-slate-400">
              Slide {previewIndex + 1} of {activeBanners.length}
            </span>
          )}
        </div>

        {currentSlide ? (
          <div className="relative rounded-2xl overflow-hidden border border-slate-800 bg-[#090c13] aspect-[16/9] max-h-[300px] w-full group">
            {currentSlideUrl && /^https?:\/\//i.test(currentSlideUrl.trim()) ? (
              <a
                href={currentSlideUrl.trim()}
                target="_blank"
                rel="noopener noreferrer"
                className="block w-full h-full relative"
                title={`Open ${currentSlideUrl}`}
              >
                <img
                  src={currentSlide.imageUrl}
                  alt={currentSlide.title || `Banner #${currentSlide.displayOrder}`}
                  className="w-full h-full object-cover"
                />
                {currentSlideHasOverlay && (
                  <>
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                    <div className="absolute bottom-4 left-4 right-16 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        {currentSlide.badgeText && (
                          <span className="px-2 py-0.5 rounded bg-amber-500 text-black text-[10px] font-black uppercase tracking-wider">
                            {currentSlide.badgeText}
                          </span>
                        )}
                      </div>
                      {currentSlide.title && (
                        <h3 className="text-base sm:text-xl font-black text-white uppercase tracking-wide line-clamp-1">
                          {currentSlide.title}
                        </h3>
                      )}
                      {currentSlide.subtitle && (
                        <p className="text-xs text-slate-200 line-clamp-2">{currentSlide.subtitle}</p>
                      )}
                      {currentSlide.buttonText && (
                        <div className="pt-1">
                          <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-extrabold text-xs uppercase tracking-wider shadow-lg">
                            <span>{currentSlide.buttonText}</span>
                            <ExternalLink className="w-3 h-3" />
                          </span>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </a>
            ) : (
              <div className="w-full h-full relative">
                <img
                  src={currentSlide.imageUrl}
                  alt={currentSlide.title || `Banner #${currentSlide.displayOrder}`}
                  className="w-full h-full object-cover"
                />
                {currentSlideHasOverlay && (
                  <>
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />
                    <div className="absolute bottom-4 left-4 right-16 space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        {currentSlide.badgeText && (
                          <span className="px-2 py-0.5 rounded bg-amber-500 text-black text-[10px] font-black uppercase tracking-wider">
                            {currentSlide.badgeText}
                          </span>
                        )}
                        {currentSlide.targetLabel && (
                          <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-200 border border-purple-500/40 text-[10px] font-semibold">
                            {currentSlide.targetLabel}
                          </span>
                        )}
                      </div>
                      {currentSlide.title && (
                        <h3 className="text-base sm:text-xl font-black text-white uppercase tracking-wide line-clamp-1">
                          {currentSlide.title}
                        </h3>
                      )}
                      {currentSlide.subtitle && (
                        <p className="text-xs text-slate-200 line-clamp-2">{currentSlide.subtitle}</p>
                      )}
                      {currentSlide.buttonText && (
                        <div className="pt-1">
                          <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 text-black font-extrabold text-xs uppercase tracking-wider shadow-lg">
                            <span>{currentSlide.buttonText}</span>
                          </span>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {activeBanners.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setPreviewIndex(
                      (prev) => (prev - 1 + activeBanners.length) % activeBanners.length
                    );
                  }}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/70 hover:bg-black/90 text-white border border-white/15 cursor-pointer z-10"
                  aria-label="Previous slide"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setPreviewIndex((prev) => (prev + 1) % activeBanners.length);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/70 hover:bg-black/90 text-white border border-white/15 cursor-pointer z-10"
                  aria-label="Next slide"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>

                <div className="absolute bottom-3 right-4 flex items-center gap-1.5 z-10">
                  {activeBanners.map((b, i) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setPreviewIndex(i);
                      }}
                      className={`h-1.5 rounded-full transition-all cursor-pointer ${
                        i === previewIndex ? 'w-5 bg-amber-400' : 'w-1.5 bg-white/40 hover:bg-white/70'
                      }`}
                      aria-label={`Go to slide ${i + 1}`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="py-12 text-center rounded-xl bg-[#090c13] border border-dashed border-slate-800 text-xs text-slate-500">
            No active banners yet. Click <strong className="text-sky-400">Add Banner</strong> to publish your first carousel banner.
          </div>
        )}
      </div>

      {/* Banners List */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {sortedBanners.length === 0 ? (
          <div className="col-span-full py-12 text-center text-xs text-slate-500 bg-[#0f131c] rounded-2xl border border-slate-800">
            No banners configured yet. Click <strong className="text-sky-400">Add Banner</strong> to create one.
          </div>
        ) : (
          sortedBanners.map((banner, idx) => {
            const isBusy = busyId === banner.id;
            const resolvedUrl =
              banner.linkUrl ||
              (banner.targetType === 'external_url' ? banner.targetValue || '' : '');
            const isImageOnly = !banner.title && !banner.subtitle && !banner.buttonText && !banner.badgeText;

            return (
              <div
                key={banner.id}
                className={`rounded-2xl bg-[#0f131c] border overflow-hidden flex flex-col justify-between shadow-lg ${
                  banner.isActive ? 'border-slate-800' : 'border-slate-800/60 opacity-75'
                }`}
              >
                <div>
                  <div className="relative aspect-[16/9] bg-[#090c13] overflow-hidden border-b border-slate-800">
                    {banner.imageUrl ? (
                      <img
                        src={banner.imageUrl}
                        alt={banner.title || `Banner #${banner.displayOrder || idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-slate-600">
                        <Images className="w-8 h-8" />
                      </div>
                    )}
                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-black/80 border border-white/15 text-[10px] font-mono font-bold text-white">
                        Order #{banner.displayOrder || idx + 1}
                      </span>
                      {banner.badgeText && (
                        <span className="px-2 py-0.5 rounded bg-amber-500 text-black text-[10px] font-black uppercase">
                          {banner.badgeText}
                        </span>
                      )}
                      {isImageOnly && (
                        <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/40 text-[10px] font-bold">
                          Image Only
                        </span>
                      )}
                    </div>
                    <div className="absolute top-2.5 right-2.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase border ${
                          banner.isActive
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                            : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        }`}
                      >
                        {banner.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </div>
                  </div>

                  <div className="p-4 space-y-2">
                    {banner.title ? (
                      <h3 className="text-sm font-bold text-white line-clamp-1">{banner.title}</h3>
                    ) : (
                      <div className="text-xs font-semibold text-slate-400 italic">
                        Image-only banner (no text overlay)
                      </div>
                    )}
                    {banner.subtitle && (
                      <p className="text-xs text-slate-400 line-clamp-2">{banner.subtitle}</p>
                    )}

                    {banner.buttonText && (
                      <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold uppercase text-[10px]">
                          Btn: {banner.buttonText}
                        </span>
                      </div>
                    )}

                    <div className="pt-0.5 flex items-center gap-1.5 text-[11px] text-sky-300 font-medium">
                      {resolvedUrl && /^https?:\/\//i.test(resolvedUrl.trim()) ? (
                        <a
                          href={resolvedUrl.trim()}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-sky-300 hover:text-sky-200 underline-offset-2 hover:underline truncate"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{resolvedUrl}</span>
                        </a>
                      ) : banner.targetType === 'tournament' ? (
                        <>
                          <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="truncate">
                            Match: {banner.targetLabel || banner.targetValue}
                          </span>
                        </>
                      ) : banner.targetType === 'mode' ? (
                        <>
                          <Layers className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                          <span className="truncate">
                            Section: {banner.targetLabel || banner.targetValue}
                          </span>
                        </>
                      ) : (
                        <>
                          <Link2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="text-slate-500">No link URL set</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="p-3 border-t border-slate-800/80 bg-[#090c13]/60 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0 || isBusy}
                      onClick={() => handleMoveOrder(idx, -1)}
                      className="p-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
                      title="Move Up"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === sortedBanners.length - 1 || isBusy}
                      onClick={() => handleMoveOrder(idx, 1)}
                      className="p-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 text-slate-300 disabled:opacity-35 cursor-pointer"
                      title="Move Down"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleToggleActive(banner)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border cursor-pointer ${
                        banner.isActive
                          ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                          : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                      }`}
                      title={banner.isActive ? 'Disable Banner' : 'Enable Banner'}
                    >
                      {banner.isActive ? (
                        <Eye className="w-3 h-3" />
                      ) : (
                        <EyeOff className="w-3 h-3" />
                      )}
                      <span>{banner.isActive ? 'Active' : 'Inactive'}</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditModal(banner)}
                      className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Edit className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setBannerToDelete(banner)}
                      className="p-1.5 text-red-400 hover:text-white hover:bg-red-500/20 border border-red-500/30 rounded-lg cursor-pointer"
                      title="Delete Banner"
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

      {/* Add / Edit Banner Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-slate-800 rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-sky-500/15 text-sky-400 border border-sky-500/30">
                  <Images className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {editingBanner ? 'Edit Banner' : 'Add New Banner'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Upload image-only banner or add optional text/button overlays
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="p-3 bg-red-950/40 border border-red-500/40 rounded-xl text-xs text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4 text-xs">
              {/* 1. Banner Image (16:9 Upload + URL + Live Preview before publishing) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider">
                    Banner Image * <span className="text-sky-400 normal-case font-semibold">(Recommended ratio: 16:9)</span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isUploadingImg}
                      className="px-2.5 py-1 bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/30 rounded-lg text-[11px] font-bold cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                    >
                      {isUploadingImg ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : formState.imageUrl ? (
                        <RefreshCw className="w-3 h-3" />
                      ) : (
                        <Upload className="w-3 h-3" />
                      )}
                      <span>
                        {isUploadingImg
                          ? 'Uploading...'
                          : formState.imageUrl
                          ? 'Replace Image'
                          : 'Upload Image'}
                      </span>
                    </button>
                    {formState.imageUrl && (
                      <button
                        type="button"
                        onClick={handleRemoveImage}
                        className="px-2.5 py-1 bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/30 rounded-lg text-[11px] font-bold cursor-pointer flex items-center gap-1"
                        title="Remove Banner Image"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remove</span>
                      </button>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </div>
                </div>

                {formState.imageUrl ? (
                  <div className="relative rounded-xl overflow-hidden border border-slate-700 bg-[#090c13] aspect-[16/9] w-full">
                    <img
                      src={formState.imageUrl}
                      alt="16:9 Banner Preview"
                      className="w-full h-full object-cover"
                    />
                    {formHasOverlay && (
                      <>
                        <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-transparent" />
                        <div className="absolute bottom-3 left-3 right-3 space-y-1">
                          {formState.badgeText.trim() && (
                            <span className="inline-block px-2 py-0.5 rounded bg-amber-500 text-black text-[10px] font-black uppercase">
                              {formState.badgeText.trim()}
                            </span>
                          )}
                          {formState.title.trim() && (
                            <div className="text-sm font-black text-white uppercase truncate">
                              {formState.title.trim()}
                            </div>
                          )}
                          {formState.subtitle.trim() && (
                            <div className="text-[11px] text-slate-200 line-clamp-1">
                              {formState.subtitle.trim()}
                            </div>
                          )}
                          {formState.buttonText.trim() && (
                            <div className="pt-0.5">
                              <span className="inline-block px-2.5 py-1 rounded bg-emerald-500 text-black font-extrabold text-[10px] uppercase">
                                {formState.buttonText.trim()}
                              </span>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                    <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 text-[10px] font-mono text-slate-200 border border-white/10">
                      {formHasOverlay ? 'Live Preview (With Overlay)' : 'Live Preview (Image Only)'}
                    </span>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full aspect-[16/9] max-h-[180px] rounded-xl border-2 border-dashed border-slate-700 hover:border-sky-500/60 bg-[#090c13] flex flex-col items-center justify-center gap-2 text-slate-400 hover:text-sky-300 transition-colors cursor-pointer"
                  >
                    <Upload className="w-7 h-7 text-sky-400" />
                    <span className="font-bold text-xs">Click to Upload Banner Image</span>
                    <span className="text-[11px] text-slate-500">
                      Uploads to Firebase Storage (moinbattle.firebasestorage.app)
                    </span>
                  </button>
                )}

                <input
                  type="text"
                  value={formState.imageUrl}
                  onChange={(e) => setFormState({ ...formState, imageUrl: e.target.value })}
                  placeholder="Or paste image URL (https://...) — Recommended 16:9"
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white font-mono focus:outline-none focus:border-sky-500"
                />
              </div>

              {/* 2. Banner Title (Optional) */}
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Banner Title <span className="text-slate-500 normal-case font-normal">(Optional — leave blank for image-only banner)</span>
                </label>
                <input
                  type="text"
                  value={formState.title}
                  onChange={(e) => setFormState({ ...formState, title: e.target.value })}
                  placeholder="Optional title overlay..."
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500 font-semibold"
                />
              </div>

              {/* 3. Short Description / Banner Subtitle (Optional) */}
              <div>
                <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                  Short Description <span className="text-slate-500 normal-case font-normal">(Optional)</span>
                </label>
                <input
                  type="text"
                  value={formState.subtitle}
                  onChange={(e) => setFormState({ ...formState, subtitle: e.target.value })}
                  placeholder="Optional short description..."
                  className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500"
                />
              </div>

              {/* 4. Button Text (Optional) & Badge Tag (Optional) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Button Text <span className="text-slate-500 normal-case font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={formState.buttonText}
                    onChange={(e) => setFormState({ ...formState, buttonText: e.target.value })}
                    placeholder="Optional CTA button (e.g. JOIN NOW)"
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-emerald-300 font-bold focus:outline-none focus:border-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Badge Tag <span className="text-slate-500 normal-case font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={formState.badgeText}
                    onChange={(e) => setFormState({ ...formState, badgeText: e.target.value })}
                    placeholder="Optional badge..."
                    className="w-full px-3 py-2 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-amber-300 font-bold focus:outline-none focus:border-sky-500"
                  />
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {BADGE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setFormState({ ...formState, badgeText: preset })}
                        className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300 cursor-pointer"
                      >
                        {preset}
                      </button>
                    ))}
                    {formState.badgeText && (
                      <button
                        type="button"
                        onClick={() => setFormState({ ...formState, badgeText: '' })}
                        className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-[10px] text-rose-300 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* 5. Button Link / Banner Link (Optional) */}
              <div className="p-3.5 rounded-xl bg-[#090c13] border border-slate-800 space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Button Link / Banner Link (URL — Optional)
                  </label>
                  <input
                    type="url"
                    value={formState.linkUrl}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        linkUrl: e.target.value,
                        targetType: e.target.value.trim() ? 'external_url' : 'none',
                        targetValue: e.target.value
                      })
                    }
                    placeholder="https://example.com"
                    className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-xl text-xs text-white font-mono focus:outline-none focus:border-sky-500"
                  />
                  <p className="text-[11px] text-slate-400 mt-1">
                    Optional external or internal destination when the player taps this banner.
                  </p>
                </div>

                {/* Optional Internal Action Override */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-800/70">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                      Click Mode
                    </label>
                    <select
                      value={formState.targetType}
                      onChange={(e) =>
                        setFormState({
                          ...formState,
                          targetType: e.target.value as SlideBannerTargetType,
                          targetValue:
                            e.target.value === 'external_url' ? formState.linkUrl : ''
                        })
                      }
                      className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-xl text-xs text-slate-200 focus:outline-none focus:border-sky-500"
                    >
                      <option value="external_url">Open URL Link</option>
                      <option value="tournament">Open Specific Tournament</option>
                      <option value="mode">Open Game Mode Tab</option>
                      <option value="none">Display Only (No Link)</option>
                    </select>
                  </div>

                  {formState.targetType === 'tournament' && (
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                        Select Tournament
                      </label>
                      <select
                        value={formState.targetValue}
                        onChange={(e) =>
                          setFormState({ ...formState, targetValue: e.target.value })
                        }
                        className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500"
                      >
                        <option value="">-- Choose a match --</option>
                        {linkableTournaments.map((t) => (
                          <option key={t.id} value={t.id}>
                            {formatDisplayName(t.tournamentName)} ({t.matchDate})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {formState.targetType === 'mode' && (
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                        Select Game Mode
                      </label>
                      <select
                        value={formState.targetValue}
                        onChange={(e) =>
                          setFormState({ ...formState, targetValue: e.target.value })
                        }
                        className="w-full px-3 py-2 bg-[#0f131c] border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-sky-500"
                      >
                        <option value="">-- Choose mode --</option>
                        <option value="BR">BR (Battle Royale)</option>
                        <option value="CS">CS (Clash Squad)</option>
                        <option value="Lone Wolf">Lone Wolf</option>
                        <option value="Free Match">Free Match</option>
                        <option value="Sunday Special">Sunday Special</option>
                      </select>
                    </div>
                  )}
                </div>
              </div>

              {/* 6. Status (Active / Inactive) & 7. Display Order (Optional) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Status *
                  </label>
                  <div className="grid grid-cols-2 gap-2 p-1 bg-[#090c13] border border-slate-800 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setFormState({ ...formState, isActive: true })}
                      className={`py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        formState.isActive
                          ? 'bg-emerald-500 text-black shadow'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Active
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormState({ ...formState, isActive: false })}
                      className={`py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        !formState.isActive
                          ? 'bg-rose-500/80 text-white shadow'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      Inactive
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-300 uppercase tracking-wider mb-1">
                    Display Order <span className="text-slate-500 normal-case font-normal">(Optional — auto-assigns next)</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={formState.displayOrder}
                    onChange={(e) =>
                      setFormState({
                        ...formState,
                        displayOrder: e.target.value
                      })
                    }
                    placeholder={`Auto (#${sortedBanners.length + 1})`}
                    className="w-full px-3 py-2.5 bg-[#090c13] border border-slate-800 rounded-xl text-xs text-white font-mono focus:outline-none focus:border-sky-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl font-bold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving || isUploadingImg}
                  className="px-5 py-2 bg-sky-500 hover:bg-sky-400 text-black rounded-xl font-bold cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingBanner ? 'Update Banner' : 'Publish Banner'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {bannerToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm">
          <div className="bg-[#0f131c] border border-red-500/40 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-red-500/15 border border-red-500/30 rounded-xl text-red-400">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Delete Banner?</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Are you sure? This banner will be permanently deleted from Firebase and removed from the User App Home carousel.
                </p>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#090c13] border border-slate-800 flex items-center gap-3">
              {bannerToDelete.imageUrl && (
                <img
                  src={bannerToDelete.imageUrl}
                  alt={bannerToDelete.title || 'Banner'}
                  className="w-16 h-9 object-cover rounded border border-slate-700 shrink-0"
                />
              )}
              <div className="text-xs font-bold text-white truncate">
                {bannerToDelete.title || `Image-Only Banner (Order #${bannerToDelete.displayOrder})`}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setBannerToDelete(null)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-xl cursor-pointer disabled:opacity-50"
              >
                {isDeleting ? 'Deleting...' : 'Yes, Delete Banner'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
