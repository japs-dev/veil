import type { GpsPoint, ImportOptions, SpatialCellRecord, TrackChunkRecord } from '../types';
import { snapToCell } from '../engine/spatialGrid';
import {
  densifyWalkingSegment,
  formatDayKey,
  packTrackPoints,
  walkedDistanceContributionM,
} from '../utils/geo';

const WALKING_TYPES = new Set([
  'WALKING',
  'RUNNING',
  'ON_FOOT',
  'ON FOOT',
  'HIKING',
  'WALK',
  'RUN',
]);

const NON_WALKING_TYPES = new Set([
  'IN_PASSENGER_VEHICLE',
  'IN PASSENGER VEHICLE',
  'IN_VEHICLE',
  'IN VEHICLE',
  'DRIVING',
  'FLYING',
  'IN_TRAIN',
  'IN TRAIN',
  'IN_SUBWAY',
  'IN SUBWAY',
  'IN_BUS',
  'IN BUS',
  'IN_TRAM',
  'IN TRAM',
  'IN_FERRY',
  'IN FERRY',
  'CYCLING',
  'ON_BICYCLE',
  'ON BICYCLE',
  'MOTORCYCLING',
  'BOATING',
  'SAILING',
  'SKIING',
  'IN_GONDOLA_LIFT',
  'IN_RAIL_VEHICLE',
  'IN_ROAD_VEHICLE',
]);

export function normalizeActivityType(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toUpperCase().replace(/\s+/g, '_');
}

export function isWalkingActivity(raw: unknown): boolean {
  const norm = normalizeActivityType(raw);
  return WALKING_TYPES.has(norm);
}

export function isNonWalkingActivity(raw: unknown): boolean {
  const norm = normalizeActivityType(raw);
  return NON_WALKING_TYPES.has(norm);
}

/**
 * Parse lat/lng from any Google Timeline string format:
 * - "35.655000°, 139.796000°" (Android on-device Timeline.json)
 * - "geo:35.655000,139.796000" (iOS on-device Timeline)
 * - "35.655, 139.796"
 */
export function parseLatLngString(input: unknown): { lat: number; lng: number } | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim().replace(/^geo:/i, '').replace(/°/g, '');
  const parts = cleaned.split(',');
  if (parts.length < 2) return null;
  const lat = Number.parseFloat(parts[0].trim());
  const lng = Number.parseFloat(parts[1].trim());
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

