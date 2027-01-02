import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { formatSceneRoute, parseSceneRoute } from '../../src/contracts/scenes.ts';
import { pilotCommand } from '../../src/contracts/pilot.ts';
import { initialCommand } from '../../src/contracts/sim.ts';
import { CRAFT_BLUEPRINTS, ORBITER_1, SOUNDING_0 } from '../../src/data/craft.ts';
import { FlightInputController } from '../../src/experience/input.ts';
import { ContractsPreviewScene } from '../../src/facilities/contracts/contractsPreview.ts';
import { resolveOrbitalPadRoute, resolveSlice2Route } from '../../src/facilities/spacecenter/catalog.ts';
import { buildVesselMesh, getMaterial } from '../../src/hardware/index.ts';
import { CUSTOMER_PAYLOAD_CONTRACTS, getPayloadContract } from '../../src/program/payloads.ts';
import { GameSession } from '../../src/program/session.ts';
import { FlightSession } from '../../src/sim/scenario.ts';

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

    // Single-stage craft with unset stage (userData.stage === 0) stay visible at stage 1.
    const single = buildVesselMesh(SOUNDING_0);
    single.setActiveStage(1);
    expect(single.getObjectByName('sr-tank')!.userData.stage).toBe(0);
    expect(single.getObjectByName('sr-tank')!.visible).toBe(true);
  });

  it('persists contracts in GameSession with backward-compatible migration and pays out on orbital debrief', () => {
    const session = new GameSession();
    expect(session.getActiveContractId()).toBeNull();
    expect(session.getCompletedContractIds()).toEqual([]);

    expect(session.acceptContract('nonexistent')).toBe(false);
    expect(session.acceptContract('helios-1')).toBe(true);
    expect(session.getActiveContractId()).toBe('helios-1');

    // JSON round-trip preserves contract state
    const restored = GameSession.fromJSON(session.toJSON());
    expect(restored.getActiveContractId()).toBe('helios-1');
    expect(restored.getSnapshot().activeContractId).toBe('helios-1');

    // Older JSON missing contract fields migrates cleanly
    const legacy = JSON.parse(session.toJSON()) as Record<string, unknown>;
    delete legacy.activeContractId;
    delete legacy.completedContractIds;
    const migrated = GameSession.fromJSON(JSON.stringify(legacy));
    expect(migrated.getActiveContractId()).toBeNull();
    expect(migrated.getCompletedContractIds()).toEqual([]);

    // Orbital flight debrief automatically scores and pays out active contract
    const helios = getPayloadContract('helios-1')!;
    const fundsBefore = restored.getSnapshot().funds;
    const debrief = restored.recordFlightDebrief({
      craftName: ORBITER_1.name,
      siteId: 'cape',
      durationSec: 460,
      peakAltitudeM: 710_000,
      peakMach: 24,
      peakDynamicPressurePa: 18_000,
      peakGLoad: 4.5,
      achievedOrbit: {
        periapsisAltM: 640_000,
        apoapsisAltM: 710_000,
        inclinationRad: 98.2 * Math.PI / 180,
      },
    });

    expect(debrief.payloadDelivery?.status).toBe('delivered');
    expect(debrief.payloadDelivery?.payoutFunds).toBe(helios.payoutFunds);
    expect(restored.getSnapshot().funds).toBeGreaterThanOrEqual(fundsBefore + helios.payoutFunds);
    expect(restored.getActiveContractId()).toBeNull();
    expect(restored.getCompletedContractIds()).toContain('helios-1');
    expect(restored.acceptContract('helios-1')).toBe(false);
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
