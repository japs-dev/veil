import type { GpsPoint, TrackChunkRecord } from '../types';

const EARTH_RADIUS_M = 6371000;
const DEG_TO_RAD = Math.PI / 180;

/**
 * Great-circle Haversine distance in meters.
 */
export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLng = (lng2 - lng1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Adaptive urban-canyon GPS jitter filter.
 * - Always accepts the very first fix for immediate user feedback.
 * - Rejects subsequent fixes with accuracy > 50m.
 * - Requires movement >= max(5m, accuracy * 0.5) to prevent stationary drift spiderwebs.
 */
export function shouldAcceptGpsPoint(
  previous: GpsPoint | null,
  candidate: GpsPoint,
): { accept: boolean; distanceM: number; reason?: string } {
  if (!previous) {
    return { accept: true, distanceM: 0 };
  }

  const acc = candidate.accuracy ?? 15;
  if (acc > 50) {
    return { accept: false, distanceM: 0, reason: 'low_accuracy' };
  }

  const dist = haversineMeters(previous.lat, previous.lng, candidate.lat, candidate.lng);
  const minStep = Math.max(5, acc * 0.5);
  if (dist < minStep) {
    return { accept: false, distanceM: dist, reason: 'jitter' };
  }

  // Reject impossible teleport spikes (> 45 m/s ~ 162 km/h) over short live windows
  const dtSec = (candidate.ts - previous.ts) / 1000;
  if (dtSec > 0 && dtSec < 30 && dist / dtSec > 45) {
    return { accept: false, distanceM: dist, reason: 'spike' };
  }

  return { accept: true, distanceM: dist };
}

/**
 * Compute walked distance contribution in meters, ignoring inter-walk jumps (> 500m)
 * or unrealistic non-walking speeds (> 22 km/h when timestamps are available).
 */
export function walkedDistanceContributionM(prev: GpsPoint, curr: GpsPoint): number {
  const dist = haversineMeters(prev.lat, prev.lng, curr.lat, curr.lng);
  if (dist <= 0 || dist > 500) return 0;
  const dtSec = (curr.ts - prev.ts) / 1000;
  if (dtSec > 0) {
    const speedKmh = (dist / dtSec) * 3.6;
    if (speedKmh > 22) return 0;
  }
  return dist;
}

/**
 * Densify sparse walking segments (e.g. Google Timeline breadcrumbs 100-250m apart)
 * so the fog clears a continuous street path instead of disconnected dots.
 */
export function densifyWalkingSegment(
  a: GpsPoint,
  b: GpsPoint,
  stepMeters = 18,
): Array<{ lat: number; lng: number; ts: number }> {
  const dist = haversineMeters(a.lat, a.lng, b.lat, b.lng);
  if (dist < 28 || dist > 350) return [];

  const dtSec = Math.abs(b.ts - a.ts) / 1000;
  if (dtSec > 0) {
    const speedKmh = (dist / dtSec) * 3.6;
    if (speedKmh > 22) return [];
  }

  const steps = Math.min(25, Math.floor(dist / stepMeters));
  if (steps <= 1) return [];

  const out: Array<{ lat: number; lng: number; ts: number }> = [];
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    out.push({
      lat: a.lat + (b.lat - a.lat) * t,
      lng: a.lng + (b.lng - a.lng) * t,
      ts: Math.round(a.ts + (b.ts - a.ts) * t),
    });
  }
  return out;
}

export function formatDayKey(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '1970-01-01';
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Pack GPS points into a compact Float64Array ArrayBuffer: [lat, lng, ts, ...].
 */
export function packTrackPoints(points: GpsPoint[]): ArrayBuffer {
  const arr = new Float64Array(points.length * 3);
  for (let i = 0; i < points.length; i++) {
    const o = i * 3;
    arr[o] = points[i].lat;
    arr[o + 1] = points[i].lng;
    arr[o + 2] = points[i].ts;
  }
  return arr.buffer;
}

export function unpackTrackPoints(buffer: ArrayBuffer): GpsPoint[] {
  const arr = new Float64Array(buffer);
  const count = Math.floor(arr.length / 3);
  const out: GpsPoint[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    out[i] = { lat: arr[o], lng: arr[o + 1], ts: arr[o + 2] };
  }
  return out;
}

/**
 * Serialize stored track chunks into a standard GPX 1.1 document.
 */
export function serializeChunksToGpx(chunks: TrackChunkRecord[]): string {
  const sorted = [...chunks].sort((a, b) => a.startTs - b.startTs);
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="VEIL" xmlns="http://www.topografix.com/GPX/1/1">',
    '  <metadata>',
    '    <name>VEIL Exploration Export</name>',
    `    <time>${new Date().toISOString()}</time>`,
    '  </metadata>',
  ];

  for (const chunk of sorted) {
    const pts = unpackTrackPoints(chunk.data);
    if (pts.length === 0) continue;
    lines.push('  <trk>');
    lines.push(`    <name>VEIL ${chunk.dayKey} (${chunk.source})</name>`);
    lines.push('    <trkseg>');
    for (const p of pts) {
      const iso = new Date(p.ts).toISOString();
      lines.push(
        `      <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}"><time>${iso}</time></trkpt>`,
      );
    }
    lines.push('    </trkseg>');
    lines.push('  </trk>');
  }

  lines.push('</gpx>');
  return lines.join('\n');
}
