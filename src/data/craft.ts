import type { ControlAxis, CraftId, EngineSpec, PartBlueprint, VesselBlueprint } from '../contracts/hardware.ts';

type PartInput = Omit<PartBlueprint, 'propellantCapacityKg' | 'propellantType'>
  & Partial<Pick<PartBlueprint, 'propellantCapacityKg' | 'propellantType'>>;

/** Parts carry no propellant unless they say so. Keys keep the canonical blueprint order. */
function part({ propellantCapacityKg = 0, propellantType = 'none', ...rest }: PartInput): PartBlueprint {
  const { id, name, kind, materialId, dryMassKg, lengthM, radiusM, offsetBodyM, ...extra } = rest;
  return {
    id, name, kind, materialId, dryMassKg, propellantCapacityKg, propellantType, lengthM, radiusM, offsetBodyM,
    ...extra,
  };
}

export const XPLANE_JET_ENGINE: EngineSpec = {
  id: 'j79-x0',
  name: 'K-79 Afterburning Turbojet',
  kind: 'jet',
  dryMassKg: 1380,
  maxThrustVacN: 72_000,
  maxThrustSLN: 72_000,
  ispVacS: 3200,
  ispSLS: 3200,
  exitAreaM2: 0.42,
  chamberPressurePa: 1_250_000,
  minThrottle: 0.05,
  afterburnerMultiplier: 1.55,
  maxMach: 2.35,
  serviceCeilingM: 22_000,
};

export const SOUNDING_ROCKET_ENGINE: EngineSpec = {
  id: 'k1-kerolox',
  name: 'K-1 Kerolox Sounding Sustainer',
  kind: 'rocket',
  dryMassKg: 165,
  maxThrustVacN: 78_000,
  maxThrustSLN: 68_000,
  ispVacS: 292,
  ispSLS: 254.56,
  exitAreaM2: (78_000 - 68_000) / 101_325,
  chamberPressurePa: 5_200_000,
  minThrottle: 0.4,
};

export const XPLANE_0: VesselBlueprint = {
  id: 'xplane-0',
  name: 'X-0 Dart Supersonic Demonstrator',
  description:
    'Swept-wing research jet built to validate transonic area ruling, Mach 2 flight, and dry-lakebed ops.',
  defaultSite: 'desert',
  initialOrientation: 'horizontal-runway',
  referenceAreaM2: 22.0,
  criticalAlphaDeg: 16,
  noseRadiusM: 0.14,
  gearHeightM: 1.85,
  parts: [
    part({
      id: 'xp-nose', name: 'Pitot Radome Cone', kind: 'nose', materialId: 'paint-white',
      dryMassKg: 320, lengthM: 2.8, radiusM: 0.62, offsetBodyM: [0, 0, 5.8],
    }),
    part({
      id: 'xp-cockpit', name: 'Pressurized Test Cockpit', kind: 'cockpit', materialId: 'glass',
      dryMassKg: 780, lengthM: 2.4, radiusM: 0.68, offsetBodyM: [0, 0.15, 3.2], attachTo: 'xp-nose',
    }),
    part({
      id: 'xp-fuselage', name: 'Area-Ruled Fuselage Tank', kind: 'fuselage', materialId: 'al-bare',
      dryMassKg: 1950, propellantCapacityKg: 2800, propellantType: 'jet-a',
      lengthM: 6.4, radiusM: 0.72, offsetBodyM: [0, 0, -1.2], attachTo: 'xp-cockpit',
    }),
    part({
      id: 'xp-wing-l', name: 'Port Swept Delta Wing', kind: 'wing', materialId: 'stainless',
      dryMassKg: 580, lengthM: 3.6, radiusM: 0.12, offsetBodyM: [2.4, -0.1, -2.6], attachTo: 'xp-fuselage',
      aeroSurface: {
        spanM: 3.4, rootChordM: 3.6, tipChordM: 1.1, sweepDeg: 38, dihedralDeg: -2, thicknessRatio: 0.045,
        isControlSurface: true, controlAxis: 'roll', maxDeflectionDeg: 20,
      },
    }),
    part({
      id: 'xp-wing-r', name: 'Starboard Swept Delta Wing', kind: 'wing', materialId: 'stainless',
      dryMassKg: 580, lengthM: 3.6, radiusM: 0.12, offsetBodyM: [-2.4, -0.1, -2.6], attachTo: 'xp-fuselage',
      aeroSurface: {
        spanM: 3.4, rootChordM: 3.6, tipChordM: 1.1, sweepDeg: 38, dihedralDeg: -2, thicknessRatio: 0.045,
        isControlSurface: true, controlAxis: 'roll', maxDeflectionDeg: 20,
      },
    }),
    part({
      id: 'xp-tail-h', name: 'All-Moving Stabilator', kind: 'fin', materialId: 'carbon',
      dryMassKg: 210, lengthM: 1.6, radiusM: 0.08, offsetBodyM: [0, 0, -5.2], attachTo: 'xp-fuselage',
      aeroSurface: {
        spanM: 3.1, rootChordM: 1.5, tipChordM: 0.65, sweepDeg: 34, dihedralDeg: 0, thicknessRatio: 0.04,
        isControlSurface: true, controlAxis: 'pitch', maxDeflectionDeg: 22,
      },
    }),
    part({
      id: 'xp-tail-v', name: 'Supersonic Vertical Stabilizer', kind: 'fin', materialId: 'paint-black',
      dryMassKg: 180, lengthM: 1.9, radiusM: 0.08, offsetBodyM: [0, 1.35, -5.0], attachTo: 'xp-fuselage',
      aeroSurface: {
        spanM: 2.1, rootChordM: 2.0, tipChordM: 0.75, sweepDeg: 42, dihedralDeg: 90, thicknessRatio: 0.04,
        isControlSurface: true, controlAxis: 'yaw', maxDeflectionDeg: 18,
      },
    }),
    part({
      id: 'xp-engine', name: 'K-79 Afterburning Turbojet', kind: 'engine', materialId: 'nozzle-alloy',
      dryMassKg: XPLANE_JET_ENGINE.dryMassKg, lengthM: 2.8, radiusM: 0.48, offsetBodyM: [0, 0, -5.8],
      attachTo: 'xp-fuselage', engine: XPLANE_JET_ENGINE,
    }),
    part({
      id: 'xp-gear', name: 'Retractable Tricycle Landing Gear', kind: 'gear', materialId: 'stainless',
      dryMassKg: 220, lengthM: 1.5, radiusM: 0.25, offsetBodyM: [0, -1.2, -0.5], attachTo: 'xp-fuselage',
    }),
  ],
};

