import { describe, expect, it } from 'vitest';
import {
  cellAreaKm2,
  lodForZoom,
  metersToPixels,
  packGridCoords,
  snapToCell,
  toLodCell,
  unpackGridCoords,
} from './spatialGrid';
import { SpatialCellIndex } from './spatialIndex';

describe('spatialGrid', () => {
  it('packs and unpacks positive and negative Mercator coordinates losslessly', () => {
    const cases: Array<[number, number]> = [
      [0, 0],
      [250_000, 340_000],
      [-980_000, -450_000],
      [1_001_000, -999_000],
    ];
    for (const [gx, gy] of cases) {
      const key = packGridCoords(gx, gy);
      expect(Number.isSafeInteger(key)).toBe(true);
      expect(unpackGridCoords(key)).toEqual([gx, gy]);
    }
  });

  it('computes latitude-corrected true ground area via cos(lat)', () => {
    const eqArea = cellAreaKm2(0); // 20m x 20m = 0.0004 km^2
    const amsArea = cellAreaKm2(52.37); // cos(52.37)^2 ~ 0.373
    expect(eqArea).toBeCloseTo(0.0004, 6);
    expect(amsArea).toBeCloseTo(0.0004 * Math.cos((52.37 * Math.PI) / 180) ** 2, 6);
    expect(amsArea).toBeLessThan(eqArea * 0.45);
  });

  it('deduplicates nearby points into the same base cell and derives coarser LODs', () => {
    const a = snapToCell(52.37021, 4.89516);
    const b = snapToCell(52.37022, 4.89517);
    expect(a.key).toBe(b.key);

    const l1 = toLodCell(a.key, 1);
    const l2 = toLodCell(a.key, 2);
    expect(Math.abs(l1.lat - a.centerLat)).toBeLessThan(0.01);
    expect(Math.abs(l2.lng - a.centerLng)).toBeLessThan(0.05);
  });

  it('selects appropriate LOD levels and converts meters to pixels', () => {
    expect(lodForZoom(16)).toBe(0);
    expect(lodForZoom(10)).toBe(1);
    expect(lodForZoom(5)).toBe(2);
    expect(metersToPixels(40, 52.37, 16)).toBeGreaterThan(20);
    expect(metersToPixels(40, 52.37, 5)).toBeLessThan(1);
  });

  it('queries viewport bounds synchronously across KDBush and live buffer', () => {
    const idx = new SpatialCellIndex();
    const ams = snapToCell(52.3702, 4.8952);
    const tokyo = snapToCell(35.6586, 139.7454);

    idx.loadBulk([
      { key: ams.key, lat: ams.centerLat, lng: ams.centerLng, firstVisitTs: 1000 },
    ]);
    // Add Tokyo via live buffer (without immediate KDBush rebuild)
    const added = idx.addCells(
      [{ key: tokyo.key, lat: tokyo.centerLat, lng: tokyo.centerLng, firstVisitTs: 2000 }],
      false,
    );
    expect(added).toHaveLength(1);
    expect(idx.count).toBe(2);

    const inAms: Array<[number, number]> = [];
    idx.forEachInBounds(4.8, 52.3, 5.0, 52.4, 15, (lng, lat) => inAms.push([lng, lat]));
    expect(inAms).toHaveLength(1);

    const inTokyo: Array<[number, number]> = [];
    idx.forEachInBounds(139.6, 35.5, 139.9, 35.8, 15, (lng, lat) => inTokyo.push([lng, lat]));
    expect(inTokyo).toHaveLength(1);
  });
});
