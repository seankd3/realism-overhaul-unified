import { describe, expect, it } from 'vitest';
import { WORLD_PACKS, packBody } from '../../src/data/karmanSystem.ts';
import { computeOsculatingOrbit } from '../../src/data/orbital.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../../src/data/worlds.ts';
import { cross3, dot3 } from '../../src/sim/coords.ts';
import {
  computeBurnFrame,
  computeSoiRadiusM,
  createBodyTargetOrbit,
  estimateTsiolkovskyBurn,
  evaluateManeuverNode,
  planCircularizeAtApoapsis,
  planHohmannTransferNode,
  propagateKeplerState,
  type ManeuverTargetOrbit,
} from '../../src/sim/maneuverPlanner.ts';

const MU = EARTH_BODY.muM3S2;
const RE = EARTH_BODY.radiusM;

function circularOrbitState(altM: number, incRad = 0, phaseRad = 0) {
  const r = RE + altM;
  const v = Math.sqrt(MU / r);
  const c = Math.cos(phaseRad), s = Math.sin(phaseRad);
  const ci = Math.cos(incRad), si = Math.sin(incRad);
  return {
    pos: [r * c, r * s * ci, r * s * si] as const,
    vel: [-v * s, v * c * ci, v * c * si] as const,
    r,
    v,
  };
}

