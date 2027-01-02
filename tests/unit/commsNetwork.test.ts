import { describe, expect, it } from 'vitest';
import { DEFAULT_WORLD_PACK_ID, WORLD_PACKS, packBody } from '../../src/data/karmanSystem.ts';
import { EARTH_BODY, LAUNCH_SITES, MOON_BODY } from '../../src/data/worlds.ts';
import {
  ANTENNA_SPECS,
  CommandUploadQueue,
  DSN_RANGE_MULTIPLIER,
  REMOTE_LIVE_DELAY_THRESHOLD_SEC,
  SPEED_OF_LIGHT_MS,
  computeEffectiveLinkRangeM,
  computeFreeSpacePathLossDb,
  computeOneWayLightDelaySec,
  createHomeworldGroundStations,
  createLaunchSiteGroundStations,
  createOccludingBodyFromPack,
  evaluateCommsLink,
  hasLineOfSight,
  siteToPositionEci,
  solveCommsRoute,
  type CommsGroundStation,
  type CommsRelayNode,
  type OccludingBody,
} from '../../src/program/commsNetwork.ts';

describe('Karman Comms Network: Single-Source-of-Truth World & Station Builders', () => {
  it('derives launch site and homeworld ground stations directly from worlds.ts and karmanSystem.ts', () => {
    const launchStations = createLaunchSiteGroundStations(2);
    expect(launchStations.map(s => s.id)).toEqual(['cape', 'desert']);
    for (const station of launchStations) {
      const src = LAUNCH_SITES[station.id as keyof typeof LAUNCH_SITES];
      const radiusM = Math.hypot(...station.positionM);
      expect(radiusM).toBeCloseTo(EARTH_BODY.radiusM + src.elevationM, 4);
      expect(station.dsnLevel).toBe(2);
    }

    const aureliaStations = createHomeworldGroundStations(3, 0, DEFAULT_WORLD_PACK_ID);
    const aurelia = packBody(WORLD_PACKS['karman-uncharted'], 'aurelia');
    expect(aureliaStations.map(s => s.id)).toEqual(['cape', 'desert', 'high-canyon', 'polar']);
    for (const station of aureliaStations) {
      const src = aurelia.sites!.find(s => s.id === station.id)!;
      expect(Math.hypot(...station.positionM)).toBeCloseTo(aurelia.radiusM + src.elevationM, 4);
    }

    const cinderBody = createOccludingBodyFromPack('cinder', [3.0e8, 0, 0]);
    expect(cinderBody.bodyRadiusM).toBe(packBody(WORLD_PACKS['karman-uncharted'], 'cinder').radiusM);
    const moonBody = createOccludingBodyFromPack('moon', [MOON_BODY.orbitRelativeToEarth!.semiMajorAxisM, 0, 0], 'real-solar-system');
    expect(moonBody.bodyRadiusM).toBe(MOON_BODY.radiusM);
  });
});

