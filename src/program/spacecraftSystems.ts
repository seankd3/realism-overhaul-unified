/**
 * Deep Spacecraft Systems Engineering Engine (VISION.md Ruling 22).
 * Headless 5-subsystem solver, zero-RNG reliability, timeline simulator, and launch escape.
 */
import type { WorkbenchBuses, WorkbenchComponentSpec, WorkbenchSystemsConfig } from '../contracts/workbench.ts';
import type { ProgramCapabilities } from '../data/tech.ts';
import { evaluateWorkbenchComponent } from './workbench.ts';

export type WorkbenchEvaluation = ReturnType<typeof evaluateWorkbenchComponent>;
export type PowerSourceKind = 'battery-only' | 'solar' | 'fuel-cell' | 'rtg';
export type BusRedundancyKind = 'single-string' | 'dual-bus';
export type EclssMode = 'none' | 'lioh-open' | 'regenerative-closed';
export type EclssRedundancyKind = 'single' | 'redundant';
export type RadioClass = 'vhf-omni' | 'sband-medium' | 'xband-dish' | 'deep-space-ka';
export type AbortSystemKind = 'none' | 'ejection-seat' | 'launch-escape-tower';
export type ThermalStatus = 'nominal' | 'warm' | 'overheat';
export type LaunchEscapeOutcome =
  | 'crew-survived' | 'no-abort-system' | 'insufficient-clearance' | 'excessive-g' | 'envelope-exceeded';
export type SpacecraftRiskCode =
  | 'single-string-power' | 'power-deficit' | 'eclipse-brownout' | 'radiator-undersized'
  | 'single-coolant-loop' | 'eclss-unbacked' | 'eclss-insufficient' | 'unqualified-prototype';

export interface SpacecraftInstruments {
  readonly imu: boolean; readonly starTracker: boolean;
  readonly radarAltimeter: boolean; readonly dockingRadar: boolean;
}
export interface SpacecraftSystemsDesign {
  readonly crewCount: number; readonly powerSource: PowerSourceKind;
  readonly batteryKwh: number; readonly solarWatts: number;
  readonly fuelCellWatts: number; readonly rtgWatts: number;
  readonly busRedundancy: BusRedundancyKind;
  readonly radiatorAreaM2: number; readonly coolantLoops: 1 | 2;
  readonly eclssMode: EclssMode; readonly eclssRedundancy: EclssRedundancyKind;
  readonly o2Kg: number; readonly waterKg: number; readonly liOHKg?: number;
  readonly waterWallShieldingFraction: number; readonly radioClass: RadioClass;
  readonly instruments: SpacecraftInstruments; readonly abortSystem: AbortSystemKind;
  readonly qualificationHours: number;
}
export interface SpacecraftEnvironment {
  readonly eclipseDurationMin?: number; readonly orbitPeriodMin?: number;
  readonly solarFluxWM2?: number; readonly albedoFactor?: number;
  readonly targetRangeKm?: number; readonly minMissionDays?: number;
}
export interface RadioClassSpec {
  readonly label: string; readonly band: string; readonly standbyW: number;
  readonly txW: number; readonly maxRangeKm: number; readonly nominalDataRateKbps: number;
}
export interface SpacecraftRiskItem {
  readonly code: SpacecraftRiskCode; readonly severity: 'warning' | 'critical';
  readonly subsystem: 'power' | 'thermal' | 'eclss' | 'qualification'; readonly detail: string;
}
export interface SpacecraftLoadShedding {
  readonly apollo13SurvivalMode?: boolean; readonly shedRadioTx?: boolean;
  readonly shedNonEssentialAvionics?: boolean; readonly shedRegenEclss?: boolean;
}
export interface SpacecraftTickScenario {
  readonly inEclipse: boolean; readonly solarFlare?: boolean; readonly solarFlareRateMsvHr?: number;
  readonly busTrip?: boolean; readonly coolantLoopTrip?: boolean;
  readonly radioTransmitting?: boolean; readonly loadShedding?: SpacecraftLoadShedding;
  readonly solarFluxWM2?: number; readonly albedoFactor?: number;
}
export interface LaunchEscapeInput {
  readonly abortSystem: AbortSystemKind; readonly capsuleMassKg: number;
  readonly boosterAccelG?: number; readonly dynamicPressureKpa?: number;
  readonly altitudeM?: number; readonly escapeThrustN?: number;
  readonly burnDurationSec?: number; readonly blastRadiusM?: number;
}

