import KDBush from 'kdbush';
import type { SpatialCellRecord } from '../types';
import { lodForZoom, toLodCell, type LodLevel } from './spatialGrid';

interface LodLayer {
  keys: Set<number>;
  lngs: number[];
  lats: number[];
  index: KDBush | null;
  dirtyCount: number;
  /** Newly added points not yet baked into KDBush (for O(1) live GPS updates) */
  liveLngs: number[];
  liveLats: number[];
}

function createLodLayer(): LodLayer {
  return {
    keys: new Set<number>(),
    lngs: [],
    lats: [],
    index: null,
    dirtyCount: 0,
    liveLngs: [],
    liveLats: [],
  };
}

const LIVE_REBUILD_THRESHOLD = 400;

/**
 * In-memory 3-level LOD spatial index backed by KDBush.
 * Loads once on boot (~4MB for 500k cells) and answers viewport queries
 * synchronously in <0.5ms so FogOverlay stays locked at 60fps across all zooms.
 */
export class SpatialCellIndex {
  private layers: Record<LodLevel, LodLayer> = {
    0: createLodLayer(),
    1: createLodLayer(),
    2: createLodLayer(),
  };

  get count(): number {
    return this.layers[0].keys.size;
  }

  has(baseKey: number): boolean {
    return this.layers[0].keys.has(baseKey);
  }

  clear(): void {
    this.layers = {
      0: createLodLayer(),
      1: createLodLayer(),
      2: createLodLayer(),
    };
  }

  /**
   * Bulk load existing cells from IndexedDB and immediately build all 3 KDBush indexes.
   */
  loadBulk(cells: SpatialCellRecord[]): void {
    this.clear();
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      this.insertIntoLayer(0, c.key, c.lng, c.lat, false);
      const l1 = toLodCell(c.key, 1);
      this.insertIntoLayer(1, l1.key, l1.lng, l1.lat, false);
      const l2 = toLodCell(c.key, 2);
      this.insertIntoLayer(2, l2.key, l2.lng, l2.lat, false);
    }
    this.rebuildAll();
  }

  /**
   * Add a batch of newly imported or live cells.
   * Returns only the cells that were genuinely new (not previously visited).
   */
  addCells(cells: SpatialCellRecord[], rebuildImmediately = false): SpatialCellRecord[] {
    const added: SpatialCellRecord[] = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      if (this.layers[0].keys.has(c.key)) continue;
      added.push(c);
      this.insertIntoLayer(0, c.key, c.lng, c.lat, !rebuildImmediately);
      const l1 = toLodCell(c.key, 1);
      this.insertIntoLayer(1, l1.key, l1.lng, l1.lat, !rebuildImmediately);
      const l2 = toLodCell(c.key, 2);
      this.insertIntoLayer(2, l2.key, l2.lng, l2.lat, !rebuildImmediately);
    }

    if (added.length > 0) {
      if (rebuildImmediately || this.layers[0].dirtyCount >= LIVE_REBUILD_THRESHOLD) {
        this.rebuildAll();
      }
    }
    return added;
  }

  private insertIntoLayer(
    lod: LodLevel,
    key: number,
    lng: number,
    lat: number,
    appendToLiveBuffer: boolean,
  ): void {
    const layer = this.layers[lod];
    if (layer.keys.has(key)) return;
    layer.keys.add(key);
    layer.lngs.push(lng);
    layer.lats.push(lat);
    if (appendToLiveBuffer) {
      layer.liveLngs.push(lng);
      layer.liveLats.push(lat);
      layer.dirtyCount++;
    }
  }

  rebuildAll(): void {
    ([0, 1, 2] as LodLevel[]).forEach((lod) => {
      const layer = this.layers[lod];
      const n = layer.lngs.length;
      if (n === 0) {
        layer.index = null;
      } else {
        const tree = new KDBush(n, 64, Float64Array);
        for (let i = 0; i < n; i++) {
          tree.add(layer.lngs[i], layer.lats[i]);
        }
        tree.finish();
        layer.index = tree;
      }
      layer.liveLngs.length = 0;
      layer.liveLats.length = 0;
      layer.dirtyCount = 0;
    });
  }

  /**
   * Synchronously visit every cell within the padded geographic bounding box for the given zoom.
   * Uses a callback to avoid allocating temporary point arrays on every animation frame.
   */
  forEachInBounds(
    west: number,
    south: number,
    east: number,
    north: number,
    zoom: number,
    visitor: (lng: number, lat: number) => void,
  ): LodLevel {
    const lod = lodForZoom(zoom);
    const layer = this.layers[lod];
    if (layer.keys.size === 0) return lod;

    const queryBox = (minLng: number, maxLng: number) => {
      if (layer.index) {
        const ids = layer.index.range(minLng, south, maxLng, north);
        for (let i = 0; i < ids.length; i++) {
          const idx = ids[i];
          visitor(layer.lngs[idx], layer.lats[idx]);
        }
      }
      for (let i = 0; i < layer.liveLngs.length; i++) {
        const lng = layer.liveLngs[i];
        const lat = layer.liveLats[i];
        if (lng >= minLng && lng <= maxLng && lat >= south && lat <= north) {
          visitor(lng, lat);
        }
      }
    };

    // Handle antimeridian wrap cleanly
    if (west <= east) {
      queryBox(west, east);
    } else {
      queryBox(west, 180);
      queryBox(-180, east);
    }

    return lod;
  }
}
