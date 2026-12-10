import { useRef, useState } from 'react';
import { Camera, Clock, ImagePlus } from 'lucide-react';
import { ModalDialog } from './ModalDialog';

interface PhotoUploadModalProps {
  open: boolean;
  onClose: () => void;
  onUploadFiles: (files: File[], manualOffsetMin?: number) => Promise<void>;
}

const TIMEZONE_OPTIONS: Array<{ label: string; value: string }> = [
  { label: 'Auto (EXIF Offset or Browser Local)', value: 'auto' },
  { label: 'UTC+00:00 (London / Lisbon)', value: '0' },
  { label: 'UTC+01:00 (Amsterdam / Paris / Berlin)', value: '60' },
  { label: 'UTC+02:00 (CEST / Athens)', value: '120' },
  { label: 'UTC+08:00 (Singapore / Hong Kong)', value: '480' },
  { label: 'UTC+09:00 (Tokyo / Seoul)', value: '540' },
  { label: 'UTC-05:00 (New York EST)', value: '-300' },
  { label: 'UTC-08:00 (Los Angeles PST)', value: '-480' },
];

export function PhotoUploadModal({ open, onClose, onUploadFiles }: PhotoUploadModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [tzChoice, setTzChoice] = useState('auto');
  const [isBusy, setIsBusy] = useState(false);

  const handleSelect = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsBusy(true);
    try {
      const manualOffsetMin = tzChoice === 'auto' ? undefined : Number(tzChoice);
      await onUploadFiles(Array.from(files), manualOffsetMin);
      onClose();
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Pin Photos"
      subtitle="Auto-pins via EXIF GPS, ±20 min track timestamp match, or map center"
    >
      <div className="flex flex-col gap-4">
        <button
          type="button"
          disabled={isBusy}
          onClick={() => inputRef.current?.click()}
          className="flex min-h-[124px] flex-col items-center justify-center rounded-2xl border border-dashed border-white/20 bg-white/[0.03] px-4 py-6 text-center transition hover:border-white/35 hover:bg-white/[0.06] disabled:opacity-50 cursor-pointer"
        >
          <ImagePlus className="mb-2 h-6 w-6 text-zinc-200" aria-hidden="true" />
          <span className="text-sm font-medium text-zinc-100">
            {isBusy ? 'Compressing & pinning photos…' : 'Select one or multiple photos'}
          </span>
          <span className="mt-1 text-xs text-zinc-400">
            Compressed locally (1200px JPEG) — never leaves your device
          </span>
        </button>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            void handleSelect(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
          <label className="flex flex-col gap-2">
            <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
              <Clock className="h-3.5 w-3.5 text-zinc-400" aria-hidden="true" />
              <span>Camera Timezone (for non-GPS travel cameras)</span>
            </span>
            <select
              value={tzChoice}
              onChange={(e) => setTzChoice(e.target.value)}
              className="min-h-[40px] rounded-xl border border-white/12 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-white"
            >
              {TIMEZONE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <p className="mt-2 flex items-start gap-1.5 text-[11px] text-zinc-400">
            <Camera className="mt-0.5 h-3 w-3 shrink-0 text-zinc-500" aria-hidden="true" />
            <span>
              If a dedicated camera omits GPS &amp; timezone offset, select the local timezone where
              the photos were shot so ±20 min matching stays accurate.
            </span>
          </p>
        </div>
      </div>
    </ModalDialog>
  );
}
