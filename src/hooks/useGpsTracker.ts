import { useCallback, useEffect, useRef, useState } from 'react';
import type { GpsBadgeState, GpsPoint } from '../types';
import { shouldAcceptGpsPoint } from '../utils/geo';
import {
  startPlatformLocationTracking,
  type LocationSubscription,
} from '../platform/locationProvider';
import { isAndroidNative } from '../platform';

interface UseGpsTrackerOptions {
  onAcceptedPoint: (point: GpsPoint, distanceM: number) => void;
  onFirstLock: (point: GpsPoint) => void;
  onToast: (message: string, tone?: 'info' | 'warn' | 'error') => void;
}

export function useGpsTracker({
  onAcceptedPoint,
  onFirstLock,
  onToast,
}: UseGpsTrackerOptions) {
  const [isTracking, setIsTracking] = useState(false);
  const [badge, setBadge] = useState<GpsBadgeState>({ status: 'idle' });
  const [userPosition, setUserPosition] = useState<GpsPoint | null>(null);
  const [wakeLockEnabled, setWakeLockEnabled] = useState(false);
  const [wakeLockSupported] = useState(() => !isAndroidNative() && 'wakeLock' in navigator);

  const subRef = useRef<LocationSubscription | null>(null);
  const lastAcceptedRef = useRef<GpsPoint | null>(null);
  const hasLockedRef = useRef(false);
  const wakeLockSentinelRef = useRef<WakeLockSentinel | null>(null);

  const acquireWakeLock = useCallback(async () => {
    if (!('wakeLock' in navigator) || isAndroidNative()) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinelRef.current = sentinel;
      sentinel.addEventListener('release', () => {
        if (wakeLockSentinelRef.current === sentinel) {
          wakeLockSentinelRef.current = null;
        }
      });
    } catch {
      // Browser may decline when battery saver is active or tab is backgrounded
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockSentinelRef.current) {
      try {
        await wakeLockSentinelRef.current.release();
      } catch {
        // Ignore
      }
      wakeLockSentinelRef.current = null;
    }
  }, []);

  // Re-acquire Wake Lock automatically when returning to the tab
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && wakeLockEnabled) {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [wakeLockEnabled, acquireWakeLock]);

  const toggleWakeLock = useCallback(async () => {
    if (!wakeLockSupported) {
      onToast(
        isAndroidNative()
          ? 'Android background service tracks with screen off automatically.'
          : 'Screen Wake Lock is not supported in this browser.',
        'info',
      );
      return;
    }
    if (wakeLockEnabled) {
      setWakeLockEnabled(false);
      await releaseWakeLock();
      onToast('Screen Wake Lock off', 'info');
    } else {
      setWakeLockEnabled(true);
      await acquireWakeLock();
      onToast('Screen Wake Lock active (keeps screen awake while walking)', 'info');
    }
  }, [wakeLockSupported, wakeLockEnabled, releaseWakeLock, acquireWakeLock, onToast]);

  const stopTracking = useCallback(async () => {
    if (subRef.current) {
      await subRef.current.stop();
      subRef.current = null;
    }
    setIsTracking(false);
    setBadge({ status: 'idle' });
    lastAcceptedRef.current = null;
    hasLockedRef.current = false;
  }, []);

  const startTracking = useCallback(async () => {
    if (isTracking) return;
    setIsTracking(true);
    setBadge({ status: 'locating' });
    hasLockedRef.current = false;
    lastAcceptedRef.current = null;

    try {
      const sub = await startPlatformLocationTracking({
        onPoint: (point) => {
          const acc = Math.round(point.accuracy ?? 12);
          setUserPosition(point);
          setBadge({
            status: 'active',
            accuracy: acc,
            isBackground: isAndroidNative(),
          });

          const check = shouldAcceptGpsPoint(lastAcceptedRef.current, point);
          if (!check.accept) return;

          lastAcceptedRef.current = point;
          if (!hasLockedRef.current) {
            hasLockedRef.current = true;
            onFirstLock(point);
          }
          onAcceptedPoint(point, check.distanceM);
        },
        onError: (reason) => {
          setBadge({ status: 'blocked', reason });
          onToast(reason, 'error');
        },
      });
      subRef.current = sub;
      if (sub.isBackgroundCapable) {
        onToast('Background Android GPS service active — safe to lock screen.', 'info');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start GPS tracking.';
      setIsTracking(false);
      setBadge({ status: 'blocked', reason: msg });
      onToast(msg, 'error');
    }
  }, [isTracking, onAcceptedPoint, onFirstLock, onToast]);

  const updateAndroidNotification = useCallback((distanceKm: number, areaKm2: number) => {
    subRef.current?.updateStatsNotification?.(distanceKm, areaKm2);
  }, []);

  useEffect(() => {
    return () => {
      void subRef.current?.stop();
      void releaseWakeLock();
    };
  }, [releaseWakeLock]);

  return {
    isTracking,
    badge,
    userPosition,
    setUserPosition,
    wakeLockEnabled,
    wakeLockSupported,
    startTracking,
    stopTracking,
    toggleWakeLock,
    updateAndroidNotification,
  };
}