describe('1. Physical Geometry & Line-of-Sight Occlusion (hasLineOfSight)', () => {
  const aurelia = createOccludingBodyFromPack('aurelia', [0, 0, 0]);
  const cinderDef = packBody(WORLD_PACKS['karman-uncharted'], 'cinder');
  const cinderCenter: readonly [number, number, number] = [cinderDef.orbit!.semiMajorAxisM, 0, 0];
  const cinder = createOccludingBodyFromPack('cinder', cinderCenter);

  it('keeps clear LOS from surface ground stations (0 m and 3 m elevation) to overhead LEO satellites', () => {
    const capePos = siteToPositionEci(
      LAUNCH_SITES.cape.latDeg, LAUNCH_SITES.cape.lonDeg, LAUNCH_SITES.cape.elevationM, EARTH_BODY.radiusM,
    );
    const overheadLeo = siteToPositionEci(
      LAUNCH_SITES.cape.latDeg, LAUNCH_SITES.cape.lonDeg, 250_000, EARTH_BODY.radiusM,
    );
    expect(hasLineOfSight(capePos, overheadLeo, [aurelia])).toBe(true);

    const seaLevelSite = siteToPositionEci(0, 0, 0, EARTH_BODY.radiusM);
    const seaLevelOverhead = siteToPositionEci(0, 0, 200_000, EARTH_BODY.radiusM);
    expect(hasLineOfSight(seaLevelSite, seaLevelOverhead, [aurelia])).toBe(true);
  });

  it('catches behind-horizon RF occlusion on Aurelia, Veridis, and Kestrel', () => {
    const capePos = siteToPositionEci(
      LAUNCH_SITES.cape.latDeg, LAUNCH_SITES.cape.lonDeg, LAUNCH_SITES.cape.elevationM, EARTH_BODY.radiusM,
    );
    const antipodeLeo = siteToPositionEci(
      -LAUNCH_SITES.cape.latDeg, LAUNCH_SITES.cape.lonDeg + 180, 300_000, EARTH_BODY.radiusM,
    );
    const pastHorizonLeo = siteToPositionEci(
      LAUNCH_SITES.cape.latDeg, LAUNCH_SITES.cape.lonDeg + 35, 200_000, EARTH_BODY.radiusM,
    );
    expect(hasLineOfSight(capePos, antipodeLeo, [aurelia])).toBe(false);
    expect(hasLineOfSight(capePos, pastHorizonLeo, [aurelia])).toBe(false);

    for (const worldId of ['veridis', 'kestrel'] as const) {
      const worldDef = packBody(WORLD_PACKS['karman-uncharted'], worldId);
      const occluder = createOccludingBodyFromPack(worldId, [0, 0, 0]);
      const groundPos = siteToPositionEci(0, 0, 10, worldDef.radiusM);
      const overheadPos = siteToPositionEci(0, 0, 180_000, worldDef.radiusM);
      const behindHorizonPos = siteToPositionEci(0, 55, 180_000, worldDef.radiusM);
      expect(hasLineOfSight(groundPos, overheadPos, [occluder])).toBe(true);
      expect(hasLineOfSight(groundPos, behindHorizonPos, [occluder])).toBe(false);
    }
  });

  it('catches far-side Cinder occlusion while preserving near-side and polar Cinder visibility', () => {
    const aureliaFacingCinder = siteToPositionEci(0, 0, 10, EARTH_BODY.radiusM);
    const nearSideCinder: readonly [number, number, number] = [cinderCenter[0] - cinderDef.radiusM - 100_000, 0, 0];
    const farSideCinder: readonly [number, number, number] = [cinderCenter[0] + cinderDef.radiusM + 100_000, 0, 0];
    const polarCinder: readonly [number, number, number] = [cinderCenter[0], 0, cinderDef.radiusM + 100_000];

    expect(hasLineOfSight(aureliaFacingCinder, nearSideCinder, [aurelia, cinder])).toBe(true);
    expect(hasLineOfSight(aureliaFacingCinder, polarCinder, [aurelia, cinder])).toBe(true);
    expect(hasLineOfSight(aureliaFacingCinder, farSideCinder, [aurelia, cinder])).toBe(false);
  });

  it('resolves multi-body AU-scale solar conjunction occlusion accurately without float64 cancellation', () => {
    const helios = createOccludingBodyFromPack('helios', [0, 0, 0]);
    const aureliaOrbitM = packBody(WORLD_PACKS['karman-uncharted'], 'aurelia').orbit!.semiMajorAxisM;
    const kestrelOrbitM = packBody(WORLD_PACKS['karman-uncharted'], 'kestrel').orbit!.semiMajorAxisM;

    const aureliaPos: readonly [number, number, number] = [-aureliaOrbitM, 0, 0];
    const kestrelConjunction: readonly [number, number, number] = [kestrelOrbitM, 0, 0];
    const kestrelClear: readonly [number, number, number] = [kestrelOrbitM, helios.bodyRadiusM * 4, 0];

    expect(hasLineOfSight(aureliaPos, kestrelConjunction, [helios])).toBe(false);
    expect(hasLineOfSight(aureliaPos, kestrelClear, [helios])).toBe(true);
  });
});