export const STEFAN_BOLTZMANN = 5.670374419e-8, RADIATOR_EMISSIVITY = 0.88, RADIATOR_ABSORPTANCE = 0.16;
export const NOMINAL_TEMP_LIMIT_K = 310, OVERHEAT_TEMP_LIMIT_K = 330;
export const QUALIFICATION_PROVEN_HOURS = 24, WATER_RECYCLE_EFFICIENCY = 0.88;
const DEEP_SPACE_SINK_K = 3, SPEED_OF_LIGHT_MS = 299_792_458, G0 = 9.80665;
const O2_KG_PER_CREW_DAY = 0.84, WATER_KG_PER_CREW_DAY = 3.5, LIOH_KG_PER_CREW_DAY = 1.2;

export const RADIO_CLASS_SPECS: Readonly<Record<RadioClass, RadioClassSpec>> = {
  'vhf-omni': { label: 'VHF Omni Whip', band: 'VHF', standbyW: 8, txW: 25, maxRangeKm: 15_000, nominalDataRateKbps: 64 },
  'sband-medium': { label: 'S-Band Medium-Gain', band: 'S-Band', standbyW: 15, txW: 60, maxRangeKm: 500_000, nominalDataRateKbps: 512 },
  'xband-dish': { label: 'X-Band High-Gain Dish', band: 'X-Band', standbyW: 24, txW: 140, maxRangeKm: 50_000_000, nominalDataRateKbps: 4_096 },
  'deep-space-ka': { label: 'Deep-Space Ka-Band Array', band: 'Ka-Band', standbyW: 38, txW: 260, maxRangeKm: 500_000_000, nominalDataRateKbps: 32_768 },
};
const INSTRUMENT_WATTS: Readonly<Record<keyof SpacecraftInstruments, number>> = {
  imu: 18, starTracker: 24, radarAltimeter: 35, dockingRadar: 48,
};

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
const nonNeg = (v: number): number => (Number.isFinite(v) && v > 0 ? v : 0);
const round2 = (v: number): number => (Number.isFinite(v) ? Math.round(v * 100) / 100 : v);
const radiateW = (areaM2: number, tempK: number): number =>
  RADIATOR_EMISSIVITY * STEFAN_BOLTZMANN * areaM2 * (tempK ** 4 - DEEP_SPACE_SINK_K ** 4);

function computeRadiationAttenuationPct(waterKg: number, shieldingFraction: number): number {
  const frac = clamp(Number.isFinite(shieldingFraction) ? shieldingFraction : 0, 0, 1);
  const waterDepth = waterKg > 0 ? 1 - Math.exp(-waterKg / 25) : 0;
  return round2(clamp(12 + 73 * frac * waterDepth, 0, 88));
}

function consumableRatesPerDay(design: SpacecraftSystemsDesign) {
  const crew = Math.max(0, Math.round(design.crewCount));
  const isRegen = design.eclssMode === 'regenerative-closed';
  return {
    crew, isRegen,
    o2KgPerDay: O2_KG_PER_CREW_DAY * (isRegen ? 0.5 : 1) * crew,
    waterKgPerDay: WATER_KG_PER_CREW_DAY * (isRegen ? 1 - WATER_RECYCLE_EFFICIENCY : 1) * crew,
    liOHKgPerDay: LIOH_KG_PER_CREW_DAY * crew,
    initialLiOHKg: design.liOHKg !== undefined ? nonNeg(design.liOHKg) : nonNeg(design.o2Kg) * 1.15,
  };
}

