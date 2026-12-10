import { useEffect, useRef } from 'react';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { FogRenderer } from '../engine/fogRenderer';
import type { SpatialCellIndex } from '../engine/spatialIndex';

interface FogOverlayProps {
  map: MapLibreMap | null;
  spatialIndex: SpatialCellIndex;
  fogOpacity: number;
  fogVersion: number;
}

export function FogOverlay({
  map,
  spatialIndex,
  fogOpacity,
  fogVersion,
}: FogOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<FogRenderer>(new FogRenderer());
  const rafRef = useRef<number | null>(null);

  // Store latest props in refs so MapLibre event listeners always read fresh values
  const propsRef = useRef({ map, spatialIndex, fogOpacity });
  propsRef.current = { map, spatialIndex, fogOpacity };

  const scheduleRender = () => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const { map: m, spatialIndex: idx, fogOpacity: op } = propsRef.current;
      rendererRef.current.render(canvas, m, idx, op);
    });
  };

  // Immediate render on mount & whenever fogOpacity or fogVersion changes (non-blocking boot)
  useEffect(() => {
    scheduleRender();
  }, [map, fogOpacity, fogVersion]);

  // Sync tightly with MapLibre move, zoom, and resize events
  useEffect(() => {
    const handleResize = () => scheduleRender();
    window.addEventListener('resize', handleResize);

    if (!map) {
      return () => {
        window.removeEventListener('resize', handleResize);
      };
    }

    const onMapChange = () => scheduleRender();
    map.on('move', onMapChange);
    map.on('zoom', onMapChange);
    map.on('resize', onMapChange);
    map.on('render', onMapChange);

    scheduleRender();

    return () => {
      window.removeEventListener('resize', handleResize);
      map.off('move', onMapChange);
      map.off('zoom', onMapChange);
      map.off('resize', onMapChange);
      map.off('render', onMapChange);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [map]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-10 h-full w-full"
    />
  );
}
