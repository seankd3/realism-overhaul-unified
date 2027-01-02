import { describe, expect, it } from 'vitest';
import {
  FLEET_CONTINUITY_SCHEMA_VERSION,
  advanceFleetDays,
  beginVehicleRollout,
  computeRefurbishmentDays,
  createInitialFleetState,
  deserializeFleetState,
  dispatchVehicleRetrieval,
  getFleetVehicle,
  getVehiclesAtLocation,
  getVehiclesByStatus,
  isRetrievalAutomationUnlocked,
  markVehicleLaunched,
  migrateFleetState,
  recordVehicleTouchdown,
  registerManufacturedVehicle,
  retireVehicleToHeritage,
  serializeFleetState,
} from '../../src/program/fleetContinuity.ts';

describe('Wave 11-1 Physical Continuity & Serial-Numbered Fleet Lifecycle Engine', () => {
  it('seeds starter fleet airframes with unique serial numbers and zero proven retrievals', () => {
    const state = createInitialFleetState();
    expect(state.schemaVersion).toBe(FLEET_CONTINUITY_SCHEMA_VERSION);
    expect(state.vehicles.map(v => v.serialId)).toEqual(['X-001', 'SR-001', 'B-101']);

    const x1 = getFleetVehicle(state, 'X-001')!;
    expect(x1.vehicleClass).toBe('aircraft');
    expect(x1.locationId).toBe('mojave-hangar');
    expect(x1.status).toBe('hangar-ready');
    expect(x1.flightCount).toBe(0);
    expect(x1.cumulativeWear).toBe(0);
    expect(x1.scorchLevel).toBe(0);
    expect(x1.flightLog).toEqual([]);

    const sr1 = getFleetVehicle(state, 'SR-001')!;
    expect(sr1.vehicleClass).toBe('sounding');
    expect(sr1.locationId).toBe('cape-hangar');

    const b101 = getFleetVehicle(state, 'B-101')!;
    expect(b101.vehicleClass).toBe('booster');
    expect(b101.locationId).toBe('cape-hangar');

    expect(state.provenRetrievalModes).toEqual({
      'recovery-ship': 0,
      'crane-rig': 0,
      'carrier-aircraft': 0,
    });
    expect(getVehiclesAtLocation(state, 'cape-hangar').map(v => v.serialId)).toEqual(['SR-001', 'B-101']);
    expect(getVehiclesByStatus(state, 'hangar-ready')).toHaveLength(3);
  });

  it('mints sequential unique serial numbers from Factory/VAB production and rejects duplicates', () => {
    let state = createInitialFleetState();

    const r1 = registerManufacturedVehicle(state, { vehicleClass: 'booster', blueprintId: 'orbital-booster-1' });
    state = r1.state;
    expect(r1.vehicle.serialId).toBe('B-102');
    expect(r1.vehicle.locationId).toBe('cape-hangar');

    const r2 = registerManufacturedVehicle(state, { vehicleClass: 'orbiter', blueprintId: 'shuttle-ov' });
    state = r2.state;
    expect(r2.vehicle.serialId).toBe('OV-101');

    const r3 = registerManufacturedVehicle(state, { vehicleClass: 'capsule', blueprintId: 'mk1-pod' });
    state = r3.state;
    expect(r3.vehicle.serialId).toBe('C-001');

    const r4 = registerManufacturedVehicle(state, { vehicleClass: 'aircraft', blueprintId: 'xplane-1' });
    state = r4.state;
    expect(r4.vehicle.serialId).toBe('X-002');
    expect(r4.vehicle.locationId).toBe('mojave-hangar');

    const r5 = registerManufacturedVehicle(state, { vehicleClass: 'lander', blueprintId: 'cinder-lander', serialId: 'L-001' });
    state = r5.state;
    expect(r5.vehicle.serialId).toBe('L-001');

    const r6 = registerManufacturedVehicle(state, { vehicleClass: 'lander', blueprintId: 'cinder-lander' });
    expect(r6.vehicle.serialId).toBe('L-002');

    expect(() => registerManufacturedVehicle(state, { vehicleClass: 'booster', blueprintId: 'orbital-booster-1', serialId: 'B-101' }))
      .toThrow(/Duplicate vehicle serial/i);
    expect(() => registerManufacturedVehicle(state, { vehicleClass: 'capsule', blueprintId: '   ' }))
      .toThrow(/Blueprint ID/i);
  });

  it('runs home-runway flight, direct refurbishment, and wear reduction while preserving scorch & flight patina', () => {
    let state = createInitialFleetState();

    state = beginVehicleRollout(state, 'X-001', 'mojave-runway-1', 0.5);
    expect(getFleetVehicle(state, 'X-001')!.status).toBe('rolling-out');
    expect(getFleetVehicle(state, 'X-001')!.daysRemainingInStep).toBe(0.5);

    state = advanceFleetDays(state, 0.25);
    expect(getFleetVehicle(state, 'X-001')!.status).toBe('rolling-out');
    expect(getFleetVehicle(state, 'X-001')!.daysRemainingInStep).toBe(0.25);

    state = advanceFleetDays(state, 0.25);
    expect(getFleetVehicle(state, 'X-001')!.status).toBe('on-pad');
    expect(getFleetVehicle(state, 'X-001')!.locationId).toBe('mojave-runway-1');

    state = markVehicleLaunched(state, 'X-001', 1000, 'Mach 1.4 Lakebed Hop');
    expect(getFleetVehicle(state, 'X-001')!.status).toBe('in-flight');
    expect(getFleetVehicle(state, 'X-001')!.flightCount).toBe(1);

    state = recordVehicleTouchdown(state, 'X-001', {
      locationId: 'mojave-hangar',
      outcome: 'nominal',
      wearDelta: 0.3,
      scorchDelta: 0.14,
      epochSec: 2200,
      missionLabel: 'Mach 1.4 Lakebed Hop',
    });

    const refurbishing = getFleetVehicle(state, 'X-001')!;
    expect(refurbishing.status).toBe('refurbishing');
    expect(refurbishing.locationId).toBe('mojave-hangar');
    expect(refurbishing.cumulativeWear).toBeCloseTo(0.3, 4);
    expect(refurbishing.scorchLevel).toBeCloseTo(0.14, 4);
    expect(refurbishing.daysRemainingInStep).toBe(computeRefurbishmentDays('aircraft', 0.3, 'nominal'));
    expect(refurbishing.flightLog[0]).toMatchObject({
      flightNumber: 1,
      launchSiteId: 'mojave-runway-1',
      touchdownLocationId: 'mojave-hangar',
      outcome: 'nominal',
      wearDelta: 0.3,
      scorchDelta: 0.14,
    });

    state = advanceFleetDays(state, refurbishing.daysRemainingInStep);
    const ready = getFleetVehicle(state, 'X-001')!;
    expect(ready.status).toBe('hangar-ready');
    expect(ready.daysRemainingInStep).toBe(0);
    expect(ready.cumulativeWear).toBeLessThan(0.3);
    expect(ready.cumulativeWear).toBeGreaterThan(0);
    expect(ready.scorchLevel).toBeCloseTo(0.14, 4);
    expect(ready.flightCount).toBe(1);
  });

  it('enforces downrange physical retrieval and Ruling 12 hands-on-first automation gate', () => {
    let state = createInitialFleetState();
    state = registerManufacturedVehicle(state, { vehicleClass: 'booster', blueprintId: 'orbital-booster-1' }).state; // B-102

    // Roll out & launch B-101 to ocean barge
    state = beginVehicleRollout(state, 'B-101', 'cape-pad-1', 2);
    state = advanceFleetDays(state, 2);
    state = markVehicleLaunched(state, 'B-101', 10_000, 'Orbital Booster RTLS-Barge 1');
    state = recordVehicleTouchdown(state, 'B-101', {
      locationId: 'ocean-barge',
      outcome: 'nominal',
      wearDelta: 0.35,
      scorchDelta: 0.28,
      epochSec: 10_600,
      missionLabel: 'Orbital Booster RTLS-Barge 1',
    });

    expect(getFleetVehicle(state, 'B-101')!.status).toBe('awaiting-retrieval');
    expect(getFleetVehicle(state, 'B-101')!.locationId).toBe('ocean-barge');
    expect(isRetrievalAutomationUnlocked(state, 'recovery-ship')).toBe(false);

    // Ruling 12: Automated retrieval MUST be blocked before hands-on proof completes
    expect(() => dispatchVehicleRetrieval(state, 'B-101', {
      assetKind: 'recovery-ship',
      transitDays: 4,
      costFunds: 45_000,
      automated: true,
    })).toThrow(/proven hands-on retrieval/i);

    // Hands-on retrieval succeeds and begins transit
    state = dispatchVehicleRetrieval(state, 'B-101', {
      assetKind: 'recovery-ship',
      transitDays: 4,
      costFunds: 45_000,
      automated: false,
    });
    expect(getFleetVehicle(state, 'B-101')!.status).toBe('in-transit');
    expect(getFleetVehicle(state, 'B-101')!.daysRemainingInStep).toBe(4);
    expect(state.totalRetrievalCostFunds).toBe(45_000);

    // Launch B-102 while B-101's first recovery ship is still in-transit -> automation STILL locked!
    state = beginVehicleRollout(state, 'B-102', 'cape-pad-1', 0);
    state = markVehicleLaunched(state, 'B-102', 20_000, 'Orbital Booster Barge 2');
    state = recordVehicleTouchdown(state, 'B-102', {
      locationId: 'ocean-barge',
      outcome: 'nominal',
      wearDelta: 0.2,
      scorchDelta: 0.2,
      epochSec: 20_600,
      missionLabel: 'Orbital Booster Barge 2',
    });
    expect(() => dispatchVehicleRetrieval(state, 'B-102', {
      assetKind: 'recovery-ship',
      transitDays: 4,
      costFunds: 45_000,
      automated: true,
    })).toThrow(/proven hands-on retrieval/i);

    // Advance 4 days: B-101 arrives at cape-hangar, enters refurbishing, and unlocks recovery-ship automation
    state = advanceFleetDays(state, 4);
    const b101Refurb = getFleetVehicle(state, 'B-101')!;
    expect(b101Refurb.status).toBe('refurbishing');
    expect(b101Refurb.locationId).toBe('cape-hangar');
    expect(state.provenRetrievalModes['recovery-ship']).toBe(1);
    expect(isRetrievalAutomationUnlocked(state, 'recovery-ship')).toBe(true);
    expect(isRetrievalAutomationUnlocked(state, 'carrier-aircraft')).toBe(false);

    // Now B-102 CAN dispatch automated recovery-ship, while unproven carrier-aircraft remains locked
    expect(() => dispatchVehicleRetrieval(state, 'B-102', {
      assetKind: 'carrier-aircraft',
      transitDays: 2,
      costFunds: 60_000,
      automated: true,
    })).toThrow(/proven hands-on retrieval/i);

    state = dispatchVehicleRetrieval(state, 'B-102', {
      assetKind: 'recovery-ship',
      transitDays: 3,
      costFunds: 40_000,
      automated: true,
    });
    expect(getFleetVehicle(state, 'B-102')!.status).toBe('in-transit');
    expect(getFleetVehicle(state, 'B-102')!.activeRetrieval?.automated).toBe(true);
    expect(getFleetVehicle(state, 'B-102')!.flightLog[0]?.retrievalAsset).toBe('recovery-ship');
    expect(state.totalRetrievalCostFunds).toBe(85_000);

    // Time-step invariance: advancing 20 days at once finishes both transit and refurbishment
    const steppedOnce = advanceFleetDays(state, 20);
    const steppedTwice = advanceFleetDays(advanceFleetDays(state, 3), 17);
    expect(steppedOnce).toEqual(steppedTwice);

    const b101Ready = getFleetVehicle(steppedOnce, 'B-101')!;
    const b102Ready = getFleetVehicle(steppedOnce, 'B-102')!;
    expect(b101Ready.status).toBe('hangar-ready');
    expect(b101Ready.scorchLevel).toBeCloseTo(0.28, 4);
    expect(b102Ready.status).toBe('hangar-ready');
    expect(b102Ready.locationId).toBe('cape-hangar');
    expect(steppedOnce.provenRetrievalModes['recovery-ship']).toBe(2);
  });

  it('prevents magic teleports, pad double-booking, and resurrection of lost or retired craft', () => {
    let state = createInitialFleetState();

    // Cannot launch directly from hangar
    expect(() => markVehicleLaunched(state, 'B-101', 100, 'Illegal Launch')).toThrow(/must be 'on-pad'/i);

    // Rollout occupies pad; second vehicle cannot share the same pad
    state = beginVehicleRollout(state, 'B-101', 'cape-pad-1', 2);
    expect(() => beginVehicleRollout(state, 'SR-001', 'cape-pad-1', 1)).toThrow(/already occupied/i);

    // Cannot launch while still rolling out
    expect(() => markVehicleLaunched(state, 'B-101', 100, 'Premature Launch')).toThrow(/must be 'on-pad'/i);

    state = advanceFleetDays(state, 2);
    expect(() => beginVehicleRollout(state, 'SR-001', 'cape-pad-1', 1)).toThrow(/already occupied/i);

    // Launch B-101 frees cape-pad-1 for SR-001
    state = markVehicleLaunched(state, 'B-101', 500, 'Ascent Anomaly Test');
    state = beginVehicleRollout(state, 'SR-001', 'cape-pad-1', 1);
    expect(getFleetVehicle(state, 'SR-001')!.status).toBe('rolling-out');

    // Touchdown epoch cannot precede launch epoch
    expect(() => recordVehicleTouchdown(state, 'B-101', {
      locationId: 'ocean-splashdown',
      outcome: 'nominal',
      wearDelta: 0.1,
      scorchDelta: 0.1,
      epochSec: 400,
    })).toThrow(/precede launch epoch/i);

    // Destroyed vehicle becomes permanently 'lost', preserved in history, never respawnable
    state = recordVehicleTouchdown(state, 'B-101', {
      locationId: 'ocean-splashdown',
      outcome: 'destroyed',
      wearDelta: 1,
      scorchDelta: 0.9,
      epochSec: 720,
      missionLabel: 'Ascent Anomaly Loss',
    });
    const lost = getFleetVehicle(state, 'B-101')!;
    expect(lost.status).toBe('lost');
    expect(lost.flightCount).toBe(1);
    expect(lost.flightLog[0]?.outcome).toBe('destroyed');

    expect(() => beginVehicleRollout(state, 'B-101', 'cape-pad-1', 1)).toThrow(/cannot roll out/i);
    expect(() => dispatchVehicleRetrieval(state, 'B-101', {
      assetKind: 'recovery-ship', transitDays: 2, costFunds: 10_000, automated: false,
    })).toThrow(/not awaiting retrieval/i);
    expect(() => retireVehicleToHeritage(state, 'B-101')).toThrow(/must be 'hangar-ready'/i);

    // Zero-day retrieval transit rejected (zero magic teleport)
    state = advanceFleetDays(state, 1);
    state = markVehicleLaunched(state, 'SR-001', 1000, 'Downrange Sounding');
    state = recordVehicleTouchdown(state, 'SR-001', {
      locationId: 'mojave-divert', outcome: 'damaged', wearDelta: 0.4, scorchDelta: 0.2, epochSec: 1600,
    });
    expect(() => dispatchVehicleRetrieval(state, 'SR-001', {
      assetKind: 'crane-rig', transitDays: 0, costFunds: 5_000, automated: false,
    })).toThrow(/must be positive/i);
  });

  it('retires hangar-ready hero craft to Spaceport Heritage Hall with intact scorch and flight log', () => {
    let state = createInitialFleetState();
    state = beginVehicleRollout(state, 'X-001', 'mojave-runway-1', 0);
    state = markVehicleLaunched(state, 'X-001', 100, 'Flight 1');
    state = recordVehicleTouchdown(state, 'X-001', {
      locationId: 'mojave-hangar', outcome: 'nominal', wearDelta: 0.25, scorchDelta: 0.35, epochSec: 900,
    });
    expect(() => retireVehicleToHeritage(state, 'X-001')).toThrow(/must be 'hangar-ready'/i);

    state = advanceFleetDays(state, 10);
    state = retireVehicleToHeritage(state, 'X-001');

    const retired = getFleetVehicle(state, 'X-001')!;
    expect(retired.status).toBe('retired');
    expect(retired.locationId).toBe('heritage-hall');
    expect(retired.flightCount).toBe(1);
    expect(retired.scorchLevel).toBeCloseTo(0.35, 4);
    expect(retired.flightLog).toHaveLength(1);
    expect(() => beginVehicleRollout(state, 'X-001', 'mojave-runway-1', 0)).toThrow(/cannot roll out/i);
  });

  it('round-trips JSON serialization and safely migrates legacy or malformed fleet state', () => {
    let state = createInitialFleetState();
    state = registerManufacturedVehicle(state, { vehicleClass: 'orbiter', blueprintId: 'shuttle-ov', name: 'Discovery' }).state;
    state = beginVehicleRollout(state, 'OV-101', 'cape-pad-1', 1.5);
    state = advanceFleetDays(state, 1.5);
    state = markVehicleLaunched(state, 'OV-101', 5000, 'Orbital Maiden Flight');
    state = recordVehicleTouchdown(state, 'OV-101', {
      locationId: 'mojave-divert', outcome: 'damaged', wearDelta: 0.5, scorchDelta: 0.42, epochSec: 95_000,
    });
    state = dispatchVehicleRetrieval(state, 'OV-101', {
      assetKind: 'carrier-aircraft', transitDays: 2, costFunds: 120_000, automated: false,
    });

    const roundTripped = deserializeFleetState(serializeFleetState(state));
    expect(roundTripped).toEqual(state);

    // Malformed JSON and null fallback cleanly to initial fleet
    expect(deserializeFleetState('{bad-json')).toEqual(createInitialFleetState());
    expect(migrateFleetState(null)).toEqual(createInitialFleetState());

    // Partial legacy payload clamps bounds, deduplicates serials, and bumps serial counters past existing IDs
    const migrated = migrateFleetState({
      vehicles: [
        {
          serialId: 'B-109',
          vehicleClass: 'booster',
          blueprintId: 'heavy-core',
          cumulativeWear: 2.5,
          scorchLevel: -0.4,
          status: 'hangar-ready',
          flightCount: 4,
        },
        {
          serialId: 'B-109', // duplicate ignored
          vehicleClass: 'booster',
          blueprintId: 'heavy-core',
        },
      ],
      provenRetrievalModes: { 'recovery-ship': 3, 'crane-rig': -2 },
    });
    expect(migrated.vehicles).toHaveLength(1);
    expect(migrated.vehicles[0]!.cumulativeWear).toBe(1);
    expect(migrated.vehicles[0]!.scorchLevel).toBe(0);
    expect(migrated.provenRetrievalModes).toEqual({ 'recovery-ship': 3, 'crane-rig': 0, 'carrier-aircraft': 0 });
    const nextBooster = registerManufacturedVehicle(migrated, { vehicleClass: 'booster', blueprintId: 'heavy-core' });
    expect(nextBooster.vehicle.serialId).toBe('B-110');
  });
});
