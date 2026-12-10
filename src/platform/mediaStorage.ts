import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import type { PhotoRecord } from '../types';
import { isNativeApp } from './index';

const PHOTO_DIR = 'veil_photos';

const objectUrlCache = new Map<string, string>();

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mime = 'image/jpeg'): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/**
 * Persist compressed photo + thumbnail binary data:
 * - On Android Native: writes real files into app-private Data directory (fast, never evicted).
 * - On Web / Laptop: keeps binary Blobs inside IndexedDB (no base64 bloat).
 */
export async function savePhotoMedia(
  id: string,
  fullBlob: Blob,
  thumbBlob: Blob,
): Promise<Pick<PhotoRecord, 'filePath' | 'thumbPath' | 'blob' | 'thumbBlob'>> {
  if (!isNativeApp()) {
    return { blob: fullBlob, thumbBlob };
  }

  const fullPath = `${PHOTO_DIR}/${id}.jpg`;
  const thumbPath = `${PHOTO_DIR}/${id}_thumb.jpg`;
  const [fullB64, thumbB64] = await Promise.all([
    blobToBase64(fullBlob),
    blobToBase64(thumbBlob),
  ]);

  await Promise.all([
    Filesystem.writeFile({
      path: fullPath,
      data: fullB64,
      directory: Directory.Data,
      recursive: true,
    }),
    Filesystem.writeFile({
      path: thumbPath,
      data: thumbB64,
      directory: Directory.Data,
      recursive: true,
    }),
  ]);

  return { filePath: fullPath, thumbPath };
}

/**
 * Resolve a displayable image URL (ObjectURL on Web, native file URI on Android).
 */
export async function getPhotoDisplayUrl(
  photo: PhotoRecord,
  variant: 'full' | 'thumb',
): Promise<string | null> {
  const cacheKey = `${photo.id}:${variant}`;
  const cached = objectUrlCache.get(cacheKey);
  if (cached) return cached;

  const path = variant === 'thumb' ? photo.thumbPath : photo.filePath;
  if (isNativeApp() && path) {
    try {
      const uri = await Filesystem.getUri({ path, directory: Directory.Data });
      const converted = Capacitor.convertFileSrc(uri.uri);
      objectUrlCache.set(cacheKey, converted);
      return converted;
    } catch {
      // Fall through to blob if present
    }
  }

  const blob = variant === 'thumb' ? photo.thumbBlob : photo.blob;
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(cacheKey, url);
  return url;
}

/**
 * Read photo binary bytes for .veil.zip archive export.
 */
export async function readPhotoBytes(
  photo: PhotoRecord,
  variant: 'full' | 'thumb',
): Promise<Uint8Array | null> {
  const path = variant === 'thumb' ? photo.thumbPath : photo.filePath;
  if (isNativeApp() && path) {
    try {
      const res = await Filesystem.readFile({ path, directory: Directory.Data });
      if (typeof res.data === 'string') {
        const blob = base64ToBlob(res.data);
        return new Uint8Array(await blob.arrayBuffer());
      }
      return new Uint8Array(await res.data.arrayBuffer());
    } catch {
      return null;
    }
  }
  const blob = variant === 'thumb' ? photo.thumbBlob : photo.blob;
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Clean up stored media files and cached ObjectURLs when a photo is deleted.
 */
export async function deletePhotoMedia(photo: PhotoRecord): Promise<void> {
  for (const variant of ['full', 'thumb'] as const) {
    const key = `${photo.id}:${variant}`;
    const url = objectUrlCache.get(key);
    if (url && url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
    objectUrlCache.delete(key);
  }

  if (isNativeApp()) {
    const paths = [photo.filePath, photo.thumbPath].filter(Boolean) as string[];
    await Promise.all(
      paths.map((path) =>
        Filesystem.deleteFile({ path, directory: Directory.Data }).catch(() => {}),
      ),
    );
  }
}

export function revokeAllCachedPhotoUrls(): void {
  for (const url of objectUrlCache.values()) {
    if (url.startsWith('blob:')) {
      URL.revokeObjectURL(url);
    }
  }
  objectUrlCache.clear();
}
