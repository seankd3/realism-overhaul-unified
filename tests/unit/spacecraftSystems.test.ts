import { describe, expect, it } from 'vitest';
import type { WorkbenchComponentSpec } from '../../src/contracts/workbench.ts';
import { BASE_CAPABILITIES } from '../../src/data/tech.ts';
import { evaluateWorkbenchComponent, recordWorkbenchTest } from '../../src/program/workbench.ts';
import {
  createSpacecraftSimState,
  deriveSpacecraftSystemsFromWorkbench,
  evaluateLaunchEscape,
  evaluateSpacecraftSystems,
  NOMINAL_TEMP_LIMIT_K,
  QUALIFICATION_PROVEN_HOURS,
  RADIATOR_EMISSIVITY,
  RADIO_CLASS_SPECS,
  simulateSpacecraftTick,
  STEFAN_BOLTZMANN,
  WATER_RECYCLE_EFFICIENCY,
  type SpacecraftSystemsDesign,
} from '../../src/program/spacecraftSystems.ts';

const PROVEN_LEO_CREW_CRAFT: SpacecraftSystemsDesign = {
  crewCount: 3,
  powerSource: 'solar',
  batteryKwh: 3.6,
  solarWatts: 2200,
  fuelCellWatts: 0,
  rtgWatts: 0,
  busRedundancy: 'dual-bus',
  radiatorAreaM2: 4.5,
  coolantLoops: 2,
  eclssMode: 'regenerative-closed',
  eclssRedundancy: 'redundant',
  o2Kg: 42,
  waterKg: 120,
  waterWallShieldingFraction: 0.85,
  radioClass: 'sband-medium',
  instruments: { imu: true, starTracker: true, radarAltimeter: false, dockingRadar: true },
  abortSystem: 'launch-escape-tower',
  qualificationHours: 32,
};

const PROVEN_DEEP_SPACE_PROBE: SpacecraftSystemsDesign = {
  crewCount: 0,
  powerSource: 'rtg',
  batteryKwh: 1.2,
  solarWatts: 0,
  fuelCellWatts: 0,
  rtgWatts: 480,
  busRedundancy: 'dual-bus',
  radiatorAreaM2: 2.0,
  coolantLoops: 2,
  eclssMode: 'none',
  eclssRedundancy: 'single',
  o2Kg: 0,
  waterKg: 0,
  waterWallShieldingFraction: 0,
  radioClass: 'deep-space-ka',
  instruments: { imu: true, starTracker: true, radarAltimeter: true, dockingRadar: false },
  abortSystem: 'none',
  qualificationHours: 48,
};