describe('2. Link-Budget Range, Free-Space Attenuation & Light-Speed Delay (evaluateCommsLink)', () => {
  it('enforces exact antenna class base ranges and DSN Control Center tier multipliers (1/2/3)', () => {
    expect(ANTENNA_SPECS['vhf-omni'].baseRangeM).toBe(500_000);
    expect(ANTENNA_SPECS['sband-medium'].baseRangeM).toBe(15_000_000);
    expect(ANTENNA_SPECS['xband-dish'].baseRangeM).toBe(600_000_000);
    expect(ANTENNA_SPECS['deep-space-ka'].baseRangeM).toBe(3e11);

    expect(computeEffectiveLinkRangeM('xband-dish', undefined, 1)).toBe(600_000_000 * DSN_RANGE_MULTIPLIER[1]);
    expect(computeEffectiveLinkRangeM('xband-dish', undefined, 2)).toBe(600_000_000 * DSN_RANGE_MULTIPLIER[2]);
    expect(computeEffectiveLinkRangeM('deep-space-ka', undefined, 3)).toBe(3e11 * DSN_RANGE_MULTIPLIER[3]);

    const boreasDistM = packBody(WORLD_PACKS['karman-uncharted'], 'boreas').orbit!.semiMajorAxisM
      - packBody(WORLD_PACKS['karman-uncharted'], 'aurelia').orbit!.semiMajorAxisM;
    const lvl1 = evaluateCommsLink({
      posA: [0, 0, 0], posB: [boreasDistM, 0, 0], antennaA: 'deep-space-ka', dsnLevel: 1,
    });
    const lvl3 = evaluateCommsLink({
      posA: [0, 0, 0], posB: [boreasDistM, 0, 0], antennaA: 'deep-space-ka', dsnLevel: 3,
    });
    expect(lvl1.connected).toBe(false);
    expect(lvl1.signalStrength).toBe(0);
    expect(lvl1.linkMarginDb).toBeLessThan(0);
    expect(lvl3.connected).toBe(true);
    expect(lvl3.signalStrength).toBeGreaterThan(0.5);
    expect(lvl3.linkMarginDb).toBeGreaterThan(0);
  });

  it('computes real free-space path loss (+6.02 dB per doubling) and monotonic inverse-square signal quality', () => {
    const f = ANTENNA_SPECS['xband-dish'].frequencyHz;
    const fspl1 = computeFreeSpacePathLossDb(100_000_000, f);
    const fspl2 = computeFreeSpacePathLossDb(200_000_000, f);
    expect(fspl2 - fspl1).toBeCloseTo(20 * Math.log10(2), 6);

    const near = evaluateCommsLink({ posA: [0, 0, 0], posB: [100_000, 0, 0], antennaA: 'vhf-omni', dsnLevel: 1 });
    const mid = evaluateCommsLink({ posA: [0, 0, 0], posB: [250_000, 0, 0], antennaA: 'vhf-omni', dsnLevel: 1 });
    const far = evaluateCommsLink({ posA: [0, 0, 0], posB: [450_000, 0, 0], antennaA: 'vhf-omni', dsnLevel: 1 });
    const out = evaluateCommsLink({ posA: [0, 0, 0], posB: [550_000, 0, 0], antennaA: 'vhf-omni', dsnLevel: 1 });

    expect(near.signalStrength).toBeGreaterThan(mid.signalStrength);
    expect(mid.signalStrength).toBeGreaterThan(far.signalStrength);
    expect(far.signalStrength).toBeGreaterThan(0);
    expect(out.connected).toBe(false);
    expect(out.signalStrength).toBe(0);
    expect(near.linkMarginDb - mid.linkMarginDb).toBeCloseTo(20 * Math.log10(2.5), 6);
  });

  it('computes exact one-way light-speed delay (~1.28 s to Moon, ~1.00 s to Cinder, minutes to Veridis/Kestrel)', () => {
    const moonDelay = computeOneWayLightDelaySec(MOON_BODY.orbitRelativeToEarth!.semiMajorAxisM);
    expect(moonDelay).toBeCloseTo(384_400_000 / SPEED_OF_LIGHT_MS, 8);
    expect(moonDelay).toBeGreaterThan(1.27);
    expect(moonDelay).toBeLessThan(1.29);

    const cinderDistM = packBody(WORLD_PACKS['karman-uncharted'], 'cinder').orbit!.semiMajorAxisM;
    const glacisDistM = packBody(WORLD_PACKS['karman-uncharted'], 'glacis').orbit!.semiMajorAxisM;
    const aureliaOrbitM = packBody(WORLD_PACKS['karman-uncharted'], 'aurelia').orbit!.semiMajorAxisM;
    const veridisOrbitM = packBody(WORLD_PACKS['karman-uncharted'], 'veridis').orbit!.semiMajorAxisM;
    const kestrelOrbitM = packBody(WORLD_PACKS['karman-uncharted'], 'kestrel').orbit!.semiMajorAxisM;

    expect(computeOneWayLightDelaySec(cinderDistM)).toBeCloseTo(1.0007, 3);
    expect(computeOneWayLightDelaySec(glacisDistM)).toBeCloseTo(1.868, 3);
    expect(computeOneWayLightDelaySec(Math.abs(aureliaOrbitM - veridisOrbitM))).toBeGreaterThan(120);
    expect(computeOneWayLightDelaySec(Math.abs(kestrelOrbitM - aureliaOrbitM))).toBeGreaterThan(240);
  });
});

