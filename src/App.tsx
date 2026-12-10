import { useCallback, useRef, useState, type DragEvent } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { MapPin, X } from 'lucide-react';
import type { GpsPoint, ImportOptions, PhotoRecord } from './types';
import { useVeilData } from './hooks/useVeilData';
import { useGpsTracker } from './hooks/useGpsTracker';
import { useWalkSimulator } from './hooks/useWalkSimulator';
import { MapView } from './components/MapView';
import { FogOverlay } from './components/FogOverlay';
import { TopHud } from './components/TopHud';
import { BottomDock } from './components/BottomDock';
import { ImportModal } from './components/ImportModal';
import { PhotoLightbox } from './components/PhotoLightbox';
import { PhotoUploadModal } from './components/PhotoUploadModal';
import { DesktopDrawer } from './components/DesktopDrawer';

interface ToastState {
  id: number;
  message: string;
  tone: 'info' | 'warn' | 'error';
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export default function App() {
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);

  const [fogOpacity, setFogOpacity] = useState(58);
  const [importOpen, setImportOpen] = useState(false);
  const [photoUploadOpen, setPhotoUploadOpen] = useState(false);
  const [selectedPhoto, setSelectedPhoto] = useState<PhotoRecord | null>(null);
  const [relocatingPhoto, setRelocatingPhoto] = useState<PhotoRecord | null>(null);
  const [desktopDrawerOpen, setDesktopDrawerOpen] = useState(true);
  const [globalDragOver, setGlobalDragOver] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((message: string, tone: 'info' | 'warn' | 'error' = 'info') => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), message, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4200);
  }, []);

  const handleMapReady = useCallback((instance: MapLibreMap | null) => {
    mapRef.current = instance;
    setMap(instance);
  }, []);

  const veil = useVeilData();

  const flyTo = useCallback((lat: number, lng: number, zoom = 16) => {
    mapRef.current?.flyTo({
      center: [lng, lat],
      zoom,
      duration: 950,
      essential: true,
    });
  }, []);

  const getMapCenter = useCallback(() => {
    const c = mapRef.current?.getCenter();
    return c ? { lat: c.lat, lng: c.lng } : { lat: 52.3702, lng: 4.8952 };
  }, []);

  const gpsRef = useRef<{ updateNotif: (km: number, area: number) => void }>({
    updateNotif: () => {},
  });

  const handleLiveAcceptedPoint = useCallback(
    (point: GpsPoint, distanceM: number) => {
      void veil.recordPoint(point, distanceM, 'live').then((updated) => {
        gpsRef.current.updateNotif(updated.totalDistanceKm, updated.exploredAreaKm2);
      });
    },
    [veil.recordPoint],
  );

  const handleFirstLock = useCallback(
    (point: GpsPoint) => {
      flyTo(point.lat, point.lng, 16);
      showToast('GPS lock acquired — fog clearing active.', 'info');
    },
    [flyTo, showToast],
  );

  const gps = useGpsTracker({
    onAcceptedPoint: handleLiveAcceptedPoint,
    onFirstLock: handleFirstLock,
    onToast: showToast,
  });

  gpsRef.current.updateNotif = gps.updateAndroidNotification;

  const sim = useWalkSimulator({
    getStartCenter: getMapCenter,
    onSimulatedPoint: (point, distM) => {
      gps.setUserPosition(point);
      void veil.recordPoint(point, distM, 'sim');
    },
  });

  const handleToggleTrack = useCallback(() => {
    if (sim.isSimulating) sim.stopSimulation();
    if (gps.isTracking) {
      void gps.stopTracking();
      showToast('Tracking stopped.', 'info');
    } else {
      void gps.startTracking();
    }
  }, [gps, sim, showToast]);

  const handleToggleSimulate = useCallback(() => {
    if (gps.isTracking) {
      void gps.stopTracking();
    }
    sim.toggleSimulation();
  }, [gps, sim]);

  const handleCenter = useCallback(() => {
    if (gps.userPosition) {
      flyTo(gps.userPosition.lat, gps.userPosition.lng, 16);
      return;
    }
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const pt: GpsPoint = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            ts: pos.timestamp || Date.now(),
            accuracy: pos.coords.accuracy,
          };
          gps.setUserPosition(pt);
          flyTo(pt.lat, pt.lng, 16);
        },
        () => {
          showToast('Enable location access or start tracking to center on you.', 'warn');
        },
        { enableHighAccuracy: true, timeout: 8000 },
      );
    }
  }, [gps, flyTo, showToast]);

  const handleImportLocation = useCallback(
    async (file: File, options: ImportOptions) => {
      try {
        const res = await veil.importLocationFile(file, options);
        showToast(
          `Imported ${res.totalPoints.toLocaleString()} pts (+${res.addedCells.toLocaleString()} cells).`,
          'info',
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Import failed.', 'error');
      }
    },
    [veil, showToast],
  );

  const handleImportArchive = useCallback(
    async (file: File) => {
      try {
        const res = await veil.importArchiveFile(file);
        showToast(
          `Restored ${res.cellsMerged.toLocaleString()} cells & ${res.photosMerged} photos.`,
          'info',
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to restore .veil.zip.', 'error');
      }
    },
    [veil, showToast],
  );

  const handleExportGpx = useCallback(async () => {
    const blob = await veil.exportGpxFile();
    const date = new Date().toISOString().slice(0, 10);
    downloadBlob(blob, `veil-tracks-${date}.gpx`);
    showToast('Exported GPX tracks.', 'info');
  }, [veil, showToast]);

  const handleExportArchive = useCallback(async () => {
    const blob = await veil.exportArchiveFile();
    const date = new Date().toISOString().slice(0, 10);
    downloadBlob(blob, `veil-backup-${date}.veil.zip`);
    showToast('Exported portable .veil.zip archive.', 'info');
  }, [veil, showToast]);

  const handleLoadDemo = useCallback(async () => {
    const res = await veil.loadDemo();
    flyTo(res.center[1], res.center[0], 14.4);
    setImportOpen(false);
    showToast(`Loaded Amsterdam demo walk (${res.distanceKm.toFixed(2)} km).`, 'info');
  }, [veil, flyTo, showToast]);

  const handleUploadPhotos = useCallback(
    async (files: File[], manualOffsetMin?: number) => {
      const res = await veil.addPhotoFiles({
        files,
        livePosition: gps.userPosition,
        mapCenter: getMapCenter(),
        manualCameraOffsetMin: manualOffsetMin,
      });

      if (res.created.length > 0) {
        const first = res.created[0];
        flyTo(first.lat, first.lng, Math.max(15, mapRef.current?.getZoom() ?? 15));
        const matchSummary =
          res.created.length === 1
            ? `Pinned ${first.filename} (${first.matchSource})`
            : `Pinned ${res.created.length} photos`;
        showToast(matchSummary, 'info');
      }
      if (res.errors.length > 0) {
        showToast(res.errors[0], 'error');
      }
    },
    [veil, gps.userPosition, getMapCenter, flyTo, showToast],
  );

  const handleRelocateConfirm = useCallback(
    (lat: number, lng: number) => {
      if (!relocatingPhoto) return;
      const target = relocatingPhoto;
      setRelocatingPhoto(null);
      void veil.relocatePhoto(target.id, lat, lng).then(() => {
        showToast(`Relocated ${target.filename}.`, 'info');
      });
    },
    [relocatingPhoto, veil, showToast],
  );

  const handleGlobalDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setGlobalDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const images = files.filter((f) => f.type.startsWith('image/'));
    const dataFile = files.find((f) => /\.(json|gpx|zip)$/i.test(f.name));

    if (images.length > 0) {
      void handleUploadPhotos(images);
      return;
    }
    if (dataFile) {
      setImportOpen(true);
      if (dataFile.name.toLowerCase().endsWith('.zip')) {
        void handleImportArchive(dataFile);
      } else {
        void handleImportLocation(dataFile, { walkingOnly: true, includeVisits: true });
      }
    }
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-[#07080b]"
      onDragOver={(e) => {
        e.preventDefault();
        if (!importOpen) setGlobalDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setGlobalDragOver(false);
      }}
      onDrop={handleGlobalDrop}
    >
      <MapView
        onMapReady={handleMapReady}
        userPosition={gps.userPosition}
        photos={veil.photos}
        relocatingPhoto={relocatingPhoto}
        onSelectPhoto={setSelectedPhoto}
        onRelocateConfirm={handleRelocateConfirm}
        onToast={showToast}
      />

      <FogOverlay
        map={map}
        spatialIndex={veil.spatialIndex}
        fogOpacity={fogOpacity}
        fogVersion={veil.fogVersion}
      />

      <TopHud
        stats={veil.stats}
        badge={gps.badge}
        isSimulating={sim.isSimulating}
        desktopDrawerOpen={desktopDrawerOpen}
        onToggleDesktopDrawer={() => setDesktopDrawerOpen((v) => !v)}
      />

      {/* Relocate Pin mode banner */}
      {relocatingPhoto ? (
        <div className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-3">
          <div className="veil-glass pointer-events-auto flex items-center gap-3 rounded-full border-white/30 px-4 py-2 text-xs text-zinc-100 shadow-xl">
            <MapPin className="h-3.5 w-3.5 text-white" aria-hidden="true" />
            <span>Tap anywhere on the map to move &ldquo;{relocatingPhoto.filename}&rdquo;</span>
            <button
              type="button"
              onClick={() => setRelocatingPhoto(null)}
              aria-label="Cancel relocating pin"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/10 text-zinc-200 hover:bg-white/20 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}

      {/* Toast notification */}
      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-16 z-40 flex justify-center px-4"
        >
          <div
            className={`veil-glass rounded-full px-4 py-2 text-xs font-medium shadow-xl ${
              toast.tone === 'error'
                ? 'border-red-400/35 text-red-200'
                : toast.tone === 'warn'
                  ? 'border-amber-400/35 text-amber-200'
                  : 'border-white/20 text-zinc-100'
            }`}
          >
            {toast.message}
          </div>
        </div>
      ) : null}

      {/* Global desktop drag-and-drop overlay */}
      {globalDragOver ? (
        <div className="pointer-events-none fixed inset-4 z-50 flex items-center justify-center rounded-3xl border-2 border-dashed border-white/50 bg-black/75 backdrop-blur-md">
          <p className="text-sm font-medium tracking-wide text-zinc-100">
            Drop Timeline.json, GPX, .veil.zip, or Photos to import
          </p>
        </div>
      ) : null}

      <DesktopDrawer
        open={desktopDrawerOpen}
        stats={veil.stats}
        photos={veil.photos}
        onSelectPhoto={(p) => {
          flyTo(p.lat, p.lng, Math.max(15.5, mapRef.current?.getZoom() ?? 15.5));
          setSelectedPhoto(p);
        }}
        onOpenImport={() => setImportOpen(true)}
        onOpenPhotos={() => setPhotoUploadOpen(true)}
        onLoadDemo={handleLoadDemo}
      />

      <BottomDock
        fogOpacity={fogOpacity}
        onFogOpacityChange={setFogOpacity}
        isTracking={gps.isTracking}
        onToggleTrack={handleToggleTrack}
        isSimulating={sim.isSimulating}
        onToggleSimulate={handleToggleSimulate}
        wakeLockEnabled={gps.wakeLockEnabled}
        onToggleWakeLock={() => void gps.toggleWakeLock()}
        onOpenPhotos={() => setPhotoUploadOpen(true)}
        onOpenImport={() => setImportOpen(true)}
        onCenter={handleCenter}
        photoCount={veil.photos.length}
      />

      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        importStatus={veil.importStatus}
        storageInfo={veil.storageInfo}
        cellCount={veil.stats.cellCount}
        pointCount={veil.stats.pointCount}
        photoCount={veil.photos.length}
        onImportLocation={handleImportLocation}
        onImportArchive={handleImportArchive}
        onExportGpx={handleExportGpx}
        onExportArchive={handleExportArchive}
        onLoadDemo={handleLoadDemo}
        onResetAll={async () => {
          await veil.resetAllData();
          showToast('All local VEIL data cleared.', 'info');
        }}
      />

      <PhotoUploadModal
        open={photoUploadOpen}
        onClose={() => setPhotoUploadOpen(false)}
        onUploadFiles={handleUploadPhotos}
      />

      <PhotoLightbox
        photo={selectedPhoto}
        onClose={() => setSelectedPhoto(null)}
        onStartRelocate={(p) => setRelocatingPhoto(p)}
        onFlyTo={(lat, lng) => flyTo(lat, lng, 16.5)}
        onDelete={async (p) => {
          await veil.removePhoto(p);
          showToast(`Deleted ${p.filename}.`, 'info');
        }}
      />
    </div>
  );
}
