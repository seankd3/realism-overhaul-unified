import { describe, expect, it } from 'vitest';
import { LAUNCH_SITES } from '../../src/data/worlds.ts';
import { advanceSpaceport, createStarterSpaceport, placeFacility } from '../../src/program/spaceport.ts';
import {
  BLAST_PAD_ALTITUDE_LIMIT_M,
  DAMAGED_INTEGRITY_THRESHOLD,
  FLAME_TRENCH_SPECS,
  PAD_NETWORK_SCHEMA_VERSION,
  PROPELLANT_TNT_EQUIVALENCE,
  STRONGBACK_SPECS,
  TNT_SPECIFIC_ENERGY_MJ_KG,
  WATER_DELUGE_SPECS,
  advancePadNetworkDays,
  applyPadLaunchImpact,
  computePadIntegrationDays,
  computePadMaxRatedThrustMN,
  computePadRepairQuote,
  createInitialPadNetworkState,
  deserializePadNetworkState,
  evaluatePadAcoustics,
  evaluatePadLaunchImpact,
  migratePadNetworkState,
  serializePadNetworkState,
  startPadRepair,
  syncPadNetworkWithSpaceport,
  upgradePadGse,
  type FlameTrenchTier,
  type WaterDelugeTier,
} from '../../src/program/padInfrastructure.ts';

describe('1. Initial Pad GSE Network & Spaceport Alignment', () => {
  it('seeds cape-pad-1 and desert-runway-1 aligned with LAUNCH_SITES and starter spaceports', () => {
    const net = createInitialPadNetworkState();
    expect(net.schemaVersion).toBe(PAD_NETWORK_SCHEMA_VERSION);
    expect(net.day).toBe(0);
    expect(Object.keys(net.pads).sort()).toEqual(['cape-pad-1', 'desert-runway-1']);

    const capePad = net.pads['cape-pad-1']!;
    expect(capePad.siteId).toBe(LAUNCH_SITES.cape.id);
    expect(capePad.facilityId).toBe('pad-1');
    expect(capePad.surfaceType).toBe('launch-pad');
    expect(capePad.integrity).toBe(1.0);
    expect(capePad.status).toBe('ready');
    expect(capePad.daysRemaining).toBe(0);
    expect(capePad.cumulativeLaunches).toBe(0);
    expect(capePad.flameTrench).toBe('concrete-slab');
    expect(capePad.waterDeluge).toBe('none');
    expect(capePad.strongback).toBe('fixed-rail');
    expect(capePad.maxRatedThrustMN).toBe(computePadMaxRatedThrustMN('concrete-slab', 'none'));

    const desertRunway = net.pads['desert-runway-1']!;
    expect(desertRunway.siteId).toBe(LAUNCH_SITES.desert.id);
    expect(desertRunway.facilityId).toBe('runway-1');
    expect(desertRunway.surfaceType).toBe('runway');
    expect(desertRunway.facilityClass).toBe('medium');
    expect(desertRunway.maxRatedThrustMN).toBe(2.0);
  });

  it('derives maxRatedThrustMN monotonically across all flameTrench x waterDeluge combinations', () => {
    const trenches: FlameTrenchTier[] = ['concrete-slab', 'refractory-trench', 'water-cooled-deflector'];
    const deluges: WaterDelugeTier[] = ['none', 'basic-spray', 'high-flow-acoustic'];
    for (const trench of trenches) {
      let prev = 0;
      for (const deluge of deluges) {
        const rated = computePadMaxRatedThrustMN(trench, deluge);
        expect(rated).toBeCloseTo(
          FLAME_TRENCH_SPECS[trench].baseRatedThrustMN * WATER_DELUGE_SPECS[deluge].thrustRatingMultiplier,
          2,
        );
        expect(rated).toBeGreaterThan(prev);
        prev = rated;
      }
    }
    expect(computePadMaxRatedThrustMN('water-cooled-deflector', 'high-flow-acoustic')).toBe(80);
  });

  it('syncs new completed pads from SpaceportState without overwriting existing GSE state', () => {
    let net = createInitialPadNetworkState();
    const upgraded = upgradePadGse(net, 'cape-pad-1', 'waterDeluge', 'basic-spray', 500_000);
    expect(upgraded.ok).toBe(true);
    net = upgraded.state;

    let cape = createStarterSpaceport('cape');
    cape = placeFacility(cape, { id: 'pad-2', type: 'launch-pad', class: 'heavy', xM: 1200, zM: 300, farmId: 'farm-1' });
    cape = advanceSpaceport(cape, 60);

    const synced = syncPadNetworkWithSpaceport(net, cape);
    expect(synced.pads['cape-pad-1']!.waterDeluge).toBe('basic-spray');
    expect(synced.pads['cape-pad-2']).toBeDefined();
    expect(synced.pads['cape-pad-2']!.facilityClass).toBe('heavy');
    expect(synced.pads['cape-pad-2']!.name).toBe('Cape Canaveral Launch Complex Pad 2');
    expect(synced.pads['cape-runway-1']).toBeDefined();
    expect(synced.pads['cape-runway-1']!.name).toBe('Cape Canaveral Coastal Runway 1');
  });
});

