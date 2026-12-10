import type { Map as MapLibreMap } from 'maplibre-gl';
import { metersToPixels, type LodLevel } from './spatialGrid';
import type { SpatialCellIndex } from './spatialIndex';

const BASE_FOG_RADIUS_M = 40;
const LOD_RADIUS_M: Record<LodLevel, number> = {
  0: BASE_FOG_RADIUS_M,
  1: 180,
  2: 1400,
};

const BRUSH_SIZE = 64;

/**
 * Create a cached offscreen radial-gradient brush sprite for fast destination-out stamping.
 * Significantly faster than ctx.arc() + radialGradient per cell while giving crisp-yet-soft fog edges.
 */
function createFogBrushCanvas(): HTMLCanvasElement {
  const brush = document.createElement('canvas');
  brush.width = BRUSH_SIZE;
  brush.height = BRUSH_SIZE;
  const ctx = brush.getContext('2d');
  if (ctx) {
    const half = BRUSH_SIZE / 2;
    const grad = ctx.createRadialGradient(half, half, half * 0.62, half, half, half);
    grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    grad.addColorStop(0.78, 'rgba(0, 0, 0, 0.92)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, BRUSH_SIZE, BRUSH_SIZE);
  }
  return brush;
}

export class FogRenderer {
  private brushCanvas: HTMLCanvasElement | null = null;

  private getBrush(): HTMLCanvasElement {
    if (!this.brushCanvas) {
      this.brushCanvas = createFogBrushCanvas();
    }
    return this.brushCanvas;
  }

  /**
   * Render the fog-of-war veil onto the provided overlay canvas.
   * Safe to call before the map style has finished loading.
   */
  render(
    canvas: HTMLCanvasElement,
    map: MapLibreMap | null,
    index: SpatialCellIndex,
    opacityPercent: number,
  ): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;

    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const alpha = Math.max(0, Math.min(0.95, opacityPercent / 100));
    if (alpha <= 0.005) {
      ctx.restore();
      return;
    }

    // Fill veil layer
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgba(6, 7, 10, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);

    if (!map || index.count === 0) {
      ctx.restore();
      return;
    }

    const zoom = map.getZoom();
    const center = map.getCenter();
    const bounds = map.getBounds();

    // Pad bounds slightly so punch-out circles near viewport edges don't pop in/out
    const latSpan = Math.max(0.002, bounds.getNorth() - bounds.getSouth());
    const lngSpan = Math.max(0.002, bounds.getEast() - bounds.getWest());
    const padLat = latSpan * 0.12;
    const padLng = lngSpan * 0.12;

    const south = Math.max(-85, bounds.getSouth() - padLat);
    const north = Math.min(85, bounds.getNorth() + padLat);
    const west = bounds.getWest() - padLng;
    const east = bounds.getEast() + padLng;

    const brush = this.getBrush();
    ctx.globalCompositeOperation = 'destination-out';

    // Pre-compute screen radius based on LOD level
    const approxLod: LodLevel = zoom >= 12.2 ? 0 : zoom >= 8.2 ? 1 : 2;
    const rawRadiusPx = metersToPixels(LOD_RADIUS_M[approxLod], center.lat, zoom);
    // Clamp minimum pixel radius so explored cities remain visible when zoomed out to world view
    const minPx = approxLod === 2 ? 3.2 : approxLod === 1 ? 2.8 : 2.2;
    const radiusPx = Math.max(minPx, rawRadiusPx);
    const diameter = radiusPx * 2;

    index.forEachInBounds(west, south, east, north, zoom, (lng, lat) => {
      const pt = map.project([lng, lat]);
      if (
        pt.x < -diameter ||
        pt.x > width + diameter ||
        pt.y < -diameter ||
        pt.y > height + diameter
      ) {
        return;
      }
      ctx.drawImage(brush, pt.x - radiusPx, pt.y - radiusPx, diameter, diameter);
    });

    ctx.restore();
  }
}
