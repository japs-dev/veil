import Dexie, { type Table } from 'dexie';
import type {
  GpsPoint,
  PhotoRecord,
  SpatialCellRecord,
  TrackChunkRecord,
  VeilMetaStats,
} from '../types';
import { cellAreaKm2, snapToCell } from '../engine/spatialGrid';
import { formatDayKey, packTrackPoints, unpackTrackPoints } from '../utils/geo';

export class VeilDatabase extends Dexie {
  trackChunks!: Table<TrackChunkRecord, number>;
  cells!: Table<SpatialCellRecord, number>;
  photos!: Table<PhotoRecord, string>;
  meta!: Table<VeilMetaStats, string>;

  constructor() {
    super('veil_explore_db');
    this.version(1).stores({
      trackChunks: '++id, dayKey, source, startTs, endTs',
      cells: 'key, firstVisitTs',
      photos: 'id, takenAt, matchSource',
      meta: 'id',
    });
  }
}

export const veilDb = new VeilDatabase();

export const EMPTY_STATS: VeilMetaStats = {
  id: 'stats',
  totalDistanceKm: 0,
  exploredAreaKm2: 0,
  cellCount: 0,
  pointCount: 0,
  photoCount: 0,
  updatedAt: 0,
};

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Non-fatal
  }
  return false;
}

export async function getStorageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
} | null> {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: est.usage ?? 0,
        quotaBytes: est.quota ?? 0,
      };
    }
  } catch {
    // Non-fatal
  }
  return null;
}

export async function loadStats(): Promise<VeilMetaStats> {
  const row = await veilDb.meta.get('stats');
  if (row) return row;
  return { ...EMPTY_STATS };
}

/**
 * Recompute stats authoritatively from DB tables (used after import/restore/delete/clear).
 */
export async function recomputeAndSaveStats(): Promise<VeilMetaStats> {
  const [cells, chunks, photoCount, existing] = await Promise.all([
    veilDb.cells.toArray(),
    veilDb.trackChunks.toArray(),
    veilDb.photos.count(),
    veilDb.meta.get('stats'),
  ]);

  let areaKm2 = 0;
  for (let i = 0; i < cells.length; i++) {
    areaKm2 += cellAreaKm2(cells[i].lat);
  }

  let pointCount = 0;
  for (let i = 0; i < chunks.length; i++) {
    pointCount += chunks[i].pointCount;
  }

  const stats: VeilMetaStats = {
    id: 'stats',
    totalDistanceKm: existing?.totalDistanceKm ?? 0,
    exploredAreaKm2: areaKm2,
    cellCount: cells.length,
    pointCount,
    photoCount,
    updatedAt: Date.now(),
  };
  await veilDb.meta.put(stats);
  return stats;
}

/**
 * Commit a batch of new track chunks + deduplicated spatial cells + distance increment
 * inside a single atomic IndexedDB transaction.
 */
export async function commitImportBatch(params: {
  chunks: Omit<TrackChunkRecord, 'id'>[];
  newCells: SpatialCellRecord[];
  distanceDeltaKm: number;
  pointCountDelta: number;
}): Promise<VeilMetaStats> {
  let areaDeltaKm2 = 0;
  for (let i = 0; i < params.newCells.length; i++) {
    areaDeltaKm2 += cellAreaKm2(params.newCells[i].lat);
  }

  return veilDb.transaction(
    'rw',
    veilDb.trackChunks,
    veilDb.cells,
    veilDb.meta,
    async () => {
      if (params.chunks.length > 0) {
        await veilDb.trackChunks.bulkAdd(params.chunks as TrackChunkRecord[]);
      }
      if (params.newCells.length > 0) {
        await veilDb.cells.bulkPut(params.newCells);
      }

      const prev = (await veilDb.meta.get('stats')) ?? { ...EMPTY_STATS };
      const next: VeilMetaStats = {
        id: 'stats',
        totalDistanceKm: prev.totalDistanceKm + params.distanceDeltaKm,
        exploredAreaKm2: prev.exploredAreaKm2 + areaDeltaKm2,
        cellCount: prev.cellCount + params.newCells.length,
        pointCount: prev.pointCount + params.pointCountDelta,
        photoCount: prev.photoCount,
        updatedAt: Date.now(),
      };
      await veilDb.meta.put(next);
      return next;
    },
  );
}

