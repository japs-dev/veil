import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import type { PhotoRecord, SpatialCellRecord, TrackChunkRecord, VeilMetaStats } from '../types';
import { veilDb, recomputeAndSaveStats } from '../db/veilDb';
import { readPhotoBytes, savePhotoMedia } from '../platform/mediaStorage';

interface ArchiveManifest {
  version: 1;
  app: 'VEIL';
  exportedAt: string;
  stats: VeilMetaStats | null;
  chunks: Array<{
    file: string;
    dayKey: string;
    source: TrackChunkRecord['source'];
    startTs: number;
    endTs: number;
    pointCount: number;
  }>;
  cells: SpatialCellRecord[];
  photos: Array<{
    id: string;
    filename: string;
    lat: number;
    lng: number;
    takenAt: number;
    matchSource: PhotoRecord['matchSource'];
    timezoneOffsetMin?: number;
    width: number;
    height: number;
    fullFile?: string;
    thumbFile?: string;
  }>;
}

/**
 * Export complete local VEIL state (tracks, spatial cells, and binary photos)
 * into a portable .veil.zip archive for Android <-> Laptop transfer & backups.
 */
export async function exportVeilArchive(): Promise<Blob> {
  const [chunks, cells, photos, stats] = await Promise.all([
    veilDb.trackChunks.toArray(),
    veilDb.cells.toArray(),
    veilDb.photos.toArray(),
    veilDb.meta.get('stats'),
  ]);

  const files: Zippable = {};
  const manifestChunks: ArchiveManifest['chunks'] = [];

  for (let i = 0; i < chunks.length; i++) {
    const ch = chunks[i];
    const file = `tracks/chunk_${i}.bin`;
    files[file] = new Uint8Array(ch.data);
    manifestChunks.push({
      file,
      dayKey: ch.dayKey,
      source: ch.source,
      startTs: ch.startTs,
      endTs: ch.endTs,
      pointCount: ch.pointCount,
    });
  }

  const manifestPhotos: ArchiveManifest['photos'] = [];
  for (const photo of photos) {
    const [fullBytes, thumbBytes] = await Promise.all([
      readPhotoBytes(photo, 'full'),
      readPhotoBytes(photo, 'thumb'),
    ]);
    const fullFile = fullBytes ? `photos/${photo.id}.jpg` : undefined;
    const thumbFile = thumbBytes ? `photos/${photo.id}_thumb.jpg` : undefined;
    if (fullFile && fullBytes) files[fullFile] = [fullBytes, { level: 0 }]; // Already JPEG compressed
    if (thumbFile && thumbBytes) files[thumbFile] = [thumbBytes, { level: 0 }];

    manifestPhotos.push({
      id: photo.id,
      filename: photo.filename,
      lat: photo.lat,
      lng: photo.lng,
      takenAt: photo.takenAt,
      matchSource: photo.matchSource,
      timezoneOffsetMin: photo.timezoneOffsetMin,
      width: photo.width,
      height: photo.height,
      fullFile,
      thumbFile,
    });
  }

  const manifest: ArchiveManifest = {
    version: 1,
    app: 'VEIL',
    exportedAt: new Date().toISOString(),
    stats: stats ?? null,
    chunks: manifestChunks,
    cells,
    photos: manifestPhotos,
  };

  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  const zipped = zipSync(files, { level: 6 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return new Blob([copy.buffer], { type: 'application/zip' });
}

/**
 * Import (merge) a .veil.zip archive back into local storage on either Android or Laptop.
 */
export async function importVeilArchive(file: Blob): Promise<{
  chunksAdded: number;
  cellsMerged: number;
  photosMerged: number;
}> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const unzipped = unzipSync(bytes);
  const manifestBytes = unzipped['manifest.json'];
  if (!manifestBytes) {
    throw new Error('Invalid .veil.zip archive: missing manifest.json');
  }

  const manifest = JSON.parse(strFromU8(manifestBytes)) as ArchiveManifest;
  if (manifest.app !== 'VEIL' || manifest.version !== 1) {
    throw new Error('Unsupported VEIL archive format.');
  }

  const chunksToInsert: Omit<TrackChunkRecord, 'id'>[] = [];
  for (const ch of manifest.chunks ?? []) {
    const bin = unzipped[ch.file];
    if (!bin) continue;
    const copy = new Uint8Array(bin.byteLength);
    copy.set(bin);
    chunksToInsert.push({
      dayKey: ch.dayKey,
      source: ch.source,
      startTs: ch.startTs,
      endTs: ch.endTs,
      pointCount: ch.pointCount,
      data: copy.buffer,
    });
  }

  const photosToPut: PhotoRecord[] = [];
  for (const p of manifest.photos ?? []) {
    const fullBytes = p.fullFile ? unzipped[p.fullFile] : undefined;
    const thumbBytes = p.thumbFile ? unzipped[p.thumbFile] : undefined;
    let media: Pick<PhotoRecord, 'filePath' | 'thumbPath' | 'blob' | 'thumbBlob'> = {};
    if (fullBytes && thumbBytes) {
      const fullCopy = new Uint8Array(fullBytes.byteLength);
      fullCopy.set(fullBytes);
      const thumbCopy = new Uint8Array(thumbBytes.byteLength);
      thumbCopy.set(thumbBytes);
      media = await savePhotoMedia(
        p.id,
        new Blob([fullCopy.buffer], { type: 'image/jpeg' }),
        new Blob([thumbCopy.buffer], { type: 'image/jpeg' }),
      );
    }
    photosToPut.push({
      id: p.id,
      filename: p.filename,
      lat: p.lat,
      lng: p.lng,
      takenAt: p.takenAt,
      matchSource: p.matchSource,
      timezoneOffsetMin: p.timezoneOffsetMin,
      width: p.width,
      height: p.height,
      ...media,
    });
  }

  await veilDb.transaction(
    'rw',
    veilDb.trackChunks,
    veilDb.cells,
    veilDb.photos,
    veilDb.meta,
    async () => {
      if (chunksToInsert.length > 0) {
        await veilDb.trackChunks.bulkAdd(chunksToInsert as TrackChunkRecord[]);
      }
      if (manifest.cells?.length) {
        await veilDb.cells.bulkPut(manifest.cells);
      }
      if (photosToPut.length > 0) {
        await veilDb.photos.bulkPut(photosToPut);
      }
      if (manifest.stats) {
        const current = await veilDb.meta.get('stats');
        await veilDb.meta.put({
          id: 'stats',
          totalDistanceKm: Math.max(
            current?.totalDistanceKm ?? 0,
            manifest.stats.totalDistanceKm ?? 0,
          ),
          exploredAreaKm2: current?.exploredAreaKm2 ?? 0,
          cellCount: current?.cellCount ?? 0,
          pointCount: current?.pointCount ?? 0,
          photoCount: current?.photoCount ?? 0,
          updatedAt: Date.now(),
        });
      }
    },
  );

  await recomputeAndSaveStats();

  return {
    chunksAdded: chunksToInsert.length,
    cellsMerged: manifest.cells?.length ?? 0,
    photosMerged: photosToPut.length,
  };
}
