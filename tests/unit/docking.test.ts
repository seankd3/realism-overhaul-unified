import { describe, expect, it, vi } from 'vitest';
import { Box3, Line, Mesh, MeshStandardMaterial, Points, Scene, Vector3 } from 'three/webgpu';
import { EARTH_BODY, STANDARD_GRAVITY_MS2 } from '../../src/data/worlds.ts';
import {
  DOCKING_CAPTURE_ENVELOPE,
  OrbitalDockingSim,
  computeMeanMotionRadS,
  createOrbitalDockingSim,
  evaluateClohessyWiltshireFreeDrift,
  isDockingModeUnlocked,
  resolveDockingMode,
  type DockingCaptureState,
} from '../../src/sim/docking.ts';
import {
  DockingVisualRig,
  createDockingVisualRig,
  lvlhToWorld,
} from '../../src/world/dockingRig.ts';

describe('Karman Wave 8-3: 6-DOF Clohessy-Wiltshire Orbital Rendezvous & Magnetic Docking', () => {
  it('integrates exact Clohessy-Wiltshire relative orbital equations with 64-bit RK4 matching analytical solution', () => {
    const orbitAltM = 400_000;
    const expectedN = Math.sqrt(EARTH_BODY.muM3S2 / Math.pow(EARTH_BODY.radiusM + orbitAltM, 3));
    expect(computeMeanMotionRadS(orbitAltM)).toBeCloseTo(expectedN, 12);

    const pos0 = [24, -120, 15] as const;
    const vel0 = [0.12, -0.08, -0.06] as const;
    const sim = createOrbitalDockingSim({
      orbitAltM,
      initialPosM: pos0,
      initialVelMS: vel0,
      initialAttitudeErrDeg: [0, 0, 0],
      fixedDtSec: 0.01,
    });

    const elapsedSec = 600;
    const snap = sim.step(elapsedSec, { attitudeDamping: false });
    const exact = evaluateClohessyWiltshireFreeDrift(pos0, vel0, expectedN, elapsedSec);

    expect(snap.meanMotionRadS).toBeCloseTo(expectedN, 12);
    expect(snap.rcsPropellantKg).toBe(snap.rcsPropellantCapacityKg);
    for (let i = 0; i < 3; i++) {
      expect(snap.relPosM[i]!).toBeCloseTo(exact.posM[i]!, 6);
      expect(snap.relVelMS[i]!).toBeCloseTo(exact.velMS[i]!, 6);
    }

    // Co-altitude higher circular orbit: vy0 = -1.5 * n * x0 holds radial offset constant (zero radial drift)
    const x0 = 50;
    const circSim = new OrbitalDockingSim({
      orbitAltM,
      initialPosM: [x0, -200, 0],
      initialVelMS: [0, -1.5 * expectedN * x0, 0],
      initialAttitudeErrDeg: [0, 0, 0],
    });
    const afterQuarterOrbit = circSim.step(1_200, { attitudeDamping: false });
    expect(afterQuarterOrbit.relPosM[0]).toBeCloseTo(x0, 6);
    expect(afterQuarterOrbit.relVelMS[0]).toBeCloseTo(0, 6);
    expect(afterQuarterOrbit.relVelMS[1]).toBeCloseTo(-1.5 * expectedN * x0, 6);
  });

  it('enforces tech-earned docking mode unlocks (Rulings 12 & 16: manual-optical -> radar-corridor -> auto-dock)', () => {
    expect(isDockingModeUnlocked('manual-optical', 1, 0)).toBe(true);
    expect(isDockingModeUnlocked('radar-corridor', 2, 0)).toBe(false);
    expect(isDockingModeUnlocked('radar-corridor', 3, 0)).toBe(true);
    expect(isDockingModeUnlocked('auto-dock', 3, 2)).toBe(false);
    expect(isDockingModeUnlocked('auto-dock', 4, 0)).toBe(false);
    expect(isDockingModeUnlocked('auto-dock', 4, 1)).toBe(true);
    expect(isDockingModeUnlocked('auto-dock', 1, 0, true)).toBe(true);

    expect(resolveDockingMode('radar-corridor', 2, 0)).toBe('manual-optical');
    expect(resolveDockingMode('auto-dock', 4, 0)).toBe('radar-corridor');
    expect(resolveDockingMode('auto-dock', 4, 1)).toBe('auto-dock');

    const sim = new OrbitalDockingSim({ avionicsTier: 2, provenManualDockings: 0, initialMode: 'auto-dock' });
    const t2 = sim.getSnapshot();
    expect(t2.mode).toBe('manual-optical');
    expect(t2.radarUnlocked).toBe(false);
    expect(t2.autoDockUnlocked).toBe(false);
    expect(t2.radarCorridorVisible).toBe(false);
    expect(t2.radarGuidance).toBeNull();

    sim.setAvionicsProgress(3, 0);
    const t3 = sim.getSnapshot();
    expect(t3.mode).toBe('radar-corridor');
    expect(t3.radarUnlocked).toBe(true);
    expect(t3.autoDockUnlocked).toBe(false);
    expect(t3.radarCorridorVisible).toBe(true);
    expect(t3.radarGuidance).not.toBeNull();

    // Tier 4 still requires at least 1 proven manual docking before auto-dock unlocks
    sim.setAvionicsProgress(4, 0);
    expect(sim.getSnapshot().mode).toBe('radar-corridor');
    expect(sim.getSnapshot().autoDockUnlocked).toBe(false);

    sim.setAvionicsProgress(4, 1);
    expect(sim.getSnapshot().mode).toBe('auto-dock');
    expect(sim.getSnapshot().autoDockUnlocked).toBe(true);
  });

  it('supports manual 6-DOF RCS translation, COAS optical reticle, real monopropellant burn, and manual magnetic capture', () => {
    const sim = new OrbitalDockingSim({
      avionicsTier: 1,
      initialPosM: [0, -10, 0],
      initialVelMS: [0, 0, 0],
      initialAttitudeErrDeg: [0, 0, 0],
      rcsIspS: 220,
      rcsMaxThrustN: 640,
      rcsPropellantKg: 50,
    });

    const initial = sim.getSnapshot();
    expect(initial.reticleX).toBeCloseTo(0, 6);
    expect(initial.reticleY).toBeCloseTo(0, 6);
    expect(initial.reticleInView).toBe(true);

    // Fire +ty forward RCS for 1.5 s and verify exact propellant mass flow F / (Isp * g0)
    const afterBurn = sim.step(1.5, { ty: 1.0, attitudeDamping: false });
    const expectedBurnKg = (640 / (220 * STANDARD_GRAVITY_MS2)) * 1.5;
    expect(50 - afterBurn.rcsPropellantKg).toBeCloseTo(expectedBurnKg, 4);
    expect(afterBurn.axialClosingRateMS).toBeGreaterThan(0.18);
    expect(afterBurn.rcsDeltaVUsedMS).toBeGreaterThan(0.18);

    // Off-axis and pitched capsule shifts COAS reticle predictably (symmetric for portAxisSign = -1 and +1)
    const offAxisSim = new OrbitalDockingSim({
      initialPosM: [5, -40, -4],
      initialAttitudeErrDeg: [2, -1, 0],
    });
    const offSnap = offAxisSim.getSnapshot();
    expect(offSnap.reticleInView).toBe(true);
    expect(offSnap.reticleX).toBeGreaterThan(0);
    expect(offSnap.reticleY).toBeLessThan(0);

    const offAxisPosPort = new OrbitalDockingSim({
      portAxisSign: 1,
      initialPosM: [5, 40, 4],
      initialAttitudeErrDeg: [2, -1, 0],
    });
    const offPosSnap = offAxisPosPort.getSnapshot();
    expect(offPosSnap.reticleInView).toBe(true);
    expect(offPosSnap.reticleX).toBeCloseTo(offSnap.reticleX, 6);
    expect(offPosSnap.reticleY).toBeCloseTo(offSnap.reticleY, 6);

    // Propellant depletion halts RCS thrust cleanly with zero NaNs
    const drySim = new OrbitalDockingSim({
      initialPosM: [0, -25, 0],
      initialVelMS: [0, 0, 0],
      initialAttitudeErrDeg: [0, 0, 0],
      rcsPropellantKg: 0.2,
    });
    const depleted = drySim.step(5.0, { ty: 1.0, attitudeDamping: false });
    expect(depleted.rcsPropellantKg).toBe(0);
    expect(depleted.rcsDeltaVRemainingMS).toBe(0);
    expect(depleted.rcsCommand).toEqual([0, 0, 0]);
    expect(depleted.relPosM.every(Number.isFinite)).toBe(true);

    // Complete a manual docking inside the capture envelope even when requestedMode was 'auto-dock' (downgraded to radar-corridor)
    const manualFinal = new OrbitalDockingSim({
      avionicsTier: 4,
      provenManualDockings: 0,
      initialMode: 'auto-dock',
      initialPosM: [0.2, -1.6, -0.15],
      initialVelMS: [0, 0.25, 0],
      initialAttitudeErrDeg: [1.5, -1.2, 0.8],
    });
    expect(manualFinal.getSnapshot().mode).toBe('radar-corridor');
    expect(manualFinal.getSnapshot().requestedMode).toBe('auto-dock');
    let sawSoftCapture = false;
    let snap = manualFinal.getSnapshot();
    const prevProven = snap.provenManualDockings;
    for (let i = 0; i < 600 && snap.captureState !== 'hard-docked'; i++) {
      snap = manualFinal.step(0.02, { attitudeDamping: true });
      if (snap.captureState === 'soft-capture') sawSoftCapture = true;
    }
    expect(sawSoftCapture).toBe(true);
    expect(snap.captureState).toBe('hard-docked');
    expect(snap.rangeM).toBe(0);
    expect(snap.provenManualDockings).toBe(prevProven + 1);
    expect(snap.autoDockUnlocked).toBe(true);
    expect(snap.mode).toBe('auto-dock');
  });

  it('triggers physical elastic collision-bounce with impulse warning when closing faster than 1.2 m/s', () => {
    const sim = new OrbitalDockingSim({
      avionicsTier: 3,
      initialMode: 'radar-corridor',
      initialPosM: [0.1, -3.2, -0.1],
      initialVelMS: [0, 2.0, 0],
      initialAttitudeErrDeg: [0, 0, 0],
    });

    const preImpact = sim.getSnapshot();
    expect(preImpact.stoppingDistanceM).toBeGreaterThan(preImpact.axialDistanceM);
    expect(preImpact.brakingMargin).toBeLessThan(0);

    let bounced = preImpact;
    for (let i = 0; i < 200; i++) {
      bounced = sim.step(0.02, { attitudeDamping: false });
      if (bounced.captureState === 'collision-bounce') break;
    }

    expect(bounced.captureState).toBe('collision-bounce');
    expect(bounced.bounceCount).toBe(1);
    expect(bounced.lastBounceImpulseNs).toBeGreaterThan(10_000);
    expect(bounced.impulseWarning).toContain('1.2');
    // Rebounding away from port face (-y velocity)
    expect(bounced.relVelMS[1]).toBeLessThan(-0.8);
    expect(bounced.axialClosingRateMS).toBeLessThan(-0.8);
  });

  it('flies auto-dock smoothly from 120 m off-axis into corridor, brakes to ~0.15 m/s, and achieves hard-docked capture', () => {
    const sim = new OrbitalDockingSim({
      avionicsTier: 4,
      provenManualDockings: 1,
      initialMode: 'auto-dock',
      initialPosM: [22, -120, -16],
      initialVelMS: [0.18, -0.1, -0.12],
      initialAttitudeErrDeg: [10, -8, 6],
      initialAngularRateDegS: [0.6, -0.4, 0.3],
      rcsPropellantKg: 120,
    });

    const seenStates = new Set<DockingCaptureState>();
    let terminalClosingSpeed: number | null = null;
    let snap = sim.getSnapshot();
    seenStates.add(snap.captureState);
    expect(snap.inCorridor).toBe(false);

    for (let i = 0; i < 36_000 && snap.captureState !== 'hard-docked'; i++) {
      snap = sim.step(0.01);
      seenStates.add(snap.captureState);
      if (
        terminalClosingSpeed === null
        && snap.axialDistanceM < 1.2
        && snap.axialDistanceM > DOCKING_CAPTURE_ENVELOPE.maxAxialM
      ) {
        terminalClosingSpeed = snap.axialClosingRateMS;
      }
    }

    expect(seenStates.has('approach')).toBe(true);
    expect(seenStates.has('corridor-aligned')).toBe(true);
    expect(seenStates.has('soft-capture')).toBe(true);
    expect(seenStates.has('hard-docked')).toBe(true);
    expect(seenStates.has('collision-bounce')).toBe(false);

    expect(terminalClosingSpeed).not.toBeNull();
    expect(terminalClosingSpeed!).toBeGreaterThan(0.08);
    expect(terminalClosingSpeed!).toBeLessThan(0.32);

    expect(snap.captureState).toBe('hard-docked');
    expect(snap.rangeM).toBe(0);
    expect(snap.totalAttitudeErrDeg).toBe(0);
    expect(snap.rcsPropellantKg).toBeLessThan(snap.rcsPropellantCapacityKg);
    expect(snap.rcsPropellantKg).toBeGreaterThan(60);
    expect(snap.rcsDeltaVUsedMS).toBeGreaterThan(3);
    expect(snap.rcsDeltaVUsedMS).toBeLessThan(30);
    expect(snap.bounceCount).toBe(0);
    expect(snap.impulseWarning).toBeNull();
    expect(snap.relPosM.every(Number.isFinite)).toBe(true);
    expect(snap.relVelMS.every(Number.isFinite)).toBe(true);
  });

  it('builds a WebGPU/WebGL2 DockingVisualRig with 12 RCS plumes, tier-gated corridor cone, and leak-free dispose', () => {
    const sharedHull = new MeshStandardMaterial({ color: 0xf0f4f8 });
    const sharedGold = new MeshStandardMaterial({ color: 0xd8a83c });
    const sharedHullDispose = vi.spyOn(sharedHull, 'dispose');
    const sharedGoldDispose = vi.spyOn(sharedGold, 'dispose');

    const scene = new Scene();
    const rig = createDockingVisualRig({
      corridorLengthM: 150,
      starCount: 300,
      sharedMaterials: { hullWhite: sharedHull, foilGold: sharedGold },
    });
    expect(rig).toBeInstanceOf(DockingVisualRig);
    expect(rig.rcsPlumes).toHaveLength(12);
    scene.add(rig);

    // Every geometry has finite positions and every material is WebGPU + WebGL2 compatible (zero Node/ShaderMaterial)
    let renderableCount = 0;
    rig.traverse((obj) => {
      if (obj instanceof Mesh || obj instanceof Line || obj instanceof Points) {
        renderableCount++;
        const pos = obj.geometry.getAttribute('position');
        expect(pos.count).toBeGreaterThan(0);
        for (let i = 0; i < pos.array.length; i++) {
          expect(Number.isFinite(pos.array[i]!)).toBe(true);
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          expect('isNodeMaterial' in m).toBe(false);
          expect('isShaderMaterial' in m).toBe(false);
        }
      }
    });
    expect(renderableCount).toBeGreaterThanOrEqual(25);

    // LVLH -> Three.js mapping matches chaser position
    const sim = new OrbitalDockingSim({
      avionicsTier: 1,
      initialPosM: [12, -80, -9],
      initialAttitudeErrDeg: [4, -3, 2],
    });
    const tier1Snap = sim.step(0.05, { tx: 1, ty: -0.8, tz: 0 });
    rig.update(tier1Snap, 0.05);

    const expectedWorld = lvlhToWorld(tier1Snap.relPosM);
    expect(rig.chaserGroup.position.x).toBeCloseTo(expectedWorld.x, 6);
    expect(rig.chaserGroup.position.y).toBeCloseTo(expectedWorld.y, 6);
    expect(rig.chaserGroup.position.z).toBeCloseTo(expectedWorld.z, 6);

    // Corridor cone stays hidden in Tier 1-2 manual-optical
    expect(rig.corridorGroup.visible).toBe(false);

    // Exact 4 plumes active for tx=+1 (2 plumes) and ty=-0.8 (2 plumes); other 8 plumes hidden
    const activePlumes = rig.rcsPlumes.filter((p) => p.mesh.visible).map((p) => p.name);
    expect(activePlumes).toHaveLength(4);
    expect(activePlumes).toContain('rcs-tx-pos-a');
    expect(activePlumes).toContain('rcs-tx-pos-b');
    expect(activePlumes).toContain('rcs-ty-neg-a');
    expect(activePlumes).toContain('rcs-ty-neg-b');

    // Tier 3+ radar-corridor reveals the 150 m corridor cone (amber outside, emerald inside)
    sim.setAvionicsProgress(3, 0);
    sim.setMode('radar-corridor');
    const outCorridorSnap = sim.getSnapshot();
    rig.update({ ...outCorridorSnap, inCorridor: false }, 0.2);
    expect(rig.corridorGroup.visible).toBe(true);
    expect(rig.corridorCone.material.color.getHex()).toBe(0xf59e0b);

    rig.update({ ...outCorridorSnap, inCorridor: true, rcsCommand: [0, 0, 1] }, 0.5);
    expect(rig.corridorCone.material.color.getHex()).toBe(0x34d399);
    expect(rig.rcsPlumes.filter((p) => p.mesh.visible).map((p) => p.name)).toEqual([
      'rcs-tz-pos-a',
      'rcs-tz-pos-b',
    ]);

    // Clean, leak-free, idempotent dispose() never touches caller-provided shared materials
    const coneGeoSpy = vi.spyOn(rig.corridorCone.geometry, 'dispose');
    const starGeoSpy = vi.spyOn(rig.starfield.geometry, 'dispose');
    const collarMatSpy = vi.spyOn(rig.dockingCollar.material, 'dispose');

    rig.dispose();
    expect(rig.parent).toBeNull();
    expect(rig.children).toHaveLength(0);
    expect(coneGeoSpy).toHaveBeenCalledOnce();
    expect(starGeoSpy).toHaveBeenCalledOnce();
    expect(collarMatSpy).toHaveBeenCalledOnce();
    expect(sharedHullDispose).not.toHaveBeenCalled();
    expect(sharedGoldDispose).not.toHaveBeenCalled();

    // Second dispose and post-dispose update are safe no-ops
    expect(() => rig.dispose()).not.toThrow();
    expect(() => rig.update(outCorridorSnap, 0.05)).not.toThrow();
    expect(coneGeoSpy).toHaveBeenCalledOnce();

    sharedHull.dispose();
    sharedGold.dispose();
  });

  it('anchors chaser noseRing flush with station dockingCollar at z=0 with cabin strictly outside station hull for both portAxisSign values', () => {
    for (const portAxisSign of [-1, 1] as const) {
      const rig = createDockingVisualRig({ portAxisSign });
      rig.update({
        relPosM: [0, 0, 0],
        attitudeErrDeg: [0, 0, 0],
        rcsCommand: [0, 0, 0],
        captureState: 'hard-docked',
        mode: 'auto-dock',
        avionicsTier: 4,
        inCorridor: true,
        radarCorridorVisible: true,
        portAxisSign,
      }, 0);
      rig.updateMatrixWorld(true);

      const collarPos = rig.dockingCollar.getWorldPosition(new Vector3());
      const noseRing = rig.chaserGroup.getObjectByName('chaser-nose-ring')!;
      const cabin = rig.chaserGroup.getObjectByName('chaser-cabin')!;
      expect(noseRing).toBeDefined();
      expect(cabin).toBeDefined();

      const nosePos = noseRing.getWorldPosition(new Vector3());
      expect(nosePos.z).toBeCloseTo(collarPos.z, 6);
      expect(collarPos.z).toBeCloseTo(0, 6);

      const cabinBox = new Box3().setFromObject(cabin);
      if (portAxisSign === -1) {
        expect(cabinBox.max.z).toBeLessThanOrEqual(0);
        expect(cabin.getWorldPosition(new Vector3()).z).toBeLessThan(0);
      } else {
        expect(cabinBox.min.z).toBeGreaterThanOrEqual(0);
        expect(cabin.getWorldPosition(new Vector3()).z).toBeGreaterThan(0);
      }
      rig.dispose();
    }
  });
});