export const SOUNDING_0: VesselBlueprint = {
  id: 'sounding-0',
  name: 'Karman-0 High-Altitude Sounding Rocket',
  description:
    'Single-stage kerolox sounding vehicle built to punch cleanly past the 100 km Karman line from Cape Canaveral.',
  defaultSite: 'cape',
  initialOrientation: 'vertical-pad',
  referenceAreaM2: 0.95,
  criticalAlphaDeg: 18,
  noseRadiusM: 0.18,
  gearHeightM: 0.0,
  parts: [
    part({
      id: 'sr-nose', name: 'Ogive Telemetry Nose Cone', kind: 'nose', materialId: 'paint-white',
      dryMassKg: 110, lengthM: 2.4, radiusM: 0.55, offsetBodyM: [0, 0, 7.2],
    }),
    part({
      id: 'sr-avionics', name: 'Optical Tracking Avionics Bay', kind: 'interstage', materialId: 'paint-black',
      dryMassKg: 140, lengthM: 1.4, radiusM: 0.55, offsetBodyM: [0, 0, 5.3], attachTo: 'sr-nose',
    }),
    part({
      id: 'sr-interstage', name: 'Milled Al-Li Instrumentation Ring', kind: 'interstage', materialId: 'al-bare',
      dryMassKg: 120, lengthM: 1.0, radiusM: 0.55, offsetBodyM: [0, 0, 4.1], attachTo: 'sr-avionics',
    }),
    part({
      id: 'sr-tank', name: 'SOFI-Insulated Kerolox Tank', kind: 'tank', materialId: 'sofi-orange',
      dryMassKg: 290, propellantCapacityKg: 2300, propellantType: 'kerolox',
      lengthM: 8.6, radiusM: 0.55, offsetBodyM: [0, 0, -0.7], attachTo: 'sr-interstage',
    }),
    part({
      id: 'sr-fins', name: 'Cruciform Carbon Stabilizer Fins', kind: 'fin', materialId: 'carbon',
      dryMassKg: 75, lengthM: 1.4, radiusM: 0.06, offsetBodyM: [0, 0, -5.0], attachTo: 'sr-tank',
      aeroSurface: {
        spanM: 1.9, rootChordM: 1.35, tipChordM: 0.45, sweepDeg: 52, dihedralDeg: 0, thicknessRatio: 0.04,
        isControlSurface: true, controlAxis: 'pitch', maxDeflectionDeg: 10,
      },
    }),
    part({
      id: 'sr-engine', name: 'K-1 Kerolox Sustainer', kind: 'engine', materialId: 'nozzle-alloy',
      dryMassKg: SOUNDING_ROCKET_ENGINE.dryMassKg, lengthM: 1.5, radiusM: 0.36, offsetBodyM: [0, 0, -5.8],
      attachTo: 'sr-tank', engine: SOUNDING_ROCKET_ENGINE,
    }),
  ],
};