function computeElectricalLoads(design: SpacecraftSystemsDesign, shedding?: SpacecraftLoadShedding, radioTx?: boolean) {
  const shedAll = Boolean(shedding?.apollo13SurvivalMode);
  const shedTx = shedAll || Boolean(shedding?.shedRadioTx);
  const shedAv = shedAll || Boolean(shedding?.shedNonEssentialAvionics);
  const baseAvionicsW = design.busRedundancy === 'dual-bus' ? 65 : 45;
  const avionicsW = shedAv ? Math.round(baseAvionicsW * 0.45) : baseAvionicsW;
  const instrumentsW = (design.instruments.imu ? INSTRUMENT_WATTS.imu : 0)
    + (!shedAv && design.instruments.starTracker ? INSTRUMENT_WATTS.starTracker : 0)
    + (!shedAv && design.instruments.radarAltimeter ? INSTRUMENT_WATTS.radarAltimeter : 0)
    + (!shedAv && design.instruments.dockingRadar ? INSTRUMENT_WATTS.dockingRadar : 0);
  const radio = RADIO_CLASS_SPECS[design.radioClass];
  const radioContinuousW = shedTx ? Math.max(4, Math.round(radio.standbyW * 0.5))
    : radioTx !== undefined ? (radioTx ? radio.txW : radio.standbyW)
    : round2(radio.standbyW + 0.25 * (radio.txW - radio.standbyW));
  const crew = Math.max(0, Math.round(design.crewCount));
  let eclssW = 0;
  if (crew > 0 && design.eclssMode === 'lioh-open') {
    eclssW = 35 + crew * 35 + (design.eclssRedundancy === 'redundant' ? 15 : 0);
  } else if (crew > 0 && design.eclssMode === 'regenerative-closed') {
    const raw = 120 + crew * 115 + (design.eclssRedundancy === 'redundant' ? 25 : 0);
    eclssW = shedding?.shedRegenEclss ? Math.round(raw * 0.4) : raw;
  }
  const thermalPumpW = nonNeg(design.radiatorAreaM2) > 0 ? (design.coolantLoops >= 2 ? 32 : 18) : 0;
  const continuousLoadW = round2(avionicsW + instrumentsW + radioContinuousW + eclssW + thermalPumpW);
  const peakLoadW = round2(continuousLoadW + Math.max(0, radio.txW - radioContinuousW));
  return { avionicsW, instrumentsW, radioStandbyW: radio.standbyW, radioTxW: radio.txW,
    radioContinuousW, eclssW, thermalPumpW, continuousLoadW, peakLoadW };
}

function generationForSource(design: SpacecraftSystemsDesign, solarFluxWM2: number, inEclipse: boolean): number {
  const solarScale = nonNeg(solarFluxWM2) / 1361;
  switch (design.powerSource) {
    case 'battery-only': return 0;
    case 'solar': return inEclipse ? 0 : round2(nonNeg(design.solarWatts) * solarScale);
    case 'fuel-cell': return round2(nonNeg(design.fuelCellWatts));
    case 'rtg': return round2(nonNeg(design.rtgWatts));
  }
}

function externalSolarHeatW(radiatorAreaM2: number, solarFluxWM2: number, albedoFactor: number, inEclipse: boolean): number {
  if (inEclipse) return round2(radiatorAreaM2 * 18 * clamp(albedoFactor, 0, 1));
  const flux = nonNeg(solarFluxWM2);
  return round2(radiatorAreaM2 * RADIATOR_ABSORPTANCE * flux * (0.25 + 0.15 * clamp(albedoFactor, 0, 1)) + 40 * (flux / 1361));
}