function parseTimestamp(input: unknown): number {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return input > 1e12 ? input : input * 1000;
  }
  if (typeof input === 'string') {
    if (/^\d+$/.test(input)) {
      const n = Number(input);
      return n > 1e12 ? n : n * 1000;
    }
    const ms = Date.parse(input);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

interface TimeInterval {
  start: number;
  end: number;
  kind: 'walk' | 'non_walk';
}

function classifyTimestamp(ts: number, intervals: TimeInterval[]): 'walk' | 'non_walk' | 'unknown' {
  if (intervals.length === 0 || ts <= 0) return 'unknown';
  // Binary search on intervals sorted by start
  let lo = 0;
  let hi = intervals.length - 1;
  let result: 'walk' | 'non_walk' | 'unknown' = 'unknown';

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (intervals[mid].start <= ts) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  // Scan nearby intervals backwards to cover overlapping ranges
  for (let i = Math.min(intervals.length - 1, lo); i >= Math.max(0, lo - 12); i--) {
    const iv = intervals[i];
    if (ts >= iv.start && ts <= iv.end) {
      if (iv.kind === 'non_walk') return 'non_walk';
      result = 'walk';
    }
  }
  return result;
}

/**
 * Streaming JSON array-element scanner.
 * Iterates over individual objects inside root arrays `[ {...} ]` OR named top-level arrays
 * (`semanticSegments`, `rawSignals`, `locations`) without ever loading the full file into RAM.
 */
async function streamJsonArrayObjects(
  stream: ReadableStream<Uint8Array>,
  totalBytes: number,
  onObject: (arrayName: string, obj: Record<string, unknown>) => void,
  onBytesRead?: (bytesRead: number) => void,
): Promise<{ rootIsArray: boolean }> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');

  let rootType: 'unknown' | 'array' | 'object' = 'unknown';
  let inString = false;
  let escaped = false;
  let braceDepth = 0;
  let bracketDepth = 0;

  let capturingKey = false;
  let keyBuf = '';
  let lastRootKey = '';
  let activeArrayName: string | null = null;
  let itemStartDepth = -1;
  let itemBuf = '';
  let bytesRead = 0;

  const TARGET_ARRAYS = new Set(['semanticSegments', 'rawSignals', 'locations']);

  const processText = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];

      if (itemStartDepth !== -1) {
        itemBuf += ch;
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }
        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          braceDepth++;
        } else if (ch === '}') {
          braceDepth--;
          if (braceDepth === itemStartDepth) {
            let parsed: Record<string, unknown> | null = null;
            try {
              parsed = JSON.parse(itemBuf) as Record<string, unknown>;
            } catch {
              // Skip malformed item gracefully
            }
            itemBuf = '';
            itemStartDepth = -1;
            if (parsed) {
              onObject(activeArrayName ?? 'root', parsed);
            }
          }
        }
        continue;
      }

      if (inString) {
        if (escaped) {
          escaped = false;
          if (capturingKey) keyBuf += ch;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
          if (capturingKey) {
            lastRootKey = keyBuf;
            keyBuf = '';
            capturingKey = false;
          }
        } else if (capturingKey) {
          keyBuf += ch;
        }
        continue;
      }

      if (rootType === 'unknown') {
        if (ch === '[') {
          rootType = 'array';
          bracketDepth = 1;
          activeArrayName = 'root';
          continue;
        }
        if (ch === '{') {
          rootType = 'object';
          braceDepth = 1;
          continue;
        }
        continue;
      }

      if (ch === '"') {
        inString = true;
        if (rootType === 'object' && braceDepth === 1 && bracketDepth === 0) {
          capturingKey = true;
          keyBuf = '';
        }
      } else if (ch === '[') {
        bracketDepth++;
        if (rootType === 'object' && braceDepth === 1 && bracketDepth === 1) {
          activeArrayName = TARGET_ARRAYS.has(lastRootKey) ? lastRootKey : null;
        }
      } else if (ch === ']') {
        bracketDepth--;
        if (rootType === 'object' && braceDepth === 1 && bracketDepth === 0) {
          activeArrayName = null;
        }
      } else if (ch === '{') {
        const insideTargetArray =
          (rootType === 'array' && bracketDepth === 1 && braceDepth === 0) ||
          (rootType === 'object' && braceDepth === 1 && bracketDepth === 1 && activeArrayName !== null);

        if (insideTargetArray) {
          itemStartDepth = braceDepth;
          braceDepth++;
          itemBuf = '{';
        } else {
          braceDepth++;
        }
      } else if (ch === '}') {
        braceDepth--;
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytesRead += value.byteLength;
    processText(decoder.decode(value, { stream: true }));
    if (onBytesRead && totalBytes > 0) {
      onBytesRead(bytesRead);
    }
  }
  const tail = decoder.decode();
  if (tail) processText(tail);

  const getRootIsArray = (): boolean => rootType === 'array';
  return { rootIsArray: getRootIsArray() };
}

export interface StreamImportCallbacks {
  onProgress: (stage: 'reading' | 'parsing' | 'saving', percent: number, pointsFound: number, cellsFound: number, detail: string) => void;
  onBatch: (batch: {
    chunks: Omit<TrackChunkRecord, 'id'>[];
    cells: SpatialCellRecord[];
    distanceDeltaKm: number;
  }) => void;
}

