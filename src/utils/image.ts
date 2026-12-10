import exifr from 'exifr';
import type { GpsPoint, PhotoRecord } from '../types';
import { findNearestPointByTimestamp } from '../db/veilDb';
import { savePhotoMedia } from '../platform/mediaStorage';

export interface ExtractedPhotoMeta {
  lat: number | null;
  lng: number | null;
  takenAt: number;
  hasExifTimezone: boolean;
  exifOffsetMin?: number;
}

/**
 * Parse EXIF offset string like "+09:00" or "-05:00" into minutes east of UTC.
 */
export function parseExifOffsetMinutes(offset: unknown): number | undefined {
  if (typeof offset !== 'string') return undefined;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(offset.trim());
  if (!m) return undefined;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

/**
 * Reinterpret a camera's naive DateTimeOriginal (which exifr parses in the browser's
 * local timezone) using an explicit timezone offset in minutes east of UTC.
 */
export function adjustTimestampForTimezone(
  localParsedMs: number,
  targetOffsetEastMin: number,
): number {
  const browserOffsetEastMin = -new Date(localParsedMs).getTimezoneOffset();
  const diffMin = targetOffsetEastMin - browserOffsetEastMin;
  return localParsedMs - diffMin * 60_000;
}

export async function extractExifMetadata(
  file: File,
  manualCameraOffsetMin?: number,
): Promise<ExtractedPhotoMeta> {
  let lat: number | null = null;
  let lng: number | null = null;
  let takenAt = file.lastModified || Date.now();
  let hasExifTimezone = false;
  let exifOffsetMin: number | undefined;

  try {
    const parsed = (await exifr.parse(file, {
      gps: true,
      exif: true,
      tiff: true,
      pick: [
        'DateTimeOriginal',
        'CreateDate',
        'OffsetTimeOriginal',
        'OffsetTime',
        'latitude',
        'longitude',
      ],
    })) as Record<string, unknown> | undefined;

    if (parsed) {
      if (
        typeof parsed.latitude === 'number' &&
        typeof parsed.longitude === 'number' &&
        Number.isFinite(parsed.latitude) &&
        Number.isFinite(parsed.longitude) &&
        !(parsed.latitude === 0 && parsed.longitude === 0)
      ) {
        lat = parsed.latitude;
        lng = parsed.longitude;
      }

      const rawDate = parsed.DateTimeOriginal ?? parsed.CreateDate;
      const offsetStr = parsed.OffsetTimeOriginal ?? parsed.OffsetTime;
      exifOffsetMin = parseExifOffsetMinutes(offsetStr);

      if (rawDate instanceof Date && Number.isFinite(rawDate.getTime())) {
        let ts = rawDate.getTime();
        if (exifOffsetMin !== undefined) {
          hasExifTimezone = true;
          ts = adjustTimestampForTimezone(ts, exifOffsetMin);
        } else if (manualCameraOffsetMin !== undefined) {
          ts = adjustTimestampForTimezone(ts, manualCameraOffsetMin);
        }
        takenAt = ts;
      }
    }
  } catch {
    // Non-EXIF image (e.g. PNG/WebP screenshot) — fall back to file.lastModified
  }

  return { lat, lng, takenAt, hasExifTimezone, exifOffsetMin };
}

async function decodeImageSource(file: File): Promise<{
  source: ImageBitmap | HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement
    }
  }

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(
          new Error(
            file.name.toLowerCase().endsWith('.heic') || file.name.toLowerCase().endsWith('.heif')
              ? `Browser cannot decode HEIC image "${file.name}". Convert to JPEG or import via Android.`
              : `Could not decode image "${file.name}".`,
          ),
        );
      el.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(url),
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode compressed image.'));
      },
      'image/jpeg',
      quality,
    );
  });
}

export async function compressPhotoAndThumbnail(file: File): Promise<{
  fullBlob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
}> {
  const decoded = await decodeImageSource(file);
  try {
    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = width;
    fullCanvas.height = height;
    const fullCtx = fullCanvas.getContext('2d');
    if (!fullCtx) throw new Error('Canvas 2D context unavailable.');
    fullCtx.drawImage(decoded.source, 0, 0, width, height);
    const fullBlob = await canvasToBlob(fullCanvas, 0.8);

    // Square center-cropped thumbnail for crisp circular map pins
    const thumbSize = 160;
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbSize;
    thumbCanvas.height = thumbSize;
    const thumbCtx = thumbCanvas.getContext('2d');
    if (!thumbCtx) throw new Error('Canvas 2D context unavailable.');
    const side = Math.min(decoded.width, decoded.height);
    const sx = (decoded.width - side) / 2;
    const sy = (decoded.height - side) / 2;
    thumbCtx.drawImage(decoded.source, sx, sy, side, side, 0, 0, thumbSize, thumbSize);
    const thumbBlob = await canvasToBlob(thumbCanvas, 0.78);

    return { fullBlob, thumbBlob, width, height };
  } finally {
    decoded.cleanup();
  }
}

/**
 * Full photo ingestion pipeline:
 * 1. Extract EXIF GPS + DateTimeOriginal (respecting OffsetTimeOriginal or manual timezone offset).
 * 2. Fallback chain: EXIF GPS -> nearest track point within ±20 min -> live GPS -> map center.
 * 3. Compress full image (<=1200px, JPEG 0.80) + 160px thumbnail and save via platform storage.
 */
export async function processAndPinPhoto(params: {
  file: File;
  livePosition: GpsPoint | null;
  mapCenter: { lat: number; lng: number };
  manualCameraOffsetMin?: number;
}): Promise<PhotoRecord> {
  const meta = await extractExifMetadata(params.file, params.manualCameraOffsetMin);

  let lat: number;
  let lng: number;
  let matchSource: PhotoRecord['matchSource'];

  if (meta.lat !== null && meta.lng !== null) {
    lat = meta.lat;
    lng = meta.lng;
    matchSource = 'exif';
  } else {
    const matched = await findNearestPointByTimestamp(meta.takenAt, 20 * 60 * 1000);
    if (matched) {
      lat = matched.point.lat;
      lng = matched.point.lng;
      matchSource = 'timestamp';
    } else if (params.livePosition) {
      lat = params.livePosition.lat;
      lng = params.livePosition.lng;
      matchSource = 'live';
    } else {
      lat = params.mapCenter.lat;
      lng = params.mapCenter.lng;
      matchSource = 'center';
    }
  }

  const { fullBlob, thumbBlob, width, height } = await compressPhotoAndThumbnail(params.file);
  const id = crypto.randomUUID ? crypto.randomUUID() : `photo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const media = await savePhotoMedia(id, fullBlob, thumbBlob);

  return {
    id,
    filename: params.file.name,
    lat,
    lng,
    takenAt: meta.takenAt,
    matchSource,
    timezoneOffsetMin: meta.exifOffsetMin ?? params.manualCameraOffsetMin,
    width,
    height,
    ...media,
  };
}
