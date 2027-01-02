import type { LaunchSiteDef, TerrainSample } from '../contracts/world.ts';
import { EARTH_BODY, LAUNCH_SITES, PAD_DECK_M } from './worlds.ts';

const rad = Math.PI / 180;
const R = EARTH_BODY.radiusM;
function blend(a: number, b: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Canonical coastline, ridge, and site-fade constants shared by terrain and both renderers. */
export const TERRAIN_SHADING = {
  capeShoreOffsetM: 2940,
  capeShoreAmpM: 160,
  capeShoreFreq: 1 / 1150,
  desertRidgeFreqX: 3100,
  desertRidgeFreqY: 1800,
  desertRidgeFreqZ: 2700,
  desertRidgeFineX: 750,
  desertRidgeFineY: 1200,
  siteFadeStartM: 80_000,
  siteFadeEndM: 120_000,
  macroAmpM: 200,
  macroFreq: 18,
} as const;

/** Canonical linear-space horizon haze RGB shared by WebGPU (TSL) and WebGL2 Earth shaders. */
export const HORIZON_HAZE_LINEAR = {
  day: [0.58, 0.72, 0.84],
  twilight: [0.81, 0.35, 0.17],
} as const satisfies Record<'day' | 'twilight', readonly [number, number, number]>;

/** Project a fixed surface direction onto the site's east and north axes. */
function offset(site: LaunchSiteDef, lat: number, lon: number) {
  const dl = lon - site.lonDeg * rad, phi = site.latDeg * rad;
  const x = R * Math.cos(lat) * Math.sin(dl);
  const y = R * (Math.sin(lat) * Math.cos(phi) - Math.cos(lat) * Math.sin(phi) * Math.cos(dl));
  return { x, y, range: Math.hypot(x, y) };
}

/** Geodetic terrain, metres above the spherical datum. The coast mask also
 * drives both renderers so waves and surface grain never displace the ground. */
export function earthTerrain(lat: number, lon: number): TerrainSample {
  const { cape, desert } = LAUNCH_SITES;
  const t = TERRAIN_SHADING;
  const macro = t.macroAmpM * Math.sin(lat * t.macroFreq) * Math.cos(lon * t.macroFreq);
  const base = Math.max(0, macro);
  for (const site of [cape, desert]) {
    if (Math.abs(lat - site.latDeg * rad) > 0.02 || Math.cos(lon - site.lonDeg * rad) < 0) continue;
    const { x, y, range } = offset(site, lat, lon);
    if (range >= t.siteFadeEndM) continue;
    const fade = blend(t.siteFadeStartM, t.siteFadeEndM, range);
    if (site === desert) {
      const basin = blend(6500, 13000, range);
      const ridge = 340 + 950 * Math.abs(Math.sin(x / t.desertRidgeFreqX + Math.cos(y / t.desertRidgeFreqY)) * Math.cos(y / t.desertRidgeFreqZ))
        + 230 * Math.abs(Math.sin(x / t.desertRidgeFineX - y / t.desertRidgeFineY));
      return { elevationM: (site.elevationM + basin * ridge) * (1 - fade) + base * fade,
        surfaceType: basin ? 'desert' : 'runway', frictionCoeff: basin ? 0.55 : 0.035 };
    }
    const coast = x - t.capeShoreOffsetM + t.capeShoreAmpM * Math.sin(y * t.capeShoreFreq);
    const dunes = 4 + 3 * Math.sin(x / 850) * Math.cos(y / 1100);
    const land = site.elevationM + blend(2500, 4500, range) * (dunes - site.elevationM);
    const elevationM = land * (1 - blend(-350, 0, coast)) * (1 - fade) + base * fade;
    const deckM = Math.abs(x) < 14 && Math.abs(y) < 10.3 ? PAD_DECK_M : 0;
    return { elevationM, deckM, surfaceType: elevationM ? 'coastal' : 'ocean',
      frictionCoeff: elevationM ? 0.75 : 0.2, coastM: coast * (1 - fade) - macro * fade };
  }
  return { elevationM: base, surfaceType: base ? 'land' : 'ocean', frictionCoeff: base ? 0.6 : 0.2 };
}
