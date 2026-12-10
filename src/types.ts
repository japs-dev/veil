export interface GpsPoint {
  lat: number;
  lng: number;
  ts: number; // Unix epoch ms
  accuracy?: number;
}

export interface TrackChunkRecord {
  id?: number;
  dayKey: string; // YYYY-MM-DD (UTC)
  source: 'live' | 'sim' | 'timeline' | 'takeout' | 'gpx' | 'demo';
  startTs: number;
  endTs: number;
  pointCount: number;
  /** Packed Float64Array bytes: [lat, lng, ts, lat, lng, ts, ...] */
  data: ArrayBuffer;
}

export interface SpatialCellRecord {
  /** Encoded lossless integer key from Mercator (gx, gy) */
  key: number;
  lat: number;
  lng: number;
  firstVisitTs: number;
}

export interface PhotoRecord {
  id: string;
  filename: string;
  lat: number;
  lng: number;
  takenAt: number; // Unix epoch ms
  matchSource: 'exif' | 'timestamp' | 'live' | 'center' | 'manual';
  timezoneOffsetMin?: number;
  /** Native Capacitor file URI (on Android) or undefined (on Web) */
  filePath?: string;
  thumbPath?: string;
  /** Web IndexedDB binary blobs (undefined when stored on Capacitor Filesystem) */
  blob?: Blob;
  thumbBlob?: Blob;
  width: number;
  height: number;
}

export interface VeilMetaStats {
  id: 'stats';
  totalDistanceKm: number;
  exploredAreaKm2: number;
  cellCount: number;
  pointCount: number;
  photoCount: number;
  updatedAt: number;
}

export type GpsBadgeState =
  | { status: 'idle' }
  | { status: 'locating' }
  | { status: 'active'; accuracy: number; isBackground?: boolean }
  | { status: 'blocked'; reason: string };

export interface ImportOptions {
  walkingOnly: boolean;
  includeVisits: boolean;
}

export interface ImportProgressMessage {
  type: 'progress';
  stage: 'reading' | 'parsing' | 'saving';
  percent: number;
  pointsFound: number;
  cellsFound: number;
  detail: string;
}

export interface ImportBatchMessage {
  type: 'batch';
  chunks: Array<{
    dayKey: string;
    source: TrackChunkRecord['source'];
    startTs: number;
    endTs: number;
    pointCount: number;
    data: ArrayBuffer;
  }>;
  cells: SpatialCellRecord[];
  distanceDeltaKm: number;
}

export interface ImportDoneMessage {
  type: 'done';
  format: string;
  totalPoints: number;
  totalCells: number;
  distanceDeltaKm: number;
  skippedNonWalking: number;
}

export interface ImportErrorMessage {
  type: 'error';
  message: string;
}

export type ImportWorkerMessage =
  | ImportProgressMessage
  | ImportBatchMessage
  | ImportDoneMessage
  | ImportErrorMessage;