export interface StreamImportResult {
  format: string;
  totalPoints: number;
  totalCells: number;
  distanceDeltaKm: number;
  skippedNonWalking: number;
}

const BATCH_POINT_LIMIT = 5000;

/**
 * Stream-parse a Google Timeline (.json), Legacy Takeout Records.json, or GPX (.gpx) File/Blob
 * with constant low memory (< 30MB even on 200MB files).
 */
export async function streamParseLocationFile(
  file: Blob & { name?: string },
  options: ImportOptions,
  callbacks: StreamImportCallbacks,
): Promise<StreamImportResult> {
  const totalBytes = file.size || 1;
  const nameLower = (file.name ?? '').toLowerCase();

  // Sniff format from initial 256 bytes
  const headText = await file.slice(0, 256).text();
  const trimmedHead = headText.trimStart();
  const isGpx = nameLower.endsWith('.gpx') || trimmedHead.startsWith('<');

  if (isGpx) {
    return parseGpxStream(file, totalBytes, options, callbacks);
  }
  return parseJsonTimelineStream(file, totalBytes, options, callbacks);
}

class BatchAccumulator {
  private byDay = new Map<string, GpsPoint[]>();
  private cellMap = new Map<number, SpatialCellRecord>();
  private seenGlobalCells = new Set<number>();
  private bufferedPoints = 0;
  private batchDistanceM = 0;
  private lastPoint: GpsPoint | null = null;

  totalPoints = 0;
  totalCells = 0;
  totalDistanceKm = 0;
  skippedNonWalking = 0;

  private source: TrackChunkRecord['source'];
  private onBatch: StreamImportCallbacks['onBatch'];

  constructor(source: TrackChunkRecord['source'], onBatch: StreamImportCallbacks['onBatch']) {
    this.source = source;
    this.onBatch = onBatch;
  }

  setSource(source: TrackChunkRecord['source']): void {
    this.source = source;
  }

  resetTrackChain(): void {
    this.lastPoint = null;
  }

  addPoint(lat: number, lng: number, ts: number, applySpeedFilter: boolean): void {
    const safeTs = ts > 0 ? ts : Date.now();
    const pt: GpsPoint = { lat, lng, ts: safeTs };

    if (this.lastPoint) {
      const distM = walkedDistanceContributionM(this.lastPoint, pt);
      if (applySpeedFilter && distM === 0) {
        const dtSec = Math.abs(pt.ts - this.lastPoint.ts) / 1000;
        if (dtSec > 0 && dtSec < 3600) {
          // High speed jump -> break chain without connecting dots
          this.lastPoint = pt;
          this.recordSingleCell(pt);
          this.pushPoint(pt);
          return;
        }
      }
      this.batchDistanceM += distM;

      // Densify sparse walking segments (30m-350m) so fog clears continuous streets
      const interp = densifyWalkingSegment(this.lastPoint, pt);
      for (let i = 0; i < interp.length; i++) {
        this.recordSingleCell(interp[i]);
      }
    }

    this.recordSingleCell(pt);
    this.pushPoint(pt);
    this.lastPoint = pt;

    if (this.bufferedPoints >= BATCH_POINT_LIMIT) {
      this.flush();
    }
  }

  private recordSingleCell(pt: { lat: number; lng: number; ts: number }): void {
    const snapped = snapToCell(pt.lat, pt.lng);
    if (this.seenGlobalCells.has(snapped.key)) return;
    this.seenGlobalCells.add(snapped.key);
    this.totalCells++;
    this.cellMap.set(snapped.key, {
      key: snapped.key,
      lat: snapped.centerLat,
      lng: snapped.centerLng,
      firstVisitTs: pt.ts,
    });
  }

  private pushPoint(pt: GpsPoint): void {
    const dayKey = formatDayKey(pt.ts);
    let list = this.byDay.get(dayKey);
    if (!list) {
      list = [];
      this.byDay.set(dayKey, list);
    }
    list.push(pt);
    this.bufferedPoints++;
    this.totalPoints++;
  }