describe('2. Water Deluge Acoustics & Strongback Integration Cadence', () => {
  it('suppresses launch acoustic reflection dB with flame trench and water deluge upgrades', () => {
    const bare = evaluatePadAcoustics(10, 'concrete-slab', 'none');
    const spray = evaluatePadAcoustics(10, 'concrete-slab', 'basic-spray');
    const highFlow = evaluatePadAcoustics(10, 'refractory-trench', 'high-flow-acoustic');
    const fullGse = evaluatePadAcoustics(10, 'water-cooled-deflector', 'high-flow-acoustic');

    expect(bare.rawAcousticDb).toBe(spray.rawAcousticDb);
    expect(spray.attenuationDb).toBe(8);
    expect(spray.effectiveAcousticDb).toBeCloseTo(bare.effectiveAcousticDb - 8, 2);
    expect(highFlow.attenuationDb).toBe(19);
    expect(fullGse.attenuationDb).toBe(21);
    expect(fullGse.effectiveAcousticDb).toBeLessThan(bare.effectiveAcousticDb);
    expect(evaluatePadAcoustics(0, 'concrete-slab', 'none').effectiveAcousticDb).toBe(0);
  });

  it('cuts rollout/integration days with stronger strongbacks and avoids hard gates on overweight vehicles', () => {
    let net = createInitialPadNetworkState();
    const fixedDays = computePadIntegrationDays(net.pads['cape-pad-1']!);
    const overweightFixedDays = computePadIntegrationDays(net.pads['cape-pad-1']!, 200_000);
    expect(fixedDays).toBe(STRONGBACK_SPECS['fixed-rail'].rolloutIntegrationDays);
    expect(overweightFixedDays).toBeGreaterThan(fixedDays);

    const up1 = upgradePadGse(net, 'cape-pad-1', 'strongback', 'tilting-erector', 1_000_000);
    expect(up1.ok).toBe(true);
    expect(up1.pad!.facilityClass).toBe('heavy');
    expect(computePadIntegrationDays(up1.pad!, 200_000)).toBe(STRONGBACK_SPECS['tilting-erector'].rolloutIntegrationDays);

    const up2 = upgradePadGse(up1.state, 'cape-pad-1', 'strongback', 'retractable-umbilical-tower', 1_000_000);
    expect(up2.ok).toBe(true);
    expect(up2.pad!.facilityClass).toBe('super-heavy');
    expect(computePadIntegrationDays(up2.pad!, 4_000_000)).toBe(
      STRONGBACK_SPECS['retractable-umbilical-tower'].rolloutIntegrationDays,
    );
    expect(computePadIntegrationDays(up2.pad!)).toBeLessThan(fixedDays);
  });
});