describe('3. Multi-Hop Relay Routing & Control Modes (solveCommsRoute)', () => {
  const aurelia = createOccludingBodyFromPack('aurelia', [0, 0, 0]);
  const cinderDef = packBody(WORLD_PACKS['karman-uncharted'], 'cinder');
  const cinderCenter: readonly [number, number, number] = [cinderDef.orbit!.semiMajorAxisM, 0, 0];
  const cinder = createOccludingBodyFromPack('cinder', cinderCenter);
  const subCinderGround: CommsGroundStation = {
    id: 'cape-dsn',
    name: 'Cape Tracking Array',
    positionM: siteToPositionEci(0, 0, LAUNCH_SITES.cape.elevationM, EARTH_BODY.radiusM),
    dsnLevel: 2,
    active: true,
  };

  it('gives uncrewed LEO probes remote-live control and lunar/Cinder probes remote-delayed control', () => {
    const leoPos = siteToPositionEci(0, 0, 220_000, EARTH_BODY.radiusM);
    const leoRoute = solveCommsRoute({
      vesselPositionM: leoPos,
      vesselAntenna: 'vhf-omni',
      isCrewed: false,
      avionicsTier: 2,
      groundStations: [subCinderGround],
      occluders: [aurelia],
    });
    expect(leoRoute.connected).toBe(true);
    expect(leoRoute.routeKind).toBe('direct');
    expect(leoRoute.hops).toHaveLength(1);
    expect(leoRoute.oneWayDelaySec).toBeLessThan(REMOTE_LIVE_DELAY_THRESHOLD_SEC);
    expect(leoRoute.controlMode).toBe('remote-live');
    expect(leoRoute.effectiveDelaySec).toBeCloseTo(leoRoute.oneWayDelaySec, 10);
    expect(leoRoute.reason).toBe('connected-direct');

    const nearCinderPos: readonly [number, number, number] = [cinderCenter[0] - cinderDef.radiusM - 100_000, 0, 0];
    const cinderRoute = solveCommsRoute({
      vesselPositionM: nearCinderPos,
      vesselAntenna: 'xband-dish',
      isCrewed: false,
      avionicsTier: 3,
      groundStations: [subCinderGround],
      occluders: [aurelia, cinder],
    });
    expect(cinderRoute.connected).toBe(true);
    expect(cinderRoute.oneWayDelaySec).toBeGreaterThan(REMOTE_LIVE_DELAY_THRESHOLD_SEC);
    expect(cinderRoute.controlMode).toBe('remote-delayed');
    expect(cinderRoute.effectiveDelaySec).toBeCloseTo(cinderRoute.oneWayDelaySec, 10);
  });

  it('gives crewed vessels local-crew control with 0 effective delay even at lunar lag, far-side occlusion, or plasma blackout', () => {
    const nearCinderPos: readonly [number, number, number] = [cinderCenter[0] - cinderDef.radiusM - 100_000, 0, 0];
    const farCinderPos: readonly [number, number, number] = [cinderCenter[0] + cinderDef.radiusM + 100_000, 0, 0];

    const crewNear = solveCommsRoute({
      vesselPositionM: nearCinderPos,
      vesselAntenna: 'xband-dish',
      isCrewed: true,
      groundStations: [subCinderGround],
      occluders: [aurelia, cinder],
    });
    expect(crewNear.connected).toBe(true);
    expect(crewNear.oneWayDelaySec).toBeGreaterThan(0.9);
    expect(crewNear.controlMode).toBe('local-crew');
    expect(crewNear.effectiveDelaySec).toBe(0);

    const crewFar = solveCommsRoute({
      vesselPositionM: farCinderPos,
      vesselAntenna: 'xband-dish',
      isCrewed: true,
      groundStations: [subCinderGround],
      occluders: [aurelia, cinder],
    });
    expect(crewFar.connected).toBe(false);
    expect(crewFar.reason).toBe('occluded');
    expect(crewFar.controlMode).toBe('local-crew');
    expect(crewFar.effectiveDelaySec).toBe(0);

    const crewPlasma = solveCommsRoute({
      vesselPositionM: siteToPositionEci(0, 0, 65_000, EARTH_BODY.radiusM),
      vesselAntenna: 'sband-medium',
      isCrewed: true,
      groundStations: [subCinderGround],
      occluders: [aurelia],
      inPlasmaBlackout: true,
    });
    expect(crewPlasma.connected).toBe(false);
    expect(crewPlasma.reason).toBe('plasma-blackout');
    expect(crewPlasma.controlMode).toBe('local-crew');
    expect(crewPlasma.effectiveDelaySec).toBe(0);
  });

  it('enforces plasma-blackout, occluded vs out-of-range reasons, and avionicsTier < 3 no-signal fallback', () => {
    const farCinderPos: readonly [number, number, number] = [cinderCenter[0] + cinderDef.radiusM + 100_000, 0, 0];

    const blackout = solveCommsRoute({
      vesselPositionM: siteToPositionEci(0, 0, 65_000, EARTH_BODY.radiusM),
      vesselAntenna: 'sband-medium',
      isCrewed: false,
      avionicsTier: 3,
      groundStations: [subCinderGround],
      occluders: [aurelia],
      inPlasmaBlackout: true,
    });
    expect(blackout.connected).toBe(false);
    expect(blackout.reason).toBe('plasma-blackout');
    expect(blackout.controlMode).toBe('autonomous-program-only');

    const blackoutTier2 = solveCommsRoute({
      vesselPositionM: siteToPositionEci(0, 0, 65_000, EARTH_BODY.radiusM),
      vesselAntenna: 'sband-medium',
      isCrewed: false,
      avionicsTier: 2,
      groundStations: [subCinderGround],
      occluders: [aurelia],
      inPlasmaBlackout: true,
    });
    expect(blackoutTier2.connected).toBe(false);
    expect(blackoutTier2.reason).toBe('plasma-blackout');
    expect(blackoutTier2.controlMode).toBe('no-signal');

    const unpoweredTier5 = solveCommsRoute({
      vesselPositionM: siteToPositionEci(0, 0, 220_000, EARTH_BODY.radiusM),
      vesselAntenna: 'sband-medium',
      isCrewed: false,
      avionicsTier: 5,
      vesselPowered: false,
      groundStations: [subCinderGround],
      occluders: [aurelia],
    });
    expect(unpoweredTier5.connected).toBe(false);
    expect(unpoweredTier5.reason).toBe('vessel-unpowered');
    expect(unpoweredTier5.controlMode).toBe('no-signal');

    const occludedTier3 = solveCommsRoute({
      vesselPositionM: farCinderPos,
      vesselAntenna: 'xband-dish',
      isCrewed: false,
      avionicsTier: 3,
      groundStations: [subCinderGround],
      occluders: [aurelia, cinder],
    });
    expect(occludedTier3.connected).toBe(false);
    expect(occludedTier3.reason).toBe('occluded');
    expect(occludedTier3.controlMode).toBe('autonomous-program-only');

    const occludedTier2 = solveCommsRoute({
      vesselPositionM: farCinderPos,
      vesselAntenna: 'xband-dish',
      isCrewed: false,
      avionicsTier: 2,
      groundStations: [subCinderGround],
      occluders: [aurelia, cinder],
    });
    expect(occludedTier2.connected).toBe(false);
    expect(occludedTier2.reason).toBe('occluded');
    expect(occludedTier2.controlMode).toBe('no-signal');

    const outOfRange = solveCommsRoute({
      vesselPositionM: [0, 50_000_000, 0],
      vesselAntenna: 'vhf-omni',
      isCrewed: false,
      avionicsTier: 1,
      groundStations: [subCinderGround],
      occluders: [aurelia],
    });
    expect(outOfRange.connected).toBe(false);
    expect(outOfRange.reason).toBe('out-of-range');
    expect(outOfRange.controlMode).toBe('no-signal');
  });

  it('routes around far-side Cinder occlusion through active powered relays and skips dead or limb-blocked relays', () => {
    const farCinderPos: readonly [number, number, number] = [cinderCenter[0] + cinderDef.radiusM + 100_000, 0, 0];
    const relays: CommsRelayNode[] = [
      {
        id: 'cinder-relay-dead',
        positionM: [cinderCenter[0], 0, cinderDef.radiusM + 4_500_000],
        antennaClass: 'xband-dish',
        active: true,
        powered: false,
      },
      {
        id: 'cinder-relay-low-blocked',
        positionM: [cinderCenter[0], 0, cinderDef.radiusM + 3_000_000],
        antennaClass: 'xband-dish',
        active: true,
        powered: true,
      },
      {
        id: 'cinder-relay-north',
        positionM: [cinderCenter[0], 0, cinderDef.radiusM + 5_000_000],
        antennaClass: 'xband-dish',
        active: true,
        powered: true,
      },
      {
        id: 'cinder-relay-far-weak',
        positionM: [cinderCenter[0], 0, -(cinderDef.radiusM + 120_000_000)],
        antennaClass: 'xband-dish',
        active: true,
        powered: true,
      },
    ];

    const route = solveCommsRoute({
      vesselId: 'cinder-orbiter',
      vesselPositionM: farCinderPos,
      vesselAntenna: 'sband-medium',
      isCrewed: false,
      avionicsTier: 3,
      groundStations: [subCinderGround],
      relays,
      occluders: [aurelia, cinder],
    });

    expect(route.connected).toBe(true);
    expect(route.routeKind).toBe('relay');
    expect(route.reason).toBe('connected-relay');
    expect(route.hops).toHaveLength(2);
    expect(route.hops[0]!.fromId).toBe('cinder-orbiter');
    expect(route.hops[0]!.toId).toBe('cinder-relay-north');
    expect(route.hops[1]!.fromId).toBe('cinder-relay-north');
    expect(route.hops[1]!.toId).toBe('cape-dsn');
    expect(route.groundStationId).toBe('cape-dsn');
    expect(route.signalStrength).toBeCloseTo(route.hops[0]!.signalStrength * route.hops[1]!.signalStrength, 10);
    expect(route.oneWayDelaySec).toBeCloseTo(route.totalDistanceM / SPEED_OF_LIGHT_MS, 10);
    expect(route.controlMode).toBe('remote-delayed');
  });

  it('finds a multi-hop 3-hop relay chain around planetary occlusion when no 1-hop or 2-hop path exists', () => {
    const r = EARTH_BODY.radiusM;
    const ground: CommsGroundStation = {
      id: 'cape',
      positionM: [r + 10, 0, 0],
      dsnLevel: 1,
      active: true,
    };
    const antipodeVessel: readonly [number, number, number] = [-(r + 400_000), 0, 0];
    const relays: CommsRelayNode[] = [
      { id: 'relay-west', positionM: [-7_000_000, r + 4_000_000, 0], antennaClass: 'sband-medium', active: true, powered: true },
      { id: 'relay-east', positionM: [7_000_000, r + 4_000_000, 0], antennaClass: 'sband-medium', active: true, powered: true },
    ];
    const occluders: OccludingBody[] = [aurelia];

    expect(hasLineOfSight(antipodeVessel, relays[1]!.positionM, occluders)).toBe(false);
    expect(hasLineOfSight(relays[0]!.positionM, ground.positionM, occluders)).toBe(false);

    const route = solveCommsRoute({
      vesselId: 'far-probe',
      vesselPositionM: antipodeVessel,
      vesselAntenna: 'sband-medium',
      isCrewed: false,
      groundStations: [ground],
      relays,
      occluders,
    });
    expect(route.connected).toBe(true);
    expect(route.routeKind).toBe('relay');
    expect(route.hops.map(h => `${h.fromId}->${h.toId}`)).toEqual([
      'far-probe->relay-west',
      'relay-west->relay-east',
      'relay-east->cape',
    ]);
    expect(route.totalDistanceM).toBeCloseTo(
      route.hops.reduce((sum, h) => sum + h.distanceM, 0), 6,
    );
  });
});

