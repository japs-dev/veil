import { useEffect, useState } from 'react';
import { Calendar, Crosshair, MapPin, Trash2 } from 'lucide-react';
import type { PhotoRecord } from '../types';
import { getPhotoDisplayUrl } from '../platform/mediaStorage';
import { ModalDialog } from './ModalDialog';

interface PhotoLightboxProps {
  photo: PhotoRecord | null;
  onClose: () => void;
  onStartRelocate: (photo: PhotoRecord) => void;
  onFlyTo: (lat: number, lng: number) => void;
  onDelete: (photo: PhotoRecord) => Promise<void>;
}

const MATCH_LABELS: Record<PhotoRecord['matchSource'], string> = {
  exif: 'EXIF GPS',
  timestamp: '±20m Track Match',
  live: 'Live GPS',
  center: 'Map Center',
  manual: 'Manually Placed',
};

export function PhotoLightbox({
  photo,
  onClose,
  onStartRelocate,
  onFlyTo,
  onDelete,
}: PhotoLightboxProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    setConfirmDelete(false);
    if (!photo) {
      setImageUrl(null);
      return;
    }
    let active = true;
    void getPhotoDisplayUrl(photo, 'full').then((url) => {
      if (active) setImageUrl(url);
    });
    return () => {
      active = false;
    };
  }, [photo]);

  return (
    <ModalDialog
      open={photo !== null}
      onClose={onClose}
      title={photo?.filename ?? 'Photo'}
      subtitle={photo ? MATCH_LABELS[photo.matchSource] : undefined}
      maxWidthClass="max-w-xl"
    >
      {photo ? (
        <div className="flex flex-col gap-4">
          <div className="flex max-h-[55dvh] items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-black/70">
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={photo.filename}
                className="max-h-[55dvh] w-auto object-contain"
              />
            ) : (
              <div className="flex h-48 items-center justify-center text-xs text-zinc-500">
                Loading preview…
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-xs text-zinc-300 sm:grid-cols-2">
            <div className="flex items-center gap-2">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden="true" />
              <span className="truncate">{new Date(photo.takenAt).toLocaleString()}</span>
            </div>
            <div className="flex items-center gap-2 tabular-nums">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden="true" />
              <span>
                {photo.lat.toFixed(5)}, {photo.lng.toFixed(5)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onStartRelocate(photo);
                  onClose();
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/20 cursor-pointer"
              >
                <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Relocate Pin</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onFlyTo(photo.lat, photo.lng);
                  onClose();
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Center</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {confirmDelete ? (
                <button
                  type="button"
                  onClick={async () => {
                    await onDelete(photo);
                    onClose();
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-500/25 px-3.5 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-500/40 cursor-pointer"
                >
                  Confirm Delete
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => setConfirmDelete((v) => !v)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-400 transition hover:border-red-400/30 hover:text-red-300 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{confirmDelete ? 'Cancel' : 'Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </ModalDialog>
  );
}