/** Derives a SpacecraftSystemsDesign from WorkbenchComponentSpec without duplicating mass or CoM math. */
export function deriveSpacecraftSystemsFromWorkbench(
  spec: WorkbenchComponentSpec, caps: ProgramCapabilities,
  options?: { readonly buses?: WorkbenchBuses; readonly systems?: Partial<WorkbenchSystemsConfig>; readonly overrides?: Partial<SpacecraftSystemsDesign> },
): { readonly design: SpacecraftSystemsDesign; readonly workbench: WorkbenchEvaluation } {
  const workbench = evaluateWorkbenchComponent(spec, caps), buses = options?.buses, sys = options?.systems;
  const batteryKwh = round2((spec.batteryKg * caps.batteryWhKg) / 1000);
  const hasFuelCell = spec.fuelCellReactantsKg > 0, hasSolar = !hasFuelCell && caps.solarWattsKg > 0 && spec.kind === 'probe-bus';
  const powerSource: PowerSourceKind = sys?.powerSource ?? (hasFuelCell ? 'fuel-cell' : hasSolar ? 'solar' : 'battery-only');
  const eclssMode: EclssMode = spec.seats === 0 ? 'none' : spec.eclss === 'regenerative' ? 'regenerative-closed' : 'lioh-open';
  const defaultQual = workbench.qualification === 'crew-rated' ? 36 : workbench.qualification === 'orbital-tested' ? 24 : workbench.qualification === 'drop-tested' ? 8 : 0;
  const defaultRad = round2(Math.max(2.2, (workbench.powerW + spec.seats * 180 + (powerSource === 'fuel-cell' ? 450 : 0)) / 210));
  const base: SpacecraftSystemsDesign = {
    crewCount: spec.seats, powerSource, batteryKwh,
    solarWatts: powerSource === 'solar' ? (hasSolar ? Math.round(spec.instrumentKg * 12 + 300) : 1_800) : 0,
    fuelCellWatts: powerSource === 'fuel-cell' ? Math.round(Math.max(hasFuelCell ? 650 : 1_200, (workbench.powerW + 180) * 1.8)) : 0,
    rtgWatts: powerSource === 'rtg' ? 650 : 0,
    busRedundancy: (buses?.powerRedundant ?? spec.computers >= 2) ? 'dual-bus' : 'single-string',
    radiatorAreaM2: sys?.radiatorAreaM2 !== undefined ? round2(nonNeg(sys.radiatorAreaM2)) : defaultRad,
    coolantLoops: (buses?.coolantLoop ?? spec.seats > 0) ? 2 : 1,
    eclssMode, eclssRedundancy: sys?.eclssRedundancy ?? (spec.seats > 0 && spec.computers >= 2 ? 'redundant' : 'single'),
    o2Kg: spec.oxygenKg, waterKg: spec.waterKg, liOHKg: spec.liOHKg,
    waterWallShieldingFraction: clamp(spec.radiationShieldKg > 0 ? spec.waterKg / Math.max(40, spec.waterKg + 30) : 0, 0, 1),
    radioClass: sys?.radioClass ?? (spec.kind === 'probe-bus' ? 'xband-dish' : spec.kind === 'lander-core' ? 'sband-medium' : 'vhf-omni'),
    instruments: { imu: true, starTracker: spec.computers >= 2, radarAltimeter: spec.kind === 'lander-core', dockingRadar: spec.kind === 'capsule' },
    abortSystem: sys?.abortSystem ?? (spec.kind === 'capsule' ? 'launch-escape-tower' : spec.kind === 'cockpit' ? 'ejection-seat' : 'none'),
    qualificationHours: sys?.qualificationHours !== undefined ? nonNeg(sys.qualificationHours) : defaultQual,
  };
  return { design: { ...base, ...options?.overrides }, workbench };
}

