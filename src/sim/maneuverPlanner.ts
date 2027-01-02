import type { Vec3Tuple } from '../contracts/world.ts';
import { WORLD_PACKS, packBody, type WorldPackId } from '../data/karmanSystem.ts';
import { computeOsculatingOrbit, perifocalToEci, type OsculatingOrbit } from '../data/orbital.ts';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../data/worlds.ts';
import { cross3, dot3, normalize3 } from './coords.ts';

const TAU = Math.PI * 2;
const CIRC_EPS = 1e-8;
const PARABOLIC_EPS = 1e-8;
const GOLDEN_INV = (Math.sqrt(5) - 1) * 0.5;
const UNCHARTED_PACK = WORLD_PACKS['karman-uncharted'];

export interface ManeuverNodeSpec {
  readonly leadTimeSec: number; readonly progradeMS: number;
  readonly normalMS: number; readonly radialMS: number;
}
export interface ManeuverBurnFrame {
  readonly prograde: Vec3Tuple; readonly normal: Vec3Tuple; readonly radialOut: Vec3Tuple;
}
export interface PropagatedKeplerState {
  readonly leadTimeSec: number; readonly nodePosEciM: Vec3Tuple; readonly nodeVelEciMS: Vec3Tuple;
  readonly orbit: OsculatingOrbit; readonly burnFrame: ManeuverBurnFrame;
}
export interface ManeuverVehicleSpec {
  readonly massKg: number; readonly thrustN: number; readonly ispS: number;
}
export interface TsiolkovskyBurnEstimate {
  readonly deltaVMS: number; readonly burnDurationSec: number;
  readonly propellantNeededKg: number; readonly exhaustVelocityMS: number;
}
export interface ManeuverTargetOrbit {
  readonly semiMajorAxisM: number; readonly phaseAngleRad: number;
  readonly soiRadiusM: number; readonly name: string;
  readonly inclinationRad?: number; readonly raanRad?: number;
  readonly eccentricity?: number; readonly argPeriapsisRad?: number;
  readonly searchDurationSec?: number;
}
export interface EvaluateManeuverInput {
  readonly posEciM: ArrayLike<number>; readonly velEciMS: ArrayLike<number>;
  readonly muM3S2?: number; readonly bodyRadiusM?: number;
  readonly node: ManeuverNodeSpec; readonly vehicle?: ManeuverVehicleSpec;
  readonly targetOrbit?: ManeuverTargetOrbit;
}
export interface ManeuverEvaluation {
  readonly node: ManeuverNodeSpec; readonly leadTimeSec: number;
  readonly nodePosEciM: Vec3Tuple; readonly nodeVelEciMS: Vec3Tuple;
  readonly burnFrame: ManeuverBurnFrame; readonly dvVecEciMS: Vec3Tuple;
  readonly deltaVMS: number; readonly postBurnVelEciMS: Vec3Tuple;
  readonly preBurnOrbit: OsculatingOrbit; readonly postBurnOrbit: OsculatingOrbit;
  readonly burnDurationSec: number; readonly startBurnAtLeadSec: number; readonly propellantNeededKg: number;
  readonly closestApproachM: number | null; readonly timeToClosestApproachSec: number | null;
  readonly encounterCaptured: boolean; readonly targetName: string | null;
  readonly closestApproachPosEciM: Vec3Tuple | null; readonly targetPosAtApproachEciM: Vec3Tuple | null;
}
export interface HohmannTransferInput {
  readonly posEciM: ArrayLike<number>; readonly velEciMS: ArrayLike<number>;
  readonly muM3S2?: number; readonly bodyRadiusM?: number;
  readonly targetAltM?: number; readonly targetRadiusM?: number;
  readonly targetOrbit?: ManeuverTargetOrbit; readonly leadTimeSec?: number;
}
export interface BodyTargetOrbitOptions {
  readonly packId?: WorldPackId; readonly epochSec?: number; readonly phaseAngleRad?: number;
  readonly includeInclination?: boolean; readonly includeEccentricity?: boolean;
}

