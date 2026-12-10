import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  appendLivePoints,
  clearAllData,
  collectNewCellsFromPoints,
  findNearestPointByTimestamp,
  loadStats,
  veilDb,
} from './veilDb';
import { exportVeilArchive, importVeilArchive } from '../utils/archive';

describe('veilDb & .veil.zip archive round-trip', () => {
  beforeEach(async () => {
    await clearAllData();
  });

  it('matches photo timestamps within ±20 minutes against stored track chunks', async () => {
    const baseTs = Date.UTC(2025, 8, 15, 14, 0, 0);
    const pts = [
      { lat: 52.3702, lng: 4.8952, ts: baseTs },
      { lat: 52.3720, lng: 4.8970, ts: baseTs + 10 * 60_000 },
    ];
    const cells = collectNewCellsFromPoints(pts, () => false);
    await appendLivePoints({ points: pts, source: 'live', newCells: cells, distanceDeltaKm: 0.25 });

    // Photo taken 6 minutes after second point -> matches second point
    const match = await findNearestPointByTimestamp(baseTs + 16 * 60_000, 20 * 60_000);
    expect(match).not.toBeNull();
    expect(match?.point.lat).toBeCloseTo(52.372, 4);

    // Photo taken 45 minutes later -> outside ±20m window
    const miss = await findNearestPointByTimestamp(baseTs + 55 * 60_000, 20 * 60_000);
    expect(miss).toBeNull();
  });

  it('exports and restores tracks, spatial cells, and photos cleanly via .veil.zip', async () => {
    const ts = Date.UTC(2025, 9, 1, 9, 30, 0);
    const pts = [
      { lat: 52.375, lng: 4.885, ts },
      { lat: 52.376, lng: 4.886, ts: ts + 60_000 },
    ];
    const cells = collectNewCellsFromPoints(pts, () => false);
    await appendLivePoints({ points: pts, source: 'demo', newCells: cells, distanceDeltaKm: 0.14 });

    await veilDb.photos.put({
      id: 'photo-1',
      filename: 'canal.jpg',
      lat: 52.375,
      lng: 4.885,
      takenAt: ts,
      matchSource: 'exif',
      width: 800,
      height: 600,
      blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
      thumbBlob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' }),
    });

    const archive = await exportVeilArchive();
    expect(archive.size).toBeGreaterThan(100);

    // Wipe DB completely and restore
    await clearAllData();
    expect((await loadStats()).cellCount).toBe(0);

    const restored = await importVeilArchive(archive);
    expect(restored.cellsMerged).toBe(cells.length);
    expect(restored.photosMerged).toBe(1);

    const statsAfter = await loadStats();
    expect(statsAfter.cellCount).toBe(cells.length);
    expect(statsAfter.photoCount).toBe(1);
    expect(statsAfter.totalDistanceKm).toBeCloseTo(0.14, 3);
  });
});
