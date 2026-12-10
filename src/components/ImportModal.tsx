import { useRef, useState, type DragEvent } from 'react';
import {
  Archive,
  Download,
  FileUp,
  Footprints,
  HardDrive,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ImportOptions } from '../types';
import type { ImportStatus } from '../hooks/useVeilData';
import { ModalDialog } from './ModalDialog';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  importStatus: ImportStatus | null;
  storageInfo: { usageBytes: number; quotaBytes: number } | null;
  cellCount: number;
  pointCount: number;
  photoCount: number;
  onImportLocation: (file: File, options: ImportOptions) => Promise<void>;
  onImportArchive: (file: File) => Promise<void>;
  onExportGpx: () => Promise<void>;
  onExportArchive: () => Promise<void>;
  onLoadDemo: () => Promise<void>;
  onResetAll: () => Promise<void>;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ImportModal({
  open,
  onClose,
  importStatus,
  storageInfo,
  cellCount,
  pointCount,
  photoCount,
  onImportLocation,
  onImportArchive,
  onExportGpx,
  onExportArchive,
  onLoadDemo,
  onResetAll,
}: ImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const archiveInputRef = useRef<HTMLInputElement | null>(null);

  const [walkingOnly, setWalkingOnly] = useState(true);
  const [includeVisits, setIncludeVisits] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (file.name.toLowerCase().endsWith('.zip')) {
      await onImportArchive(file);
    } else {
      await onImportLocation(file, { walkingOnly, includeVisits });
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    void handleFiles(e.dataTransfer.files);
  };

  const busy = importStatus?.active ?? false;

  return (
    <ModalDialog
      open={open}
      onClose={() => {
        setConfirmReset(false);
        onClose();
      }}
      title="Import & Local Data"
      subtitle="Stream 200 MB Timeline.json, Takeout, GPX, or portable .veil.zip archives"
    >
      <div className="flex flex-col gap-4">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`flex flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-6 text-center transition ${
            isDragging
              ? 'border-white bg-white/12'
              : 'border-white/18 bg-white/[0.03] hover:border-white/30'
          }`}
        >
          <FileUp className="mb-2 h-6 w-6 text-zinc-300" aria-hidden="true" />
          <p className="text-sm font-medium text-zinc-100">
            Drop Timeline.json, Records.json, GPX, or .veil.zip
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            Parsed off-thread via streaming worker — stays under 30 MB RAM
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="mt-3.5 inline-flex min-h-[40px] items-center gap-2 rounded-full bg-white px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Choose File</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.gpx,.zip,application/json,application/gpx+xml,application/zip"
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        {/* Filters */}
        <div className="flex flex-col gap-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-100">
                <Footprints className="h-3.5 w-3.5 text-zinc-300" aria-hidden="true" />
                <span>Walking &amp; Running only</span>
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                Excludes flights, trains, cars &amp; transit intervals (&gt;22 km/h)
              </p>
            </div>
            <input
              type="checkbox"
              checked={walkingOnly}
              onChange={(e) => setWalkingOnly(e.target.checked)}
              className="h-4 w-4 shrink-0 rounded accent-white"
            />
          </label>

          <div className="h-px bg-white/8" />

          <label className="flex cursor-pointer items-center justify-between gap-3">
            <div>
              <span className="text-xs font-medium text-zinc-100">Include visited places</span>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                Clear 40m fog around Google Timeline place visits
              </p>
            </div>
            <input
              type="checkbox"
              checked={includeVisits}
              onChange={(e) => setIncludeVisits(e.target.checked)}
              className="h-4 w-4 shrink-0 rounded accent-white"
            />
          </label>
        </div>

        {/* Live Progress */}
        {importStatus ? (
          <div className="rounded-2xl border border-white/12 bg-white/[0.04] p-3.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-zinc-100">{importStatus.detail}</span>
              <span className="shrink-0 font-semibold text-zinc-300 tabular-nums">
                {importStatus.percent}%
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className={`h-full rounded-full transition-all duration-200 ${
                  importStatus.stage === 'error' ? 'bg-red-400' : 'bg-white'
                }`}
                style={{ width: `${Math.max(3, importStatus.percent)}%` }}
              />
            </div>
            {importStatus.pointsFound > 0 || importStatus.cellsFound > 0 ? (
              <p className="mt-1.5 text-[11px] text-zinc-400 tabular-nums">
                {importStatus.pointsFound.toLocaleString()} points ·{' '}
                {importStatus.cellsFound.toLocaleString()} spatial cells
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Backup, Sync & Demo Actions */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onLoadDemo()}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/12 disabled:opacity-50 cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Load Demo Walk</span>
          </button>

          <button
            type="button"
            disabled={busy || pointCount === 0}
            onClick={() => void onExportGpx()}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/12 disabled:opacity-40 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export GPX</span>
          </button>

          <button
            type="button"
            disabled={busy || (cellCount === 0 && photoCount === 0)}
            onClick={() => void onExportArchive()}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/12 disabled:opacity-40 cursor-pointer"
          >
            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export .veil.zip</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => archiveInputRef.current?.click()}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/14 bg-white/[0.05] px-3 py-2 text-xs font-medium text-zinc-100 transition hover:bg-white/12 disabled:opacity-50 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Restore .veil.zip</span>
          </button>
          <input
            ref={archiveInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onImportArchive(f);
              e.target.value = '';
            }}
          />
        </div>

        {/* Storage Health & Reset */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/8 bg-white/[0.02] px-3.5 py-2.5 text-[11px] text-zinc-400">
          <div className="flex items-center gap-2 tabular-nums">
            <HardDrive className="h-3.5 w-3.5 text-zinc-500" aria-hidden="true" />
            <span>
              {cellCount.toLocaleString()} cells · {photoCount} photos
              {storageInfo ? ` · ${formatBytes(storageInfo.usageBytes)}` : ''}
            </span>
          </div>

          {!confirmReset ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmReset(true)}
              className="inline-flex items-center gap-1 text-zinc-400 transition hover:text-red-300 cursor-pointer"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
              <span>Reset</span>
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmReset(false);
                  void onResetAll();
                }}
                className="rounded-md bg-red-500/20 px-2 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-500/35 cursor-pointer"
              >
                Confirm Wipe
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
