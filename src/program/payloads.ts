import { stageCount, type PartBlueprint, type VesselBlueprint } from '../contracts/hardware.ts';
import type { Vec3Tuple } from '../contracts/world.ts';

export type PayloadVisualArchetype = 'probe' | 'comms-sat' | 'telescope' | 'cryo-module';

export type PayloadDeliveryStatus = 'delivered' | 'partial' | 'failed';

export interface PayloadTargetOrbit {
  readonly minPeriapsisKm: number;
  readonly minApoapsisKm: number;
  readonly maxApoapsisKm: number;
  readonly targetInclinationDeg: number;
  readonly inclinationTolDeg: number;
}

export interface CustomerPayloadContract {
  readonly id: string;
  readonly name: string;
  readonly customer: string;
  readonly era: string;
  readonly massKg: number;
  readonly diameterM: number;
  readonly lengthM: number;
  readonly maxGLoad: number;
  readonly maxDynamicPressurePa: number;
  readonly targetOrbit: PayloadTargetOrbit;
  readonly payoutFunds: number;
  readonly prestigeReward: number;
  readonly penaltyOnLossFunds: number;
  readonly visualArchetype: PayloadVisualArchetype;
  readonly minPrestige: number;
  readonly requiredTechIds: readonly string[];
}

export interface AchievedOrbit {
  readonly periapsisAltM: number;
  readonly apoapsisAltM: number;
  readonly inclinationRad: number;
}

export interface FairingFitResult {
  readonly fits: boolean;
  readonly diameterClearanceM: number;
  readonly lengthClearanceM: number;
}

export interface PayloadDeliveryResult {
  readonly status: PayloadDeliveryStatus;
  readonly payoutFunds: number;
  readonly prestigeDelta: number;
  readonly reason: string;
}

const DEG = Math.PI / 180;
const KARMAN_KM = 100;

/** Sealed commercial payloads offered across the agency's flight eras. */
export const CUSTOMER_PAYLOAD_CONTRACTS: readonly CustomerPayloadContract[] = [
  {
    id: 'ozone-sonde', name: 'Stratospheric Ozone Sonde', customer: 'National Weather Bureau',
    era: 'sounding', massKg: 18.4, diameterM: 0.32, lengthM: 0.86,
    maxGLoad: 22, maxDynamicPressurePa: 48_000,
    targetOrbit: { minPeriapsisKm: -6_400, minApoapsisKm: 32, maxApoapsisKm: 95,
      targetInclinationDeg: 0, inclinationTolDeg: 180 },
    payoutFunds: 85_000, prestigeReward: 4, penaltyOnLossFunds: 22_000,
    visualArchetype: 'probe', minPrestige: 0, requiredTechIds: [],
  },
  {
    id: 'helios-1', name: 'Helios-1 Weather Relay', customer: 'Helios Meteorological Agency',
    era: 'early-orbit', massKg: 412, diameterM: 1.45, lengthM: 2.35,
    maxGLoad: 8.5, maxDynamicPressurePa: 32_000,
    targetOrbit: { minPeriapsisKm: 520, minApoapsisKm: 620, maxApoapsisKm: 880,
      targetInclinationDeg: 98.2, inclinationTolDeg: 1.4 },
    payoutFunds: 2_400_000, prestigeReward: 12, penaltyOnLossFunds: 640_000,
    visualArchetype: 'comms-sat', minPrestige: 20, requiredTechIds: ['spacecraft-systems:0'],
  },
  {
    id: 'aurelia-mapper', name: 'Aurelia Polar Optical Mapper', customer: 'Aurelia Earth Imaging',
    era: 'sso', massKg: 865, diameterM: 1.85, lengthM: 3.4,
    maxGLoad: 6.5, maxDynamicPressurePa: 28_000,
    targetOrbit: { minPeriapsisKm: 680, minApoapsisKm: 700, maxApoapsisKm: 760,
      targetInclinationDeg: 98.2, inclinationTolDeg: 0.35 },
    payoutFunds: 6_800_000, prestigeReward: 18, penaltyOnLossFunds: 1_700_000,
    visualArchetype: 'telescope', minPrestige: 45, requiredTechIds: ['spacecraft-systems:1', 'avionics:1'],
  },
  {
    id: 'meridian-comms', name: 'Meridian Comms Satellite', customer: 'Meridian Telecom Consortium',
    era: 'gto', massKg: 2_450, diameterM: 3.2, lengthM: 5.6,
    maxGLoad: 5.5, maxDynamicPressurePa: 24_000,
    targetOrbit: { minPeriapsisKm: 185, minApoapsisKm: 35_200, maxApoapsisKm: 36_400,
      targetInclinationDeg: 27.0, inclinationTolDeg: 1.8 },
    payoutFunds: 18_500_000, prestigeReward: 28, penaltyOnLossFunds: 4_200_000,
    visualArchetype: 'comms-sat', minPrestige: 80, requiredTechIds: ['spacecraft-systems:1', 'structures:1'],
  },
  {
    id: 'cinder-impactor', name: 'Cinder Lunar Impactor Bus', customer: 'Cinder Planetary Institute',
    era: 'lunar', massKg: 318, diameterM: 1.55, lengthM: 2.1,
    maxGLoad: 7.0, maxDynamicPressurePa: 26_000,
    targetOrbit: { minPeriapsisKm: 170, minApoapsisKm: 360_000, maxApoapsisKm: 410_000,
      targetInclinationDeg: 28.5, inclinationTolDeg: 4.0 },
    payoutFunds: 11_200_000, prestigeReward: 34, penaltyOnLossFunds: 2_800_000,
    visualArchetype: 'probe', minPrestige: 110, requiredTechIds: ['avionics:2', 'propulsion:2'],
  },
  {
    id: 'cryo-depot', name: 'Cryo-Depot Tech Demonstrator', customer: 'Orbital Propellant Authority',
    era: 'depot', massKg: 3_180, diameterM: 3.6, lengthM: 6.4,
    maxGLoad: 4.2, maxDynamicPressurePa: 18_000,
    targetOrbit: { minPeriapsisKm: 380, minApoapsisKm: 400, maxApoapsisKm: 450,
      targetInclinationDeg: 51.6, inclinationTolDeg: 0.8 },
    payoutFunds: 24_000_000, prestigeReward: 40, penaltyOnLossFunds: 6_500_000,
    visualArchetype: 'cryo-module', minPrestige: 140,
    requiredTechIds: ['spacecraft-systems:2', 'structures:2'],
  },
];

