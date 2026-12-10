import { useCallback, useEffect, useRef, useState } from 'react';
import type { GpsPoint } from '../types';
import { haversineMeters } from '../utils/geo';

interface UseWalkSimulatorOptions {
  getStartCenter: () => { lat: number; lng: number };
  onSimulatedPoint: (point: GpsPoint, distanceM: number) => void;
}

/**
 * Indoor testing walk simulator: starts at the current map center and walks
 * realistically through nearby streets at ~1.4 m/s accelerated (~14m per 750ms step).
 */
export function useWalkSimulator({
  getStartCenter,
  onSimulatedPoint,
}: UseWalkSimulatorOptions) {
  const [isSimulating, setIsSimulating] = useState(false);
  const timerRef = useRef<number | null>(null);
  const stateRef = useRef<{ lat: number; lng: number; heading: number; stepCount: number } | null>(
    null,
  );

  const stop = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    stateRef.current = null;
    setIsSimulating(false);
  }, []);

  const toggle = useCallback(() => {
    if (isSimulating) {
      stop();
      return;
    }
    const start = getStartCenter();
    stateRef.current = {
      lat: start.lat,
      lng: start.lng,
      heading: Math.random() * Math.PI * 2,
      stepCount: 0,
    };
    setIsSimulating(true);

    // Emit initial point immediately
    onSimulatedPoint({ lat: start.lat, lng: start.lng, ts: Date.now(), accuracy: 6 }, 0);

    timerRef.current = window.setInterval(() => {
      const s = stateRef.current;
      if (!s) return;

      // Occasional 90-degree urban block turn, otherwise gentle drift
      s.stepCount++;
      if (s.stepCount % 14 === 0) {
        s.heading += (Math.random() > 0.5 ? 1 : -1) * (Math.PI / 2);
      } else {
        s.heading += (Math.random() - 0.5) * 0.28;
      }

      const stepMeters = 14 + Math.random() * 5;
      const dLat = (stepMeters * Math.cos(s.heading)) / 111_320;
      const dLng =
        (stepMeters * Math.sin(s.heading)) /
        (111_320 * Math.max(0.15, Math.cos((s.lat * Math.PI) / 180)));

      const nextLat = s.lat + dLat;
      const nextLng = s.lng + dLng;
      const dist = haversineMeters(s.lat, s.lng, nextLat, nextLng);

      s.lat = nextLat;
      s.lng = nextLng;

      onSimulatedPoint(
        { lat: nextLat, lng: nextLng, ts: Date.now(), accuracy: 6 },
        dist,
      );
    }, 750);
  }, [isSimulating, stop, getStartCenter, onSimulatedPoint]);

  useEffect(() => stop, [stop]);

  return { isSimulating, toggleSimulation: toggle, stopSimulation: stop };
}
