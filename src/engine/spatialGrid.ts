const EARTH_RADIUS_M = 6378137;
const MAX_MERCATOR_LAT = 85.05112878;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Base Web Mercator cell step (~20m at equator, ~12-17m at mid-latitudes).
 * Produces isotropic square cells on both map & ground, well inside the 40m fog radius.
 */
export const CELL_STEP_MERC = 20;

/**
 * Lossless 44-bit integer packing for Mercator grid coordinates.
 * Max |gx| = ceil(20037508 / 20) = 1_001_876 < 1_500_000.
 */
const GRID_OFFSET = 1_500_000;
const GRID_STRIDE = 4_194_304; // 2^22

export type LodLevel = 0 | 1 | 2;

export const LOD_FACTOR: Record<LodLevel, number> = {
  0: 1, // ~15m (street level)
  1: 10, // ~150m (city level)
  2: 100, // ~1.5km (regional/world level)
};

export function clampLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

export function normalizeLng(lng: number): number {
  let n = lng;
  while (n > 180) n -= 360;
  while (n < -180) n += 360;
  return n;
}

export function latLngToMercator(lat: number, lng: number): [number, number] {
  const cLat = clampLat(lat);
  const nLng = normalizeLng(lng);
  const x = EARTH_RADIUS_M * nLng * DEG_TO_RAD;
  const y = EARTH_RADIUS_M * Math.log(Math.tan(Math.PI / 4 + (cLat * DEG_TO_RAD) / 2));
  return [x, y];
}

export function mercatorToLatLng(x: number, y: number): [number, number] {
  const lng = (x / EARTH_RADIUS_M) * RAD_TO_DEG;
  const lat = (2 * Math.atan(Math.exp(y / EARTH_RADIUS_M)) - Math.PI / 2) * RAD_TO_DEG;
  return [lat, lng];
}

export function packGridCoords(gx: number, gy: number): number {
  return (gx + GRID_OFFSET) * GRID_STRIDE + (gy + GRID_OFFSET);
}

export function unpackGridCoords(key: number): [number, number] {
  const uy = key % GRID_STRIDE;
  const ux = Math.floor(key / GRID_STRIDE);
  return [ux - GRID_OFFSET, uy - GRID_OFFSET];
}

/**
 * Snap a geographic coordinate to the base (L0) isotropic Web Mercator cell.
 */
export function snapToCell(lat: number, lng: number): {
  key: number;
  gx: number;
  gy: number;
  centerLat: number;
  centerLng: number;
} {
  const [x, y] = latLngToMercator(lat, lng);
  const gx = Math.floor(x / CELL_STEP_MERC);
  const gy = Math.floor(y / CELL_STEP_MERC);
  const key = packGridCoords(gx, gy);
  const [centerLat, centerLng] = mercatorToLatLng(
    (gx + 0.5) * CELL_STEP_MERC,
    (gy + 0.5) * CELL_STEP_MERC,
  );
  return { key, gx, gy, centerLat, centerLng };
}

/**
 * Derive a coarser LOD cell key + geographic center from an L0 key.
 */
export function toLodCell(
  baseKey: number,
  lod: LodLevel,
): { key: number; lat: number; lng: number } {
  const [gx0, gy0] = unpackGridCoords(baseKey);
  const factor = LOD_FACTOR[lod];
  const gx = Math.floor(gx0 / factor);
  const gy = Math.floor(gy0 / factor);
  const step = CELL_STEP_MERC * factor;
  const [lat, lng] = mercatorToLatLng((gx + 0.5) * step, (gy + 0.5) * step);
  return { key: packGridCoords(gx, gy), lat, lng };
}

/**
 * True ground area (km²) of a single base cell at the given latitude.
 * Accounts for Web Mercator scale distortion via cos(lat).
 */
export function cellAreaKm2(lat: number): number {
  const cosLat = Math.cos(clampLat(lat) * DEG_TO_RAD);
  const sideMeters = CELL_STEP_MERC * cosLat;
  return (sideMeters * sideMeters) / 1_000_000;
}

/**
 * Convert a ground radius in meters to screen CSS pixels at a given latitude & MapLibre zoom.
 * MapLibre uses 512px world tile convention (worldSize = 512 * 2^zoom).
 */
export function metersToPixels(meters: number, lat: number, zoom: number): number {
  const cosLat = Math.max(0.05, Math.cos(clampLat(lat) * DEG_TO_RAD));
  const metersPerPixel = (156543.03392 * cosLat) / Math.pow(2, zoom + 1);
  return meters / metersPerPixel;
}

/**
 * Select the optimal LOD level for a given MapLibre zoom level.
 */
export function lodForZoom(zoom: number): LodLevel {
  if (zoom >= 12.2) return 0;
  if (zoom >= 8.2) return 1;
  return 2;
}
