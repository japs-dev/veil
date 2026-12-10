import type { GpsPoint } from '../types';
import { densifyWalkingSegment, walkedDistanceContributionM } from './geo';

/**
 * Generates a realistic ~2.6 km scenic urban walk through Amsterdam's canal belt
 * (Centraal -> Brouwersgracht -> Prinsengracht -> Jordaan -> Nine Streets -> Dam Square)
 * so users can immediately experience VEIL's fog clearing, stats, and zoom LODs.
 */
const AMSTERDAM_WAYPOINTS: Array<[number, number]> = [
  [52.37885, 4.89925],
  [52.37955, 4.89680],
  [52.38010, 4.89440],
  [52.38070, 4.89175],
  [52.38120, 4.88910],
  [52.38030, 4.88520],
  [52.37790, 4.88350],
  [52.37520, 4.88320],
  [52.37310, 4.88360],
  [52.37110, 4.88420],
  [52.36940, 4.88490],
  [52.36880, 4.88780],
  [52.36950, 4.89060],
  [52.37140, 4.89190],
  [52.37310, 4.89260],
  [52.37460, 4.89410],
  [52.37650, 4.89620],
];

export function generateDemoWalk(): {
  points: GpsPoint[];
  distanceKm: number;
  center: [number, number];
} {
  const baseTs = Date.now() - 45 * 60 * 1000;
  const rawWaypoints: GpsPoint[] = AMSTERDAM_WAYPOINTS.map(([lat, lng], idx) => ({
    lat,
    lng,
    ts: baseTs + idx * 140_000,
    accuracy: 8,
  }));

  const fullPoints: GpsPoint[] = [];
  let distM = 0;

  for (let i = 0; i < rawWaypoints.length; i++) {
    const curr = rawWaypoints[i];
    if (i > 0) {
      const prev = rawWaypoints[i - 1];
      const interp = densifyWalkingSegment(prev, curr, 16);
      for (const p of interp) {
        const last = fullPoints[fullPoints.length - 1];
        distM += walkedDistanceContributionM(last, p);
        fullPoints.push({ ...p, accuracy: 8 });
      }
      const last = fullPoints[fullPoints.length - 1];
      distM += walkedDistanceContributionM(last, curr);
    }
    fullPoints.push(curr);
  }

  return {
    points: fullPoints,
    distanceKm: distM / 1000,
    center: [4.8895, 52.3748],
  };
}
