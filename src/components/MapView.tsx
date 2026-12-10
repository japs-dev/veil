import { useEffect, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import type { GpsPoint, PhotoRecord } from '../types';
import {
  OSM_RASTER_FALLBACK_STYLE,
  loadMonochromeDarkStyle,
} from '../utils/mapStyle';
import { getPhotoDisplayUrl } from '../platform/mediaStorage';

interface MapViewProps {
  onMapReady: (map: MapLibreMap | null) => void;
  userPosition: GpsPoint | null;
  photos: PhotoRecord[];
  relocatingPhoto: PhotoRecord | null;
  onSelectPhoto: (photo: PhotoRecord) => void;
  onRelocateConfirm: (lat: number, lng: number) => void;
  onToast: (message: string, tone?: 'info' | 'warn' | 'error') => void;
}

const DEFAULT_CENTER: [number, number] = [4.8952, 52.3702]; // Amsterdam default
const DEFAULT_ZOOM = 13.5;

const PHOTO_SOURCE_ID = 'veil-photos-source';
const CLUSTER_LAYER_ID = 'veil-photo-clusters';
const CLUSTER_COUNT_LAYER_ID = 'veil-photo-cluster-count';

export function MapView({
  onMapReady,
  userPosition,
  photos,
  relocatingPhoto,
  onSelectPhoto,
  onRelocateConfirm,
  onToast,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const photoMarkersRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const styleLoadedRef = useRef(false);
  const fellBackRef = useRef(false);

  const [useCssInvert, setUseCssInvert] = useState(false);

  const photosRef = useRef(photos);
  photosRef.current = photos;
  const relocatingRef = useRef(relocatingPhoto);
  relocatingRef.current = relocatingPhoto;
  const onSelectPhotoRef = useRef(onSelectPhoto);
  onSelectPhotoRef.current = onSelectPhoto;
  const onRelocateConfirmRef = useRef(onRelocateConfirm);
  onRelocateConfirmRef.current = onRelocateConfirm;

  const ensurePhotoClusterLayers = (map: MapLibreMap) => {
    if (!map.isStyleLoaded()) return;

    const geojson: GeoJSON.FeatureCollection<GeoJSON.Point> = {
      type: 'FeatureCollection',
      features: photosRef.current.map((p) => ({
        type: 'Feature',
        properties: { id: p.id },
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
      })),
    };

    const existing = map.getSource(PHOTO_SOURCE_ID) as GeoJSONSource | undefined;
    if (existing) {
      existing.setData(geojson);
      return;
    }

    map.addSource(PHOTO_SOURCE_ID, {
      type: 'geojson',
      data: geojson,
      cluster: true,
      clusterMaxZoom: 15,
      clusterRadius: 46,
    });

    map.addLayer({
      id: CLUSTER_LAYER_ID,
      type: 'circle',
      source: PHOTO_SOURCE_ID,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': '#18181b',
        'circle-stroke-color': '#e4e4e7',
        'circle-stroke-width': 2,
        'circle-radius': ['step', ['get', 'point_count'], 18, 10, 22, 50, 26],
      },
    });

    map.addLayer({
      id: CLUSTER_COUNT_LAYER_ID,
      type: 'symbol',
      source: PHOTO_SOURCE_ID,
      filter: ['has', 'point_count'],
      layout: {
        'text-field': ['concat', '+', ['get', 'point_count_abbreviated']],
        'text-size': 12,
        'text-font': ['Noto Sans Regular'],
      },
      paint: {
        'text-color': '#f4f4f5',
      },
    });
  };

  /**
   * Synchronize circular photo thumbnail markers for unclustered photo pins visible in viewport.
   * Clustered pins stay rendered inside MapLibre's GPU circle layer for 60fps scalability.
   */
  const syncUnclusteredPhotoMarkers = (map: MapLibreMap) => {
    const existingMarkers = photoMarkersRef.current;
    const photoById = new Map(photosRef.current.map((p) => [p.id, p]));

    let visibleUnclusteredIds: Set<string>;
    if (map.isStyleLoaded() && map.getSource(PHOTO_SOURCE_ID)) {
      const features = map.querySourceFeatures(PHOTO_SOURCE_ID, {
        filter: ['!', ['has', 'point_count']],
      });
      visibleUnclusteredIds = new Set<string>();
      for (const f of features) {
        const id = f.properties?.id;
        if (typeof id === 'string') visibleUnclusteredIds.add(id);
      }
    } else {
      // Fallback before style loads: show up to 30 pins in bounds
      const bounds = map.getBounds();
      visibleUnclusteredIds = new Set<string>();
      for (const p of photosRef.current) {
        if (
          p.lat >= bounds.getSouth() &&
          p.lat <= bounds.getNorth() &&
          p.lng >= bounds.getWest() &&
          p.lng <= bounds.getEast()
        ) {
          visibleUnclusteredIds.add(p.id);
          if (visibleUnclusteredIds.size >= 30) break;
        }
      }
    }

    // Remove markers that are no longer visible or are now inside a cluster
    for (const [id, marker] of existingMarkers.entries()) {
      if (!visibleUnclusteredIds.has(id) || !photoById.has(id)) {
        marker.remove();
        existingMarkers.delete(id);
      }
    }

    // Add/update visible unclustered photo pins
    for (const id of visibleUnclusteredIds) {
      const photo = photoById.get(id);
      if (!photo) continue;

      const current = existingMarkers.get(id);
      if (current) {
        current.setLngLat([photo.lng, photo.lat]);
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-label', `View photo ${photo.filename}`);
      btn.className =
        'group relative z-20 flex h-11 w-11 items-center justify-center rounded-full border-2 border-zinc-100/90 bg-zinc-900 shadow-[0_4px_16px_rgba(0,0,0,0.75)] transition-transform duration-150 hover:scale-110 focus-visible:outline-2 focus-visible:outline-white overflow-hidden cursor-pointer';

      const img = document.createElement('img');
      img.alt = photo.filename;
      img.className = 'h-full w-full object-cover';
      btn.appendChild(img);

      void getPhotoDisplayUrl(photo, 'thumb').then((url) => {
        if (url) img.src = url;
      });

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (relocatingRef.current) return;
        const fresh = photosRef.current.find((p) => p.id === id) ?? photo;
        onSelectPhotoRef.current(fresh);
      });

      const marker = new maplibregl.Marker({ element: btn, anchor: 'center' })
        .setLngLat([photo.lng, photo.lat])
        .addTo(map);
      existingMarkers.set(id, marker);
    }
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    styleLoadedRef.current = false;
    fellBackRef.current = false;

    const initMap = async () => {
      const { style, needsCssInvert } = await loadMonochromeDarkStyle();
      if (cancelled || !containerRef.current) return;

      setUseCssInvert(needsCssInvert);

      const map = new maplibregl.Map({
        container: containerRef.current,
        style,
        center: DEFAULT_CENTER,
        zoom: DEFAULT_ZOOM,
        maxPitch: 0,
        pitchWithRotate: false,
        attributionControl: { compact: true },
      });

      mapRef.current = map;
      // Expose map immediately (non-blocking boot: fog canvas renders right away)
      onMapReady(map);

      map.on('style.load', () => {
        styleLoadedRef.current = true;
        ensurePhotoClusterLayers(map);
        syncUnclusteredPhotoMarkers(map);
      });

      map.on('sourcedata', (e) => {
        if (e.sourceId === PHOTO_SOURCE_ID && e.isSourceLoaded) {
          syncUnclusteredPhotoMarkers(map);
        }
      });

      map.on('moveend', () => {
        syncUnclusteredPhotoMarkers(map);
      });

      // Click on a photo cluster to smoothly expand it
      map.on('click', CLUSTER_LAYER_ID, async (e) => {
        if (relocatingRef.current) return;
        const features = map.queryRenderedFeatures(e.point, { layers: [CLUSTER_LAYER_ID] });
        const clusterId = features[0]?.properties?.cluster_id;
        const source = map.getSource(PHOTO_SOURCE_ID) as GeoJSONSource | undefined;
        if (typeof clusterId !== 'number' || !source) return;
        try {
          const zoom = await source.getClusterExpansionZoom(clusterId);
          const geom = features[0].geometry;
          if (geom.type === 'Point') {
            map.easeTo({
              center: geom.coordinates as [number, number],
              zoom: Math.min(18, zoom + 0.5),
            });
          }
        } catch {
          // Ignore
        }
      });

      map.on('mouseenter', CLUSTER_LAYER_ID, () => {
        if (!relocatingRef.current) map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', CLUSTER_LAYER_ID, () => {
        if (!relocatingRef.current) map.getCanvas().style.cursor = '';
      });

      // Handle Relocate Pin clicks anywhere on the map
      map.on('click', (e) => {
        if (!relocatingRef.current) return;
        onRelocateConfirmRef.current(e.lngLat.lat, e.lngLat.lng);
      });

      // Guarded error fallback: ONLY switch to OSM raster if initial vector style fails to load.
      // Never nuke the vector map for transient mid-walk offline tile errors.
      map.on('error', () => {
        if (!styleLoadedRef.current && !fellBackRef.current) {
          fellBackRef.current = true;
          setUseCssInvert(true);
          map.setStyle(OSM_RASTER_FALLBACK_STYLE);
          onToast('Vector tiles unavailable — switched to OpenStreetMap fallback.', 'warn');
        }
      });
    };

    void initMap();

    return () => {
      cancelled = true;
      for (const m of photoMarkersRef.current.values()) m.remove();
      photoMarkersRef.current.clear();
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
      onMapReady(null);
    };
  }, [onMapReady, onToast]);

  // Update GeoJSON photo source & markers whenever photos array changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    ensurePhotoClusterLayers(map);
    syncUnclusteredPhotoMarkers(map);
  }, [photos]);

  // Update crosshair cursor during Relocate Pin mode
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = relocatingPhoto ? 'crosshair' : '';
  }, [relocatingPhoto]);

  // Render/update minimalist pulsing user-location dot
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!userPosition) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }

    if (!userMarkerRef.current) {
      const wrapper = document.createElement('div');
      wrapper.className = 'pointer-events-none relative z-20 h-4 w-4';

      const pulse = document.createElement('span');
      pulse.className =
        'veil-user-dot-pulse absolute left-1/2 top-1/2 h-5 w-5 rounded-full bg-white/45';

      const core = document.createElement('span');
      core.className =
        'absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-zinc-950 bg-white shadow-[0_0_12px_rgba(255,255,255,0.85)]';

      wrapper.appendChild(pulse);
      wrapper.appendChild(core);

      userMarkerRef.current = new maplibregl.Marker({ element: wrapper, anchor: 'center' })
        .setLngLat([userPosition.lng, userPosition.lat])
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat([userPosition.lng, userPosition.lat]);
    }
  }, [userPosition]);

  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="VEIL exploration map"
      className={`fixed inset-0 z-0 h-full w-full ${useCssInvert ? 'veil-map-invert' : ''}`}
    />
  );
}
