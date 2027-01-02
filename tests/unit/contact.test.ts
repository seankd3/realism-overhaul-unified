import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three/webgpu';
import { buildVesselMesh } from '../../src/hardware/index.ts';
import { FlightSession } from '../../src/sim/scenario.ts';

const jet = () => new FlightSession({ craft: 'xplane-0', site: 'desert' });

/** Independent measurement on the actual render mesh, including control pivots. */
function measureMesh(session: FlightSession) {
  const mesh = buildVesselMesh(session.sim.getBlueprint());
  const view = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  return () => {
    const s = session.snapshot;
    mesh.quaternion.fromArray(s.quatLocalEnu).premultiply(view);
    mesh.setControls(s);
    mesh.setGearDeployment(Number(s.gearDown));
    return s.heightAboveSurfaceM + mesh.minimumWorldY();
  };
}

describe('100 Hz rigid-body ground contact', () => {
  it('holds position at zero throttle for 60 seconds without a single airborne tick', () => {
    const session = jet();
    let drift = 0;
    for (let i = 0; i < 6000; i++) {
      session.tick({ throttle: 0 });
      const p = session.snapshot.positionSiteEnuM;
      drift = Math.max(drift, Math.hypot(p[0]!, p[1]!));
    }
    expect(session.groundTransitions).toBe(0);
    expect(session.snapshot.phase).toBe('runway');
    expect(drift).toBeLessThan(0.01);
  });

  it('leaves the runway once under full pitch after a 15 second manual roll', () => {
    const session = jet();
    session.runTicks(1500, { actions: ['full'], throttleRate: 0, trimRate: 0,
      pitch: 0, yaw: 0, roll: 0, brakes: false });
    expect(session.snapshot.phase).toBe('runway');
    for (let i = 0; i < 900; i++) session.tick({ pitch: 1 });
    expect(session.groundTransitions).toBe(1);
    expect(session.snapshot.phase).toBe('flight');
    expect(session.snapshot.aglM).toBeGreaterThan(100);
  });

  it('tracks the centerline for 24 seconds at neutral full throttle', () => {
    const session = jet();
    let drift = 0;
    for (let i = 0; i < 2400; i++) {
      session.tick({ throttle: 1 });
      drift = Math.max(drift, Math.abs(session.snapshot.positionSiteEnuM[1]!));
    }
    expect(session.snapshot.positionSiteEnuM[0]).toBeGreaterThan(2000);
    expect(session.groundTransitions).toBe(0);
    expect(drift).toBeLessThan(0.25);
  });

  it('steers through the nose wheel and stops on the brakes', () => {
    const session = jet();
    for (let i = 0; i < 150; i++) session.tick({ throttle: 1 });
    for (let i = 0; i < 100; i++) session.tick({ throttle: 0, yaw: 0.4 });
    expect(session.snapshot.positionSiteEnuM[1]).toBeLessThan(-0.25);
    for (let i = 0; i < 400; i++) session.tick({ brakes: true, yaw: 0 });
    expect(session.snapshot.surfaceSpeedMS).toBeLessThan(0.01);
  });

  it('keeps every hardware vertex above terrain during a banked touchdown', () => {
    const session = jet(), clearance = measureMesh(session);
    expect(session.advance(12).phase).toBe('flight');
    let minimum = Infinity, bankAtContact = 0;
    for (let i = 0; i < 1200; i++) {
      session.tick({ throttle: 0, pitch: 0, roll: i < 10 ? 1 : 0, gearDown: true });
      minimum = Math.min(minimum, clearance());
      const s = session.snapshot;
      if (s.onGround && !bankAtContact) {
        const [x, y, z, w] = s.quatLocalEnu;
        bankAtContact = Math.abs(2 * (x! * z! - w! * y!));
      }
    }
    expect(bankAtContact).toBeGreaterThan(0.1);
    expect(minimum).toBeGreaterThanOrEqual(-0.05);
  });

  it('settles the sounding rocket after an actual reentry and impact', () => {
    const session = new FlightSession({ craft: 'sounding-0', site: 'cape' });
    const clearance = measureMesh(session);
    expect(clearance()).toBeGreaterThan(0);
    session.advance(101);
    expect(session.snapshot.altitudeM).toBeGreaterThan(100000);
    while (!session.snapshot.onGround && session.ticks < 80000) session.runTicks(1);
    expect(session.snapshot.phase).toBe('landed');
    session.advance(30);
    let min = Infinity, max = -Infinity, spin = 0, airborne = 0;
    for (let i = 0; i < 3000; i++) {
      const s = session.runTicks(1);
      spin = Math.max(spin, Math.hypot(...s.omegaBodyRadS));
      min = Math.min(min, s.altitudeM);
      max = Math.max(max, s.altitudeM);
      if (s.phase !== 'landed') airborne++;
    }
    expect(airborne).toBe(0);
    expect(max - min).toBeLessThan(0.01);
    expect(spin).toBeLessThan(0.001);
    expect(clearance()).toBeGreaterThanOrEqual(-0.05);
  });
});