/** Evaluates all 5 spacecraft engineering subsystems deterministically with zero RNG. */
export function evaluateSpacecraftSystems(
  design: SpacecraftSystemsDesign, env: SpacecraftEnvironment = {}, workbench?: WorkbenchEvaluation,
) {
  const eclipseDurationMin = nonNeg(env.eclipseDurationMin ?? 36);
  const orbitPeriodMin = Math.max(eclipseDurationMin + 1, nonNeg(env.orbitPeriodMin ?? 92));
  const solarFluxWM2 = nonNeg(env.solarFluxWM2 ?? 1361), albedoFactor = clamp(env.albedoFactor ?? 0.3, 0, 1);
  const targetRangeKm = Math.max(1, nonNeg(env.targetRangeKm ?? 500)), minMissionDays = nonNeg(env.minMissionDays ?? 1);
  const loads = computeElectricalLoads(design);
  const sunlitGenerationW = generationForSource(design, solarFluxWM2, false);
  const eclipseGenerationW = generationForSource(design, solarFluxWM2, true);
  const sunlitMarginW = round2(sunlitGenerationW - loads.continuousLoadW);
  const eclipseNetDrainW = round2(Math.max(0, loads.continuousLoadW - eclipseGenerationW));
  const batteryWh = nonNeg(design.batteryKwh) * 1000;
  const eclipseSurvivalMin = eclipseNetDrainW <= 0 ? Infinity : round2((batteryWh / eclipseNetDrainW) * 60);
  const rechargeSafe = design.powerSource === 'solar'
    ? sunlitMarginW * (Math.max(1, orbitPeriodMin - eclipseDurationMin) / 60) >= eclipseNetDrainW * (eclipseDurationMin / 60)
    : design.powerSource !== 'battery-only' ? sunlitMarginW >= 0 : true;
  const eclipseSafe = eclipseSurvivalMin >= eclipseDurationMin && (design.powerSource !== 'solar' || rechargeSafe);
  const power = { ...loads, sunlitGenerationW, eclipseGenerationW, sunlitMarginW, eclipseNetDrainW,
    eclipseSurvivalMin, eclipseDurationMin, rechargeSafe, eclipseSafe };

  const rates = consumableRatesPerDay(design), radArea = nonNeg(design.radiatorAreaM2);
  const internalWasteHeatW = round2(loads.continuousLoadW + rates.crew * 115 + (design.powerSource === 'fuel-cell' ? nonNeg(design.fuelCellWatts) * 0.45 : 0));
  const externalHeatLoadW = externalSolarHeatW(radArea, solarFluxWM2, albedoFactor, false);
  const totalHeatLoadW = round2(internalWasteHeatW + externalHeatLoadW);
  const rejectionCapacityAt310KW = round2(radiateW(radArea, NOMINAL_TEMP_LIMIT_K));
  const thermalMarginW = round2(rejectionCapacityAt310KW - totalHeatLoadW);
  const equilibriumTempK = round2((DEEP_SPACE_SINK_K ** 4 + totalHeatLoadW / (RADIATOR_EMISSIVITY * STEFAN_BOLTZMANN * Math.max(0.25, radArea))) ** 0.25);
  const status: ThermalStatus = thermalMarginW >= 0 ? 'nominal' : equilibriumTempK <= OVERHEAT_TEMP_LIMIT_K ? 'warm' : 'overheat';
  const thermal = { internalWasteHeatW, externalHeatLoadW, totalHeatLoadW, rejectionCapacityAt310KW, thermalMarginW, equilibriumTempK, status };

  const o2Kg = nonNeg(design.o2Kg), waterKg = nonNeg(design.waterKg);
  const radiationAttenuationPct = computeRadiationAttenuationPct(waterKg, design.waterWallShieldingFraction);
  const hasPower = sunlitGenerationW > 0 || batteryWh > 0;
  let o2EnduranceDays = Infinity, co2ScrubberEnduranceDays = Infinity, waterEnduranceDays = Infinity;
  let limitingResource: 'none' | 'oxygen' | 'co2-scrubbers' | 'water' | 'eclss-offline' = 'none';
  if (rates.crew > 0) {
    if (design.eclssMode === 'none') {
      o2EnduranceDays = co2ScrubberEnduranceDays = waterEnduranceDays = 0; limitingResource = 'eclss-offline';
    } else {
      o2EnduranceDays = round2(o2Kg / rates.o2KgPerDay);
      waterEnduranceDays = round2(waterKg / rates.waterKgPerDay);
      co2ScrubberEnduranceDays = rates.isRegen ? (hasPower ? Infinity : 0) : round2(rates.initialLiOHKg / rates.liOHKgPerDay);
      const minDays = Math.min(o2EnduranceDays, co2ScrubberEnduranceDays, waterEnduranceDays);
      limitingResource = minDays === o2EnduranceDays ? 'oxygen' : minDays === co2ScrubberEnduranceDays ? 'co2-scrubbers' : 'water';
    }
  }
  const enduranceDays = Math.min(o2EnduranceDays, co2ScrubberEnduranceDays, waterEnduranceDays);
  const eclss = {
    o2EnduranceDays, co2ScrubberEnduranceDays, waterEnduranceDays, enduranceDays,
    waterRecyclePct: rates.isRegen ? Math.round(WATER_RECYCLE_EFFICIENCY * 100) : 0,
    limitingResource, radiationAttenuationPct, stormShelterReady: radiationAttenuationPct >= 55,
    eclssAdequate: rates.crew === 0 || (enduranceDays >= minMissionDays && enduranceDays > 0),
  };

  const radio = RADIO_CLASS_SPECS[design.radioClass], linkClosed = targetRangeKm <= radio.maxRangeKm;
  const comms = {
    radioClass: design.radioClass, band: radio.band, targetRangeKm, maxRangeKm: radio.maxRangeKm, linkClosed,
    linkMarginDb: round2(20 * Math.log10(radio.maxRangeKm / targetRangeKm)),
    effectiveDataRateKbps: linkClosed ? round2(Math.min(radio.nominalDataRateKbps, radio.nominalDataRateKbps * ((radio.maxRangeKm * 0.1) / targetRangeKm) ** 2)) : 0,
    oneWayLightDelaySec: round2((targetRangeKm * 1000) / SPEED_OF_LIGHT_MS),
  };

  const risks: SpacecraftRiskItem[] = [];
  let riskScore = 0;
  const addRisk = (code: SpacecraftRiskCode, severity: 'warning' | 'critical', subsystem: SpacecraftRiskItem['subsystem'], detail: string, weight: number) => {
    risks.push({ code, severity, subsystem, detail }); riskScore += weight;
  };
  if (design.busRedundancy !== 'dual-bus') addRisk('single-string-power', 'warning', 'power', 'Single-string electrical bus has no failover path.', 0.18);
  if (sunlitMarginW <= 0) addRisk('power-deficit', 'critical', 'power', `Sunlit generation deficit (${sunlitMarginW} W margin).`, 0.25);
  if (!eclipseSafe) addRisk('eclipse-brownout', 'critical', 'power', `Battery lasts ${eclipseSurvivalMin} min vs ${eclipseDurationMin} min eclipse.`, 0.30);
  if (thermalMarginW <= 0) addRisk('radiator-undersized', status === 'overheat' ? 'critical' : 'warning', 'thermal', `Bus equilibrium ${equilibriumTempK} K exceeds 310 K nominal limit.`, status === 'overheat' ? 0.30 : 0.15);
  if (design.coolantLoops < 2) addRisk('single-coolant-loop', 'warning', 'thermal', 'Single coolant loop creates a thermal single-point failure.', 0.14);
  if (rates.crew > 0 && design.eclssRedundancy !== 'redundant') addRisk('eclss-unbacked', 'warning', 'eclss', 'Crew life support lacks a redundant scrubber/supply string.', 0.18);
  if (!eclss.eclssAdequate) addRisk('eclss-insufficient', 'critical', 'eclss', `Crew endurance (${enduranceDays} d) below mission requirement.`, 0.35);
  const qualHrs = nonNeg(design.qualificationHours);
  if (qualHrs < QUALIFICATION_PROVEN_HOURS) {
    addRisk('unqualified-prototype', 'warning', 'qualification', `Only ${qualHrs}h/${QUALIFICATION_PROVEN_HOURS}h ground qualification logged.`, round2(0.25 * (1 - clamp(qualHrs / QUALIFICATION_PROVEN_HOURS, 0, 1))));
  }
  const zeroSinglePointFailures = design.busRedundancy === 'dual-bus' && design.coolantLoops >= 2 && (rates.crew === 0 || design.eclssRedundancy === 'redundant');
  const provenSafe = qualHrs >= QUALIFICATION_PROVEN_HOURS && zeroSinglePointFailures && sunlitMarginW > 0 && eclipseSafe && thermalMarginW > 0 && eclss.eclssAdequate;
  const reliabilityVerdict = {
    zeroSinglePointFailures, provenSafe,
    unplannedFailureRisk: provenSafe ? 0 : round2(clamp(Math.max(0.01, riskScore), 0, 1)),
    qualificationHours: qualHrs, risks: risks as readonly SpacecraftRiskItem[], riskCodes: risks.map(r => r.code) as readonly SpacecraftRiskCode[],
  };
  return workbench ? { power, thermal, eclss, comms, reliabilityVerdict, workbench } : { power, thermal, eclss, comms, reliabilityVerdict };
}

