import { describe, expect, it } from 'vitest';
import {
  densifyWalkingSegment,
  haversineMeters,
  packTrackPoints,
  serializeChunksToGpx,
  shouldAcceptGpsPoint,
  unpackTrackPoints,
} from './geo';
import { adjustTimestampForTimezone, parseExifOffsetMinutes } from './image';

describe('geo utilities', () => {
  it('computes accurate Haversine distances', () => {
    // ~1.0 km north in Amsterdam
    const d = haversineMeters(52.37, 4.89, 52.379, 4.89);
    expect(d).toBeGreaterThan(990);
    expect(d).toBeLessThan(1010);
  });

  it('enforces adaptive urban-canyon GPS jitter filtering', () => {
    const first = { lat: 52.37, lng: 4.89, ts: 1000, accuracy: 80 };
    // Always accept first fix for instant user feedback
    expect(shouldAcceptGpsPoint(null, first).accept).toBe(true);

    // Reject poor accuracy (> 50m) on subsequent fixes
    expect(
      shouldAcceptGpsPoint(first, { lat: 52.371, lng: 4.89, ts: 5000, accuracy: 65 }).accept,
    ).toBe(false);

    // Reject jitter smaller than max(5m, accuracy * 0.5)
    expect(
      shouldAcceptGpsPoint(first, { lat: 52.37005, lng: 4.89, ts: 5000, accuracy: 30 }).accept,
    ).toBe(false);

    // Accept genuine ~22m walking step with 12m accuracy
    const good = shouldAcceptGpsPoint(first, { lat: 52.3702, lng: 4.89, ts: 20_000, accuracy: 12 });
    expect(good.accept).toBe(true);
    expect(good.distanceM).toBeGreaterThan(20);
  });

  it('densifies sparse walking segments but skips high-speed transit jumps', () => {
    // 110m walk over 90s (~4.4 km/h) -> should interpolate intermediate points
    const walk = densifyWalkingSegment(
      { lat: 52.37, lng: 4.89, ts: 0 },
      { lat: 52.371, lng: 4.89, ts: 90_000 },
    );
    expect(walk.length).toBeGreaterThanOrEqual(4);

    // 110m in 3 seconds (~132 km/h train/car) -> must not interpolate
    const fast = densifyWalkingSegment(
      { lat: 52.37, lng: 4.89, ts: 0 },
      { lat: 52.371, lng: 4.89, ts: 3_000 },
    );
    expect(fast).toHaveLength(0);
  });

  it('packs/unpacks Float64 track chunks and serializes valid GPX 1.1', () => {
    const pts = [
      { lat: 52.3702, lng: 4.8952, ts: 1700000000000 },
      { lat: 52.3712, lng: 4.8962, ts: 1700000060000 },
    ];
    const buf = packTrackPoints(pts);
    expect(unpackTrackPoints(buf)).toEqual(pts);

    const gpx = serializeChunksToGpx([
      {
        dayKey: '2023-11-14',
        source: 'live',
        startTs: pts[0].ts,
        endTs: pts[1].ts,
        pointCount: 2,
        data: buf,
      },
    ]);
    expect(gpx).toContain('<gpx version="1.1"');
    expect(gpx).toContain('lat="52.370200" lon="4.895200"');
    expect(gpx).toContain('<time>2023-11-14T');
  });

  it('parses EXIF timezone offsets and adjusts naive camera timestamps', () => {
    expect(parseExifOffsetMinutes('+09:00')).toBe(540);
    expect(parseExifOffsetMinutes('-05:00')).toBe(-300);
    expect(parseExifOffsetMinutes('invalid')).toBeUndefined();

    // Verify adjusting a naive local timestamp by +9h vs UTC+0 shifts by exactly 9 hours
    const base = Date.UTC(2025, 4, 10, 12, 0, 0);
    const utc0 = adjustTimestampForTimezone(base, 0);
    const tokyo = adjustTimestampForTimezone(base, 540);
    expect(utc0 - tokyo).toBe(9 * 60 * 60 * 1000);
  });
});
