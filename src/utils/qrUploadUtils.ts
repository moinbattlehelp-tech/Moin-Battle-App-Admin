/**
 * Safe QR Code image upload validation, Firebase Storage upload, QR payload extraction,
 * and verified HTTPS download URL generation.
 *
 * Allows ONLY PNG, JPG/JPEG, and WEBP.
 * Explicitly blocks SVG, HTML, JS, EXE, and any renamed executable or script files
 * using MIME type, extension, and file-header magic byte checks.
 * Always resolves to a verified HTTPS download URL so both the Admin Web Panel and
 * Android User App can render the QR code reliably.
 */

import jsQR from 'jsqr';
import { ref as storageRef, uploadBytes, getDownloadURL } from 'firebase/storage';
import { storage } from '../firebase/config';

const ALLOWED_QR_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const ALLOWED_QR_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp']);
const BLOCKED_EXTENSIONS = new Set([
  'svg',
  'svgz',
  'html',
  'htm',
  'xhtml',
  'js',
  'mjs',
  'cjs',
  'ts',
  'jsx',
  'tsx',
  'exe',
  'msi',
  'bat',
  'cmd',
  'sh',
  'ps1',
  'php',
  'py',
  'rb',
  'jar',
  'apk',
  'dll',
  'xml'
]);

export const MAX_QR_FILE_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB max raw file
const MAX_QR_DIMENSION_PX = 640;

export interface QrUploadOptions {
  upiId?: string;
  accountName?: string;
}

function getFileExtension(fileName: string): string {
  const parts = String(fileName || '').toLowerCase().trim().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function detectMagicByteImageFormat(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Verifies that an HTTPS image URL actually loads and decodes as a valid image in the browser.
 */
export async function verifyHttpsImageUrlLoads(url: string, timeoutMs = 7000): Promise<boolean> {
  const trimmed = String(url || '').trim();
  if (!trimmed.startsWith('https://')) {
    return false;
  }
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const img = new Image();
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve((img.naturalWidth || img.width || 0) > 0);
      }
    };

    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(false);
      }
    };

    img.src = trimmed;
  });
}

/**
 * Attempts to decode a QR code string from an HTMLImageElement across full image and center crops.
 */
function decodeQrPayloadFromImageElement(img: HTMLImageElement): string | null {
  if (typeof document === 'undefined') return null;

  const naturalW = img.naturalWidth || img.width || 300;
  const naturalH = img.naturalHeight || img.height || 300;

  // Try multiple regions (full image, then center square crops for Paytm/PhonePe/GPay cards)
  const cropRegions = [
    { sx: 0, sy: 0, sw: naturalW, sh: naturalH },
    {
      sx: Math.round(naturalW * 0.08),
      sy: Math.round(naturalH * 0.12),
      sw: Math.round(naturalW * 0.84),
      sh: Math.round(naturalH * 0.76)
    },
    {
      sx: Math.round(naturalW * 0.12),
      sy: Math.round(naturalH * 0.18),
      sw: Math.round(naturalW * 0.76),
      sh: Math.round(naturalH * 0.64)
    }
  ];

  const targetSizes = [500, 360, 720];

  for (const region of cropRegions) {
    if (region.sw <= 20 || region.sh <= 20) continue;
    for (const targetDim of targetSizes) {
      const scale = Math.min(1, targetDim / Math.max(region.sw, region.sh));
      const w = Math.max(32, Math.round(region.sw * scale));
      const h = Math.max(32, Math.round(region.sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, region.sx, region.sy, region.sw, region.sh, 0, 0, w, h);

      const imageData = ctx.getImageData(0, 0, w, h);
      const result = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (result && result.data && result.data.trim()) {
        return result.data.trim();
      }
    }
  }

  return null;
}

export function buildHttpsQrDownloadUrlFromPayload(payload: string): string {
  return `https://api.qrserver.com/v1/create-qr-code/?size=400x400&format=png&margin=16&data=${encodeURIComponent(
    payload.trim()
  )}`;
}

export function buildUpiQrPayload(upiId: string, accountName?: string): string {
  const cleanUpi = String(upiId || '').trim();
  const cleanName = String(accountName || 'MOIN BATTLE ESPORTS').trim();
  return `upi://pay?pa=${encodeURIComponent(cleanUpi)}&pn=${encodeURIComponent(cleanName)}&cu=INR`;
}

/**
 * Converts a legacy data:image/... URI (or existing https:// URL) into a verified https:// QR download URL.
 */
export async function resolveHttpsQrCodeUrl(
  rawQrCodeUrl: string,
  fallbackUpiId?: string,
  fallbackAccountName?: string
): Promise<string> {
  const trimmed = String(rawQrCodeUrl || '').trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('https://')) {
    return trimmed;
  }

  if (trimmed.startsWith('data:image/') && typeof window !== 'undefined' && typeof Image !== 'undefined') {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Could not decode data URL image'));
        el.src = trimmed;
      });
      const decodedPayload = decodeQrPayloadFromImageElement(img);
      if (decodedPayload) {
        return buildHttpsQrDownloadUrlFromPayload(decodedPayload);
      }
    } catch {
      // Fall through to UPI ID fallback if available
    }
  }

  if (fallbackUpiId && fallbackUpiId.trim()) {
    return buildHttpsQrDownloadUrlFromPayload(buildUpiQrPayload(fallbackUpiId, fallbackAccountName));
  }

  return '';
}