export type SpacecraftSystemsEvaluation = ReturnType<typeof evaluateSpacecraftSystems>;
export type PowerBudgetEvaluation = SpacecraftSystemsEvaluation['power'];
export type ThermalEvaluation = SpacecraftSystemsEvaluation['thermal'];
export type EclssEvaluation = SpacecraftSystemsEvaluation['eclss'];
export type CommsEvaluation = SpacecraftSystemsEvaluation['comms'];
export type ReliabilityVerdict = SpacecraftSystemsEvaluation['reliabilityVerdict'];

export function createSpacecraftSimState(design: SpacecraftSystemsDesign, initialTempK = 293) {
  const batteryCapacityWh = round2(nonNeg(design.batteryKwh) * 1000);
  const rates = consumableRatesPerDay(design);
  return {
    elapsedSec: 0, batteryWh: batteryCapacityWh, batteryCapacityWh, busTempK: initialTempK,
    o2Kg: nonNeg(design.o2Kg), co2ScrubberKg: design.eclssMode === 'lioh-open' ? round2(rates.initialLiOHKg) : Infinity,
    waterKg: nonNeg(design.waterKg), co2PartialPressureKpa: 0.4, radiationDoseMsv: 0,
    activeBusCount: design.busRedundancy === 'dual-bus' ? 2 : 1,
    activeCoolantLoops: design.coolantLoops as number, brownout: false,
  };
}
export type SpacecraftSimState = Readonly<ReturnType<typeof createSpacecraftSimState>>;

