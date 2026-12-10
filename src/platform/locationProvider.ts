import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { GpsPoint } from '../types';
import { isAndroidNative } from './index';

export interface VeilLocationPluginInterface {
  startTracking(options: {
    notificationTitle: string;
    notificationBody: string;
    minDistanceMeters?: number;
    intervalMs?: number;
  }): Promise<{ started: boolean }>;
  stopTracking(): Promise<{ stopped: boolean }>;
  updateNotification(options: { title: string; body: string }): Promise<void>;
  getBufferedLocations(): Promise<{ locations: GpsPoint[] }>;
  addListener(
    eventName: 'locationUpdate',
    listenerFunc: (location: GpsPoint) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'locationError',
    listenerFunc: (err: { code: string; message: string }) => void,
  ): Promise<PluginListenerHandle>;
}

export const VeilLocationPlugin = registerPlugin<VeilLocationPluginInterface>('VeilLocation');

export interface LocationSubscription {
  stop: () => Promise<void>;
  updateStatsNotification?: (distanceKm: number, areaKm2: number) => void;
  isBackgroundCapable: boolean;
}

/**
 * Starts location tracking via the best available platform mechanism:
 * - Android Native (Capacitor): ForegroundService + FusedLocationProviderClient (survives screen lock).
 * - Web / Laptop Browser: navigator.geolocation.watchPosition (high accuracy).
 */
export async function startPlatformLocationTracking(callbacks: {
  onPoint: (point: GpsPoint) => void;
  onError: (reason: string) => void;
}): Promise<LocationSubscription> {
  if (isAndroidNative()) {
    const updateHandle = await VeilLocationPlugin.addListener('locationUpdate', (loc) => {
      callbacks.onPoint({
        lat: loc.lat,
        lng: loc.lng,
        ts: loc.ts || Date.now(),
        accuracy: loc.accuracy,
      });
    });

    const errHandle = await VeilLocationPlugin.addListener('locationError', (err) => {
      callbacks.onError(err.message || err.code || 'Android location error');
    });

    try {
      await VeilLocationPlugin.startTracking({
        notificationTitle: 'VEIL is clearing the fog',
        notificationBody: 'Tracking walk in background',
        minDistanceMeters: 5,
        intervalMs: 4000,
      });
    } catch (err) {
      await updateHandle.remove();
      await errHandle.remove();
      throw err;
    }

    // Drain any buffered coordinates collected while WebView was suspended
    try {
      const { locations } = await VeilLocationPlugin.getBufferedLocations();
      for (const loc of locations) {
        callbacks.onPoint(loc);
      }
    } catch {
      // Optional buffer drain
    }

    return {
      isBackgroundCapable: true,
      updateStatsNotification: (distanceKm, areaKm2) => {
        void VeilLocationPlugin.updateNotification({
          title: 'VEIL · Recording Walk',
          body: `${distanceKm.toFixed(2)} km walked · ${areaKm2.toFixed(2)} km² explored`,
        }).catch(() => {});
      },
      stop: async () => {
        await updateHandle.remove();
        await errHandle.remove();
        await VeilLocationPlugin.stopTracking();
      },
    };
  }

  // Web / PWA fallback
  if (!('geolocation' in navigator)) {
    callbacks.onError('Geolocation API is not supported in this browser.');
    return {
      isBackgroundCapable: false,
      stop: async () => {},
    };
  }

  if (!window.isSecureContext && location.hostname !== 'localhost') {
    callbacks.onError('GPS requires HTTPS (or localhost).');
    return {
      isBackgroundCapable: false,
      stop: async () => {},
    };
  }

  const watchId = navigator.geolocation.watchPosition(
    (pos) => {
      callbacks.onPoint({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        ts: pos.timestamp || Date.now(),
        accuracy: pos.coords.accuracy,
      });
    },
    (err) => {
      if (err.code === err.PERMISSION_DENIED) {
        callbacks.onError('Location permission denied. Enable GPS access in browser settings.');
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        callbacks.onError('GPS position unavailable.');
      } else if (err.code === err.TIMEOUT) {
        callbacks.onError('GPS lock timed out. Retrying...');
      } else {
        callbacks.onError(err.message || 'Location error');
      }
    },
    {
      enableHighAccuracy: true,
      maximumAge: 3000,
      timeout: 15000,
    },
  );

  return {
    isBackgroundCapable: false,
    stop: async () => {
      navigator.geolocation.clearWatch(watchId);
    },
  };
}