describe('64-bit Kepler propagator & LVLH RTN burn frame', () => {
  it('propagates circular, inclined, polar, and retrograde orbits with exact period closure', () => {
    for (const incDeg of [0, 28.5, 90, 180]) {
      const { pos, vel } = circularOrbitState(300_000, (incDeg * Math.PI) / 180, 0.35);
      const orbit = computeOsculatingOrbit(pos, vel, MU, RE);

      // Quarter-period advance rotates position by 90 degrees while conserving r and |v|
      const q = propagateKeplerState(pos, vel, orbit.periodSec * 0.25, MU, RE);
      expect(dot3(pos, q.nodePosEciM) / (Math.hypot(...pos) * Math.hypot(...q.nodePosEciM))).toBeCloseTo(0, 8);
      expect(Math.hypot(...q.nodePosEciM)).toBeCloseTo(Math.hypot(...pos), 2);
      expect(Math.hypot(...q.nodeVelEciMS)).toBeCloseTo(Math.hypot(...vel), 6);

      // Exact full-period closure
      const full = propagateKeplerState(pos, vel, orbit.periodSec, MU, RE);
      expect(Math.hypot(
        full.nodePosEciM[0] - pos[0],
        full.nodePosEciM[1] - pos[1],
        full.nodePosEciM[2] - pos[2],
      )).toBeLessThan(1e-2);
      expect(Math.hypot(
        full.nodeVelEciMS[0] - vel[0],
        full.nodeVelEciMS[1] - vel[1],
        full.nodeVelEciMS[2] - vel[2],
      )).toBeLessThan(1e-5);
    }
  });

  it('solves elliptical Kepler equation accurately across high eccentricity and satisfies composition', () => {
    const rPeri = RE + 200_000;
    const rApo = RE + 35_786_000; // GTO (e ~ 0.73)
    const a = 0.5 * (rPeri + rApo);
    const vPeri = Math.sqrt(MU * (2 / rPeri - 1 / a));
    const inc = (28.5 * Math.PI) / 180;
    const pos = [rPeri, 0, 0] as const;
    const vel = [0, vPeri * Math.cos(inc), vPeri * Math.sin(inc)] as const;

    const initial = computeOsculatingOrbit(pos, vel, MU, RE);
    expect(initial.eccentricity).toBeGreaterThan(0.7);

    // Propagate to apoapsis: should hit exact apoapsis radius and speed with r . v = 0
    const atApo = propagateKeplerState(pos, vel, initial.timeToApoapsisSec, MU, RE);
    expect(Math.hypot(...atApo.nodePosEciM)).toBeCloseTo(rApo, 1);
    const expectedVApo = Math.sqrt(MU * (2 / rApo - 1 / a));
    expect(Math.hypot(...atApo.nodeVelEciMS)).toBeCloseTo(expectedVApo, 6);
    expect(Math.abs(dot3(atApo.nodePosEciM, atApo.nodeVelEciMS))).toBeLessThan(1);

    // Group composition: propagate(dt1) then propagate(dt2) === propagate(dt1 + dt2)
    const dt1 = 4_123.5;
    const dt2 = 9_876.25;
    const step1 = propagateKeplerState(pos, vel, dt1, MU, RE);
    const step2 = propagateKeplerState(step1.nodePosEciM, step1.nodeVelEciMS, dt2, MU, RE);
    const direct = propagateKeplerState(pos, vel, dt1 + dt2, MU, RE);
    expect(Math.hypot(
      step2.nodePosEciM[0] - direct.nodePosEciM[0],
      step2.nodePosEciM[1] - direct.nodePosEciM[1],
      step2.nodePosEciM[2] - direct.nodePosEciM[2],
    )).toBeLessThan(1e-2);
    expect(step2.orbit.specificEnergyJPerKg).toBeCloseTo(initial.specificEnergyJPerKg, 5);
  });

  it('solves hyperbolic (e > 1) and parabolic (e = 1) propagation while conserving energy and angular momentum', () => {
    const rPeri = RE + 300_000;
    const vEsc = Math.sqrt((2 * MU) / rPeri);

    // Hyperbolic escape trajectory (v = 1.25 * v_esc, e ~ 2.125)
    const posH = [rPeri, 0, 0] as const;
    const velH = [0, vEsc * 1.25, 0] as const;
    const initH = computeOsculatingOrbit(posH, velH, MU, RE);
    expect(initH.isHyperbolic).toBe(true);
    expect(initH.eccentricity).toBeGreaterThan(2.0);

    const h0 = cross3(posH, velH);
    const propH = propagateKeplerState(posH, velH, 3_600, MU, RE);
    const h1 = cross3(propH.nodePosEciM, propH.nodeVelEciMS);
    expect(Math.hypot(...propH.nodePosEciM)).toBeGreaterThan(rPeri * 4);
    expect(propH.orbit.eccentricity).toBeCloseTo(initH.eccentricity, 9);
    expect(propH.orbit.specificEnergyJPerKg).toBeCloseTo(initH.specificEnergyJPerKg, 4);
    expect(Math.hypot(h1[0] - h0[0], h1[1] - h0[1], h1[2] - h0[2]) / Math.hypot(...h0)).toBeLessThan(1e-11);

    // Exact parabolic boundary (v = v_esc, e = 1)
    const propP = propagateKeplerState([rPeri, 0, 0], [0, vEsc, 0], 1_800, MU, RE);
    expect(Number.isFinite(propP.nodePosEciM[0])).toBe(true);
    expect(Math.hypot(...propP.nodePosEciM)).toBeGreaterThan(rPeri * 2);
    expect(Math.abs(propP.orbit.specificEnergyJPerKg)).toBeLessThan(1);
  });

  it('produces an orthonormal right-handed LVLH burn frame everywhere on an eccentric inclined orbit', () => {
    const rPeri = RE + 250_000;
    const vPeri = 9_400;
    const inc = (51.6 * Math.PI) / 180;
    const prop = propagateKeplerState([rPeri, 0, 0], [0, vPeri * Math.cos(inc), vPeri * Math.sin(inc)], 1_450, MU, RE);
    const { prograde, normal, radialOut } = prop.burnFrame;

    expect(Math.hypot(...prograde)).toBeCloseTo(1, 12);
    expect(Math.hypot(...normal)).toBeCloseTo(1, 12);
    expect(Math.hypot(...radialOut)).toBeCloseTo(1, 12);
    expect(dot3(prograde, normal)).toBeCloseTo(0, 12);
    expect(dot3(prograde, radialOut)).toBeCloseTo(0, 12);
    expect(dot3(normal, radialOut)).toBeCloseTo(0, 12);

    const checkRad = cross3(prograde, normal);
    expect(dot3(checkRad, radialOut)).toBeCloseTo(1, 12);
    expect(dot3(radialOut, prop.nodePosEciM)).toBeGreaterThan(0);

    // Degenerate zero-velocity fallback still returns finite orthonormal basis
    const deg = computeBurnFrame([RE, 0, 0], [0, 0, 0]);
    expect(Math.hypot(...deg.prograde)).toBeCloseTo(1, 12);
    expect(Math.hypot(...deg.normal)).toBeCloseTo(1, 12);
    expect(Math.hypot(...deg.radialOut)).toBeCloseTo(1, 12);
  });
});