describe('Deep Spacecraft Systems Engineering Engine (VISION.md Ruling 22)', () => {
  describe('1. Electrical Power & Eclipse Budget', () => {
    it('computes continuous/peak loads, sunlit margin, and LEO 36-minute eclipse survival', () => {
      const res = evaluateSpacecraftSystems(PROVEN_LEO_CREW_CRAFT);
      const { power } = res;

      expect(power.avionicsW).toBe(65);
      expect(power.instrumentsW).toBe(18 + 24 + 48);
      expect(power.radioStandbyW).toBe(RADIO_CLASS_SPECS['sband-medium'].standbyW);
      expect(power.radioTxW).toBe(RADIO_CLASS_SPECS['sband-medium'].txW);
      expect(power.eclssW).toBe(120 + 3 * 115 + 25);
      expect(power.thermalPumpW).toBe(32);
      expect(power.continuousLoadW).toBeCloseTo(
        power.avionicsW + power.instrumentsW + power.radioContinuousW + power.eclssW + power.thermalPumpW,
        2,
      );
      expect(power.peakLoadW).toBeGreaterThan(power.continuousLoadW);
      expect(power.sunlitMarginW).toBeGreaterThan(500);
      expect(power.eclipseSurvivalMin).toBeGreaterThan(200);
      expect(power.rechargeSafe).toBe(true);
      expect(power.eclipseSafe).toBe(true);
    });

    it('flags eclipse-brownout when battery cannot survive 36-minute LEO darkness or solar cannot recharge', () => {
      const tinyBattery = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, batteryKwh: 0.25 });
      expect(tinyBattery.power.eclipseSurvivalMin).toBeLessThan(36);
      expect(tinyBattery.power.eclipseSafe).toBe(false);
      expect(tinyBattery.reliabilityVerdict.riskCodes).toContain('eclipse-brownout');

      const bareMinimumSolar = evaluateSpacecraftSystems({
        ...PROVEN_LEO_CREW_CRAFT,
        solarWatts: tinyBattery.power.continuousLoadW + 40,
      });
      expect(bareMinimumSolar.power.sunlitMarginW).toBeGreaterThan(0);
      expect(bareMinimumSolar.power.rechargeSafe).toBe(false);
      expect(bareMinimumSolar.power.eclipseSafe).toBe(false);
    });

    it('gives RTG and fuel-cell spacecraft continuous eclipse generation unaffected by solar distance', () => {
      const rtgDeepSpace = evaluateSpacecraftSystems(PROVEN_DEEP_SPACE_PROBE, { solarFluxWM2: 50 });
      expect(rtgDeepSpace.power.sunlitGenerationW).toBe(480);
      expect(rtgDeepSpace.power.eclipseGenerationW).toBe(480);
      expect(rtgDeepSpace.power.eclipseNetDrainW).toBe(0);
      expect(rtgDeepSpace.power.eclipseSurvivalMin).toBe(Infinity);
      expect(rtgDeepSpace.power.eclipseSafe).toBe(true);

      const solarAtOuterPlanet = evaluateSpacecraftSystems(PROVEN_LEO_CREW_CRAFT, { solarFluxWM2: 50 });
      expect(solarAtOuterPlanet.power.sunlitGenerationW).toBeLessThan(100);
      expect(solarAtOuterPlanet.power.sunlitMarginW).toBeLessThan(0);

      const fuelCellCraft = evaluateSpacecraftSystems({
        ...PROVEN_LEO_CREW_CRAFT,
        powerSource: 'fuel-cell',
        fuelCellWatts: 1200,
      });
      expect(fuelCellCraft.power.eclipseGenerationW).toBe(1200);
      expect(fuelCellCraft.power.eclipseSurvivalMin).toBe(Infinity);
    });
  });

  describe('2. Thermal Control System (Stefan-Boltzmann Radiators)', () => {
    it('matches Stefan-Boltzmann epsilon*sigma*A*T^4 rejection and classifies nominal, warm, and overheat', () => {
      const nominal = evaluateSpacecraftSystems(PROVEN_LEO_CREW_CRAFT);
      const expectedCap = RADIATOR_EMISSIVITY * STEFAN_BOLTZMANN * 4.5 * (NOMINAL_TEMP_LIMIT_K ** 4 - 3 ** 4);
      expect(nominal.thermal.rejectionCapacityAt310KW).toBeCloseTo(expectedCap, 1);
      expect(nominal.thermal.thermalMarginW).toBeGreaterThan(0);
      expect(nominal.thermal.equilibriumTempK).toBeLessThanOrEqual(310);
      expect(nominal.thermal.status).toBe('nominal');

      const warm = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, radiatorAreaM2: 2.6 });
      expect(warm.thermal.equilibriumTempK).toBeGreaterThan(310);
      expect(warm.thermal.equilibriumTempK).toBeLessThanOrEqual(330);
      expect(warm.thermal.status).toBe('warm');
      expect(warm.reliabilityVerdict.riskCodes).toContain('radiator-undersized');

      const overheat = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, radiatorAreaM2: 1.0 });
      expect(overheat.thermal.equilibriumTempK).toBeGreaterThan(330);
      expect(overheat.thermal.status).toBe('overheat');
      expect(overheat.reliabilityVerdict.risks.find(r => r.code === 'radiator-undersized')?.severity).toBe('critical');
    });
  });

  describe('3. ECLSS & Water-Wall Radiation Storm Shelter', () => {
    it('computes open-loop LiOH vs regenerative closed-loop 88% water recycling and indefinite powered CO2 scrubbing', () => {
      const openLoop = evaluateSpacecraftSystems({
        ...PROVEN_LEO_CREW_CRAFT,
        eclssMode: 'lioh-open',
        o2Kg: 25.2,
        waterKg: 105,
        liOHKg: 18,
      });
      expect(openLoop.eclss.o2EnduranceDays).toBeCloseTo(10, 2);
      expect(openLoop.eclss.waterEnduranceDays).toBeCloseTo(10, 2);
      expect(openLoop.eclss.co2ScrubberEnduranceDays).toBeCloseTo(5, 2);
      expect(openLoop.eclss.limitingResource).toBe('co2-scrubbers');
      expect(openLoop.eclss.waterRecyclePct).toBe(0);

      const regen = evaluateSpacecraftSystems({
        ...PROVEN_LEO_CREW_CRAFT,
        eclssMode: 'regenerative-closed',
        o2Kg: 25.2,
        waterKg: 105,
      });
      expect(regen.eclss.waterRecyclePct).toBe(Math.round(WATER_RECYCLE_EFFICIENCY * 100));
      expect(regen.eclss.o2EnduranceDays).toBeCloseTo(20, 2);
      expect(regen.eclss.waterEnduranceDays).toBeCloseTo(105 / (3.5 * 0.12 * 3), 2);
      expect(regen.eclss.co2ScrubberEnduranceDays).toBe(Infinity);
      expect(regen.eclss.waterEnduranceDays).toBeGreaterThan(openLoop.eclss.waterEnduranceDays * 8);

      const unpoweredRegen = evaluateSpacecraftSystems({
        ...PROVEN_LEO_CREW_CRAFT,
        powerSource: 'battery-only',
        batteryKwh: 0,
      });
      expect(unpoweredRegen.eclss.co2ScrubberEnduranceDays).toBe(0);
    });

    it('computes water-wall solar-storm attenuation monotonically with shielding fraction and water mass', () => {
      const unshielded = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, waterWallShieldingFraction: 0 });
      const partial = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, waterWallShieldingFraction: 0.45 });
      const stormShelter = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, waterWallShieldingFraction: 0.9 });
      const dryTanks = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, waterKg: 0, waterWallShieldingFraction: 0.9 });

      expect(unshielded.eclss.radiationAttenuationPct).toBe(12);
      expect(unshielded.eclss.stormShelterReady).toBe(false);
      expect(partial.eclss.radiationAttenuationPct).toBeGreaterThan(unshielded.eclss.radiationAttenuationPct);
      expect(stormShelter.eclss.radiationAttenuationPct).toBeGreaterThan(70);
      expect(stormShelter.eclss.stormShelterReady).toBe(true);
      expect(dryTanks.eclss.radiationAttenuationPct).toBe(12);
    });
  });

  describe('4. Radio Link Budget & Comms Classes', () => {
    it('closes VHF in LEO, fails VHF at lunar distance, and closes S-Band/Ka-Band at lunar/deep-space range', () => {
      const vhfLeo = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, radioClass: 'vhf-omni' }, { targetRangeKm: 500 });
      expect(vhfLeo.comms.linkClosed).toBe(true);
      expect(vhfLeo.comms.effectiveDataRateKbps).toBe(64);

      const vhfLunar = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, radioClass: 'vhf-omni' }, { targetRangeKm: 384_400 });
      expect(vhfLunar.comms.linkClosed).toBe(false);
      expect(vhfLunar.comms.effectiveDataRateKbps).toBe(0);
      expect(vhfLunar.comms.oneWayLightDelaySec).toBeCloseTo(1.28, 2);

      const sbandLunar = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, radioClass: 'sband-medium' }, { targetRangeKm: 384_400 });
      expect(sbandLunar.comms.linkClosed).toBe(true);
      expect(sbandLunar.comms.effectiveDataRateKbps).toBeGreaterThan(0);

      const kaDeep = evaluateSpacecraftSystems(PROVEN_DEEP_SPACE_PROBE, { targetRangeKm: 150_000_000 });
      expect(kaDeep.comms.linkClosed).toBe(true);
      expect(kaDeep.comms.oneWayLightDelaySec).toBeCloseTo(500.35, 1);
    });
  });

  describe('5. Fair Zero-RNG Reliability & Qualification', () => {
    it('grants provenSafe=true, zeroSinglePointFailures=true, and unplannedFailureRisk=0 to redundant qualified spacecraft', () => {
      const crewRes = evaluateSpacecraftSystems(PROVEN_LEO_CREW_CRAFT);
      expect(crewRes.reliabilityVerdict.zeroSinglePointFailures).toBe(true);
      expect(crewRes.reliabilityVerdict.provenSafe).toBe(true);
      expect(crewRes.reliabilityVerdict.unplannedFailureRisk).toBe(0);
      expect(crewRes.reliabilityVerdict.risks).toEqual([]);

      const probeRes = evaluateSpacecraftSystems(PROVEN_DEEP_SPACE_PROBE);
      expect(probeRes.reliabilityVerdict.zeroSinglePointFailures).toBe(true);
      expect(probeRes.reliabilityVerdict.provenSafe).toBe(true);
      expect(probeRes.reliabilityVerdict.unplannedFailureRisk).toBe(0);

      // Strictly deterministic zero-RNG check across repeated calls.
      for (let i = 0; i < 10; i++) {
        expect(evaluateSpacecraftSystems(PROVEN_LEO_CREW_CRAFT)).toEqual(crewRes);
      }
    });

    it('surfaces every actionable engineering risk when trading mass/testing for risk', () => {
      const risky = evaluateSpacecraftSystems({
        ...PROVEN_LEO_CREW_CRAFT,
        busRedundancy: 'single-string',
        batteryKwh: 0.2,
        radiatorAreaM2: 0.9,
        coolantLoops: 1,
        eclssRedundancy: 'single',
        qualificationHours: 6,
      });

      expect(risky.reliabilityVerdict.zeroSinglePointFailures).toBe(false);
      expect(risky.reliabilityVerdict.provenSafe).toBe(false);
      expect(risky.reliabilityVerdict.unplannedFailureRisk).toBeGreaterThan(0);
      expect(risky.reliabilityVerdict.riskCodes).toEqual(
        expect.arrayContaining([
          'single-string-power',
          'eclipse-brownout',
          'radiator-undersized',
          'single-coolant-loop',
          'eclss-unbacked',
          'unqualified-prototype',
        ]),
      );

      const qual0 = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, qualificationHours: 0 });
      const qual12 = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, qualificationHours: 12 });
      const qual24 = evaluateSpacecraftSystems({ ...PROVEN_LEO_CREW_CRAFT, qualificationHours: QUALIFICATION_PROVEN_HOURS });
      expect(qual0.reliabilityVerdict.unplannedFailureRisk).toBeGreaterThan(qual12.reliabilityVerdict.unplannedFailureRisk);
      expect(qual12.reliabilityVerdict.unplannedFailureRisk).toBeGreaterThan(qual24.reliabilityVerdict.unplannedFailureRisk);
      expect(qual24.reliabilityVerdict.unplannedFailureRisk).toBe(0);
    });
  });

  describe('6. Component Workbench Reuse (Zero Duplicated Mass/CoM Math)', () => {
    it('derives spacecraft systems from WorkbenchComponentSpec and preserves authoritative WorkbenchEvaluation', () => {
      let spec: WorkbenchComponentSpec = {
        kind: 'capsule', shape: 'conical', diameterM: 2.4, lengthM: 2.6, alloy: 'stainless',
        heatshieldMm: 45, maxWetMassKg: 4200, seats: 2, eclss: 'regenerative',
        oxygenKg: 24, waterKg: 80, foodKg: 18, liOHKg: 6, computers: 2,
        batteryKg: 120, fuelCellReactantsKg: 30, rcsPropellantKg: 25,
        radiationShieldKg: 60, whippleKg: 12, instrumentKg: 14, panel: 'analog',
      };
      const caps = { ...BASE_CAPABILITIES, shieldHeatFluxWM2: 1.5e6, batteryWhKg: 80 };
      spec = recordWorkbenchTest(spec, caps, 'drop');
      spec = recordWorkbenchTest(spec, caps, 'uncrewed-reentry');
      spec = recordWorkbenchTest(spec, caps, 'pad-abort');

      const directWorkbench = evaluateWorkbenchComponent(spec, caps);
      const { design, workbench } = deriveSpacecraftSystemsFromWorkbench(spec, caps, {
        buses: { powerRedundant: true, coolantLoop: true, backupAvionics: true },
      });
      const evaluated = evaluateSpacecraftSystems(design, {}, workbench);

      expect(workbench).toEqual(directWorkbench);
      expect(evaluated.workbench?.wetMassKg).toBe(directWorkbench.wetMassKg);
      expect(design.crewCount).toBe(2);
      expect(design.powerSource).toBe('fuel-cell');
      expect(design.eclssMode).toBe('regenerative-closed');
      expect(design.qualificationHours).toBe(36);
      expect(evaluated.reliabilityVerdict.provenSafe).toBe(true);
    });
  });

  describe('7. Mission-Timeline & Apollo-13 Load-Shedding Simulator', () => {
    it('integrates eclipse drain, sunlit recharge, thermal cooling, and small-step precision cleanly', () => {
      const s0 = createSpacecraftSimState(PROVEN_LEO_CREW_CRAFT, 300);
      const eclipseTick = simulateSpacecraftTick(PROVEN_LEO_CREW_CRAFT, s0, 36 * 60, { inEclipse: true });
      expect(eclipseTick.generationW).toBe(0);
      expect(eclipseTick.state.batteryWh).toBeLessThan(s0.batteryWh);
      expect(eclipseTick.state.busTempK).toBeLessThan(s0.busTempK);
      expect(eclipseTick.state.o2Kg).toBeLessThan(s0.o2Kg);
      expect(eclipseTick.state.waterKg).toBeLessThan(s0.waterKg);
      expect(eclipseTick.state.brownout).toBe(false);

      const sunlitTick = simulateSpacecraftTick(PROVEN_LEO_CREW_CRAFT, eclipseTick.state, 56 * 60, { inEclipse: false });
      expect(sunlitTick.generationW).toBe(PROVEN_LEO_CREW_CRAFT.solarWatts);
      expect(sunlitTick.state.batteryWh).toBe(s0.batteryCapacityWh);

      // Verify 60 x 60s sub-ticks integrate consumables without rounding stall.
      let stepped = createSpacecraftSimState(PROVEN_LEO_CREW_CRAFT, 293);
      for (let i = 0; i < 60; i++) {
        stepped = simulateSpacecraftTick(PROVEN_LEO_CREW_CRAFT, stepped, 60, { inEclipse: false }).state;
      }
      const singleHour = simulateSpacecraftTick(PROVEN_LEO_CREW_CRAFT, createSpacecraftSimState(PROVEN_LEO_CREW_CRAFT, 293), 3600, { inEclipse: false }).state;
      expect(stepped.o2Kg).toBeCloseTo(singleHour.o2Kg, 6);
      expect(stepped.waterKg).toBeCloseTo(singleHour.waterKg, 6);
    });

    it('proves dual-bus failover vs single-string bus loss and Apollo-13 load shedding survival extension', () => {
      const dualStart = createSpacecraftSimState(PROVEN_LEO_CREW_CRAFT);
      const dualTrip = simulateSpacecraftTick(PROVEN_LEO_CREW_CRAFT, dualStart, 600, {
        inEclipse: false,
        busTrip: true,
        radioTransmitting: true,
      });
      expect(dualTrip.events).toContain('bus-failover-nominal');
      expect(dualTrip.state.activeBusCount).toBe(1);
      expect(dualTrip.generationW).toBe(PROVEN_LEO_CREW_CRAFT.solarWatts);

      const singleStringDesign: SpacecraftSystemsDesign = {
        ...PROVEN_LEO_CREW_CRAFT,
        busRedundancy: 'single-string',
        radioClass: 'deep-space-ka',
        batteryKwh: 2.0,
      };
      const singleStart = createSpacecraftSimState(singleStringDesign);
      const fullPowerCrisis = simulateSpacecraftTick(singleStringDesign, singleStart, 1800, {
        inEclipse: false,
        busTrip: true,
        radioTransmitting: true,
      });
      const apollo13Crisis = simulateSpacecraftTick(singleStringDesign, singleStart, 1800, {
        inEclipse: false,
        busTrip: true,
        radioTransmitting: true,
        loadShedding: { apollo13SurvivalMode: true, shedRegenEclss: true },
      });

      expect(fullPowerCrisis.events).toContain('single-string-bus-loss');
      expect(fullPowerCrisis.generationW).toBe(0);
      expect(apollo13Crisis.loadW).toBeLessThan(fullPowerCrisis.loadW * 0.5);
      expect(apollo13Crisis.state.batteryWh).toBeGreaterThan(fullPowerCrisis.state.batteryWh);
      expect(apollo13Crisis.estimatedBatteryHoursRemaining).toBeGreaterThan(
        fullPowerCrisis.estimatedBatteryHoursRemaining * 2,
      );
    });

    it('attenuates solar-flare radiation dose via water-wall storm shelter and handles coolant loop trips', () => {
      const shieldedStart = createSpacecraftSimState(PROVEN_LEO_CREW_CRAFT);
      const unshieldedDesign = { ...PROVEN_LEO_CREW_CRAFT, waterWallShieldingFraction: 0 };
      const unshieldedStart = createSpacecraftSimState(unshieldedDesign);

      const shieldedFlare = simulateSpacecraftTick(PROVEN_LEO_CREW_CRAFT, shieldedStart, 4 * 3600, {
        inEclipse: false,
        solarFlare: true,
      });
      const unshieldedFlare = simulateSpacecraftTick(unshieldedDesign, unshieldedStart, 4 * 3600, {
        inEclipse: false,
        solarFlare: true,
      });

      expect(shieldedFlare.events).toContain('solar-flare-active');
      expect(shieldedFlare.state.radiationDoseMsv).toBeLessThan(unshieldedFlare.state.radiationDoseMsv * 0.35);

      const dualLoopFailover = simulateSpacecraftTick(PROVEN_LEO_CREW_CRAFT, createSpacecraftSimState(PROVEN_LEO_CREW_CRAFT, 300), 2 * 3600, {
        inEclipse: false,
        coolantLoopTrip: true,
      });
      expect(dualLoopFailover.events).toContain('coolant-failover-nominal');
      expect(dualLoopFailover.state.activeCoolantLoops).toBe(1);
      expect(dualLoopFailover.state.busTempK).toBeLessThanOrEqual(310);

      const singleLoop = { ...PROVEN_LEO_CREW_CRAFT, coolantLoops: 1 as const };
      const loopLoss = simulateSpacecraftTick(singleLoop, createSpacecraftSimState(singleLoop, 300), 2 * 3600, {
        inEclipse: false,
        coolantLoopTrip: true,
      });
      expect(loopLoss.events).toContain('coolant-loop-lost');
      expect(loopLoss.state.busTempK).toBeGreaterThan(330);
      expect(loopLoss.events).toContain('thermal-overheat');
    });

    it('raises cabin CO2 partial pressure when open-loop LiOH exhausts and rejects negative dtSec', () => {
      const shortLiOH: SpacecraftSystemsDesign = {
        ...PROVEN_LEO_CREW_CRAFT,
        eclssMode: 'lioh-open',
        liOHKg: 0.1,
      };
      const tick = simulateSpacecraftTick(shortLiOH, createSpacecraftSimState(shortLiOH), 4 * 3600, { inEclipse: false });
      expect(tick.state.co2ScrubberKg).toBe(0);
      expect(tick.state.co2PartialPressureKpa).toBeGreaterThan(1.0);
      expect(tick.events).toContain('co2-elevated');

      expect(() => simulateSpacecraftTick(PROVEN_LEO_CREW_CRAFT, createSpacecraftSimState(PROVEN_LEO_CREW_CRAFT), -1, { inEclipse: false }))
        .toThrow(RangeError);
    });
  });

  describe('8. Launch Escape Tower & Abort Dynamics (evaluateLaunchEscape)', () => {
    it('evaluates pad and Max-Q Launch Escape Tower pull-away g-load, 2s clearance, and crew survival', () => {
      const padAbort = evaluateLaunchEscape({
        abortSystem: 'launch-escape-tower',
        capsuleMassKg: 4500,
        boosterAccelG: 0,
        dynamicPressureKpa: 0,
        altitudeM: 0,
      });
      expect(padAbort.peakPullAwayG).toBeCloseTo(11.5, 1);
      expect(padAbort.separationClearance2sM).toBeGreaterThan(200);
      expect(padAbort.survived).toBe(true);
      expect(padAbort.outcome).toBe('crew-survived');

      const lightCapsuleAbort = evaluateLaunchEscape({
        abortSystem: 'launch-escape-tower',
        capsuleMassKg: 900,
        boosterAccelG: 0,
        dynamicPressureKpa: 0,
        altitudeM: 0,
      });
      expect(lightCapsuleAbort.gLoadSafe).toBe(true);
      expect(lightCapsuleAbort.survived).toBe(true);
      expect(lightCapsuleAbort.outcome).toBe('crew-survived');

      const maxQAbort = evaluateLaunchEscape({
        abortSystem: 'launch-escape-tower',
        capsuleMassKg: 4500,
        boosterAccelG: 2.5,
        dynamicPressureKpa: 35,
        altitudeM: 12_000,
      });
      expect(maxQAbort.peakPullAwayG).toBeGreaterThan(8);
      expect(maxQAbort.peakPullAwayG).toBeLessThanOrEqual(18);
      expect(maxQAbort.separationClearance2sM).toBeGreaterThan(120);
      expect(maxQAbort.survived).toBe(true);
      expect(maxQAbort.outcome).toBe('crew-survived');
    });

    it('detects missing abort system, undersized thrust, excessive G-load, and ejection-seat envelope limits', () => {
      const noAbort = evaluateLaunchEscape({ abortSystem: 'none', capsuleMassKg: 3000 });
      expect(noAbort.survived).toBe(false);
      expect(noAbort.outcome).toBe('no-abort-system');

      const weakLes = evaluateLaunchEscape({
        abortSystem: 'launch-escape-tower',
        capsuleMassKg: 4500,
        boosterAccelG: 2.5,
        dynamicPressureKpa: 35,
        escapeThrustN: 120_000,
      });
      expect(weakLes.survived).toBe(false);
      expect(weakLes.outcome).toBe('insufficient-clearance');

      const overG = evaluateLaunchEscape({
        abortSystem: 'launch-escape-tower',
        capsuleMassKg: 1500,
        escapeThrustN: 450_000,
      });
      expect(overG.gLoadSafe).toBe(false);
      expect(overG.survived).toBe(false);
      expect(overG.outcome).toBe('excessive-g');

      const seatPad = evaluateLaunchEscape({
        abortSystem: 'ejection-seat',
        capsuleMassKg: 1800,
        boosterAccelG: 0,
        dynamicPressureKpa: 0,
        altitudeM: 0,
      });
      expect(seatPad.survived).toBe(true);
      expect(seatPad.outcome).toBe('crew-survived');

      const seatMaxQ = evaluateLaunchEscape({
        abortSystem: 'ejection-seat',
        capsuleMassKg: 1800,
        boosterAccelG: 2.2,
        dynamicPressureKpa: 35,
        altitudeM: 12_000,
      });
      expect(seatMaxQ.envelopeSafe).toBe(false);
      expect(seatMaxQ.survived).toBe(false);
      expect(seatMaxQ.outcome).toBe('envelope-exceeded');
    });
  });
});
