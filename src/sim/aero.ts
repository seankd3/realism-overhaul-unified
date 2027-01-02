import type { AeroForcesResult, AeroStateInput, IAeroSolver } from '../contracts/sim.ts';

// Sutton-Graves stagnation heating constant for Earth air [W / (m^(3/2) * sqrt(kg/m^3) * (m/s)^3)]
const SUTTON_GRAVES_EARTH_K = 1.7415e-4;
const OSWALD_EFFICIENCY = 0.82;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * FAR-grade compressible aerodynamic solver covering subsonic, transonic,
 * supersonic, and hypersonic regimes with finite-wing lift slope, AoA stall,
 * transonic wave-drag divergence peak, supersonic CoP aft shift, and stagnation heating.
 */
export class FarAeroSolver implements IAeroSolver {
  computeAero(input: AeroStateInput): AeroForcesResult {
    const {
      airspeedMS,
      alphaRad,
      betaRad,
      mach,
      densityKgM3,
      pitchCmd,
      rollCmd,
      yawCmd,
      referenceAreaM2,
      referenceChordM,
      wingAspectRatio,
      wingSweepRad,
      zeroLiftDragCoeff,
      criticalAlphaRad,
      noseRadiusM,
    } = input;

    const dynamicPressurePa = 0.5 * densityKgM3 * airspeedMS * airspeedMS;
    if (dynamicPressurePa <= 1e-9 || referenceAreaM2 <= 0) {
      return {
        liftN: 0,
        dragN: 0,
        sideForceN: 0,
        pitchMomentNm: 0,
        rollMomentNm: 0,
        yawMomentNm: 0,
        cl: 0,
        cd: zeroLiftDragCoeff,
        cdInduced: 0,
        cdWave: 0,
        cdParasitic: zeroLiftDragCoeff,
        dynamicPressurePa: 0,
        copShiftChordFraction: 0.25,
        stagnationHeatFluxWM2: 0,
        stalled: false,
      };
    }

    const ar = Math.max(0.5, wingAspectRatio);
    const tanSweep = Math.tan(wingSweepRad);

    // 1. Mach-dependent attached-flow lift slope (finite-wing subsonic -> Ackeret supersonic)
    const betaSub = Math.sqrt(Math.max(0.16, 1 - Math.min(mach, 0.92) ** 2));
    const clAlphaSub =
      (2 * Math.PI * ar) /
      (2 + Math.sqrt(4 + ar * ar * betaSub * betaSub * (1 + (tanSweep * tanSweep) / (betaSub * betaSub))));

    const betaSup = Math.sqrt(Math.max(0.36, mach * mach - 1));
    const clAlphaSup = Math.min(clAlphaSub, 4.0 / betaSup);
    const supBlend = smoothstep(0.92, 1.35, mach);
    const clAlpha = clAlphaSub * (1 - supBlend) + clAlphaSup * supBlend;

    // 2. Lift coefficient with smooth stall drop past critical AoA
    const absAlpha = Math.abs(alphaRad);
    const alphaCrit = Math.max(0.14, criticalAlphaRad);
    const attachedCl = clAlpha * alphaRad;
    // Post-stall separated flow drops well below peak attached lift for any wing geometry
    const clPeakAttached = clAlpha * alphaCrit;
    const postStallAmplitude = Math.min(0.58 * clPeakAttached, 0.85);
    const postStallCl = postStallAmplitude * Math.sin(2 * alphaRad);
    const stallBlend = smoothstep(alphaCrit, alphaCrit + 0.14, absAlpha);
    const stalled = absAlpha > alphaCrit;

    const clControl = 0.35 * clamp(pitchCmd, -1, 1) * (1 - 0.5 * stallBlend);
    const cl = attachedCl * (1 - stallBlend) + postStallCl * stallBlend + clControl;

    // 3. Drag decomposition: parasitic + induced + transonic wave drag + stall pressure drag
    const cdParasitic = zeroLiftDragCoeff;

    // Transonic wave-drag peak across Mach 0.9-1.2, decaying in supersonic flight
    const sweepRelieve = Math.max(0.55, Math.cos(wingSweepRad));
    const peakCenterMach = 1.05;
    const peakWidth = mach < peakCenterMach ? 0.13 : 0.24;
    const transonicBump =
      0.11 * sweepRelieve * Math.exp(-(((mach - peakCenterMach) / peakWidth) ** 2));
    const supersonicTail =
      mach > 1.05
        ? 0.032 * sweepRelieve * smoothstep(1.05, 1.3, mach) / Math.sqrt(Math.max(0.45, mach * mach - 1))
        : 0;
    const cdWave = transonicBump + supersonicTail;

    const cdInducedAttached = (cl * cl) / (Math.PI * OSWALD_EFFICIENCY * ar);
    const sinAlpha = Math.sin(alphaRad);
    const cdPostStall = 1.45 * sinAlpha * sinAlpha;
    const cdInduced = cdInducedAttached * (1 - stallBlend) + cdPostStall * stallBlend;

    const cd = cdParasitic + cdWave + cdInduced;

    // 4. Supersonic Center-of-Pressure aft shift (25% MAC subsonic -> 48% MAC supersonic)
    const copShiftChordFraction = 0.25 + 0.23 * smoothstep(0.85, 1.35, mach);

    // 5. Side force and moments
    const cy = -0.65 * clamp(betaRad, -0.6, 0.6) + 0.18 * clamp(yawCmd, -1, 1);
    const qS = dynamicPressurePa * referenceAreaM2;
    const liftN = qS * cl;
    const dragN = qS * cd;
    const sideForceN = qS * cy;

    // Static stability pitch restoring moment increases as CoP moves aft in supersonic flight
    const staticMargin = 0.08 + (copShiftChordFraction - 0.25);
    const cm = -staticMargin * cl + 0.22 * clamp(pitchCmd, -1, 1);
    const cRoll = 0.16 * clamp(rollCmd, -1, 1);
    const cYaw = -0.18 * clamp(betaRad, -0.6, 0.6) + 0.14 * clamp(yawCmd, -1, 1);

    const pitchMomentNm = qS * referenceChordM * cm;
    const rollMomentNm = qS * referenceChordM * cRoll;
    const yawMomentNm = qS * referenceChordM * cYaw;

    // 6. Sutton-Graves stagnation heat flux
    const effNoseRadiusM = Math.max(0.05, noseRadiusM);
    const stagnationHeatFluxWM2 =
      SUTTON_GRAVES_EARTH_K * Math.sqrt(densityKgM3 / effNoseRadiusM) * airspeedMS ** 3;

    return {
      liftN,
      dragN,
      sideForceN,
      pitchMomentNm,
      rollMomentNm,
      yawMomentNm,
      cl,
      cd,
      cdInduced,
      cdWave,
      cdParasitic,
      dynamicPressurePa,
      copShiftChordFraction,
      stagnationHeatFluxWM2,
      stalled,
    };
  }
}

/**
 * Projects scalar lift, drag, and side force into body axes (+X left, +Y up, +Z forward).
 */
export function aeroForcesToBodyVector(
  aero: AeroForcesResult,
  velBody: readonly [number, number, number],
  airspeedMS: number,
  alphaRad: number,
): [number, number, number] {
  if (airspeedMS <= 0.25) {
    return [0, 0, 0];
  }
  const invV = 1 / airspeedMS;
  const liftY = Math.cos(alphaRad);
  const liftZ = Math.sin(alphaRad);
  return [
    -aero.dragN * velBody[0] * invV + aero.sideForceN,
    -aero.dragN * velBody[1] * invV + aero.liftN * liftY,
    -aero.dragN * velBody[2] * invV + aero.liftN * liftZ,
  ];
}