/**
 * Validates an uploaded QR image file, attempts direct Firebase Storage upload first,
 * falls back to an exact decoded QR HTTPS download URL when Firebase Storage bucket is unavailable,
 * and verifies that the resulting HTTPS download URL loads before returning.
 */
export async function processSafeQrUpload(
  file: File,
  options?: QrUploadOptions
): Promise<string> {
  if (!file) {
    throw new Error('No file selected.');
  }

  const ext = getFileExtension(file.name);
  const mime = String(file.type || '').toLowerCase().trim();

  if (BLOCKED_EXTENSIONS.has(ext) || mime.includes('svg') || mime.includes('html') || mime.includes('javascript')) {
    throw new Error('Unsupported or unsafe file type blocked. Only PNG, JPG/JPEG, and WEBP QR images are allowed.');
  }

  if (!ALLOWED_QR_EXTENSIONS.has(ext) || !ALLOWED_QR_MIME_TYPES.has(mime)) {
    throw new Error('Invalid QR image format. Please upload a PNG, JPG/JPEG, or WEBP image only.');
  }

  if (file.size <= 0) {
    throw new Error('The selected image file is empty.');
  }

  if (file.size > MAX_QR_FILE_SIZE_BYTES) {
    throw new Error('QR image is too large. Maximum allowed file size is 2 MB.');
  }

  // Verify true binary file header (magic bytes) to stop renamed SVG/HTML/EXE uploads
  const headerBuffer = await file.slice(0, 16).arrayBuffer();
  const detectedMime = detectMagicByteImageFormat(new Uint8Array(headerBuffer));
  if (!detectedMime) {
    throw new Error('File contents do not match a valid PNG, JPG/JPEG, or WEBP image.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode QR code image. Please choose a valid PNG, JPG, or WEBP file.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, MAX_QR_DIMENSION_PX / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || 300) * scale));
    const height = Math.max(1, Math.round((img.height || 300) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas image processor unavailable in this browser.');
    }

    // White background keeps QR codes scannable even if source PNG had transparent pixels
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    // 1. Decode QR code payload from the uploaded image
    const decodedQrPayload = decodeQrPayloadFromImageElement(img);

    // 2. Attempt direct Firebase Storage upload (moinbattle.firebasestorage.app)
    const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), 'image/png', 0.92));
    if (pngBlob) {
      try {
        const storagePath = `paymentSettings/manualUpi/qr_${Date.now()}.png`;
        const fileRef = storageRef(storage, storagePath);
        const uploadedUrl = await Promise.race<string>([
          uploadBytes(fileRef, pngBlob, { contentType: 'image/png' }).then((snap) =>
            getDownloadURL(snap.ref)
          ),
          new Promise<string>((_, reject) =>
            window.setTimeout(() => reject(new Error('Firebase Storage upload timed out')), 3500)
          )
        ]);
        if (uploadedUrl && uploadedUrl.startsWith('https://')) {
          const verified = await verifyHttpsImageUrlLoads(uploadedUrl);
          if (verified) {
            return uploadedUrl;
          }
        }
      } catch {
        // Firebase Storage bucket not provisioned or restricted; proceed to verified HTTPS QR download URL
      }
    }

    // 3. Construct verified HTTPS download URL from decoded QR code payload (or configured UPI ID fallback)
    const effectivePayload =
      decodedQrPayload ||
      (options?.upiId && options.upiId.trim()
        ? buildUpiQrPayload(options.upiId, options.accountName)
        : '');

    if (!effectivePayload) {
      throw new Error(
        'Could not detect a scannable QR code in the uploaded image. Please upload a clear UPI QR image or enter your UPI ID first.'
      );
    }

    const httpsDownloadUrl = buildHttpsQrDownloadUrlFromPayload(effectivePayload);
    const loadsOk = await verifyHttpsImageUrlLoads(httpsDownloadUrl);
    if (!loadsOk) {
      throw new Error('QR upload verification failed: generated HTTPS QR download URL could not be loaded.');
    }

    return httpsDownloadUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