describe('3. Physical Launch Wear, Ruling 21 Zero Fake Gates & Blast Anomaly Damage', () => {
  it('computes nominal liftoff wear and 2-14 day turnaround, dramatically faster with refractory trench + high-flow deluge', () => {
    let net = createInitialPadNetworkState();
    const bareImpact = evaluatePadLaunchImpact(net.pads['cape-pad-1']!, {
      outcome: 'nominal-liftoff',
      liftoffThrustMN: 1.8,
    });
    expect(bareImpact.overloaded).toBe(false);
    expect(bareImpact.statusAfter).toBe('refurbishing');
    expect(bareImpact.wearInflicted).toBeGreaterThan(0);
    expect(bareImpact.integrityAfter).toBeLessThan(1.0);
    expect(bareImpact.integrityAfter).toBeGreaterThan(0.9);
    expect(bareImpact.turnaroundDays).toBeGreaterThanOrEqual(2);
    expect(bareImpact.turnaroundDays).toBeLessThanOrEqual(14);
    expect(bareImpact.pad.cumulativeLaunches).toBe(1);

    const u1 = upgradePadGse(net, 'cape-pad-1', 'flameTrench', 'refractory-trench', 2_000_000);
    const u2 = upgradePadGse(u1.state, 'cape-pad-1', 'waterDeluge', 'high-flow-acoustic', u1.remainingFunds);
    net = advancePadNetworkDays(u2.state, 60);

    const upgradedImpact = evaluatePadLaunchImpact(net.pads['cape-pad-1']!, {
      outcome: 'nominal-liftoff',
      liftoffThrustMN: 1.8,
    });
    expect(upgradedImpact.wearInflicted).toBeLessThan(bareImpact.wearInflicted * 0.25);
    expect(upgradedImpact.turnaroundDays).toBeLessThan(bareImpact.turnaroundDays);
    expect(upgradedImpact.turnaroundDays).toBeGreaterThanOrEqual(2);
    expect(upgradedImpact.acoustic.effectiveAcousticDb).toBeLessThan(bareImpact.acoustic.effectiveAcousticDb);
  });

  it('allows launching a 25 MN rocket off a bare concrete slab (Ruling 21 zero fake gates) with heavy spalling damage', () => {
    const net = createInitialPadNetworkState();
    const barePad = net.pads['cape-pad-1']!;
    expect(barePad.maxRatedThrustMN).toBe(2.0);

    const overloadImpact = evaluatePadLaunchImpact(barePad, {
      outcome: 'nominal-liftoff',
      liftoffThrustMN: 25,
    });
    expect(overloadImpact.overloaded).toBe(true);
    expect(overloadImpact.thrustRatio).toBeCloseTo(12.5, 2);
    expect(overloadImpact.wearInflicted).toBeGreaterThan(0.5);
    expect(overloadImpact.integrityAfter).toBeLessThan(DAMAGED_INTEGRITY_THRESHOLD);
    expect(overloadImpact.statusAfter).toBe('damaged');
    expect(overloadImpact.repairQuote.needed).toBe(true);
    expect(overloadImpact.repairQuote.costFunds).toBeGreaterThan(0);
    expect(overloadImpact.repairQuote.steelKg).toBeGreaterThan(0);
    expect(overloadImpact.repairQuote.concreteKg).toBeGreaterThan(0);
    expect(overloadImpact.repairQuote.repairDays).toBeGreaterThanOrEqual(3);

    // Same 25 MN vehicle off a fully upgraded water-cooled deflector + high-flow acoustic pad
    let up = upgradePadGse(net, 'cape-pad-1', 'flameTrench', 'water-cooled-deflector', 5_000_000);
    up = upgradePadGse(up.state, 'cape-pad-1', 'waterDeluge', 'high-flow-acoustic', up.remainingFunds);
    const readyNet = advancePadNetworkDays(up.state, 60);
    const safeImpact = evaluatePadLaunchImpact(readyNet.pads['cape-pad-1']!, {
      outcome: 'nominal-liftoff',
      liftoffThrustMN: 25,
    });
    expect(safeImpact.overloaded).toBe(false);
    expect(safeImpact.statusAfter).toBe('refurbishing');
    expect(safeImpact.wearInflicted).toBeLessThan(0.01);
    expect(safeImpact.turnaroundDays).toBe(2);
  });

  it('rewards Pad Hold-Down Scrubs with 0-1 day valve reset and zero blast damage', () => {
    const net = createInitialPadNetworkState();
    const pad = net.pads['cape-pad-1']!;

    const preIgnitionScrub = evaluatePadLaunchImpact(pad, {
      outcome: 'hold-down-scrub',
      liftoffThrustMN: 0,
      propellantMassKg: 40_000,
    });
    expect(preIgnitionScrub.blastDamageInflicted).toBe(0);
    expect(preIgnitionScrub.blastTntEquivalentKg).toBe(0);
    expect(preIgnitionScrub.wearInflicted).toBe(0);
    expect(preIgnitionScrub.turnaroundDays).toBe(0);
    expect(preIgnitionScrub.statusAfter).toBe('ready');
    expect(preIgnitionScrub.pad.cumulativeLaunches).toBe(0);

    const hotFireScrub = evaluatePadLaunchImpact(pad, {
      outcome: 'hold-down-scrub',
      liftoffThrustMN: 1.5,
      propellantMassKg: 40_000,
    });
    expect(hotFireScrub.blastDamageInflicted).toBe(0);
    expect(hotFireScrub.blastTntEquivalentKg).toBe(0);
    expect(hotFireScrub.wearInflicted).toBeLessThanOrEqual(0.015);
    expect(hotFireScrub.turnaroundDays).toBe(1);
    expect(hotFireScrub.statusAfter).toBe('refurbishing');
    expect(hotFireScrub.pad.daysRemaining).toBe(1);
    expect(hotFireScrub.pad.cumulativeLaunches).toBe(0);
  });

  it('computes TNT-equivalent propellant blast damage for on-pad and altM < 150 explosions, and zero blast damage at altM >= 150', () => {
    const net = createInitialPadNetworkState();
    const pad = net.pads['cape-pad-1']!;

    const onPadKerolox = evaluatePadLaunchImpact(pad, {
      outcome: 'explosion',
      liftoffThrustMN: 1.8,
      propellantMassKg: 50_000,
      altM: 0,
      propellantKind: 'kerolox',
    });
    const expectedTnt = 50_000 * PROPELLANT_TNT_EQUIVALENCE.kerolox;
    expect(onPadKerolox.blastTntEquivalentKg).toBeCloseTo(expectedTnt, 2);
    expect(onPadKerolox.blastEnergyMJ).toBeCloseTo(expectedTnt * TNT_SPECIFIC_ENERGY_MJ_KG, 1);
    expect(onPadKerolox.peakOverpressureKPa).toBeGreaterThan(1000);
    expect(onPadKerolox.blastDamageInflicted).toBeGreaterThan(0.9);
    expect(onPadKerolox.statusAfter).toBe('damaged');
    expect(onPadKerolox.repairQuote.needed).toBe(true);
    expect(onPadKerolox.repairQuote.costFunds).toBeGreaterThan(100_000);
    expect(onPadKerolox.repairQuote.steelKg).toBeGreaterThan(20_000);
    expect(onPadKerolox.repairQuote.concreteKg).toBeGreaterThan(90_000);
    expect(onPadKerolox.repairQuote.repairDays).toBeGreaterThan(30);

    // Higher early-ascent altitude attenuates overpressure but still damages pad below 150 m
    const earlyAscent = evaluatePadLaunchImpact(pad, {
      outcome: 'explosion',
      liftoffThrustMN: 1.8,
      propellantMassKg: 50_000,
      altM: 90,
      propellantKind: 'kerolox',
    });
    expect(earlyAscent.blastDamageInflicted).toBeGreaterThan(0);
    expect(earlyAscent.blastDamageInflicted).toBeLessThan(onPadKerolox.blastDamageInflicted);
    expect(earlyAscent.statusAfter).toBe('damaged');

    // Hydrolox carries higher TNT equivalence than kerolox for same propellant mass
    const earlyHydrolox = evaluatePadLaunchImpact(pad, {
      outcome: 'explosion',
      liftoffThrustMN: 1.8,
      propellantMassKg: 50_000,
      altM: 90,
      propellantKind: 'hydrolox',
    });
    expect(earlyHydrolox.blastTntEquivalentKg).toBeGreaterThan(earlyAscent.blastTntEquivalentKg);
    expect(earlyHydrolox.blastDamageInflicted).toBeGreaterThan(earlyAscent.blastDamageInflicted);

    // Explosion at or above 150 m clears the pad deck: zero blast damage
    const clearedPad = evaluatePadLaunchImpact(pad, {
      outcome: 'explosion',
      liftoffThrustMN: 1.8,
      propellantMassKg: 50_000,
      altM: BLAST_PAD_ALTITUDE_LIMIT_M,
      propellantKind: 'kerolox',
    });
    expect(clearedPad.blastDamageInflicted).toBe(0);
    expect(clearedPad.peakOverpressureKPa).toBe(0);
    expect(clearedPad.statusAfter).toBe('refurbishing');
  });

  it('rejects negative or non-finite physical inputs', () => {
    const pad = createInitialPadNetworkState().pads['cape-pad-1']!;
    expect(() => evaluatePadLaunchImpact(pad, { outcome: 'nominal-liftoff', liftoffThrustMN: -1 })).toThrow(RangeError);
    expect(() => evaluatePadLaunchImpact(pad, { outcome: 'explosion', liftoffThrustMN: 1, propellantMassKg: Number.NaN })).toThrow(RangeError);
    expect(() => evaluatePadLaunchImpact(pad, { outcome: 'explosion', liftoffThrustMN: 1, altM: -5 })).toThrow(RangeError);
    expect(() => applyPadLaunchImpact(createInitialPadNetworkState(), 'missing-pad', { outcome: 'nominal-liftoff', liftoffThrustMN: 1 })).toThrow(RangeError);
  });
});

