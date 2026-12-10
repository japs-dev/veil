import { PanelRight, Radio, Satellite } from 'lucide-react';
import type { GpsBadgeState, VeilMetaStats } from '../types';

interface TopHudProps {
  stats: VeilMetaStats;
  badge: GpsBadgeState;
  isSimulating: boolean;
  desktopDrawerOpen: boolean;
  onToggleDesktopDrawer: () => void;
}

export function TopHud({
  stats,
  badge,
  isSimulating,
  desktopDrawerOpen,
  onToggleDesktopDrawer,
}: TopHudProps) {
  const renderGpsBadge = () => {
    if (isSimulating) {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-zinc-100">
          <Radio className="h-3 w-3 animate-pulse text-zinc-100" aria-hidden="true" />
          <span>Simulating</span>
        </span>
      );
    }

    if (badge.status === 'idle') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-400">
          <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" aria-hidden="true" />
          <span>GPS Idle</span>
        </span>
      );
    }

    if (badge.status === 'locating') {
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-400/10 px-2.5 py-1 text-[11px] font-medium text-amber-200">
          <Satellite className="h-3 w-3 animate-pulse" aria-hidden="true" />
          <span>Locating…</span>
        </span>
      );
    }

    if (badge.status === 'blocked') {
      return (
        <span
          title={badge.reason}
          className="inline-flex items-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/15 px-2.5 py-1 text-[11px] font-medium text-red-200"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-red-400" aria-hidden="true" />
          <span>GPS Blocked</span>
        </span>
      );
    }

    const good = badge.accuracy <= 25;
    return (
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums ${
          good
            ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-200'
            : 'border-amber-400/30 bg-amber-500/15 text-amber-200'
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${good ? 'bg-emerald-400' : 'bg-amber-400'}`}
          aria-hidden="true"
        />
        <span>
          {badge.isBackground ? 'BG · ' : ''}±{badge.accuracy}m
        </span>
      </span>
    );
  };

  return (
    <header className="veil-safe-top pointer-events-none fixed inset-x-0 top-0 z-30 flex items-start justify-between gap-2 px-3 md:px-4">
      {/* Left pill: Brand + GPS Status */}
      <div className="veil-glass pointer-events-auto flex items-center gap-2.5 rounded-full px-3.5 py-1.5 shadow-lg">
        <span className="text-xs font-semibold tracking-[0.26em] text-zinc-100">VEIL</span>
        <span className="h-3.5 w-px bg-white/15" aria-hidden="true" />
        {renderGpsBadge()}
      </div>

      {/* Right pills: Metric Stats + Desktop Drawer toggle */}
      <div className="pointer-events-auto flex items-center gap-2">
        <div
          aria-label="Exploration statistics"
          className="veil-glass flex items-center gap-3 rounded-full px-3.5 py-1.5 text-xs shadow-lg tabular-nums"
        >
          <div className="flex items-baseline gap-1">
            <span className="font-semibold text-zinc-100">
              {stats.totalDistanceKm.toFixed(stats.totalDistanceKm >= 100 ? 1 : 2)}
            </span>
            <span className="text-[10px] uppercase tracking-wider text-zinc-400">km</span>
          </div>
          <span className="h-3.5 w-px bg-white/15" aria-hidden="true" />
          <div className="flex items-baseline gap-1">
            <span className="font-semibold text-zinc-100">
              {stats.exploredAreaKm2.toFixed(stats.exploredAreaKm2 >= 10 ? 2 : 3)}
            </span>
            <span className="text-[10px] uppercase tracking-wider text-zinc-400">km²</span>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleDesktopDrawer}
          aria-label={desktopDrawerOpen ? 'Hide journal panel' : 'Open journal panel'}
          aria-expanded={desktopDrawerOpen}
          className={`veil-glass hidden h-9 w-9 items-center justify-center rounded-full text-zinc-200 transition hover:border-white/25 hover:text-white focus-visible:outline-2 focus-visible:outline-white md:inline-flex cursor-pointer ${
            desktopDrawerOpen ? 'border-white/30 bg-white/15 text-white' : ''
          }`}
        >
          <PanelRight className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
