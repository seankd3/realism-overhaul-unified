import type { IProgramState, TechDisciplineId } from '../contracts/program.ts';
import { LAUNCH_SITES } from '../data/worlds.ts';

const INITIAL_MASTERY_LEVELS: Readonly<Record<TechDisciplineId, number>> = {
  propulsion: 1,
  metallurgy: 1,
  aerodynamics: 1,
  avionics: 1,
  thermal: 1,
  production: 1,
};

/**
 * Pure headless agency state initializer (Slice 0 stub for Slices 1-2 progression).
 */
export function createInitialProgramState(agencyName = 'Karman Aerospace'): IProgramState {
  return {
    agencyName,
    funds: 5_000_000,
    epochSec: 0,
    masteryLevels: { ...INITIAL_MASTERY_LEVELS },
    sciencePoints: 0,
    certifiedComponents: [],
    siteLayouts: [
      {
        siteId: 'cape',
        name: LAUNCH_SITES.cape.name,
        latDeg: LAUNCH_SITES.cape.latDeg,
        lonDeg: LAUNCH_SITES.cape.lonDeg,
        facilities: [{ id: 'lc-01', type: 'launch-pad', xM: 0, zM: 0, headingDeg: 90 }],
        propellantStorageKg: { kerolox: 50_000 },
      },
      {
        siteId: 'desert',
        name: LAUNCH_SITES.desert.name,
        latDeg: LAUNCH_SITES.desert.latDeg,
        lonDeg: LAUNCH_SITES.desert.lonDeg,
        facilities: [{ id: 'rwy-09', type: 'runway', xM: 0, zM: 0, headingDeg: 90 }],
        propellantStorageKg: { 'jet-a': 40_000 },
      },
    ],
    certifiedRoutes: [],
  };
}