export const ORBITER_BOOSTER_ENGINE: EngineSpec = {
  id: 'k9-kerolox',
  name: 'K-9 Kerolox Gas-Generator Booster',
  kind: 'rocket',
  dryMassKg: 1500,
  maxThrustVacN: 860_000,
  maxThrustSLN: 780_000,
  ispVacS: 311,
  ispSLS: 311 * 780 / 860,
  exitAreaM2: (860_000 - 780_000) / 101_325,
  chamberPressurePa: 9_700_000,
  minThrottle: 0.6,
  gimbalRangeDeg: 5,
};

export const ORBITER_VACUUM_ENGINE: EngineSpec = {
  id: 'k9v-kerolox',
  name: 'K-9V Kerolox Vacuum Upper Stage',
  kind: 'rocket',
  dryMassKg: 280,
  maxThrustVacN: 105_000,
  maxThrustSLN: 105_000 - 0.6 * 101_325,
  ispVacS: 345,
  ispSLS: 345 * (105_000 - 0.6 * 101_325) / 105_000,
  exitAreaM2: 0.6,
  chamberPressurePa: 6_800_000,
  minThrottle: 0.4,
  gimbalRangeDeg: 5,
};

/** Two-stage kerolox launcher for a few hundred kilograms to low orbit from the Cape:
 * a gimballed sea-level booster, then a vacuum upper stage that carries the payload fairing.
 * It flies as a pad rocket through the same blueprint override the VAB uses for player rockets. */
export const ORBITER_1: VesselBlueprint = {
  id: 'orbiter-1',
  customId: 'orbiter-1',
  name: 'Orbiter-1 Two-Stage Orbital Launcher',
  description:
    'Two-stage kerolox launcher: gimballed booster, vacuum upper stage and payload fairing for low Earth orbit.',
  defaultSite: 'cape',
  initialOrientation: 'vertical-pad',
  referenceAreaM2: Math.PI * 1.2 ** 2,
  criticalAlphaDeg: 14,
  noseRadiusM: 0.35,
  gearHeightM: 0,
  stages: [
    { name: 'Booster', ignitionDelaySec: 0 },
    { name: 'Upper Stage', ignitionDelaySec: 2 },
  ],
  parts: [
    part({
      id: 'o1-fairing', name: 'Payload Fairing and Dispenser', kind: 'nose', materialId: 'paint-white',
      dryMassKg: 500, lengthM: 4, radiusM: 1.2, offsetBodyM: [0, 0, 6], stage: 2,
    }),
    part({
      id: 'o1-avionics', name: 'Upper Stage Avionics Ring', kind: 'interstage', materialId: 'paint-black',
      dryMassKg: 160, lengthM: 0.6, radiusM: 1.2, offsetBodyM: [0, 0, 3.7], attachTo: 'o1-fairing', stage: 2,
    }),
    part({
      id: 'o1-s2-tank', name: 'Upper Stage Kerolox Tank', kind: 'tank', materialId: 'al-bare',
      dryMassKg: 700, propellantCapacityKg: 9_000, propellantType: 'kerolox',
      lengthM: 3, radiusM: 1.2, offsetBodyM: [0, 0, 1.9], attachTo: 'o1-avionics', stage: 2,
    }),
    part({
      id: 'o1-s2-engine', name: ORBITER_VACUUM_ENGINE.name, kind: 'engine', materialId: 'nozzle-alloy',
      dryMassKg: ORBITER_VACUUM_ENGINE.dryMassKg, lengthM: 1.8, radiusM: 0.5, offsetBodyM: [0, 0, -0.5],
      attachTo: 'o1-s2-tank', engine: ORBITER_VACUUM_ENGINE, stage: 2,
    }),
    part({
      id: 'o1-interstage', name: 'Carbon Interstage Skirt', kind: 'interstage', materialId: 'carbon',
      dryMassKg: 300, lengthM: 2.4, radiusM: 1.2, offsetBodyM: [0, 0, -0.8], attachTo: 'o1-s2-tank', stage: 1,
    }),
    part({
      id: 'o1-s1-tank', name: 'Booster SOFI Kerolox Tank', kind: 'tank', materialId: 'sofi-orange',
      dryMassKg: 2_600, propellantCapacityKg: 40_000, propellantType: 'kerolox',
      lengthM: 11, radiusM: 1.2, offsetBodyM: [0, 0, -7.5], attachTo: 'o1-interstage', stage: 1,
    }),
    part({
      id: 'o1-fins', name: 'Booster Stabilizer Fins', kind: 'fin', materialId: 'carbon',
      dryMassKg: 160, lengthM: 2, radiusM: 0.08, offsetBodyM: [0, 0, -11.8], attachTo: 'o1-s1-tank', stage: 1,
      aeroSurface: {
        spanM: 1.6, rootChordM: 2.2, tipChordM: 0.9, sweepDeg: 40, dihedralDeg: 0, thicknessRatio: 0.05,
        isControlSurface: false, controlAxis: 'pitch', maxDeflectionDeg: 0,
      },
    }),
    part({
      id: 'o1-s1-engine', name: ORBITER_BOOSTER_ENGINE.name, kind: 'engine', materialId: 'nozzle-alloy',
      dryMassKg: ORBITER_BOOSTER_ENGINE.dryMassKg, lengthM: 2.2, radiusM: 0.9, offsetBodyM: [0, 0, -14.1],
      attachTo: 'o1-s1-tank', engine: ORBITER_BOOSTER_ENGINE, stage: 1,
    }),
  ],
};

