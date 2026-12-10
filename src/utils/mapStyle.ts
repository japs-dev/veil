import type { StyleSpecification } from 'maplibre-gl';

export const OPENFREEMAP_POSITRON_URL = 'https://tiles.openfreemap.org/styles/positron';

export const OSM_RASTER_FALLBACK_STYLE: StyleSpecification = {
  version: 8,
  name: 'OSM Raster Fallback',
  sources: {
    'osm-raster': {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [
    {
      id: 'osm-raster-layer',
      type: 'raster',
      source: 'osm-raster',
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

/**
 * Load the keyless OpenFreeMap Positron style JSON and transform it into a crisp,
 * native monochrome dark-mode StyleSpecification (avoiding mobile GPU overhead of CSS filters).
 * Falls back cleanly to Positron URL + CSS filter if style transformation cannot fetch.
 */
export async function loadMonochromeDarkStyle(): Promise<{
  style: StyleSpecification | string;
  needsCssInvert: boolean;
}> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const res = await fetch(OPENFREEMAP_POSITRON_URL, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      throw new Error(`Style HTTP ${res.status}`);
    }

    const raw = (await res.json()) as StyleSpecification;
    const darkStyle = remapPositronToMonochromeDark(raw);
    return { style: darkStyle, needsCssInvert: false };
  } catch {
    // Graceful fallback: let MapLibre load the URL directly with CSS dark filter
    return { style: OPENFREEMAP_POSITRON_URL, needsCssInvert: true };
  }
}

function remapPositronToMonochromeDark(style: StyleSpecification): StyleSpecification {
  const cloned: StyleSpecification = structuredClone(style);
  cloned.name = 'VEIL Monochrome Dark';

  for (const layer of cloned.layers) {
    const id = layer.id.toLowerCase();
    const paint = (layer.paint ??= {}) as Record<string, unknown>;

    if (layer.type === 'background') {
      paint['background-color'] = '#0d0f14';
      continue;
    }

    if (layer.type === 'fill') {
      if (id.includes('water')) {
        paint['fill-color'] = '#06080d';
      } else if (id.includes('park') || id.includes('green') || id.includes('wood') || id.includes('landcover') || id.includes('grass')) {
        paint['fill-color'] = '#111419';
        paint['fill-opacity'] = 0.7;
      } else if (id.includes('building')) {
        paint['fill-color'] = '#161921';
        paint['fill-outline-color'] = '#1e222d';
      } else if (id.includes('aeroway') || id.includes('landuse') || id.includes('residential') || id.includes('industrial')) {
        paint['fill-color'] = '#101218';
      } else {
        paint['fill-color'] = '#12141b';
      }
      continue;
    }

    if (layer.type === 'line') {
      if (id.includes('water')) {
        paint['line-color'] = '#080b12';
      } else if (id.includes('boundary') || id.includes('admin')) {
        paint['line-color'] = '#2f3442';
      } else if (id.includes('motorway') || id.includes('trunk') || id.includes('highway')) {
        paint['line-color'] = id.includes('casing') ? '#0b0d12' : '#3a4050';
      } else if (id.includes('primary') || id.includes('secondary')) {
        paint['line-color'] = id.includes('casing') ? '#0c0e13' : '#2d3240';
      } else if (id.includes('rail') || id.includes('transit')) {
        paint['line-color'] = '#232734';
      } else if (id.includes('path') || id.includes('pedestrian') || id.includes('footway') || id.includes('cycle')) {
        paint['line-color'] = '#242936';
      } else {
        paint['line-color'] = id.includes('casing') ? '#0d0f14' : '#202430';
      }
      continue;
    }

    if (layer.type === 'symbol') {
      if (id.includes('water')) {
        paint['text-color'] = '#4b5563';
      } else if (id.includes('place') || id.includes('city') || id.includes('town') || id.includes('country')) {
        paint['text-color'] = '#d4d4d8';
      } else {
        paint['text-color'] = '#8e95a5';
      }
      paint['text-halo-color'] = '#090b10';
      paint['text-halo-width'] = 1.25;
      if ('icon-opacity' in paint || id.includes('poi')) {
        paint['icon-opacity'] = 0.55;
      }
    }
  }

  return cloned;
}
