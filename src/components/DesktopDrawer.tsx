import { useEffect, useState } from 'react';
import { Camera, MapPin, Sparkles, Upload } from 'lucide-react';
import type { PhotoRecord, VeilMetaStats } from '../types';
import { getPhotoDisplayUrl } from '../platform/mediaStorage';

interface DesktopDrawerProps {
  open: boolean;
  stats: VeilMetaStats;
  photos: PhotoRecord[];
  onSelectPhoto: (photo: PhotoRecord) => void;
  onOpenImport: () => void;
  onOpenPhotos: () => void;
  onLoadDemo: () => Promise<void>;
}

function PhotoThumbCard({
  photo,
  onSelect,
}: {
  photo: PhotoRecord;
  onSelect: (p: PhotoRecord) => void;
}) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getPhotoDisplayUrl(photo, 'thumb').then((url) => {
      if (active) setSrc(url);
    });
    return () => {
      active = false;
    };
  }, [photo]);

  return (
    <button
      type="button"
      onClick={() => onSelect(photo)}
      className="group relative aspect-square overflow-hidden rounded-xl border border-white/10 bg-zinc-900 text-left transition hover:border-white/35 focus-visible:outline-2 focus-visible:outline-white cursor-pointer"
    >
      {src ? (
        <img
          src={src}
          alt={photo.filename}
          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-zinc-600">
          <Camera className="h-4 w-4" aria-hidden="true" />
        </div>
      )}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent p-1.5">
        <p className="truncate text-[10px] font-medium text-zinc-200">{photo.filename}</p>
      </div>
    </button>
  );
}

export function DesktopDrawer({
  open,
  stats,
  photos,
  onSelectPhoto,
  onOpenImport,
  onOpenPhotos,
  onLoadDemo,
}: DesktopDrawerProps) {
  if (!open) return null;

  return (
    <aside
      aria-label="Exploration journal panel"
      className="veil-glass fixed bottom-4 right-4 top-16 z-20 hidden w-72 flex-col overflow-hidden rounded-3xl shadow-2xl md:flex"
    >
      <div className="border-b border-white/10 p-4">
        <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-zinc-400">
          Field Journal
        </h2>
        <div className="mt-3 grid grid-cols-3 gap-2 text-center tabular-nums">
          <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2 py-2">
            <div className="text-sm font-semibold text-zinc-100">
              {stats.totalDistanceKm.toFixed(1)}
            </div>
            <div className="text-[10px] text-zinc-500">km</div>
          </div>
          <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2 py-2">
            <div className="text-sm font-semibold text-zinc-100">
              {stats.exploredAreaKm2.toFixed(2)}
            </div>
            <div className="text-[10px] text-zinc-500">km²</div>
          </div>
          <div className="rounded-xl border border-white/8 bg-white/[0.03] px-2 py-2">
            <div className="text-sm font-semibold text-zinc-100">{photos.length}</div>
            <div className="text-[10px] text-zinc-500">photos</div>
          </div>
        </div>
      </div>

      <div className="veil-scroll flex-1 overflow-y-auto p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <span className="text-xs font-medium text-zinc-300">Pinned Photos</span>
          <button
            type="button"
            onClick={onOpenPhotos}
            className="text-[11px] font-medium text-zinc-400 hover:text-white cursor-pointer"
          >
            + Add
          </button>
        </div>

        {photos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/12 bg-white/[0.02] p-4 text-center">
            <MapPin className="mx-auto mb-1.5 h-4 w-4 text-zinc-500" aria-hidden="true" />
            <p className="text-xs text-zinc-400">
              Pin photos with EXIF GPS or match them to your walks.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {photos.map((p) => (
              <PhotoThumbCard key={p.id} photo={p} onSelect={onSelectPhoto} />
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-white/10 p-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onOpenImport}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/14 bg-white/[0.06] py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/14 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import / Sync</span>
          </button>
          {stats.cellCount === 0 ? (
            <button
              type="button"
              onClick={() => void onLoadDemo()}
              title="Load Demo Walk"
              className="flex items-center justify-center gap-1 rounded-xl border border-white/14 bg-white/[0.06] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/14 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <p className="mt-2 text-center text-[10px] text-zinc-500">
          Tip: Drop Timeline.json, GPX, .veil.zip, or photos anywhere
        </p>
      </div>
    </aside>
  );
}
