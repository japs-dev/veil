import { describe, expect, it } from 'vitest';
import {
  parseLatLngString,
  streamParseLocationFile,
} from './importParser';
import type { SpatialCellRecord } from '../types';

function makeBlob(content: string, name: string): Blob & { name: string } {
  const b = new Blob([content], { type: 'application/json' }) as Blob & { name: string };
  b.name = name;
  return b;
}

describe('streamParseLocationFile', () => {
  it('parses all Google Timeline coordinate string formats', () => {
    expect(parseLatLngString('35.655000°, 139.796000°')).toEqual({ lat: 35.655, lng: 139.796 });
    expect(parseLatLngString('geo:52.3702,4.8952')).toEqual({ lat: 52.3702, lng: 4.8952 });
    expect(parseLatLngString('-33.8688°, 151.2093°')).toEqual({ lat: -33.8688, lng: 151.2093 });
    expect(parseLatLngString('0, 0')).toBeNull();
  });

  it('filters Android Timeline.json car segments while preserving & densifying walking paths', async () => {
    const androidTimeline = JSON.stringify({
      semanticSegments: [
        {
          startTime: '2025-05-01T10:00:00Z',
          endTime: '2025-05-01T10:15:00Z',
          timelinePath: [
            { point: '52.370000°, 4.890000°', time: '2025-05-01T10:01:00Z' },
            { point: '52.371200°, 4.890000°', time: '2025-05-01T10:04:00Z' },
          ],
        },
        {
          startTime: '2025-05-01T10:00:00Z',
          endTime: '2025-05-01T10:15:00Z',
          activity: {
            topCandidate: { type: 'WALKING', probability: 0.95 },
          },
        },
        {
          startTime: '2025-05-01T11:00:00Z',
          endTime: '2025-05-01T11:30:00Z',
          timelinePath: [
            { point: '52.380000°, 4.900000°', time: '2025-05-01T11:05:00Z' },
            { point: '52.500000°, 5.100000°', time: '2025-05-01T11:20:00Z' },
          ],
        },
        {
          startTime: '2025-05-01T11:00:00Z',
          endTime: '2025-05-01T11:30:00Z',
          activity: {
            topCandidate: { type: 'IN_PASSENGER_VEHICLE', probability: 0.98 },
          },
        },
      ],
    });

    const cells: SpatialCellRecord[] = [];
    const res = await streamParseLocationFile(
      makeBlob(androidTimeline, 'Timeline.json'),
      { walkingOnly: true, includeVisits: true },
      {
        onProgress: () => {},
        onBatch: (b) => cells.push(...b.cells),
      },
    );

    expect(res.format).toBe('Android Timeline.json');
    expect(res.totalPoints).toBe(2);
    expect(res.skippedNonWalking).toBeGreaterThanOrEqual(2);
    // Densification over ~133m should produce more than 2 cells
    expect(cells.length).toBeGreaterThan(4);
  });

  it('parses iOS top-level array location-history.json with geo: coordinates', async () => {
    const iosTimeline = JSON.stringify([
      {
        startTime: '2025-06-01T08:00:00Z',
        endTime: '2025-06-01T08:10:00Z',
        activity: { topCandidate: { type: 'walking' } },
        timelinePath: [
          { point: 'geo:35.655000,139.796000', durationMinutesOffsetFromStartTime: '1' },
          { point: 'geo:35.655800,139.796000', durationMinutesOffsetFromStartTime: '3' },
        ],
      },
      {
        startTime: '2025-06-01T09:00:00Z',
        endTime: '2025-06-01T09:30:00Z',
        visit: { topCandidate: { placeLocation: 'geo:35.660000,139.700000' } },
      },
    ]);

    const res = await streamParseLocationFile(
      makeBlob(iosTimeline, 'location-history.json'),
      { walkingOnly: true, includeVisits: true },
      { onProgress: () => {}, onBatch: () => {} },
    );

    expect(res.format).toBe('iOS Timeline JSON');
    expect(res.totalPoints).toBe(3);
  });

  it('parses Legacy Google Takeout Records.json (E7 coordinates)', async () => {
    const legacy = JSON.stringify({
      locations: [
        { latitudeE7: 523700000, longitudeE7: 48950000, timestamp: '2022-04-12T12:00:00Z' },
        { latitudeE7: 523705000, longitudeE7: 48950000, timestamp: '2022-04-12T12:01:00Z' },
      ],
    });

    const res = await streamParseLocationFile(
      makeBlob(legacy, 'Records.json'),
      { walkingOnly: true, includeVisits: true },
      { onProgress: () => {}, onBatch: () => {} },
    );

    expect(res.format).toBe('Legacy Google Takeout (Records.json)');
    expect(res.totalPoints).toBe(2);
    expect(res.totalCells).toBeGreaterThanOrEqual(2);
  });

  it('parses GPX tracks and respects trkseg boundaries', async () => {
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1">
  <trk><trkseg>
    <trkpt lat="52.3700" lon="4.8950"><time>2025-07-01T10:00:00Z</time></trkpt>
    <trkpt lat="52.3706" lon="4.8950"><time>2025-07-01T10:01:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;

    const res = await streamParseLocationFile(
      makeBlob(gpx, 'morning-walk.gpx'),
      { walkingOnly: true, includeVisits: true },
      { onProgress: () => {}, onBatch: () => {} },
    );

    expect(res.format).toBe('GPX Track');
    expect(res.totalPoints).toBe(2);
    expect(res.distanceDeltaKm).toBeGreaterThan(0.05);
  });
});