export function getPayloadContract(id: string): CustomerPayloadContract | undefined {
  return CUSTOMER_PAYLOAD_CONTRACTS.find(contract => contract.id === id);
}

export function getAvailableContracts(
  prestige: number,
  unlockedTechIds: readonly string[],
): readonly CustomerPayloadContract[] {
  const unlocked = new Set(unlockedTechIds);
  return CUSTOMER_PAYLOAD_CONTRACTS.filter(contract =>
    prestige >= contract.minPrestige
    && contract.requiredTechIds.every(id => unlocked.has(id)));
}

export function checkFairingFit(
  payload: CustomerPayloadContract,
  fairingDiameterM: number,
  fairingLengthM: number,
): FairingFitResult {
  const diameterClearanceM = fairingDiameterM - payload.diameterM;
  const lengthClearanceM = fairingLengthM - payload.lengthM;
  return {
    fits: diameterClearanceM >= 0 && lengthClearanceM >= 0
      && Number.isFinite(fairingDiameterM) && Number.isFinite(fairingLengthM),
    diameterClearanceM,
    lengthClearanceM,
  };
}

/** Injects a sealed customer payload part onto the vehicle's top stage so SimWorld carries its real mass. */
export function withActivePayload(
  blueprint: VesselBlueprint,
  contract: CustomerPayloadContract,
): VesselBlueprint {
  const nose = blueprint.parts.find(p => p.kind === 'nose')
    ?? [...blueprint.parts].sort((a, b) => b.offsetBodyM[2] - a.offsetBodyM[2])[0];
  const offsetBodyM: Vec3Tuple = nose
    ? [nose.offsetBodyM[0], nose.offsetBodyM[1], nose.offsetBodyM[2] - nose.lengthM * 0.08]
    : [0, 0, 0];
  const payloadPart: PartBlueprint = {
    id: `payload-${contract.id}`,
    name: contract.name,
    kind: 'payload',
    materialId: 'mli-gold',
    dryMassKg: contract.massKg,
    propellantCapacityKg: 0,
    propellantType: 'none',
    lengthM: contract.lengthM,
    radiusM: contract.diameterM * 0.5,
    offsetBodyM,
    stage: stageCount(blueprint),
  };
  return {
    ...blueprint,
    parts: [...blueprint.parts.filter(p => p.kind !== 'payload'), payloadPart],
  };
}