/** Deterministic mission-timeline integrator supporting eclipse, solar flares, bus trips & Apollo-13 load shedding. */
export function simulateSpacecraftTick(
  design: SpacecraftSystemsDesign, state: SpacecraftSimState, dtSec: number, scenario: SpacecraftTickScenario,
) {
  if (!Number.isFinite(dtSec) || dtSec < 0) throw new RangeError('dtSec must be non-negative');
  const events: string[] = [];
  const solarFluxWM2 = nonNeg(scenario.solarFluxWM2 ?? 1361), albedoFactor = clamp(scenario.albedoFactor ?? 0.3, 0, 1);
  let activeBusCount = state.activeBusCount, activeCoolantLoops = state.activeCoolantLoops;
  if (scenario.busTrip && activeBusCount > 0) {
    activeBusCount -= 1; events.push(activeBusCount > 0 ? 'bus-failover-nominal' : 'single-string-bus-loss');
  }
  if (scenario.coolantLoopTrip && activeCoolantLoops > 0) {
    activeCoolantLoops -= 1; events.push(activeCoolantLoops > 0 ? 'coolant-failover-nominal' : 'coolant-loop-lost');
  }
  const loads = computeElectricalLoads(design, scenario.loadShedding, Boolean(scenario.radioTransmitting));
  const generationW = activeBusCount > 0 ? generationForSource(design, solarFluxWM2, scenario.inEclipse) : 0;
  const loadW = loads.continuousLoadW, netPowerW = round2(generationW - loadW);
  const nextBatteryWh = clamp(state.batteryWh + netPowerW * (dtSec / 3600), 0, state.batteryCapacityWh);
  const brownout = nextBatteryWh <= 0 && netPowerW < 0;
  if (brownout) events.push('battery-brownout');

  const rates = consumableRatesPerDay(design), radArea = nonNeg(design.radiatorAreaM2), days = dtSec / 86_400;
  const effectiveRadArea = Math.max(0.25, radArea * (activeCoolantLoops > 0 ? 1 : 0.25));
  const fuelCellWasteW = design.powerSource === 'fuel-cell' && activeBusCount > 0 ? nonNeg(design.fuelCellWatts) * 0.45 : 0;
  const heatLoadW = round2((brownout ? 0 : loadW) + rates.crew * 115 + fuelCellWasteW + externalSolarHeatW(radArea, solarFluxWM2, albedoFactor, scenario.inEclipse));
  const thermalMassJK = Math.max(60_000, 95_000 + rates.crew * 25_000);
  const steps = Math.max(1, Math.ceil(dtSec / 30)), subDt = dtSec / steps;
  let busTempK = state.busTempK, radiatedHeatW = 0;
  for (let i = 0; i < steps; i++) {
    radiatedHeatW = radiateW(effectiveRadArea, busTempK);
    busTempK = clamp(busTempK + ((heatLoadW - radiatedHeatW) * subDt) / thermalMassJK, 150, 900);
  }
  if (busTempK > OVERHEAT_TEMP_LIMIT_K) events.push('thermal-overheat');

  const nextO2Kg = rates.crew > 0 ? Math.max(0, state.o2Kg - rates.o2KgPerDay * days) : state.o2Kg;
  const nextWaterKg = rates.crew > 0 ? Math.max(0, state.waterKg - rates.waterKgPerDay * days) : state.waterKg;
  let nextScrubberKg = state.co2ScrubberKg, co2Kpa = state.co2PartialPressureKpa;
  if (rates.crew > 0) {
    if (design.eclssMode === 'lioh-open') {
      nextScrubberKg = Math.max(0, state.co2ScrubberKg - rates.liOHKgPerDay * days);
      co2Kpa = nextScrubberKg > 0 && !brownout ? Math.max(0.4, co2Kpa - 0.5 * (dtSec / 3600)) : co2Kpa + 0.18 * rates.crew * (dtSec / 3600);
    } else if (rates.isRegen && !brownout) {
      co2Kpa = Math.max(0.4, co2Kpa - 0.5 * (dtSec / 3600));
    } else {
      co2Kpa += 0.18 * rates.crew * (dtSec / 3600);
    }
    if (co2Kpa > 1.0) events.push('co2-elevated');
  }

  const attenuationPct = computeRadiationAttenuationPct(nextWaterKg, design.waterWallShieldingFraction);
  const doseRateMsvHr = (0.04 + (scenario.solarFlare ? nonNeg(scenario.solarFlareRateMsvHr ?? 120) : 0)) * (1 - attenuationPct / 100);
  if (scenario.solarFlare) events.push('solar-flare-active');
  return {
    state: {
      elapsedSec: state.elapsedSec + dtSec, batteryWh: nextBatteryWh, batteryCapacityWh: state.batteryCapacityWh,
      busTempK, o2Kg: nextO2Kg, co2ScrubberKg: nextScrubberKg, waterKg: nextWaterKg, co2PartialPressureKpa: co2Kpa,
      radiationDoseMsv: state.radiationDoseMsv + doseRateMsvHr * (dtSec / 3600), activeBusCount, activeCoolantLoops, brownout,
    } as SpacecraftSimState,
    loadW, generationW, netPowerW, heatLoadW, radiatedHeatW: round2(radiatedHeatW),
    doseRateMsvHr: round2(doseRateMsvHr),
    estimatedBatteryHoursRemaining: netPowerW >= 0 ? Infinity : round2(nextBatteryWh / Math.abs(netPowerW)),
    events: events as readonly string[],
  };
}
export type SpacecraftTickResult = ReturnType<typeof simulateSpacecraftTick>;