describe('4. GSE Upgrades, Repairs & Calendar Progression', () => {
  it('charges exact incremental upgrade costs and rejects downgrades, insufficient funds, and upgrades on damaged pads', () => {
    const initial = createInitialPadNetworkState();

    // Direct jump 0 -> 2 equals 0 -> 1 + 1 -> 2
    const direct = upgradePadGse(initial, 'cape-pad-1', 'flameTrench', 'water-cooled-deflector', 2_000_000);
    expect(direct.ok).toBe(true);
    expect(direct.costFunds).toBe(FLAME_TRENCH_SPECS['water-cooled-deflector'].upgradeCostFunds);

    const step1 = upgradePadGse(initial, 'cape-pad-1', 'flameTrench', 'refractory-trench', 2_000_000);
    const step2 = upgradePadGse(step1.state, 'cape-pad-1', 'flameTrench', 'water-cooled-deflector', step1.remainingFunds);
    expect(step1.ok && step2.ok).toBe(true);
    expect(step1.costFunds + step2.costFunds).toBe(direct.costFunds);
    expect(step2.pad!.maxRatedThrustMN).toBe(40.0);

    // Rejects redundant/downgrade upgrade
    const redundant = upgradePadGse(step2.state, 'cape-pad-1', 'flameTrench', 'refractory-trench', 2_000_000);
    expect(redundant.ok).toBe(false);
    expect(redundant.reason).toBeTruthy();

    // Rejects insufficient funds
    const broke = upgradePadGse(initial, 'cape-pad-1', 'waterDeluge', 'high-flow-acoustic', 10_000);
    expect(broke.ok).toBe(false);
    expect(broke.remainingFunds).toBe(10_000);

    // Rejects upgrading a damaged pad
    const { state: damagedState } = applyPadLaunchImpact(initial, 'cape-pad-1', {
      outcome: 'explosion', liftoffThrustMN: 2, propellantMassKg: 25_000, altM: 0,
    });
    const blocked = upgradePadGse(damagedState, 'cape-pad-1', 'waterDeluge', 'basic-spray', 2_000_000);
    expect(blocked.ok).toBe(false);
    expect(blocked.reason).toMatch(/repaired/i);
  });

  it('runs full blast damage -> startPadRepair -> calendar advance -> restored integrity 1.0 lifecycle', () => {
    let state = createInitialPadNetworkState();
    const blast = applyPadLaunchImpact(state, 'cape-pad-1', {
      outcome: 'explosion', liftoffThrustMN: 2.0, propellantMassKg: 35_000, altM: 0,
    });
    state = blast.state;
    const damagedPad = state.pads['cape-pad-1']!;
    expect(damagedPad.status).toBe('damaged');
    expect(damagedPad.integrity).toBeLessThan(0.2);

    const quote = computePadRepairQuote(damagedPad);
    expect(quote.needed).toBe(true);

    // Rejects insufficient funds
    const underfunded = startPadRepair(state, 'cape-pad-1', quote.costFunds - 1);
    expect(underfunded.ok).toBe(false);

    // Starts repair with sufficient funds
    const started = startPadRepair(state, 'cape-pad-1', 1_000_000);
    expect(started.ok).toBe(true);
    expect(started.costFunds).toBe(quote.costFunds);
    expect(started.remainingFunds).toBe(1_000_000 - quote.costFunds);
    expect(started.pad!.status).toBe('repairing');
    expect(started.pad!.daysRemaining).toBe(quote.repairDays);
    expect(started.steelKg).toBe(quote.steelKg);
    expect(started.concreteKg).toBe(quote.concreteKg);

    // Partial advance keeps pad in repairing state
    const mid = advancePadNetworkDays(started.state, Math.floor(quote.repairDays / 2));
    expect(mid.pads['cape-pad-1']!.status).toBe('repairing');
    expect(mid.pads['cape-pad-1']!.daysRemaining).toBe(quote.repairDays - Math.floor(quote.repairDays / 2));

    // Remaining days complete repair and restore integrity = 1.0
    const done = advancePadNetworkDays(mid, quote.repairDays);
    expect(done.pads['cape-pad-1']!.status).toBe('ready');
    expect(done.pads['cape-pad-1']!.daysRemaining).toBe(0);
    expect(done.pads['cape-pad-1']!.integrity).toBe(1.0);

    // Pristine pad rejects redundant repair
    expect(startPadRepair(done, 'cape-pad-1', 1_000_000).ok).toBe(false);
  });

  it('completes refurbishing -> ready while preserving worn integrity, and obeys calendar additivity', () => {
    const initial = createInitialPadNetworkState();
    const { state: afterLaunch, impact } = applyPadLaunchImpact(initial, 'cape-pad-1', {
      outcome: 'nominal-liftoff', liftoffThrustMN: 1.5,
    });
    expect(afterLaunch.pads['cape-pad-1']!.status).toBe('refurbishing');

    const stepWise = advancePadNetworkDays(advancePadNetworkDays(afterLaunch, 3), impact.turnaroundDays);
    const singleJump = advancePadNetworkDays(afterLaunch, 3 + impact.turnaroundDays);
    expect(stepWise).toEqual(singleJump);
    expect(singleJump.pads['cape-pad-1']!.status).toBe('ready');
    expect(singleJump.pads['cape-pad-1']!.daysRemaining).toBe(0);
    expect(singleJump.pads['cape-pad-1']!.integrity).toBe(impact.integrityAfter);
    expect(singleJump.pads['cape-pad-1']!.integrity).toBeLessThan(1.0);

    expect(() => advancePadNetworkDays(initial, -1)).toThrow(RangeError);
    expect(() => advancePadNetworkDays(initial, Number.NaN)).toThrow(RangeError);
  });

  it('composes pad work orders monotonically across startPadRepair, nominal launches, fresh blasts, and fractional ticks (B1/N3)', () => {
    // 1. startPadRepair preserves a longer active upgrade's daysRemaining via Math.max
    let state = createInitialPadNetworkState();
    state = applyPadLaunchImpact(state, 'cape-pad-1', { outcome: 'nominal-liftoff', liftoffThrustMN: 1.0 }).state;
    const upgraded = upgradePadGse(state, 'cape-pad-1', 'flameTrench', 'water-cooled-deflector', 2_000_000);
    expect(upgraded.ok).toBe(true);
    expect(upgraded.pad!.daysRemaining).toBe(FLAME_TRENCH_SPECS['water-cooled-deflector'].upgradeDays);
    const wornQuote = computePadRepairQuote(upgraded.pad!);
    expect(wornQuote.needed).toBe(true);
    expect(wornQuote.repairDays).toBeLessThan(upgraded.pad!.daysRemaining);

    const repairOverUpgrade = startPadRepair(upgraded.state, 'cape-pad-1', 2_000_000);
    expect(repairOverUpgrade.ok).toBe(true);
    expect(repairOverUpgrade.pad!.status).toBe('repairing');
    expect(repairOverUpgrade.pad!.daysRemaining).toBe(upgraded.pad!.daysRemaining);

    // 2. Nominal liftoff while repairing (even at low integrity < 0.5) preserves 'repairing' & monotonic daysRemaining
    const blasted = applyPadLaunchImpact(createInitialPadNetworkState(), 'cape-pad-1', {
      outcome: 'explosion', liftoffThrustMN: 2.0, propellantMassKg: 40_000, altM: 0,
    });
    const startedRepair = startPadRepair(blasted.state, 'cape-pad-1', 2_000_000);
    expect(startedRepair.ok).toBe(true);
    const repairPad = startedRepair.pad!;
    expect(repairPad.integrity).toBeLessThan(DAMAGED_INTEGRITY_THRESHOLD);

    const nominalDuringRepair = evaluatePadLaunchImpact(repairPad, {
      outcome: 'nominal-liftoff', liftoffThrustMN: 1.2,
    });
    expect(nominalDuringRepair.blastDamageInflicted).toBe(0);
    expect(nominalDuringRepair.statusAfter).toBe('repairing');
    expect(nominalDuringRepair.pad.daysRemaining).toBe(Math.max(repairPad.daysRemaining, nominalDuringRepair.turnaroundDays));

    // When turnaround exceeds remaining repair days, daysRemaining grows monotonically
    const almostDoneRepair = advancePadNetworkDays(startedRepair.state, repairPad.daysRemaining - 1).pads['cape-pad-1']!;
    expect(almostDoneRepair.daysRemaining).toBe(1);
    const nominalNearEnd = evaluatePadLaunchImpact(almostDoneRepair, {
      outcome: 'nominal-liftoff', liftoffThrustMN: 1.8,
    });
    expect(nominalNearEnd.statusAfter).toBe('repairing');
    expect(nominalNearEnd.pad.daysRemaining).toBe(nominalNearEnd.turnaroundDays);
    expect(nominalNearEnd.pad.daysRemaining).toBeGreaterThan(1);

    // 3. Fresh blast while repairing destroys ongoing repair work -> 'damaged' with daysRemaining = 0
    const blastDuringRepair = evaluatePadLaunchImpact(repairPad, {
      outcome: 'explosion', liftoffThrustMN: 1.8, propellantMassKg: 20_000, altM: 10,
    });
    expect(blastDuringRepair.blastDamageInflicted).toBeGreaterThan(0);
    expect(blastDuringRepair.statusAfter).toBe('damaged');
    expect(blastDuringRepair.pad.daysRemaining).toBe(0);

    // 4. Fractional day advances never leave 1e-16 floating-point residuals (STEP_EPS)
    let fracState = applyPadLaunchImpact(createInitialPadNetworkState(), 'cape-pad-1', {
      outcome: 'hold-down-scrub', liftoffThrustMN: 1.2,
    }).state;
    expect(fracState.pads['cape-pad-1']!.daysRemaining).toBe(1);
    for (let i = 0; i < 10; i += 1) fracState = advancePadNetworkDays(fracState, 0.1);
    expect(fracState.pads['cape-pad-1']!.status).toBe('ready');
    expect(fracState.pads['cape-pad-1']!.daysRemaining).toBe(0);
  });
});