const finite = (x: number, fallback = 0) => (Number.isFinite(x) ? x : fallback);
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const wrapTau = (rad: number) => { const t = rad % TAU; return t < 0 ? t + TAU : t; };
const wrapPi = (rad: number) => { const t = (rad + Math.PI) % TAU; return (t < 0 ? t + TAU : t) - Math.PI; };
const readVec3 = (v: ArrayLike<number>): Vec3Tuple => [finite(v[0]!), finite(v[1]!), finite(v[2]!)];
const bodyParams = (mu?: number, r?: number) => [
  Math.max(1, finite(mu ?? EARTH_BODY.muM3S2, EARTH_BODY.muM3S2)),
  Math.max(1, finite(r ?? EARTH_BODY.radiusM, EARTH_BODY.radiusM)),
] as const;

/** Orthonormal LVLH burn frame: prograde along velocity, normal along h, radialOut in-plane outward. */
export function computeBurnFrame(posEciM: ArrayLike<number>, velEciMS: ArrayLike<number>): ManeuverBurnFrame {
  const r = readVec3(posEciM), v = readVec3(velEciMS);
  const vMag = Math.hypot(v[0], v[1], v[2]), rMag = Math.hypot(r[0], r[1], r[2]);
  const prograde: Vec3Tuple = vMag > 1e-12
    ? [v[0] / vMag, v[1] / vMag, v[2] / vMag]
    : (rMag > 1e-12 ? [r[0] / rMag, r[1] / rMag, r[2] / rMag] : [0, 1, 0]);
  const hRaw = cross3(r, v), hMag = Math.hypot(hRaw[0], hRaw[1], hRaw[2]);
  const normal: Vec3Tuple = hMag > 1e-12
    ? [hRaw[0] / hMag, hRaw[1] / hMag, hRaw[2] / hMag]
    : normalize3(cross3(Math.abs(prograde[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], prograde));
  return { prograde, normal, radialOut: normalize3(cross3(prograde, normal)) };
}

function solveEllipticKepler(meanAnomalyRad: number, e: number): number {
  const m = wrapPi(meanAnomalyRad);
  if (e < CIRC_EPS) return m;
  let E = e < 0.8 ? m + e * Math.sin(m) : m + (m >= 0 ? 0.85 : -0.85) * e;
  for (let i = 0; i < 32; i++) {
    const s = Math.sin(E), c = Math.cos(E), f = E - e * s - m, fp = 1 - e * c;
    const denom = fp - (0.5 * f * e * s) / Math.max(1e-12, fp);
    const step = Math.abs(denom) > 1e-12 ? f / denom : f / Math.max(1e-12, fp);
    E -= step;
    if (Math.abs(step) < 1e-13) break;
  }
  return E;
}

function solveHyperbolicKepler(meanAnomalyRad: number, e: number): number {
  let H = Math.asinh(meanAnomalyRad / Math.max(1, e));
  for (let i = 0; i < 40; i++) {
    H = clamp(H, -45, 45);
    const step = (e * Math.sinh(H) - H - meanAnomalyRad) / Math.max(1e-12, e * Math.cosh(H) - 1);
    H -= step;
    if (Math.abs(step) < 1e-13) break;
  }
  return clamp(H, -45, 45);
}

interface KeplerCache {
  readonly orbit: OsculatingOrbit; readonly mu: number; readonly p: number;
  readonly P: Vec3Tuple; readonly Q: Vec3Tuple; readonly meanMotion: number;
  readonly initialMeanAnomaly: number;
  readonly regime: 'circular' | 'elliptic' | 'parabolic' | 'hyperbolic' | 'radial';
  readonly r0: Vec3Tuple; readonly v0: Vec3Tuple;
}

function buildKeplerCache(posEciM: ArrayLike<number>, velEciMS: ArrayLike<number>, mu: number, bodyRadiusM: number): KeplerCache {
  const r0 = readVec3(posEciM), v0 = readVec3(velEciMS);
  const orbit = computeOsculatingOrbit(r0, v0, mu, bodyRadiusM);
  const hVec = cross3(r0, v0), p = (hVec[0] * hVec[0] + hVec[1] * hVec[1] + hVec[2] * hVec[2]) / mu;
  const P = perifocalToEci(1, 0, orbit.raanRad, orbit.inclinationRad, orbit.argPeriapsisRad);
  const Q = perifocalToEci(1, Math.PI * 0.5, orbit.raanRad, orbit.inclinationRad, orbit.argPeriapsisRad);
  if (p <= 1e-3) return { orbit, mu, p, P, Q, meanMotion: 0, initialMeanAnomaly: 0, regime: 'radial', r0, v0 };

  const e = orbit.eccentricity, a = orbit.semiMajorAxisM;
  if (!orbit.isHyperbolic && Number.isFinite(a) && a > 0 && e < 1 - PARABOLIC_EPS) {
    const meanMotion = Math.sqrt(mu / (a * a * a));
    if (e < CIRC_EPS) return { orbit, mu, p, P, Q, meanMotion, initialMeanAnomaly: orbit.trueAnomalyRad, regime: 'circular', r0, v0 };
    const E0 = Math.atan2(Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(orbit.trueAnomalyRad), e + Math.cos(orbit.trueAnomalyRad));
    return { orbit, mu, p, P, Q, meanMotion, initialMeanAnomaly: E0 - e * Math.sin(E0), regime: 'elliptic', r0, v0 };
  }
  const nu0 = orbit.trueAnomalyRad > Math.PI ? orbit.trueAnomalyRad - TAU : orbit.trueAnomalyRad;
  if (Number.isFinite(a) && a < 0 && e > 1 + PARABOLIC_EPS) {
    const absA = Math.abs(a), meanMotion = Math.sqrt(mu / (absA * absA * absA));
    const H0 = Math.asinh((Math.sqrt(e * e - 1) * Math.sin(nu0)) / Math.max(1e-12, 1 + e * Math.cos(nu0)));
    return { orbit, mu, p, P, Q, meanMotion, initialMeanAnomaly: e * Math.sinh(H0) - H0, regime: 'hyperbolic', r0, v0 };
  }
  const d0 = Math.tan(clamp(nu0 * 0.5, -1.55, 1.55));
  return {
    orbit, mu, p, P, Q, meanMotion: Math.sqrt(mu / (p * p * p)),
    initialMeanAnomaly: 0.5 * (d0 + (d0 * d0 * d0) / 3), regime: 'parabolic', r0, v0,
  };
}

function evalKeplerAt(cache: KeplerCache, dtSec: number): { readonly pos: Vec3Tuple; readonly vel: Vec3Tuple } {
  if (dtSec <= 0 || cache.regime === 'radial') return { pos: cache.r0, vel: cache.v0 };
  const { orbit, mu, p, P, Q, meanMotion, initialMeanAnomaly, regime } = cache;
  const e = orbit.eccentricity, a = orbit.semiMajorAxisM;
  let r1: number, nu1: number, eEff = e;

  if (regime === 'circular') {
    eEff = 0; r1 = a; nu1 = wrapTau(initialMeanAnomaly + meanMotion * dtSec);
  } else if (regime === 'elliptic') {
    const E = solveEllipticKepler(initialMeanAnomaly + meanMotion * dtSec, e);
    r1 = a * (1 - e * Math.cos(E));
    nu1 = Math.atan2(Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(E), Math.cos(E) - e);
  } else if (regime === 'hyperbolic') {
    const H = solveHyperbolicKepler(initialMeanAnomaly + meanMotion * dtSec, e);
    r1 = Math.abs(a) * (e * Math.cosh(H) - 1);
    nu1 = Math.atan2(Math.sqrt(Math.max(0, e * e - 1)) * Math.sinh(H), e - Math.cosh(H));
  } else {
    eEff = 1;
    const B = initialMeanAnomaly + meanMotion * dtSec;
    const w = Math.cbrt(3 * B + Math.sqrt(9 * B * B + 1));
    nu1 = 2 * Math.atan(w - 1 / w);
    r1 = p / Math.max(1e-12, 1 + Math.cos(nu1));
  }
  const pos = perifocalToEci(r1, nu1, orbit.raanRad, orbit.inclinationRad, orbit.argPeriapsisRad);
  const vScale = Math.sqrt(mu / p), vP = -vScale * Math.sin(nu1), vQ = vScale * (eEff + Math.cos(nu1));
  return { pos, vel: [vP * P[0] + vQ * Q[0], vP * P[1] + vQ * Q[1], vP * P[2] + vQ * Q[2]] };
}

/** Propagates any 64-bit ECI state forward by leadTimeSec >= 0 along its current conic. */
export function propagateKeplerState(
  posEciM: ArrayLike<number>, velEciMS: ArrayLike<number>, leadTimeSec: number,
  muM3S2: number = EARTH_BODY.muM3S2, bodyRadiusM: number = EARTH_BODY.radiusM,
): PropagatedKeplerState {
  const [mu, bodyR] = bodyParams(muM3S2, bodyRadiusM);
  const lead = Math.max(0, finite(leadTimeSec, 0));
  const cache = buildKeplerCache(posEciM, velEciMS, mu, bodyR);
  const { pos, vel } = evalKeplerAt(cache, lead);
  return {
    leadTimeSec: lead, nodePosEciM: pos, nodeVelEciMS: vel,
    orbit: lead === 0 ? cache.orbit : computeOsculatingOrbit(pos, vel, mu, bodyR),
    burnFrame: computeBurnFrame(pos, vel),
  };
}

/** Exact finite Tsiolkovsky rocket burn duration and propellant mass for a required delta-V. */
export function estimateTsiolkovskyBurn(deltaVMS: number, vehicle?: ManeuverVehicleSpec): TsiolkovskyBurnEstimate {
  const dv = Math.max(0, finite(deltaVMS, 0));
  const m0 = finite(vehicle?.massKg ?? 0, 0), thrustN = finite(vehicle?.thrustN ?? 0, 0), ispS = finite(vehicle?.ispS ?? 0, 0);
  if (dv <= 0 || m0 <= 0 || thrustN <= 0 || ispS <= 0) {
    return { deltaVMS: dv, burnDurationSec: 0, propellantNeededKg: 0, exhaustVelocityMS: 0 };
  }
  const exhaustVelocityMS = ispS * STANDARD_GRAVITY_MS2;
  const propellantNeededKg = m0 * (1 - Math.exp(-dv / exhaustVelocityMS));
  return { deltaVMS: dv, burnDurationSec: propellantNeededKg / (thrustN / exhaustVelocityMS), propellantNeededKg, exhaustVelocityMS };
}

/** Laplace sphere-of-influence radius r * (mu_body / mu_parent)^(2/5). */
export function computeSoiRadiusM(semiMajorAxisM: number, bodyMuM3S2: number, parentMuM3S2: number): number {
  return Math.max(0, finite(semiMajorAxisM, 0))
    * Math.pow(Math.max(0, finite(bodyMuM3S2, 0)) / Math.max(1, finite(parentMuM3S2, 1)), 0.4);
}

/** Builds a ManeuverTargetOrbit directly from WORLD_PACKS and packBody (e.g. Cinder at 300,000 km). */
export function createBodyTargetOrbit(bodyId = 'cinder', options: BodyTargetOrbitOptions = {}): ManeuverTargetOrbit {
  const pack = WORLD_PACKS[options.packId ?? 'karman-uncharted'];
  const body = packBody(pack, bodyId);
  if (!body.orbit || !body.parentId) throw new Error(`Body ${bodyId} in pack ${pack.id} has no parent orbit`);
  const parent = packBody(pack, body.parentId);
  const n = Math.sqrt(parent.muM3S2 / (body.orbit.semiMajorAxisM ** 3));
  const phaseAngleRad = options.phaseAngleRad !== undefined
    ? finite(options.phaseAngleRad, body.orbit.initialPhaseRad)
    : wrapTau(body.orbit.initialPhaseRad + n * finite(options.epochSec ?? 0, 0));
  return {
    name: body.name, semiMajorAxisM: body.orbit.semiMajorAxisM, phaseAngleRad,
    soiRadiusM: computeSoiRadiusM(body.orbit.semiMajorAxisM, body.muM3S2, parent.muM3S2),
    inclinationRad: options.includeInclination === false ? 0 : body.orbit.inclinationRad,
    eccentricity: options.includeEccentricity === true ? body.orbit.eccentricity : 0,
  };
}

function evalTargetPosAt(target: ManeuverTargetOrbit, totalTimeSec: number, mu: number): Vec3Tuple {
  const a = Math.max(1, finite(target.semiMajorAxisM, 1));
  const e = clamp(finite(target.eccentricity ?? 0, 0), 0, 0.99);
  const inc = finite(target.inclinationRad ?? 0, 0), raan = finite(target.raanRad ?? 0, 0), argp = finite(target.argPeriapsisRad ?? 0, 0);
  const meanAnomaly = finite(target.phaseAngleRad, 0) + Math.sqrt(mu / (a * a * a)) * totalTimeSec;
  if (e < CIRC_EPS) return perifocalToEci(a, wrapTau(meanAnomaly), raan, inc, argp);
  const E = solveEllipticKepler(meanAnomaly, e);
  const r = a * (1 - e * Math.cos(E)), nu = Math.atan2(Math.sqrt(Math.max(0, 1 - e * e)) * Math.sin(E), Math.cos(E) - e);
  return perifocalToEci(r, nu, raan, inc, argp);
}

function defaultSearchSpanSec(cache: KeplerCache, target: ManeuverTargetOrbit): number {
  if (target.searchDurationSec && Number.isFinite(target.searchDurationSec) && target.searchDurationSec > 0) return target.searchDurationSec;
  if (!cache.orbit.isHyperbolic && Number.isFinite(cache.orbit.periodSec) && cache.orbit.periodSec > 0) return cache.orbit.periodSec;
  const rMax = Math.max(target.semiMajorAxisM * 1.35, Math.hypot(...cache.r0) * 2);
  const e = cache.orbit.eccentricity, absA = Math.abs(cache.orbit.semiMajorAxisM);
  if (cache.regime === 'hyperbolic' && Number.isFinite(absA) && absA > 0 && cache.meanMotion > 0) {
    const H = Math.acosh(Math.max(1, (rMax / absA + 1) / Math.max(1 + 1e-9, e)));
    const span = (e * Math.sinh(H) - H - cache.initialMeanAnomaly) / cache.meanMotion;
    if (Number.isFinite(span) && span > 0) return clamp(span, 600, 30 * 86_400);
  }
  return clamp((rMax / Math.max(100, Math.hypot(...cache.v0))) * 2, 600, 30 * 86_400);
}

function solveClosestApproach(postCache: KeplerCache, leadTimeSec: number, target: ManeuverTargetOrbit, mu: number) {
  const span = defaultSearchSpanSec(postCache, target);
  const distAt = (dt: number) => {
    const s = evalKeplerAt(postCache, dt).pos, t = evalTargetPosAt(target, leadTimeSec + dt, mu);
    return Math.hypot(s[0] - t[0], s[1] - t[1], s[2] - t[2]);
  };
  const samples = 240, step = span / samples, dists = new Float64Array(samples + 1);
  for (let i = 0; i <= samples; i++) dists[i] = distAt(i * step);

  const candidates: { lo: number; hi: number; d: number }[] = [];
  for (let i = 0; i <= samples; i++) {
    const d = dists[i]!;
    if ((i === 0 || d <= dists[i - 1]!) && (i === samples || d <= dists[i + 1]!)) {
      candidates.push({ lo: Math.max(0, (i - 1) * step), hi: Math.min(span, (i + 1) * step), d });
    }
  }
  const tApo = postCache.orbit.timeToApoapsisSec;
  if (Number.isFinite(tApo) && tApo > 0 && tApo < span) {
    candidates.push({ lo: Math.max(0, tApo - step), hi: Math.min(span, tApo + step), d: distAt(tApo) });
  }
  candidates.sort((a, b) => a.d - b.d);

  let bestDt = 0, bestDist = Number.POSITIVE_INFINITY;
  for (let c = 0; c < Math.min(4, candidates.length); c++) {
    let lo = candidates[c]!.lo, hi = candidates[c]!.hi;
    let x1 = hi - GOLDEN_INV * (hi - lo), x2 = lo + GOLDEN_INV * (hi - lo);
    let f1 = distAt(x1), f2 = distAt(x2);
    for (let iter = 0; iter < 44 && hi - lo > 1e-5; iter++) {
      if (f1 < f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - GOLDEN_INV * (hi - lo); f1 = distAt(x1); }
      else { lo = x1; x1 = x2; f1 = f2; x2 = lo + GOLDEN_INV * (hi - lo); f2 = distAt(x2); }
    }
    const dt = 0.5 * (lo + hi), d = distAt(dt);
    if (d < bestDist) { bestDist = d; bestDt = dt; }
  }
  return {
    closestApproachM: bestDist, timeToClosestApproachSec: leadTimeSec + bestDt,
    encounterCaptured: bestDist <= Math.max(0, finite(target.soiRadiusM, 0)),
    closestApproachPosEciM: evalKeplerAt(postCache, bestDt).pos,
    targetPosAtApproachEciM: evalTargetPosAt(target, leadTimeSec + bestDt, mu),
  };
}

/** Evaluates an interactive maneuver node: post-burn orbit, Tsiolkovsky burn timing, and target encounter. */
export function evaluateManeuverNode(input: EvaluateManeuverInput): ManeuverEvaluation {
  const [mu, bodyR] = bodyParams(input.muM3S2, input.bodyRadiusM);
  const node: ManeuverNodeSpec = {
    leadTimeSec: Math.max(0, finite(input.node.leadTimeSec, 0)),
    progradeMS: finite(input.node.progradeMS, 0), normalMS: finite(input.node.normalMS, 0), radialMS: finite(input.node.radialMS, 0),
  };
  const prop = propagateKeplerState(input.posEciM, input.velEciMS, node.leadTimeSec, mu, bodyR);
  const { prograde, normal, radialOut } = prop.burnFrame;
  const dvVecEciMS: Vec3Tuple = [
    node.progradeMS * prograde[0] + node.normalMS * normal[0] + node.radialMS * radialOut[0],
    node.progradeMS * prograde[1] + node.normalMS * normal[1] + node.radialMS * radialOut[1],
    node.progradeMS * prograde[2] + node.normalMS * normal[2] + node.radialMS * radialOut[2],
  ];
  const deltaVMS = Math.hypot(node.progradeMS, node.normalMS, node.radialMS);
  const postBurnVelEciMS: Vec3Tuple = [
    prop.nodeVelEciMS[0] + dvVecEciMS[0], prop.nodeVelEciMS[1] + dvVecEciMS[1], prop.nodeVelEciMS[2] + dvVecEciMS[2],
  ];
  const postCache = buildKeplerCache(prop.nodePosEciM, postBurnVelEciMS, mu, bodyR);
  const burn = estimateTsiolkovskyBurn(deltaVMS, input.vehicle);
  const app = input.targetOrbit ? solveClosestApproach(postCache, node.leadTimeSec, input.targetOrbit, mu) : null;
  return {
    node, leadTimeSec: node.leadTimeSec, nodePosEciM: prop.nodePosEciM, nodeVelEciMS: prop.nodeVelEciMS,
    burnFrame: prop.burnFrame, dvVecEciMS, deltaVMS, postBurnVelEciMS,
    preBurnOrbit: prop.orbit, postBurnOrbit: postCache.orbit,
    burnDurationSec: burn.burnDurationSec, startBurnAtLeadSec: node.leadTimeSec - burn.burnDurationSec * 0.5,
    propellantNeededKg: burn.propellantNeededKg, closestApproachM: app?.closestApproachM ?? null,
    timeToClosestApproachSec: app?.timeToClosestApproachSec ?? null, encounterCaptured: app?.encounterCaptured ?? false,
    targetName: input.targetOrbit?.name ?? null, closestApproachPosEciM: app?.closestApproachPosEciM ?? null,
    targetPosAtApproachEciM: app?.targetPosAtApproachEciM ?? null,
  };
}

function projectTangentBurn(prop: PropagatedKeplerState, targetSpeedMS: number): ManeuverNodeSpec {
  const tHat = normalize3(cross3(prop.burnFrame.normal, normalize3(prop.nodePosEciM)));
  const dvEci: Vec3Tuple = [
    tHat[0] * targetSpeedMS - prop.nodeVelEciMS[0], tHat[1] * targetSpeedMS - prop.nodeVelEciMS[1], tHat[2] * targetSpeedMS - prop.nodeVelEciMS[2],
  ];
  const clean = (x: number) => (Math.abs(x) < 1e-9 ? 0 : x);
  return {
    leadTimeSec: prop.leadTimeSec, progradeMS: clean(dot3(dvEci, prop.burnFrame.prograde)),
    normalMS: clean(dot3(dvEci, prop.burnFrame.normal)), radialMS: clean(dot3(dvEci, prop.burnFrame.radialOut)),
  };
}

/** One-click preset computing the exact ManeuverNodeSpec to circularize at apoapsis or periapsis. */
export function planCircularizeAtApoapsis(
  posEciM: ArrayLike<number>, velEciMS: ArrayLike<number>,
  muM3S2: number = EARTH_BODY.muM3S2, bodyRadiusM: number = EARTH_BODY.radiusM,
  apsis: 'apoapsis' | 'periapsis' = 'apoapsis',
): ManeuverNodeSpec {
  const [mu, bodyR] = bodyParams(muM3S2, bodyRadiusM);
  const orbit = computeOsculatingOrbit(posEciM, velEciMS, mu, bodyR);
  let leadTimeSec = apsis === 'periapsis' ? orbit.timeToPeriapsisSec : orbit.timeToApoapsisSec;
  if (!Number.isFinite(leadTimeSec)) leadTimeSec = Number.isFinite(orbit.timeToPeriapsisSec) ? orbit.timeToPeriapsisSec : 0;
  const prop = propagateKeplerState(posEciM, velEciMS, Math.max(0, leadTimeSec), mu, bodyR);
  return projectTangentBurn(prop, Math.sqrt(mu / Math.max(1, Math.hypot(...prop.nodePosEciM))));
}

/** One-click Hohmann transfer / Cinder TLI preset with automatic phase alignment when targetOrbit is given. */
export function planHohmannTransferNode(input: HohmannTransferInput): ManeuverNodeSpec {
  const [mu, bodyR] = bodyParams(input.muM3S2, input.bodyRadiusM);
  const orbit = computeOsculatingOrbit(input.posEciM, input.velEciMS, mu, bodyR);
  const defaultCinderR = packBody(UNCHARTED_PACK, 'cinder').orbit!.semiMajorAxisM;
  const targetR = Math.max(
    bodyR + 1_000,
    input.targetOrbit ? finite(input.targetOrbit.semiMajorAxisM, defaultCinderR)
      : input.targetRadiusM !== undefined ? finite(input.targetRadiusM, defaultCinderR)
        : input.targetAltM !== undefined ? bodyR + Math.max(0, finite(input.targetAltM, 0)) : defaultCinderR,
  );
  let leadTimeSec = 0;
  if (input.leadTimeSec !== undefined && Number.isFinite(input.leadTimeSec)) {
    leadTimeSec = Math.max(0, input.leadTimeSec);
  } else if (input.targetOrbit && !orbit.isHyperbolic && Number.isFinite(orbit.semiMajorAxisM) && orbit.semiMajorAxisM > 0) {
    const r0 = readVec3(input.posEciM), v0 = readVec3(input.velEciMS), rPark = orbit.semiMajorAxisM;
    const hz = r0[0] * v0[1] - r0[1] * v0[0], aTx = 0.5 * (rPark + targetR);
    const tTx = Math.PI * Math.sqrt((aTx * aTx * aTx) / mu);
    const nShip = Math.sqrt(mu / (rPark * rPark * rPark)) * (hz >= 0 ? 1 : -1);
    const nTarget = Math.sqrt(mu / (targetR * targetR * targetR));
    const reqPhase = wrapPi(Math.PI - nTarget * tTx);
    const curPhase = finite(input.targetOrbit.phaseAngleRad, 0) - Math.atan2(r0[1], r0[0]);
    const relRate = nShip - nTarget;
    leadTimeSec = Math.abs(relRate) > 1e-12
      ? (relRate > 0 ? wrapTau(curPhase - reqPhase) / relRate : wrapTau(reqPhase - curPhase) / -relRate) : 0;
  } else if (!orbit.isHyperbolic && orbit.eccentricity >= 1e-4) {
    leadTimeSec = targetR >= bodyR + orbit.periapsisAltM ? orbit.timeToPeriapsisSec : orbit.timeToApoapsisSec;
  }
  const prop = propagateKeplerState(input.posEciM, input.velEciMS, Math.max(0, leadTimeSec), mu, bodyR);
  const rBurn = Math.max(1, Math.hypot(...prop.nodePosEciM));
  return projectTangentBurn(prop, Math.sqrt(Math.max(0, mu * (2 / rBurn - 2 / (rBurn + targetR)))));
}