/**
 * Append a live/simulated GPS point (and any densified intermediate cells) efficiently.
 */
export async function appendLivePoints(params: {
  points: GpsPoint[];
  source: 'live' | 'sim' | 'demo';
  newCells: SpatialCellRecord[];
  distanceDeltaKm: number;
}): Promise<VeilMetaStats> {
  if (params.points.length === 0) {
    return loadStats();
  }
  const firstTs = params.points[0].ts;
  const lastTs = params.points[params.points.length - 1].ts;
  const chunk: Omit<TrackChunkRecord, 'id'> = {
    dayKey: formatDayKey(firstTs),
    source: params.source,
    startTs: firstTs,
    endTs: lastTs,
    pointCount: params.points.length,
    data: packTrackPoints(params.points),
  };

  return commitImportBatch({
    chunks: [chunk],
    newCells: params.newCells,
    distanceDeltaKm: params.distanceDeltaKm,
    pointCountDelta: params.points.length,
  });
}

/**
 * Find the closest recorded/imported GPS point within ±windowMs of a photo's timestamp.
 * Uses indexed startTs / endTs filtering so even years of tracks search in milliseconds.
 */
export async function findNearestPointByTimestamp(
  targetTs: number,
  windowMs = 20 * 60 * 1000,
): Promise<{ point: GpsPoint; deltaMs: number } | null> {
  const minTs = targetTs - windowMs;
  const maxTs = targetTs + windowMs;

  // Fetch chunks whose time span overlaps [minTs, maxTs]
  const candidates = await veilDb.trackChunks
    .where('startTs')
    .belowOrEqual(maxTs)
    .and((chunk) => chunk.endTs >= minTs)
    .toArray();

  let bestPoint: GpsPoint | null = null;
  let bestDelta = windowMs + 1;

  for (const chunk of candidates) {
    const pts = unpackTrackPoints(chunk.data);
    for (let i = 0; i < pts.length; i++) {
      const delta = Math.abs(pts[i].ts - targetTs);
      if (delta <= windowMs && delta < bestDelta) {
        bestDelta = delta;
        bestPoint = pts[i];
      }
    }
  }

  if (!bestPoint) return null;
  return { point: bestPoint, deltaMs: bestDelta };
}

/**
 * Helper to snap a list of points into deduplicated SpatialCellRecords against an existing key checker.
 */
export function collectNewCellsFromPoints(
  points: Array<{ lat: number; lng: number; ts: number }>,
  hasKey: (key: number) => boolean,
): SpatialCellRecord[] {
  const seen = new Set<number>();
  const out: SpatialCellRecord[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const snapped = snapToCell(p.lat, p.lng);
    if (hasKey(snapped.key) || seen.has(snapped.key)) continue;
    seen.add(snapped.key);
    out.push({
      key: snapped.key,
      lat: snapped.centerLat,
      lng: snapped.centerLng,
      firstVisitTs: p.ts,
    });
  }
  return out;
}

export async function clearAllData(): Promise<void> {
  await veilDb.transaction(
    'rw',
    veilDb.trackChunks,
    veilDb.cells,
    veilDb.photos,
    veilDb.meta,
    async () => {
      await Promise.all([
        veilDb.trackChunks.clear(),
        veilDb.cells.clear(),
        veilDb.photos.clear(),
        veilDb.meta.put({ ...EMPTY_STATS, updatedAt: Date.now() }),
      ]);
    },
  );
}