  flush(): void {
    if (this.bufferedPoints === 0 && this.cellMap.size === 0) return;
    const chunks: Omit<TrackChunkRecord, 'id'>[] = [];
    for (const [dayKey, pts] of this.byDay.entries()) {
      if (pts.length === 0) continue;
      pts.sort((a, b) => a.ts - b.ts);
      chunks.push({
        dayKey,
        source: this.source,
        startTs: pts[0].ts,
        endTs: pts[pts.length - 1].ts,
        pointCount: pts.length,
        data: packTrackPoints(pts),
      });
    }
    const cells = Array.from(this.cellMap.values());
    const distanceDeltaKm = this.batchDistanceM / 1000;
    this.totalDistanceKm += distanceDeltaKm;

    this.byDay.clear();
    this.cellMap.clear();
    this.bufferedPoints = 0;
    this.batchDistanceM = 0;

    this.onBatch({ chunks, cells, distanceDeltaKm });
  }
}

async function parseJsonTimelineStream(
  file: Blob,
  totalBytes: number,
  options: ImportOptions,
  callbacks: StreamImportCallbacks,
): Promise<StreamImportResult> {
  const intervals: TimeInterval[] = [];
  let detectedFormat = 'Google Timeline JSON';

  // Pass 1 (only when walkingOnly is enabled): collect activity time intervals across the file
  // so separate timelinePath segments can be accurately filtered regardless of JSON ordering.
  if (options.walkingOnly) {
    let lastReport = 0;
    callbacks.onProgress('reading', 2, 0, 0, 'Indexing activity intervals…');
    await streamJsonArrayObjects(
      file.stream(),
      totalBytes,
      (arrayName, obj) => {
        if (arrayName === 'locations') return;
        const act = obj.activity as Record<string, unknown> | undefined;
        if (!act) return;
        const top = act.topCandidate as Record<string, unknown> | undefined;
        const typeStr = top?.type;
        const start = parseTimestamp(obj.startTime);
        const end = parseTimestamp(obj.endTime);
        if (start > 0 && end >= start) {
          if (isWalkingActivity(typeStr)) {
            intervals.push({ start, end, kind: 'walk' });
          } else if (isNonWalkingActivity(typeStr)) {
            intervals.push({ start, end, kind: 'non_walk' });
          }
        }
      },
      (bytesRead) => {
        const now = performance.now();
        if (now - lastReport > 140) {
          lastReport = now;
          const pct = Math.min(30, Math.round((bytesRead / totalBytes) * 30));
          callbacks.onProgress('reading', pct, 0, 0, 'Indexing walking vs. transit intervals…');
        }
      },
    );
    intervals.sort((a, b) => a.start - b.start);
  }

  // Pass 2: stream all points/segments, filter, densify, and emit batched chunks + cells
  const acc = new BatchAccumulator('timeline', callbacks.onBatch);
  const progressBase = options.walkingOnly ? 30 : 0;
  const progressSpan = 100 - progressBase;
  let lastReport = 0;

  await streamJsonArrayObjects(
    file.stream(),
    totalBytes,
    (arrayName, obj) => {
      // 1. Legacy Google Takeout Records.json (`locations[]`)
      if (arrayName === 'locations') {
        detectedFormat = 'Legacy Google Takeout (Records.json)';
        acc.setSource('takeout');
        const latE7 = obj.latitudeE7;
        const lngE7 = obj.longitudeE7;
        if (typeof latE7 !== 'number' || typeof lngE7 !== 'number') return;

        if (options.walkingOnly && Array.isArray(obj.activity)) {
          const firstGroup = obj.activity[0] as Record<string, unknown> | undefined;
          const inner = firstGroup?.activity;
          if (Array.isArray(inner) && inner.length > 0) {
            const topType = (inner[0] as Record<string, unknown>)?.type;
            if (isNonWalkingActivity(topType)) {
              acc.skippedNonWalking++;
              acc.resetTrackChain();
              return;
            }
          }
        }

        const ts = parseTimestamp(obj.timestamp ?? obj.timestampMs);
        acc.addPoint(latE7 / 1e7, lngE7 / 1e7, ts, options.walkingOnly);
        return;
      }

      // 2. Android rawSignals[].position
      if (arrayName === 'rawSignals') {
        const pos = obj.position as Record<string, unknown> | undefined;
        if (!pos) return;
        const coords = parseLatLngString(pos.LatLng ?? pos.latLng ?? pos.point);
        if (!coords) return;
        const ts = parseTimestamp(pos.timestamp ?? obj.timestamp);
        if (options.walkingOnly && classifyTimestamp(ts, intervals) === 'non_walk') {
          acc.skippedNonWalking++;
          acc.resetTrackChain();
          return;
        }
        acc.addPoint(coords.lat, coords.lng, ts, options.walkingOnly);
        return;
      }

      // 3. New On-Device Timeline.json (`semanticSegments[]` on Android OR root array on iOS)
      detectedFormat = arrayName === 'root' ? 'iOS Timeline JSON' : 'Android Timeline.json';
      const segStart = parseTimestamp(obj.startTime);
      const segEnd = parseTimestamp(obj.endTime);

      // Check segment-level activity
      const activity = obj.activity as Record<string, unknown> | undefined;
      if (activity) {
        const top = activity.topCandidate as Record<string, unknown> | undefined;
        const actType = top?.type;
        if (options.walkingOnly && !isWalkingActivity(actType)) {
          acc.skippedNonWalking++;
          acc.resetTrackChain();
          return;
        }
        // Extract start/end coordinates of walking activity if present
        const startCoords = parseLatLngString(
          (activity.start as Record<string, unknown> | undefined)?.latLng ?? activity.start,
        );
        const endCoords = parseLatLngString(
          (activity.end as Record<string, unknown> | undefined)?.latLng ?? activity.end,
        );
        acc.resetTrackChain();
        if (startCoords) acc.addPoint(startCoords.lat, startCoords.lng, segStart, false);
        if (endCoords) acc.addPoint(endCoords.lat, endCoords.lng, segEnd || segStart, false);
      }

      // Check timelinePath[] breadcrumbs
      if (Array.isArray(obj.timelinePath)) {
        acc.resetTrackChain();
        for (let i = 0; i < obj.timelinePath.length; i++) {
          const step = obj.timelinePath[i] as Record<string, unknown>;
          const coords = parseLatLngString(step.point);
          if (!coords) continue;

          let ts = parseTimestamp(step.time);
          if (ts === 0 && segStart > 0 && typeof step.durationMinutesOffsetFromStartTime === 'string') {
            ts = segStart + Number.parseFloat(step.durationMinutesOffsetFromStartTime) * 60_000;
          }
          if (ts === 0) ts = segStart;

          if (options.walkingOnly) {
            const cls = classifyTimestamp(ts, intervals);
            if (cls === 'non_walk') {
              acc.skippedNonWalking++;
              acc.resetTrackChain();
              continue;
            }
          }
          acc.addPoint(coords.lat, coords.lng, ts, options.walkingOnly);
        }
      }

      // Check visits
      const visit = obj.visit as Record<string, unknown> | undefined;
      if (visit && options.includeVisits) {
        const top = visit.topCandidate as Record<string, unknown> | undefined;
        const locObj = top?.placeLocation;
        const coords =
          parseLatLngString(
            typeof locObj === 'string'
              ? locObj
              : (locObj as Record<string, unknown> | undefined)?.latLng,
          );
        if (coords) {
          acc.resetTrackChain();
          acc.addPoint(coords.lat, coords.lng, segStart, false);
          acc.resetTrackChain();
        }
      }
    },
    (bytesRead) => {
      const now = performance.now();
      if (now - lastReport > 140) {
        lastReport = now;
        const pct = Math.min(99, progressBase + Math.round((bytesRead / totalBytes) * progressSpan));
        callbacks.onProgress(
          'parsing',
          pct,
          acc.totalPoints,
          acc.totalCells,
          `Parsed ${acc.totalPoints.toLocaleString()} points…`,
        );
      }
    },
  );

  acc.flush();
  return {
    format: detectedFormat,
    totalPoints: acc.totalPoints,
    totalCells: acc.totalCells,
    distanceDeltaKm: acc.totalDistanceKm,
    skippedNonWalking: acc.skippedNonWalking,
  };
}