describe('Tsiolkovsky burn-time estimator & interactive maneuver node evaluation', () => {
  it('computes exact finite Tsiolkovsky burn duration, propellant mass, and split-burn lead time', () => {
    const vehicle = { massKg: 25_000, thrustN: 120_000, ispS: 340 };
    const dv = 3_110;
    const ve = vehicle.ispS * STANDARD_GRAVITY_MS2;
    const expectedPropKg = vehicle.massKg * (1 - Math.exp(-dv / ve));
    const expectedDurationSec = expectedPropKg / (vehicle.thrustN / ve);
    const naiveConstantMassDuration = dv / (vehicle.thrustN / vehicle.massKg);

    const burn = estimateTsiolkovskyBurn(dv, vehicle);
    expect(burn.propellantNeededKg).toBeCloseTo(expectedPropKg, 6);
    expect(burn.burnDurationSec).toBeCloseTo(expectedDurationSec, 6);
    expect(burn.burnDurationSec).toBeLessThan(naiveConstantMassDuration * 0.7);

    const { pos, vel } = circularOrbitState(200_000);
    const evalRes = evaluateManeuverNode({
      posEciM: pos,
      velEciMS: vel,
      muM3S2: MU,
      bodyRadiusM: RE,
      node: { leadTimeSec: 1_200, progradeMS: dv, normalMS: 0, radialMS: 0 },
      vehicle,
    });
    expect(evalRes.deltaVMS).toBeCloseTo(dv, 9);
    expect(evalRes.burnDurationSec).toBeCloseTo(expectedDurationSec, 6);
    expect(evalRes.startBurnAtLeadSec).toBeCloseTo(1_200 - expectedDurationSec * 0.5, 6);
    expect(evalRes.propellantNeededKg).toBeCloseTo(expectedPropKg, 6);
    expect(evalRes.closestApproachM).toBeNull();
    expect(evalRes.encounterCaptured).toBe(false);
  });

  it('applies normal and radial burn components accurately to inclination and orbital shape', () => {
    const { pos, vel, v } = circularOrbitState(300_000);

    // Pure normal burn tilts inclination while raising speed by sqrt(v^2 + dv^2)
    const normalEval = evaluateManeuverNode({
      posEciM: pos,
      velEciMS: vel,
      node: { leadTimeSec: 0, progradeMS: 0, normalMS: 1_000, radialMS: 0 },
    });
    expect(normalEval.postBurnOrbit.inclinationRad).toBeCloseTo(Math.atan2(1_000, v), 8);

    // Pure radial-out burn injects eccentricity without tilting inclination
    const radialEval = evaluateManeuverNode({
      posEciM: pos,
      velEciMS: vel,
      node: { leadTimeSec: 600, progradeMS: 0, normalMS: 0, radialMS: 500 },
    });
    expect(radialEval.postBurnOrbit.inclinationRad).toBeCloseTo(0, 9);
    expect(radialEval.postBurnOrbit.eccentricity).toBeGreaterThan(0.05);
    expect(radialEval.postBurnOrbit.apoapsisAltM).toBeGreaterThan(300_000);
    expect(radialEval.postBurnOrbit.periapsisAltM).toBeLessThan(300_000);
  });
});

