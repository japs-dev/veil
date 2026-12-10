import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  GpsPoint,
  ImportOptions,
  ImportProgressMessage,
  ImportWorkerMessage,
  PhotoRecord,
  VeilMetaStats,
} from '../types';
import {
  EMPTY_STATS,
  appendLivePoints,
  clearAllData,
  collectNewCellsFromPoints,
  commitImportBatch,
  getStorageEstimate,
  loadStats,
  recomputeAndSaveStats,
  requestPersistentStorage,
  veilDb,
} from '../db/veilDb';
import { SpatialCellIndex } from '../engine/spatialIndex';
import { densifyWalkingSegment, serializeChunksToGpx } from '../utils/geo';
import { generateDemoWalk } from '../utils/demoWalk';
import { exportVeilArchive, importVeilArchive } from '../utils/archive';
import { deletePhotoMedia, revokeAllCachedPhotoUrls } from '../platform/mediaStorage';
import { processAndPinPhoto } from '../utils/image';

export interface ImportStatus {
  active: boolean;
  stage: ImportProgressMessage['stage'] | 'done' | 'error';
  percent: number;
  pointsFound: number;
  cellsFound: number;
  detail: string;
}

export function useVeilData() {
  const spatialIndexRef = useRef<SpatialCellIndex>(new SpatialCellIndex());
  const lastLivePointRef = useRef<GpsPoint | null>(null);

  const [stats, setStats] = useState<VeilMetaStats>(EMPTY_STATS);
  const [photos, setPhotos] = useState<PhotoRecord[]>([]);
  const [fogVersion, setFogVersion] = useState(0);
  const [isReady, setIsReady] = useState(false);
  const [storageInfo, setStorageInfo] = useState<{
    usageBytes: number;
    quotaBytes: number;
  } | null>(null);
  const [importStatus, setImportStatus] = useState<ImportStatus | null>(null);

  const refreshStorageEstimate = useCallback(async () => {
    const est = await getStorageEstimate();
    setStorageInfo(est);
  }, []);

  const reloadFromDb = useCallback(async () => {
    const [loadedStats, allCells, allPhotos] = await Promise.all([
      loadStats(),
      veilDb.cells.toArray(),
      veilDb.photos.orderBy('takenAt').reverse().toArray(),
    ]);

    spatialIndexRef.current.loadBulk(allCells);
    setPhotos(allPhotos);

    // Sync cached stats if DB count diverges
    if (loadedStats.cellCount !== allCells.length || loadedStats.photoCount !== allPhotos.length) {
      const reconciled = await recomputeAndSaveStats();
      setStats(reconciled);
    } else {
      setStats(loadedStats);
    }

    setFogVersion((v) => v + 1);
    setIsReady(true);
    void refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  // Non-blocking boot: immediately hydrate IndexedDB state on mount without waiting for map load
  useEffect(() => {
    void requestPersistentStorage();
    void reloadFromDb();
    return () => {
      revokeAllCachedPhotoUrls();
    };
  }, [reloadFromDb]);

  const recordPoint = useCallback(
    async (point: GpsPoint, distanceM: number, source: 'live' | 'sim') => {
      const prev = lastLivePointRef.current;
      const toSnap: Array<{ lat: number; lng: number; ts: number }> = [point];
      if (prev) {
        const interp = densifyWalkingSegment(prev, point, 16);
        toSnap.push(...interp);
      }
      lastLivePointRef.current = point;

      const idx = spatialIndexRef.current;
      const newCells = collectNewCellsFromPoints(toSnap, (k) => idx.has(k));
      if (newCells.length > 0) {
        idx.addCells(newCells, false);
        setFogVersion((v) => v + 1);
      }

      const distanceDeltaKm = distanceM > 0 && distanceM <= 500 ? distanceM / 1000 : 0;
      const updated = await appendLivePoints({
        points: [point],
        source,
        newCells,
        distanceDeltaKm,
      });
      setStats(updated);
      return updated;
    },
    [],
  );

  const loadDemo = useCallback(async () => {
    const demo = generateDemoWalk();
    const idx = spatialIndexRef.current;
    const newCells = collectNewCellsFromPoints(demo.points, (k) => idx.has(k));
    if (newCells.length > 0) {
      idx.addCells(newCells, true);
      setFogVersion((v) => v + 1);
    }
    const updated = await appendLivePoints({
      points: demo.points,
      source: 'demo',
      newCells,
      distanceDeltaKm: demo.distanceKm,
    });
    setStats(updated);
    void refreshStorageEstimate();
    return { center: demo.center, addedCells: newCells.length, distanceKm: demo.distanceKm };
  }, [refreshStorageEstimate]);

  const importLocationFile = useCallback(
    (file: File, options: ImportOptions): Promise<{
      format: string;
      totalPoints: number;
      addedCells: number;
      distanceDeltaKm: number;
      skippedNonWalking: number;
    }> => {
      return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('../workers/importWorker.ts', import.meta.url), {
          type: 'module',
        });

        let pendingChain = Promise.resolve();
        let addedCellsTotal = 0;

        setImportStatus({
          active: true,
          stage: 'reading',
          percent: 1,
          pointsFound: 0,
          cellsFound: 0,
          detail: `Streaming ${file.name}…`,
        });

        worker.onmessage = (event: MessageEvent<ImportWorkerMessage>) => {
          const msg = event.data;

          if (msg.type === 'progress') {
            setImportStatus({
              active: true,
              stage: msg.stage,
              percent: msg.percent,
              pointsFound: msg.pointsFound,
              cellsFound: msg.cellsFound,
              detail: msg.detail,
            });
            return;
          }

          if (msg.type === 'batch') {
            pendingChain = pendingChain.then(async () => {
              const idx = spatialIndexRef.current;
              const trulyNew = idx.addCells(msg.cells, false);
              addedCellsTotal += trulyNew.length;
              const pointCountDelta = msg.chunks.reduce((sum, c) => sum + c.pointCount, 0);
              const updated = await commitImportBatch({
                chunks: msg.chunks,
                newCells: trulyNew,
                distanceDeltaKm: msg.distanceDeltaKm,
                pointCountDelta,
              });
              setStats(updated);
              setFogVersion((v) => v + 1);
            });
            return;
          }

          if (msg.type === 'done') {
            worker.terminate();
            void pendingChain
              .then(async () => {
                spatialIndexRef.current.rebuildAll();
                setFogVersion((v) => v + 1);
                await refreshStorageEstimate();
                setImportStatus({
                  active: false,
                  stage: 'done',
                  percent: 100,
                  pointsFound: msg.totalPoints,
                  cellsFound: addedCellsTotal,
                  detail: `Imported ${msg.format}: ${msg.totalPoints.toLocaleString()} pts, +${addedCellsTotal.toLocaleString()} new cells`,
                });
                resolve({
                  format: msg.format,
                  totalPoints: msg.totalPoints,
                  addedCells: addedCellsTotal,
                  distanceDeltaKm: msg.distanceDeltaKm,
                  skippedNonWalking: msg.skippedNonWalking,
                });
              })
              .catch(reject);
            return;
          }

          if (msg.type === 'error') {
            worker.terminate();
            setImportStatus({
              active: false,
              stage: 'error',
              percent: 0,
              pointsFound: 0,
              cellsFound: 0,
              detail: msg.message,
            });
            reject(new Error(msg.message));
          }
        };

        worker.onerror = (err) => {
          worker.terminate();
          const message = err.message || 'Import worker failed unexpectedly.';
          setImportStatus({
            active: false,
            stage: 'error',
            percent: 0,
            pointsFound: 0,
            cellsFound: 0,
            detail: message,
          });
          reject(new Error(message));
        };

        worker.postMessage({ file, options });
      });
    },
    [refreshStorageEstimate],
  );

  const exportGpxFile = useCallback(async () => {
    const chunks = await veilDb.trackChunks.toArray();
    const gpx = serializeChunksToGpx(chunks);
    return new Blob([gpx], { type: 'application/gpx+xml' });
  }, []);

  const exportArchiveFile = useCallback(async () => {
    return exportVeilArchive();
  }, []);

  const importArchiveFile = useCallback(
    async (file: File) => {
      setImportStatus({
        active: true,
        stage: 'saving',
        percent: 45,
        pointsFound: 0,
        cellsFound: 0,
        detail: `Restoring ${file.name}…`,
      });
      const res = await importVeilArchive(file);
      await reloadFromDb();
      setImportStatus({
        active: false,
        stage: 'done',
        percent: 100,
        pointsFound: res.chunksAdded,
        cellsFound: res.cellsMerged,
        detail: `Restored ${res.cellsMerged.toLocaleString()} cells & ${res.photosMerged} photos.`,
      });
      return res;
    },
    [reloadFromDb],
  );

  const addPhotoFiles = useCallback(
    async (params: {
      files: File[];
      livePosition: GpsPoint | null;
      mapCenter: { lat: number; lng: number };
      manualCameraOffsetMin?: number;
    }) => {
      const created: PhotoRecord[] = [];
      const errors: string[] = [];

      for (const file of params.files) {
        try {
          const rec = await processAndPinPhoto({
            file,
            livePosition: params.livePosition,
            mapCenter: params.mapCenter,
            manualCameraOffsetMin: params.manualCameraOffsetMin,
          });
          await veilDb.photos.put(rec);
          created.push(rec);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : `Failed to process ${file.name}`);
        }
      }

      if (created.length > 0) {
        const nextPhotos = await veilDb.photos.orderBy('takenAt').reverse().toArray();
        setPhotos(nextPhotos);
        const updatedStats = await recomputeAndSaveStats();
        setStats(updatedStats);
        void refreshStorageEstimate();
      }
      return { created, errors };
    },
    [refreshStorageEstimate],
  );

  const relocatePhoto = useCallback(async (id: string, lat: number, lng: number) => {
    await veilDb.photos.update(id, { lat, lng, matchSource: 'manual' });
    setPhotos((prev) =>
      prev.map((p) => (p.id === id ? { ...p, lat, lng, matchSource: 'manual' } : p)),
    );
  }, []);

  const removePhoto = useCallback(
    async (photo: PhotoRecord) => {
      await deletePhotoMedia(photo);
      await veilDb.photos.delete(photo.id);
      setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
      const updatedStats = await recomputeAndSaveStats();
      setStats(updatedStats);
      void refreshStorageEstimate();
    },
    [refreshStorageEstimate],
  );

  const resetAllData = useCallback(async () => {
    const existingPhotos = await veilDb.photos.toArray();
    await Promise.all(existingPhotos.map((p) => deletePhotoMedia(p)));
    await clearAllData();
    spatialIndexRef.current.clear();
    lastLivePointRef.current = null;
    setPhotos([]);
    setStats(EMPTY_STATS);
    setFogVersion((v) => v + 1);
    void refreshStorageEstimate();
  }, [refreshStorageEstimate]);

  return {
    spatialIndex: spatialIndexRef.current,
    stats,
    photos,
    fogVersion,
    isReady,
    storageInfo,
    importStatus,
    setImportStatus,
    recordPoint,
    loadDemo,
    importLocationFile,
    exportGpxFile,
    exportArchiveFile,
    importArchiveFile,
    addPhotoFiles,
    relocatePhoto,
    removePhoto,
    resetAllData,
  };
}