describe('5. Backward-Compatible JSON Persistence & Migration', () => {
  it('round-trips upgraded, worn, repairing, and custom pads cleanly through JSON serialization', () => {
    let state = createInitialPadNetworkState();
    state = upgradePadGse(state, 'cape-pad-1', 'flameTrench', 'refractory-trench', 5_000_000).state;
    state = upgradePadGse(state, 'cape-pad-1', 'waterDeluge', 'high-flow-acoustic', 5_000_000).state;
    state = advancePadNetworkDays(state, 40);
    state = applyPadLaunchImpact(state, 'cape-pad-1', { outcome: 'nominal-liftoff', liftoffThrustMN: 12 }).state;
    state = applyPadLaunchImpact(state, 'desert-runway-1', {
      outcome: 'explosion', liftoffThrustMN: 1.5, propellantMassKg: 15_000, altM: 0,
    }).state;
    state = startPadRepair(state, 'desert-runway-1', 5_000_000).state;

    const json = serializePadNetworkState(state);
    const restored = deserializePadNetworkState(json);
    expect(restored).toEqual(state);
  });

  it('migrates null, legacy, and partially corrupt saves while recomputing maxRatedThrustMN and preserving starters', () => {
    expect(migratePadNetworkState(null)).toEqual(createInitialPadNetworkState());
    expect(deserializePadNetworkState('{not-valid-json')).toEqual(createInitialPadNetworkState());

    const migrated = migratePadNetworkState({
      day: 42,
      pads: {
        'cape-pad-1': {
          padId: 'cape-pad-1',
          flameTrench: 'water-cooled-deflector',
          waterDeluge: 'high-flow-acoustic',
          strongback: 'bogus-tier',
          maxRatedThrustMN: 999_999, // stale value must be recomputed
          integrity: 1.75, // out-of-range must be clamped to 1
          status: 'refurbishing',
          daysRemaining: 0, // 0 days remaining -> normalized to ready
          cumulativeLaunches: 7.9,
        },
        'lunar-pad-1': {
          padId: 'lunar-pad-1',
          siteId: 'lunar-south-pole',
          surfaceType: 'launch-pad',
          integrity: 0.2,
          status: 'ready', // integrity < 0.5 -> normalized to damaged
          daysRemaining: 5,
        },
      },
    });

    expect(migrated.day).toBe(42);
    expect(migrated.pads['desert-runway-1']).toBeDefined();
    const cape = migrated.pads['cape-pad-1']!;
    expect(cape.maxRatedThrustMN).toBe(80);
    expect(cape.strongback).toBe('fixed-rail');
    expect(cape.integrity).toBe(1);
    expect(cape.status).toBe('ready');
    expect(cape.daysRemaining).toBe(0);
    expect(cape.cumulativeLaunches).toBe(7);

    const lunar = migrated.pads['lunar-pad-1']!;
    expect(lunar.status).toBe('damaged');
    expect(lunar.daysRemaining).toBe(0);
    expect(lunar.integrity).toBe(0.2);
  });
});