export const CRAFT_BLUEPRINTS: Readonly<Record<CraftId, VesselBlueprint>> = {
  'xplane-0': XPLANE_0,
  'sounding-0': SOUNDING_0,
  'orbiter-1': ORBITER_1,
};

/** Every stock reference vehicle by catalog id. */
export const REFERENCE_BLUEPRINTS: Readonly<Record<string, VesselBlueprint>> = {
  'xplane-0': XPLANE_0,
  'sounding-0': SOUNDING_0,
  'orbiter-1': ORBITER_1,
};

export function summarizeBlueprintMass(blueprint: VesselBlueprint): {
  readonly dryMassKg: number;
  readonly propellantCapacityKg: number;
  readonly wetMassKg: number;
} {
  let dryMassKg = 0;
  let propellantCapacityKg = 0;
  for (const part of blueprint.parts) {
    dryMassKg += part.dryMassKg;
    propellantCapacityKg += part.propellantCapacityKg;
  }
  return {
    dryMassKg,
    propellantCapacityKg,
    wetMassKg: dryMassKg + propellantCapacityKg,
  };
}

/** Physical blade layout used by both the mesh and aerodynamic strip compiler.
 * Each blade extends along local +X with its normal along local +Y. */
export function bladeLayout(part: PartBlueprint, cruciform: boolean, bodyRadius: number) {
  const spec = part.aeroSurface;
  if (!spec) throw new Error('Missing aerodynamic specification for ' + part.id);
  const paired = part.kind === 'fin' && spec.controlAxis === 'pitch';
  const count = cruciform ? 4 : paired ? 2 : 1;
  const span = paired ? spec.spanM / 2 : spec.spanM;
  const sweep = span * Math.tan(spec.sweepDeg * Math.PI / 180);
  const leading = (spec.rootChordM + spec.tipChordM) / 4 + sweep / 2;
  return Array.from({ length: count }, (_, i) => {
    const side = paired ? (i === 0 ? 1 : -1) : Math.sign(part.offsetBodyM[0]) || 1;
    const angle = cruciform ? i * Math.PI / 2 : side * spec.dihedralDeg * Math.PI / 180;
    const vertical = spec.dihedralDeg === 90;
    const x = cruciform ? Math.cos(angle) * bodyRadius * 0.82
      : paired || vertical ? 0 : -side * (span / 2 + 0.12);
    const y = cruciform ? Math.sin(angle) * bodyRadius * 0.82 : vertical && !paired ? -span / 2 : 0;
    const axis: ControlAxis = cruciform ? (i % 2 ? 'yaw' : 'pitch') : spec.controlAxis;
    const sign = cruciform ? (i < 2 ? 1 : -1) : axis === 'roll' ? -side : 1;
    return { x, y, angle, span, sweep, leading, mirror: cruciform ? 1 : side,
      axis, sign, allMoving: paired && !cruciform && spec.isControlSurface };
  });
}

/** Shared tricycle contact and strut attachment stations in body metres. */
export const GEAR_STATIONS = [
  { side: 0, z: 3.47, wheelScale: 0.76 },
  { side: 1, z: -1.93, wheelScale: 1 },
  { side: -1, z: -1.93, wheelScale: 1 },
] as const;
export const GEAR_TRACK_HALF_M = 1.08;