async function parseGpxStream(
  file: Blob,
  totalBytes: number,
  options: ImportOptions,
  callbacks: StreamImportCallbacks,
): Promise<StreamImportResult> {
  const reader = file.stream().getReader();
  const decoder = new TextDecoder('utf-8');
  const acc = new BatchAccumulator('gpx', callbacks.onBatch);

  let carry = '';
  let bytesRead = 0;
  let lastReport = 0;

  const trkptRegex =
    /<(?:trkpt|rtept|wpt)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:trkpt|rtept|wpt)>)/gi;
  const latRegex = /\blat=["']([^"']+)["']/i;
  const lonRegex = /\blon=["']([^"']+)["']/i;
  const timeRegex = /<time>([^<]+)<\/time>/i;

  const consumeChunk = (chunkText: string, isFinal: boolean) => {
    const combined = carry + chunkText;
    // Detect segment boundaries so separate tracks don't bridge
    const splitPoint = isFinal
      ? combined.length
      : Math.max(
          combined.lastIndexOf('</trkpt>'),
          combined.lastIndexOf('</rtept>'),
          combined.lastIndexOf('</wpt>'),
          combined.lastIndexOf('/>'),
        );

    const processable = splitPoint > 0 ? combined.slice(0, splitPoint + 8) : isFinal ? combined : '';
    carry = splitPoint > 0 ? combined.slice(splitPoint + 8) : isFinal ? '' : combined;

    if (!processable) return;

    // Split on </trkseg> to avoid drawing straight lines between separate GPX segments
    const segments = processable.split(/<\/trkseg>/i);
    for (let s = 0; s < segments.length; s++) {
      if (s > 0) acc.resetTrackChain();
      const seg = segments[s];
      trkptRegex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = trkptRegex.exec(seg)) !== null) {
        const attrs = match[1];
        const body = match[2] ?? '';
        const latM = latRegex.exec(attrs);
        const lonM = lonRegex.exec(attrs);
        if (!latM || !lonM) continue;
        const lat = Number.parseFloat(latM[1]);
        const lng = Number.parseFloat(lonM[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        const timeM = timeRegex.exec(body);
        const ts = timeM ? parseTimestamp(timeM[1]) : Date.now();
        acc.addPoint(lat, lng, ts, options.walkingOnly);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytesRead += value.byteLength;
    consumeChunk(decoder.decode(value, { stream: true }), false);
    const now = performance.now();
    if (now - lastReport > 140) {
      lastReport = now;
      const pct = Math.min(99, Math.round((bytesRead / totalBytes) * 100));
      callbacks.onProgress(
        'parsing',
        pct,
        acc.totalPoints,
        acc.totalCells,
        `Parsed ${acc.totalPoints.toLocaleString()} GPX points…`,
      );
    }
  }
  consumeChunk(decoder.decode(), true);
  acc.flush();

  return {
    format: 'GPX Track',
    totalPoints: acc.totalPoints,
    totalCells: acc.totalCells,
    distanceDeltaKm: acc.totalDistanceKm,
    skippedNonWalking: acc.skippedNonWalking,
  };
}