function inclinationErrorDeg(achievedRad: number, targetDeg: number): number {
  const achieved = ((achievedRad / DEG) % 360 + 360) % 360;
  const target = ((targetDeg % 360) + 360) % 360;
  const delta = Math.abs(achieved - target);
  return Math.min(delta, 360 - delta);
}

function orbitKm(orbit: AchievedOrbit) {
  return {
    pe: orbit.periapsisAltM / 1000,
    ap: orbit.apoapsisAltM / 1000,
  };
}

function failed(contract: CustomerPayloadContract, reason: string): PayloadDeliveryResult {
  return {
    status: 'failed',
    payoutFunds: -contract.penaltyOnLossFunds,
    prestigeDelta: -Math.max(1, Math.round(contract.prestigeReward * 0.35)),
    reason,
  };
}

function partial(contract: CustomerPayloadContract, fraction: number, reason: string): PayloadDeliveryResult {
  const scale = Math.max(0.2, Math.min(0.7, fraction));
  return {
    status: 'partial',
    payoutFunds: Math.round(contract.payoutFunds * scale),
    prestigeDelta: Math.max(1, Math.round(contract.prestigeReward * scale * 0.5)),
    reason,
  };
}

/** Score a sealed payload after ascent loads and the achieved osculating orbit. */
export function evaluatePayloadDelivery(
  contract: CustomerPayloadContract,
  achievedOrbit: AchievedOrbit,
  peakG: number,
  peakQ: number,
): PayloadDeliveryResult {
  if (![peakG, peakQ, achievedOrbit.periapsisAltM, achievedOrbit.apoapsisAltM,
    achievedOrbit.inclinationRad].every(Number.isFinite)) {
    return failed(contract, 'Telemetry is incomplete; payload state cannot be certified.');
  }
  if (peakG > contract.maxGLoad) {
    return failed(contract, `Peak load ${peakG.toFixed(2)} g exceeded ${contract.maxGLoad} g limit.`);
  }
  if (peakQ > contract.maxDynamicPressurePa) {
    return failed(contract,
      `Peak dynamic pressure ${peakQ.toFixed(0)} Pa exceeded ${contract.maxDynamicPressurePa} Pa.`);
  }

  const { pe, ap } = orbitKm(achievedOrbit);
  const target = contract.targetOrbit;
  const incErr = inclinationErrorDeg(achievedOrbit.inclinationRad, target.targetInclinationDeg);
  const sounding = target.minPeriapsisKm < 0;
  const reachedSpace = sounding ? ap >= target.minApoapsisKm : pe >= Math.min(target.minPeriapsisKm, KARMAN_KM);
  const apoapsisOk = ap >= target.minApoapsisKm && ap <= target.maxApoapsisKm;
  const periapsisOk = sounding ? pe <= target.maxApoapsisKm : pe >= target.minPeriapsisKm;
  const inclinationOk = incErr <= target.inclinationTolDeg;

  if (periapsisOk && apoapsisOk && inclinationOk) {
    return {
      status: 'delivered',
      payoutFunds: contract.payoutFunds,
      prestigeDelta: contract.prestigeReward,
      reason: `${contract.name} delivered inside the contracted orbit and load envelope.`,
    };
  }

  if (!reachedSpace || (!sounding && pe < 0)) {
    return failed(contract, `${contract.name} never reached a survivable trajectory.`);
  }

  const peMiss = sounding ? 0 : Math.max(0, target.minPeriapsisKm - pe);
  const apMiss = Math.max(0, target.minApoapsisKm - ap, ap - target.maxApoapsisKm);
  const nearOrbit = peMiss <= 80 && apMiss <= Math.max(120, target.maxApoapsisKm * 0.08)
    && incErr <= target.inclinationTolDeg + 2.5;
  if (nearOrbit || (periapsisOk && apoapsisOk && incErr <= target.inclinationTolDeg + 1.2)) {
    const fraction = inclinationOk ? 0.55 : 0.4;
    return partial(contract, fraction,
      `${contract.name} arrived off-nominal (Δi ${incErr.toFixed(2)}°, PE ${pe.toFixed(1)} km, AP ${ap.toFixed(1)} km).`);
  }

  return failed(contract,
    `${contract.name} missed the contracted orbit (PE ${pe.toFixed(1)} km, AP ${ap.toFixed(1)} km, Δi ${incErr.toFixed(2)}°).`);
}