describe('One-click circularize, Hohmann transfer, and Cinder/Station closest-approach solver', () => {
  it('plans one-click circularization at apoapsis and hyperbolic capture at periapsis', () => {
    const rPeri = RE + 180_000;
    const rApo = RE + 800_000;
    const a = 0.5 * (rPeri + rApo);
    const vPeri = Math.sqrt(MU * (2 / rPeri - 1 / a));
    const pos = [rPeri, 0, 0] as const;
    const vel = [0, vPeri, 0] as const;

    const circNode = planCircularizeAtApoapsis(pos, vel, MU, RE);
    expect(circNode.leadTimeSec).toBeGreaterThan(2_500);
    expect(circNode.progradeMS).toBeGreaterThan(100);
    expect(circNode.normalMS).toBe(0);
    expect(circNode.radialMS).toBe(0);

    const evalCirc = evaluateManeuverNode({ posEciM: pos, velEciMS: vel, muM3S2: MU, bodyRadiusM: RE, node: circNode });
    expect(evalCirc.postBurnOrbit.eccentricity).toBeLessThan(1e-6);
    expect(evalCirc.postBurnOrbit.apoapsisAltM).toBeCloseTo(800_000, -1);
    expect(evalCirc.postBurnOrbit.periapsisAltM).toBeCloseTo(800_000, -1);

    // Incoming Cinder hyperbolic arrival: circularize at periapsis captures into 50 km Cinder orbit
    const cinder = packBody(WORLD_PACKS['karman-uncharted'], 'cinder');
    const rCinderPeri = cinder.radiusM + 50_000;
    const vInf = 850;
    const vHypPeri = Math.sqrt(vInf * vInf + (2 * cinder.muM3S2) / rCinderPeri);
    // Start 600 s before periapsis by reversing a 600 s forward propagation
    const forward = propagateKeplerState([rCinderPeri, 0, 0], [0, vHypPeri, 0], 600, cinder.muM3S2, cinder.radiusM);
    const incomingPos = [forward.nodePosEciM[0], -forward.nodePosEciM[1], 0] as const;
    const incomingVel = [-forward.nodeVelEciMS[0], forward.nodeVelEciMS[1], 0] as const;

    const loiNode = planCircularizeAtApoapsis(incomingPos, incomingVel, cinder.muM3S2, cinder.radiusM, 'periapsis');
    expect(loiNode.leadTimeSec).toBeCloseTo(600, 2);
    expect(loiNode.progradeMS).toBeLessThan(-700);

    const loiEval = evaluateManeuverNode({
      posEciM: incomingPos,
      velEciMS: incomingVel,
      muM3S2: cinder.muM3S2,
      bodyRadiusM: cinder.radiusM,
      node: loiNode,
    });
    expect(loiEval.postBurnOrbit.isHyperbolic).toBe(false);
    expect(loiEval.postBurnOrbit.eccentricity).toBeLessThan(1e-5);
    expect(loiEval.postBurnOrbit.periapsisAltM).toBeCloseTo(50_000, -1);
  });

  it('plans Hohmann transfers to GEO and lower orbits with exact target apsides', () => {
    const { pos, vel } = circularOrbitState(200_000);
    const gtoNode = planHohmannTransferNode({ posEciM: pos, velEciMS: vel, targetAltM: 35_786_000 });
    expect(gtoNode.progradeMS).toBeGreaterThan(2_400);
    expect(gtoNode.progradeMS).toBeLessThan(2_500);
    expect(gtoNode.normalMS).toBe(0);
    expect(gtoNode.radialMS).toBe(0);

    const gtoEval = evaluateManeuverNode({ posEciM: pos, velEciMS: vel, node: gtoNode });
    expect(gtoEval.postBurnOrbit.apoapsisAltM).toBeCloseTo(35_786_000, -1);
    expect(gtoEval.postBurnOrbit.periapsisAltM).toBeCloseTo(200_000, -1);

    // Downward Hohmann transfer from 800 km to 200 km
    const high = circularOrbitState(800_000);
    const lowerNode = planHohmannTransferNode({ posEciM: high.pos, velEciMS: high.vel, targetAltM: 200_000 });
    expect(lowerNode.progradeMS).toBeLessThan(-100);
    const lowerEval = evaluateManeuverNode({ posEciM: high.pos, velEciMS: high.vel, node: lowerNode });
    expect(lowerEval.postBurnOrbit.periapsisAltM).toBeCloseTo(200_000, -1);
  });

  it('derives Cinder at 300,000 km from WORLD_PACKS and captures Cinder SOI via phased Hohmann TLI', () => {
    const rawAurelia = packBody(WORLD_PACKS['karman-uncharted'], 'aurelia');
    const rawCinder = packBody(WORLD_PACKS['karman-uncharted'], 'cinder');
    const cinderTarget = createBodyTargetOrbit('cinder', { includeInclination: true, includeEccentricity: true });

    expect(cinderTarget.name).toBe('Cinder');
    expect(cinderTarget.semiMajorAxisM).toBe(rawCinder.orbit!.semiMajorAxisM);
    expect(cinderTarget.semiMajorAxisM).toBe(300_000_000);
    expect(cinderTarget.soiRadiusM).toBeCloseTo(
      computeSoiRadiusM(rawCinder.orbit!.semiMajorAxisM, rawCinder.muM3S2, rawAurelia.muM3S2),
      6,
    );
    expect(cinderTarget.soiRadiusM).toBeGreaterThan(45_000_000);

    const { pos, vel } = circularOrbitState(200_000);
    const vehicle = { massKg: 42_000, thrustN: 220_000, ispS: 348 };

    // Coplanar Cinder target: exact bullseye within meters
    const coplanarCinder = createBodyTargetOrbit('cinder', { includeInclination: false, phaseAngleRad: 1.1 });
    const tliNode = planHohmannTransferNode({ posEciM: pos, velEciMS: vel, targetOrbit: coplanarCinder });
    expect(tliNode.progradeMS).toBeGreaterThan(3_050);
    expect(tliNode.progradeMS).toBeLessThan(3_150);

    const tliEval = evaluateManeuverNode({
      posEciM: pos,
      velEciMS: vel,
      node: tliNode,
      vehicle,
      targetOrbit: coplanarCinder,
    });
    expect(tliEval.encounterCaptured).toBe(true);
    expect(tliEval.targetName).toBe('Cinder');
    expect(tliEval.closestApproachM!).toBeLessThan(1_000);
    expect(tliEval.timeToClosestApproachSec!).toBeGreaterThan(tliNode.leadTimeSec + 180_000);
    expect(tliEval.burnDurationSec).toBeGreaterThan(200);
    expect(tliEval.propellantNeededKg).toBeGreaterThan(20_000);

    // Full 3D Cinder (4.2 deg inclination + 0.04 eccentricity): planar TLI still captures SOI cleanly
    const tli3dNode = planHohmannTransferNode({ posEciM: pos, velEciMS: vel, targetOrbit: cinderTarget });
    const tli3dEval = evaluateManeuverNode({ posEciM: pos, velEciMS: vel, node: tli3dNode, targetOrbit: cinderTarget });
    expect(tli3dEval.encounterCaptured).toBe(true);
    expect(tli3dEval.closestApproachM!).toBeLessThan(cinderTarget.soiRadiusM);

    // Out-of-phase Cinder (shifted 180 deg) at the exact same burn time misses SOI
    const missedCinder: ManeuverTargetOrbit = { ...coplanarCinder, phaseAngleRad: coplanarCinder.phaseAngleRad + Math.PI };
    const missedEval = evaluateManeuverNode({ posEciM: pos, velEciMS: vel, node: tliNode, targetOrbit: missedCinder });
    expect(missedEval.encounterCaptured).toBe(false);
    expect(missedEval.closestApproachM!).toBeGreaterThan(coplanarCinder.soiRadiusM * 3);
  });

  it('solves exact LEO space-station rendezvous and hyperbolic Cinder flyby closest approaches', () => {
    // 1. LEO station at 400 km with 5 km approach sphere
    const { pos, vel } = circularOrbitState(200_000);
    const station: ManeuverTargetOrbit = {
      name: 'Karman Orbital Station',
      semiMajorAxisM: RE + 400_000,
      phaseAngleRad: 0.9,
      soiRadiusM: 5_000,
    };
    const rdvNode = planHohmannTransferNode({ posEciM: pos, velEciMS: vel, targetOrbit: station });
    const rdvEval = evaluateManeuverNode({ posEciM: pos, velEciMS: vel, node: rdvNode, targetOrbit: station });
    expect(rdvEval.encounterCaptured).toBe(true);
    expect(rdvEval.closestApproachM!).toBeLessThan(500);

    // 2. Fast hyperbolic flyby of Cinder (v > escape velocity)
    const fastNode = { leadTimeSec: 0, progradeMS: 3_500, normalMS: 0, radialMS: 0 };
    const probeEval = evaluateManeuverNode({ posEciM: pos, velEciMS: vel, node: fastNode });
    expect(probeEval.postBurnOrbit.isHyperbolic).toBe(true);
    // Find where the hyperbolic trajectory crosses r = 300,000 km and place Cinder right there
    const dummyCinder = createBodyTargetOrbit('cinder', { includeInclination: false, phaseAngleRad: 0 });
    const scanEval = evaluateManeuverNode({ posEciM: pos, velEciMS: vel, node: fastNode, targetOrbit: dummyCinder });
    expect(scanEval.closestApproachM).not.toBeNull();
    // Place Cinder at the exact crossing angle so the hyperbolic flyby hits dead-center
    const tCross = 95_000;
    const shipAtCross = propagateKeplerState(pos, probeEval.postBurnVelEciMS, tCross, MU, RE);
    const crossAngle = Math.atan2(shipAtCross.nodePosEciM[1], shipAtCross.nodePosEciM[0]);
    const nCinder = Math.sqrt(MU / (dummyCinder.semiMajorAxisM ** 3));
    const alignedHyperCinder: ManeuverTargetOrbit = {
      ...dummyCinder,
      phaseAngleRad: crossAngle - nCinder * tCross,
    };
    const flybyEval = evaluateManeuverNode({
      posEciM: pos,
      velEciMS: vel,
      node: fastNode,
      targetOrbit: alignedHyperCinder,
    });
    expect(flybyEval.encounterCaptured).toBe(true);
    expect(flybyEval.closestApproachM!).toBeLessThan(alignedHyperCinder.soiRadiusM);
  });
});
