import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { partStage, stageCount, type VesselBlueprint } from '../../src/contracts/hardware.ts';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import { pilotCommand } from '../../src/contracts/pilot.ts';
import { initialCommand } from '../../src/contracts/sim.ts';
import { CRAFT_BLUEPRINTS, ORBITER_1, SOUNDING_0 } from '../../src/data/craft.ts';
import { renderDebriefCardHtml } from '../../src/experience/debrief.ts';
import { FlightInputController } from '../../src/experience/input.ts';
import { ContractsPreviewScene } from '../../src/facilities/contracts/contractsPreview.ts';
import { resolveOrbitalPadRoute, resolveSlice2Route } from '../../src/facilities/spacecenter/catalog.ts';
import { buildVesselMesh, getMaterial } from '../../src/hardware/index.ts';
import {
  CUSTOMER_PAYLOAD_CONTRACTS, getPayloadContract, withActivePayload,
} from '../../src/program/payloads.ts';
import { GameSession } from '../../src/program/session.ts';
import { FlightSession, SimWorld } from '../../src/sim/index.ts';
import { createWorldScene } from '../../src/world/index.ts';

describe('Wave 5 Orbital Playable Experience', () => {
  it('parses and formats contracts and orbiter-1 routes while keeping Slice 0-2 compatibility', () => {
    expect(CRAFT_BLUEPRINTS['orbiter-1']).toBe(ORBITER_1);
    const orbiter = parseSceneRoute('?scene=flight&craft=orbiter-1&autostart=1');
    expect(orbiter).toEqual({
      scene: 'flight',
      site: 'cape',
      craft: 'orbiter-1',
      time: 'day',
      autostart: true,
    });
    expect(formatSceneRoute(orbiter)).toBe('?scene=flight&site=cape&craft=orbiter-1&time=day&autostart=1');

    const contracts = parseSceneRoute('?scene=contracts&fresh=1');
    expect(contracts.scene).toBe('contracts');
    expect(contracts.fresh).toBe(true);

    expect(formatSceneRoute(resolveOrbitalPadRoute('day'))).toBe('?scene=flight&site=cape&craft=orbiter-1&time=day');
    expect(formatSceneRoute(resolveSlice2Route('contracts', 'twilight'))).toBe('?scene=contracts&time=twilight');
  });

  it('engages orbital-pvg autostart on orbiter-1 from Cape pad with avionicsTier 3', () => {
    const session = new FlightSession({ site: 'cape', craft: 'orbiter-1', avionicsTier: 3 });
    expect(session.snapshot.currentStage).toBe(1);
    expect(session.snapshot.totalStages).toBe(2);

    const liftoff = session.advance(6);
    expect(liftoff.clampsAttached).toBe(false);
    expect(liftoff.guidanceMode).toBe('orbital-pvg');
    expect(liftoff.currentStage).toBe(1);
    expect(liftoff.totalStages).toBe(2);
    expect(liftoff.altitudeM).toBeGreaterThan(20);
    expect(liftoff.thrustN).toBeGreaterThan(700_000);

    // Lower avionics tier refuses orbital-pvg
    const tier1 = new FlightSession({ site: 'cape', craft: 'orbiter-1', avionicsTier: 1 });
    const snapT1 = tier1.advance(1);
    expect(snapT1.guidanceMode).toBe('manual');
  });

  it('tags stage meshes, hides shed lower stages, moves plumeAnchor, and mounts payload meshes', () => {
    const vessel = buildVesselMesh(ORBITER_1, {
      activePayloadArchetype: 'comms-sat',
      payloadDiameterM: 1.45,
      payloadLengthM: 2.35,
    });
    expect(vessel.payloadNode).toBeDefined();

    const s1Engine = ORBITER_1.parts.find(p => p.id === 'o1-s1-engine')!;
    const s2Engine = ORBITER_1.parts.find(p => p.id === 'o1-s2-engine')!;
    const s1Tank = vessel.getObjectByName('o1-s1-tank')!;
    const s2Tank = vessel.getObjectByName('o1-s2-tank')!;

    expect(s1Tank.userData.stage).toBe(1);
    expect(s2Tank.userData.stage).toBe(2);
    expect(s1Tank.visible).toBe(true);
    expect(s2Tank.visible).toBe(true);
    expect(vessel.plumeAnchor.position.z).toBeCloseTo(s1Engine.offsetBodyM[2] - s1Engine.lengthM / 2, 5);

    vessel.setActiveStage(2);
    expect(s1Tank.visible).toBe(false);
    expect(vessel.getObjectByName('o1-interstage')!.visible).toBe(false);
    expect(vessel.getObjectByName('o1-s1-engine')!.visible).toBe(false);
    expect(s2Tank.visible).toBe(true);
    expect(vessel.getObjectByName('o1-s2-engine')!.visible).toBe(true);
    expect(vessel.payloadNode!.visible).toBe(true);
    expect(vessel.plumeAnchor.position.z).toBeCloseTo(s2Engine.offsetBodyM[2] - s2Engine.lengthM / 2, 5);

    vessel.setActiveStage(1);
    expect(s1Tank.visible).toBe(true);
    expect(vessel.plumeAnchor.position.z).toBeCloseTo(s1Engine.offsetBodyM[2] - s1Engine.lengthM / 2, 5);

    // Single-stage craft with unset stage resolves consistently to stage 1 via partStage (B4).
    const single = buildVesselMesh(SOUNDING_0);
    single.setActiveStage(1);
    expect(single.getObjectByName('sr-tank')!.userData.stage).toBe(1);
    expect(single.getObjectByName('sr-tank')!.visible).toBe(true);

    // 2-stage blueprint with unset upper-stage part.stage keeps stageCount === 2 and mounts Stage 1 plume on liftoff (B4).
    const unsetUpperBlueprint: VesselBlueprint = {
      ...ORBITER_1,
      parts: ORBITER_1.parts.map(part => {
        if (part.stage !== 2) return part;
        const { stage: _omitted, ...rest } = part;
        return rest;
      }),
    };
    expect(stageCount(unsetUpperBlueprint)).toBe(2);
    expect(partStage(unsetUpperBlueprint.parts[0]!, stageCount(unsetUpperBlueprint))).toBe(2);
    const mixedVessel = buildVesselMesh(unsetUpperBlueprint);
    expect(mixedVessel.getObjectByName('o1-fairing')!.userData.stage).toBe(2);
    expect(mixedVessel.getObjectByName('o1-s1-tank')!.userData.stage).toBe(1);
    expect(mixedVessel.plumeAnchor.position.z).toBeCloseTo(s1Engine.offsetBodyM[2] - s1Engine.lengthM / 2, 5);
    mixedVessel.setActiveStage(2);
    expect(mixedVessel.getObjectByName('o1-s1-tank')!.visible).toBe(false);
    expect(mixedVessel.getObjectByName('o1-fairing')!.visible).toBe(true);
    expect(mixedVessel.plumeAnchor.position.z).toBeCloseTo(s2Engine.offsetBodyM[2] - s2Engine.lengthM / 2, 5);

    const world = createWorldScene(new THREE.Scene(), resolveOrbitalPadRoute('day'), unsetUpperBlueprint);
    expect(world.plume).toBeDefined();
    expect(world.plume!.position.z).toBeCloseTo(s1Engine.offsetBodyM[2] - s1Engine.lengthM / 2, 5);
    world.dispose();
  });

  it('enforces contract unlock gating, real payload mass in SimWorld, crash penalties, and debrief rendering (B1)', () => {
    const session = new GameSession();
    expect(session.getActiveContractId()).toBeNull();
    expect(session.getCompletedContractIds()).toEqual([]);

    // Reject unknown and locked contracts (cryo-depot & helios-1 locked at prestige 0 / no tech)
    expect(session.acceptContract('nonexistent')).toBe(false);
    expect(session.acceptContract('cryo-depot')).toBe(false);
    expect(session.acceptContract('helios-1')).toBe(false);
    expect(session.getActiveContractId()).toBeNull();

    // Accept Day-1 unlocked sounding contract and verify persistence + legacy migration
    expect(session.acceptContract('ozone-sonde')).toBe(true);
    expect(session.getActiveContractId()).toBe('ozone-sonde');

    const restored = GameSession.fromJSON(session.toJSON());
    expect(restored.getActiveContractId()).toBe('ozone-sonde');
    expect(restored.getSnapshot().activeContractId).toBe('ozone-sonde');

    const legacy = JSON.parse(session.toJSON()) as Record<string, unknown>;
    delete legacy.activeContractId;
    delete legacy.completedContractIds;
    const migrated = GameSession.fromJSON(JSON.stringify(legacy));
    expect(migrated.getActiveContractId()).toBeNull();
    expect(migrated.getCompletedContractIds()).toEqual([]);

    // Active payload adds genuine physical mass onto top stage in 64-bit SimWorld and rides with Stage 2 after sep
    const helios = getPayloadContract('helios-1')!;
    const baseSim = new SimWorld({ craftId: 'orbiter-1', blueprint: ORBITER_1, siteId: 'cape' });
    const loadedBlueprint = withActivePayload(ORBITER_1, helios);
    const payloadSim = new SimWorld({ craftId: 'orbiter-1', blueprint: loadedBlueprint, siteId: 'cape' });
    expect(payloadSim.getSnapshot().dryMassKg - baseSim.getSnapshot().dryMassKg).toBeCloseTo(helios.massKg, 6);
    expect(payloadSim.getSnapshot().massKg - baseSim.getSnapshot().massKg).toBeCloseTo(helios.massKg, 6);
    baseSim.applyCommand({ stage: true });
    payloadSim.applyCommand({ stage: true });
    baseSim.step(1.5);
    payloadSim.step(1.5);
    baseSim.applyCommand({ stage: true });
    payloadSim.applyCommand({ stage: true });
    expect(payloadSim.getSnapshot().currentStage).toBe(2);
    expect(payloadSim.getSnapshot().dryMassKg - baseSim.getSnapshot().dryMassKg).toBeCloseTo(helios.massKg, 6);

    // Recovering while still clamped on the pad (launched: false, pad elevation > 0) does NOT fail the contract (N1)
    const sonde = getPayloadContract('ozone-sonde')!;
    const fundsBeforePadRecover = restored.getSnapshot().funds;
    const padRecover = restored.recordFlightDebrief({
      craftName: ORBITER_1.name,
      siteId: 'cape',
      durationSec: 0,
      peakAltitudeM: 12,
      peakMach: 0,
      peakDynamicPressurePa: 0,
      peakGLoad: 1,
      launched: false,
      outcome: 'recovered',
    });
    expect(padRecover.payloadDelivery).toBeUndefined();
    expect(restored.getSnapshot().funds).toBe(fundsBeforePadRecover);
    expect(restored.getActiveContractId()).toBe('ozone-sonde');

    // Sounding contracts score strictly on peakAltitudeM, never an inflated mid-atmosphere vacuum osculating AP (N2)
    const soundingSession = new GameSession('Sounding Scoring Agency');
    expect(soundingSession.acceptContract('ozone-sonde')).toBe(true);
    const soundingScore = soundingSession.recordFlightDebrief({
      craftName: SOUNDING_0.name,
      siteId: 'cape',
      durationSec: 180,
      peakAltitudeM: 68_000,
      peakMach: 2.2,
      peakDynamicPressurePa: 22_000,
      peakGLoad: 7,
      launched: true,
      achievedOrbit: { periapsisAltM: -6_100_000, apoapsisAltM: 115_000, inclinationRad: 0.5 },
    });
    expect(soundingScore.payloadDelivery?.status).toBe('delivered');

    // Suborbital abort below target apogee incurs penaltyOnLossFunds and clears activeContractId
    const fundsBeforeAbort = restored.getSnapshot().funds;
    const abortDebrief = restored.recordFlightDebrief({
      craftName: SOUNDING_0.name,
      siteId: 'cape',
      durationSec: 40,
      peakAltitudeM: 12_000,
      peakMach: 0.9,
      peakDynamicPressurePa: 14_000,
      peakGLoad: 4,
      outcome: 'recovered',
    });
    expect(abortDebrief.payloadDelivery?.status).toBe('failed');
    expect(abortDebrief.payloadDelivery?.payoutFunds).toBe(-sonde.penaltyOnLossFunds);
    expect(restored.getSnapshot().funds).toBe(fundsBeforeAbort - sonde.penaltyOnLossFunds);
    expect(restored.getActiveContractId()).toBeNull();

    // Crashed flight carrying active contract incurs penaltyOnLossFunds, negative prestige, and clears activeContractId
    expect(restored.acceptContract('ozone-sonde')).toBe(true);
    const fundsBeforeCrash = restored.getSnapshot().funds;
    const crashDebrief = restored.recordFlightDebrief({
      craftName: SOUNDING_0.name,
      siteId: 'cape',
      durationSec: 45,
      peakAltitudeM: 18_000,
      peakMach: 1.1,
      peakDynamicPressurePa: 20_000,
      peakGLoad: 6,
      outcome: 'lost',
      anomalyCause: 'Hard surface impact',
    });
    expect(crashDebrief.payloadDelivery?.status).toBe('failed');
    expect(crashDebrief.payloadDelivery?.payoutFunds).toBe(-sonde.penaltyOnLossFunds);
    expect(crashDebrief.payloadDelivery?.prestigeDelta).toBeLessThan(0);
    expect(restored.getSnapshot().funds).toBe(fundsBeforeCrash - sonde.penaltyOnLossFunds);
    expect(restored.getActiveContractId()).toBeNull();

    // Debrief HTML renders payloadDelivery card and formats negative prestige as '-5', NEVER '+-5'
    const html = renderDebriefCardHtml({ ...crashDebrief, prestigeGained: -5 });
    expect(html).toContain(sonde.name);
    expect(html).toContain('FAILED');
    expect(html).toContain('-5');
    expect(html).not.toContain('+-');

    // Deliver ozone-sonde cleanly and verify completion + duplicate rejection
    expect(restored.acceptContract('ozone-sonde')).toBe(true);
    const fundsBeforeDelivery = restored.getSnapshot().funds;
    const delivered = restored.recordFlightDebrief({
      craftName: SOUNDING_0.name,
      siteId: 'cape',
      durationSec: 210,
      peakAltitudeM: 58_000,
      peakMach: 2.1,
      peakDynamicPressurePa: 24_000,
      peakGLoad: 8,
    });
    expect(delivered.payloadDelivery?.status).toBe('delivered');
    expect(delivered.payloadDelivery?.payoutFunds).toBe(sonde.payoutFunds);
    expect(restored.getSnapshot().funds).toBe(fundsBeforeDelivery + sonde.payoutFunds);
    expect(restored.getActiveContractId()).toBeNull();
    expect(restored.getCompletedContractIds()).toContain('ozone-sonde');
    expect(restored.acceptContract('ozone-sonde')).toBe(false);
  });

  it('switches active orbital-pvg cleanly to manual on stick input with live pitch response (B2)', () => {
    const target = Object.assign(new EventTarget(), { document: new EventTarget() });
    const input = new FlightInputController(target as unknown as Window);
    const session = new FlightSession({ site: 'cape', craft: 'orbiter-1', avionicsTier: 3 });

    const climbing = session.advance(6);
    expect(climbing.guidanceMode).toBe('orbital-pvg');
    expect(climbing.clampsAttached).toBe(false);

    // Pilot presses W (pitch down = -1) without clicking HUD MANUAL button
    target.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyW' }));
    expect(input.pilotActive).toBe(true);
    const manualSnap = session.runTicks(2, input.sample());
    expect(manualSnap.guidanceMode).toBe('manual');
    expect(manualSnap.pitch).toBe(-1);

    input.dispose();
  });

  it('toggles map view on KeyM without interrupting autostart pilotActive and routes guidance selection', () => {
    const target = Object.assign(new EventTarget(), { document: new EventTarget() });
    let mapToggles = 0;
    const input = new FlightInputController(target as unknown as Window, () => { mapToggles++; });

    target.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyM' }));
    expect(mapToggles).toBe(1);
    expect(input.pilotActive).toBe(false);

    input.requestGuidanceMode('orbital-pvg', { orbitAltitudeM: 220_000, headingDeg: 90 });
    expect(input.pilotActive).toBe(true);
    const cmd = pilotCommand(initialCommand('orbiter-1'), 'orbiter-1', input.sample(), 0.01);
    expect(cmd.guidanceMode).toBe('orbital-pvg');
    expect(cmd.guidanceTarget).toEqual({ orbitAltitudeM: 220_000, headingDeg: 90 });

    input.dispose();
  });

  it('renders every sealed payload contract on the 3D ContractsPreviewScene and disposes cleanly', () => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.15, 200);
    const sharedMat = getMaterial('mli-gold');
    const sharedDispose = vi.spyOn(sharedMat, 'dispose');
    const preview = new ContractsPreviewScene(scene, camera);

    for (const contract of CUSTOMER_PAYLOAD_CONTRACTS) {
      preview.setContract(contract);
      preview.update(0.05);
      preview.root.updateMatrixWorld(true);
      preview.root.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        const pos = obj.geometry.getAttribute('position');
        expect(pos.count).toBeGreaterThan(0);
        expect(Array.from(pos.array).every(Number.isFinite)).toBe(true);
      });
    }

    preview.dispose();
    expect(preview.root.parent).toBeNull();
    expect(sharedDispose).not.toHaveBeenCalled();
  });
});