/** Evaluates launch abort separation dynamics, peak pull-away acceleration, and crew survival. */
export function evaluateLaunchEscape(input: LaunchEscapeInput) {
  const massKg = Math.max(100, nonNeg(input.capsuleMassKg));
  const boosterAccelG = nonNeg(input.boosterAccelG ?? 1.5);
  const qKpa = nonNeg(input.dynamicPressureKpa ?? 0);
  const altM = nonNeg(input.altitudeM ?? 0);
  const blastRadiusM = nonNeg(input.blastRadiusM ?? 100);
  if (input.abortSystem === 'none') {
    return { abortSystem: 'none' as AbortSystemKind, peakPullAwayG: 0, netSeparationAccelG: 0, separationClearance2sM: 0,
      gLoadSafe: true, envelopeSafe: false, survived: false, outcome: 'no-abort-system' as LaunchEscapeOutcome };
  }
  const isSeat = input.abortSystem === 'ejection-seat';
  const burnSec = Math.max(0.1, nonNeg(input.burnDurationSec ?? (isSeat ? 0.45 : 3.0)));
  const thrustN = nonNeg(input.escapeThrustN ?? (isSeat ? massKg * 14 * G0 : clamp(massKg * 11.5 * G0, 40_000, 900_000)));
  const grossAccelMS2 = Math.max(0, (thrustN - qKpa * 1000 * (isSeat ? 0.65 : 1.8)) / massKg);
  const peakPullAwayG = round2(grossAccelMS2 / G0);
  const netRelMS2 = Math.max(0, grossAccelMS2 - boosterAccelG * G0);
  const tb = Math.min(2, burnSec);
  const separationClearance2sM = round2(0.5 * netRelMS2 * tb * tb + netRelMS2 * tb * (2 - tb));
  const gLoadSafe = peakPullAwayG <= 18;
  const envelopeSafe = isSeat ? altM <= 20_000 && qKpa <= 30 : altM <= 120_000;
  const survived = envelopeSafe && gLoadSafe && separationClearance2sM >= blastRadiusM;
  const outcome: LaunchEscapeOutcome = !envelopeSafe ? 'envelope-exceeded'
    : !gLoadSafe ? 'excessive-g' : !survived ? 'insufficient-clearance' : 'crew-survived';
  return { abortSystem: input.abortSystem, peakPullAwayG, netSeparationAccelG: round2(netRelMS2 / G0),
    separationClearance2sM, gLoadSafe, envelopeSafe, survived, outcome };
}
export type LaunchEscapeResult = ReturnType<typeof evaluateLaunchEscape>;
