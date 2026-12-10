import { useId, type CSSProperties } from 'react';
import {
  Camera,
  Crosshair,
  Database,
  Footprints,
  Play,
  ShieldCheck,
  Square,
  Sun,
} from 'lucide-react';
import { isAndroidNative } from '../platform';

interface BottomDockProps {
  fogOpacity: number;
  onFogOpacityChange: (value: number) => void;
  isTracking: boolean;
  onToggleTrack: () => void;
  isSimulating: boolean;
  onToggleSimulate: () => void;
  wakeLockEnabled: boolean;
  onToggleWakeLock: () => void;
  onOpenPhotos: () => void;
  onOpenImport: () => void;
  onCenter: () => void;
  photoCount: number;
}

export function BottomDock({
  fogOpacity,
  onFogOpacityChange,
  isTracking,
  onToggleTrack,
  isSimulating,
  onToggleSimulate,
  wakeLockEnabled,
  onToggleWakeLock,
  onOpenPhotos,
  onOpenImport,
  onCenter,
  photoCount,
}: BottomDockProps) {
  const sliderId = useId();
  const androidNative = isAndroidNative();

  const sliderStyle = {
    '--control-value': String(fogOpacity),
    '--attr-min': '0',
    '--attr-max': '92',
  } as CSSProperties;

  return (
    <nav
      aria-label="Exploration controls"
      className="veil-safe-bottom pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3"
    >
      <div className="veil-glass pointer-events-auto flex w-full max-w-md flex-col gap-2 rounded-3xl p-2.5 shadow-[0_12px_40px_rgba(0,0,0,0.68)]">
        {/* Top row: Compact Fog Opacity Slider + Wake Lock / Android BG pill */}
        <div className="flex items-center gap-3 px-2">
          <label
            htmlFor={sliderId}
            className="shrink-0 text-[10px] font-medium uppercase tracking-[0.18em] text-zinc-400"
          >
            Fog
          </label>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={92}
            step={1}
            value={fogOpacity}
            aria-valuetext={`${fogOpacity} percent fog opacity`}
            style={sliderStyle}
            onChange={(e) => onFogOpacityChange(Number(e.target.value))}
            className="veil-slider flex-1"
          />
          <span className="w-8 shrink-0 text-right text-[11px] font-medium text-zinc-300 tabular-nums">
            {fogOpacity}%
          </span>

          {androidNative ? (
            <span
              title="Android Foreground Service tracks reliably with the screen off"
              className="inline-flex h-8 items-center gap-1 rounded-full border border-white/15 bg-white/8 px-2.5 text-[10px] font-medium text-zinc-200"
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>BG</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={onToggleWakeLock}
              aria-pressed={wakeLockEnabled}
              aria-label={wakeLockEnabled ? 'Disable screen wake lock' : 'Enable screen wake lock'}
              title="Keep screen awake during web walks"
              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-full border px-2.5 text-[10px] font-medium transition cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
                wakeLockEnabled
                  ? 'border-white/40 bg-white text-zinc-950'
                  : 'border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Awake</span>
            </button>
          )}
        </div>

        {/* Bottom row: One-handed action bar */}
        <div className="grid grid-cols-5 gap-1.5">
          <button
            type="button"
            onClick={onToggleTrack}
            className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl border text-[11px] font-medium transition cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
              isTracking
                ? 'border-white bg-white text-zinc-950 shadow-[0_0_20px_rgba(255,255,255,0.22)]'
                : 'border-white/12 bg-white/8 text-zinc-100 hover:bg-white/14'
            }`}
          >
            {isTracking ? (
              <Square className="h-4 w-4 fill-current" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 fill-current" aria-hidden="true" />
            )}
            <span>{isTracking ? 'Stop' : 'Track'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleSimulate}
            aria-pressed={isSimulating}
            className={`flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl border text-[11px] font-medium transition cursor-pointer focus-visible:outline-2 focus-visible:outline-white ${
              isSimulating
                ? 'border-zinc-200 bg-zinc-200/20 text-white'
                : 'border-white/10 bg-white/4 text-zinc-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Footprints className="h-4 w-4" aria-hidden="true" />
            <span>Sim</span>
          </button>

          <button
            type="button"
            onClick={onOpenPhotos}
            className="relative flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl border border-white/10 bg-white/4 text-[11px] font-medium text-zinc-300 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white cursor-pointer"
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            <span>Photo</span>
            {photoCount > 0 ? (
              <span className="absolute right-1.5 top-1 rounded-full bg-zinc-100 px-1.5 text-[9px] font-bold leading-4 text-zinc-950 tabular-nums">
                {photoCount > 99 ? '99+' : photoCount}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={onOpenImport}
            className="flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl border border-white/10 bg-white/4 text-[11px] font-medium text-zinc-300 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white cursor-pointer"
          >
            <Database className="h-4 w-4" aria-hidden="true" />
            <span>Data</span>
          </button>

          <button
            type="button"
            onClick={onCenter}
            aria-label="Center map on location"
            className="flex min-h-[46px] flex-col items-center justify-center gap-0.5 rounded-2xl border border-white/10 bg-white/4 text-[11px] font-medium text-zinc-300 transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-white cursor-pointer"
          >
            <Crosshair className="h-4 w-4" aria-hidden="true" />
            <span>Center</span>
          </button>
        </div>
      </div>
    </nav>
  );
}