describe('4. Uploaded Flight Computer Command Queue (CommandUploadQueue)', () => {
  it('arms commands only after queuedAtSec + oneWayDelaySec and executes autonomously during far-side blackout', () => {
    const queue = new CommandUploadQueue();
    const lunarDelaySec = computeOneWayLightDelaySec(MOON_BODY.orbitRelativeToEarth!.semiMajorAxisM);

    const loiBurn = queue.enqueue(
      { id: 'loi-ignite', queuedAtSec: 100, executeAtSec: 600, action: 'ignition', label: 'LOI Retrograde Ignition' },
      lunarDelaySec,
      true,
    );
    const loiCutoff = queue.enqueue(
      { id: 'loi-cutoff', queuedAtSec: 100, executeAtSec: 780, action: 'cutoff', label: 'LOI Main Engine Cutoff' },
      lunarDelaySec,
      true,
    );

    expect(loiBurn.status).toBe('in-transit');
    expect(loiBurn.arrivesAtSec).toBeCloseTo(100 + lunarDelaySec, 8);
    expect(loiCutoff.status).toBe('in-transit');

    expect(queue.advance(101.0, true)).toEqual([]);
    expect(queue.getCommand('loi-ignite')?.status).toBe('in-transit');

    expect(queue.advance(102.0, true)).toEqual([]);
    expect(queue.getCommand('loi-ignite')?.status).toBe('armed');
    expect(queue.getCommand('loi-cutoff')?.status).toBe('armed');

    expect(queue.advance(400.0, false)).toEqual([]);
    expect(queue.cancel('loi-ignite', false)).toBe(false);

    const executedAt600 = queue.advance(600.0, false);
    expect(executedAt600.map(c => c.id)).toEqual(['loi-ignite']);
    expect(executedAt600[0]!.status).toBe('executed');
    expect(executedAt600[0]!.executedAtSec).toBe(600);

    const executedAt785 = queue.advance(785.0, false);
    expect(executedAt785.map(c => c.id)).toEqual(['loi-cutoff']);
    expect(queue.getByStatus('executed')).toHaveLength(2);
  });

  it('drops commands whose RF signal arrives while comms are occluded or queued without an uplink', () => {
    const queue = new CommandUploadQueue();

    const lostInTransit = queue.enqueue(
      { id: 'late-upload', queuedAtSec: 50, executeAtSec: 300, action: 'execute-burn', label: 'Late Maneuver' },
      180,
      true,
    );
    expect(lostInTransit.status).toBe('in-transit');

    expect(queue.advance(230, false)).toEqual([]);
    expect(queue.getCommand('late-upload')?.status).toBe('dropped');
    expect(queue.advance(300, false)).toEqual([]);

    const blindAttempt = queue.enqueue(
      { id: 'blind-cmd', queuedAtSec: 310, executeAtSec: 320, action: 'stage', label: 'Stage Separation' },
      1.2,
      false,
    );
    expect(blindAttempt.status).toBe('dropped');
  });

  it('supports zero-delay instant arming, immediate delayed commands, cancellation while connected, and input validation', () => {
    const queue = new CommandUploadQueue();

    const localCmd = queue.enqueue(
      { id: 'local-stage', queuedAtSec: 10, executeAtSec: 15, action: 'stage', label: 'Stage 1 Sep' },
      0,
      true,
    );
    expect(localCmd.status).toBe('armed');

    const delayedImmediate = queue.enqueue(
      { id: 'kestrel-ping', queuedAtSec: 20, executeAtSec: 20, action: 'science-collect', label: 'Collect Spectra' },
      300,
      true,
    );
    expect(delayedImmediate.status).toBe('in-transit');
    expect(queue.advance(319, true).map(c => c.id)).toEqual(['local-stage']);
    expect(queue.getCommand('kestrel-ping')?.status).toBe('in-transit');
    expect(queue.advance(320, true).map(c => c.id)).toEqual(['kestrel-ping']);

    queue.enqueue(
      { id: 'abortable', queuedAtSec: 400, executeAtSec: 500, action: 'deploy-chutes', label: 'Chute Arm' },
      2,
      true,
    );
    expect(queue.cancel('abortable', true)).toBe(true);
    expect(queue.getCommand('abortable')?.status).toBe('cancelled');
    expect(queue.advance(550, true)).toEqual([]);
    expect(queue.clearFinished()).toBe(3);
    expect(queue.getCommands()).toEqual([]);

    expect(() => queue.enqueue(
      { id: '  ', queuedAtSec: 0, executeAtSec: 1, action: 'stage', label: 'Bad' }, 0,
    )).toThrow(RangeError);
    expect(() => queue.enqueue(
      { id: 'neg-delay', queuedAtSec: 0, executeAtSec: 1, action: 'stage', label: 'Bad' }, -1,
    )).toThrow(RangeError);
  });
});
