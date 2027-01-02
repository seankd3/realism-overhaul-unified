import { describe, expect, it } from 'vitest';
import { MathUtils, PerspectiveCamera, Quaternion, Vector3 } from 'three/webgpu';
import { parseSceneRoute } from '../../src/contracts/scenes.ts';
import { pressureGain } from '../../src/experience/audio.ts';
import { clampOrbit, FlightCameraController, inertialBlend } from '../../src/experience/camera.ts';
import { FlightInputController, sampleKeys } from '../../src/experience/input.ts';
import { initialCommand, pilotCommand, type PilotAction, type SimCommand } from '../../src/contracts/index.ts';
import { projectAttitude, projectVelocity } from '../../src/experience/navball.ts';
import { FlightSession, SimWorld } from '../../src/sim/index.ts';

const plane = initialCommand('xplane-0');
const rocket = initialCommand('sounding-0');

function sample(command: SimCommand, keys: Set<string>, dt: number, ...actions: PilotAction[]) {
  return pilotCommand(command, 'xplane-0', sampleKeys(keys, actions), dt);
}

describe('Flight commands', () => {
  it('maps signed axes, opposing inputs and held brakes', () => {
    const keys = new Set(['KeyS', 'KeyD', 'KeyE', 'KeyB']);
    expect(sample(plane, keys, 0)).toEqual({ ...plane, pitch: 1, yaw: 1, roll: 1, brakes: true });
    const opposite = ['KeyW', 'KeyA', 'KeyQ'];
    expect(sample(plane, new Set(opposite), 0)).toMatchObject({ pitch: -1, yaw: -1, roll: -1 });
    expect(sample(plane, new Set([...keys, ...opposite]), 0)).toEqual({ ...plane, brakes: true });
  });

  it('slews throttle by elapsed seconds, clamps it and supports full and cut', () => {
    const increase = new Set(['ShiftRight']);
    const half = sample(plane, increase, 0.5);
    expect(half.throttle).toBeCloseTo(0.3);
    expect(sample(half, increase, 0.5)).toEqual(sample(plane, increase, 1));
    expect(sample(half, new Set(['ControlLeft']), 10).throttle).toBe(0);
    const full = sample(plane, new Set(), 0, 'full');
    expect(full.throttle).toBe(1);
    expect(sample(plane, increase, 10)).toEqual(full);
    expect(sample(full, new Set(), 0, 'cut').throttle).toBe(0);
  });

  it('holds ignition through clamp release and cuts thrust in SimCore', () => {
    const sim = new SimWorld({ craftId: 'sounding-0' });
    expect(rocket.releaseClamps).toBe(false);
    expect(rocket.gearDown).toBe(false);
    const launch = pilotCommand(rocket, 'sounding-0', sampleKeys(new Set(), ['stage']), 0);
    expect(launch).toEqual({ ...rocket, throttle: 1, ignite: true, releaseClamps: true, stage: true });
    for (let i = 0; i < 5; i++) {
      sim.applyCommand(pilotCommand(launch, 'sounding-0', sampleKeys(new Set()), 0.05));
      sim.step(0.05);
    }
    expect(sim.getSnapshot().thrustN).toBeGreaterThan(0);
    expect(sim.getSnapshot().clampsAttached).toBe(false);
    sim.applyCommand(pilotCommand(launch, 'sounding-0', sampleKeys(new Set(), ['cut']), 0));
    sim.step(0.05);
    expect(sim.getSnapshot().thrustN).toBe(0);
  });

  it('holds trim, consumes staging once and resets the entire flight state', () => {
    const target = Object.assign(new EventTarget(), { document: new EventTarget() });
    const input = new FlightInputController(target as unknown as Window);
    const press = (code: string) => target.dispatchEvent(Object.assign(new Event('keydown'), { code }));
    const session = new FlightSession({ site: 'cape', craft: 'sounding-0' });
    const pad = session.snapshot;
    const read = () => pilotCommand(session.sim.currentCommand, 'sounding-0', input.sample(), 1);
    press('Space');
    press('BracketRight');
    const stage = read();
    expect(stage.stage).toBe(true);
    session.tick(stage);
    target.dispatchEvent(new Event('blur'));
    const next = read();
    expect(next).toMatchObject({ stage: false, trim: 0.2 });
    session.tick(next);
    expect(session.snapshot).toMatchObject({ clampsAttached: false, pitch: 0.2 });
    press('KeyR');
    session.tick(read());
    expect(session.snapshot).toEqual(pad);
    input.dispose();
  });

  it('takes over 45 s of autostart without restoring gear or losing throttle', () => {
    const target = Object.assign(new EventTarget(), { document: new EventTarget() });
    const input = new FlightInputController(target as unknown as Window);
    const press = (code: string) => target.dispatchEvent(Object.assign(new Event('keydown'), { code }));
    const session = new FlightSession({ site: 'desert', craft: 'xplane-0' });
    const flight = session.advance(45);
    expect(flight.mach).toBeGreaterThan(1);
    expect(flight).toMatchObject({ gearDown: false, throttle: 1 });
    press('KeyE');
    expect(input.pilotActive).toBe(true);
    expect(session.runTicks(1, input.sample())).toMatchObject({ roll: 1, gearDown: false, throttle: 1 });
    press('KeyG');
    expect(session.runTicks(4, input.sample())).toMatchObject({ roll: 1, gearDown: true, throttle: 1 });
    input.dispose();
  });

  it('clears held keys on blur, suppresses repeats and sends only one reset', () => {
    const target = Object.assign(new EventTarget(), { document: new EventTarget() });
    const input = new FlightInputController(target as unknown as Window);
    const press = (code: string, repeat = false) =>
      target.dispatchEvent(Object.assign(new Event('keydown'), { code, repeat }));
    const session = new FlightSession({ site: 'desert', craft: 'xplane-0' });
    const read = () => {
      const command = pilotCommand(session.sim.currentCommand, 'xplane-0', input.sample(), 1);
      session.tick(command);
      return command;
    };
    press('KeyG');
    press('KeyG', true);
    press('KeyB');
    press('KeyS');
    press('ShiftLeft');
    expect(read()).toMatchObject({ gearDown: false, brakes: true, pitch: 1 });
    target.dispatchEvent(new Event('blur'));
    expect(read()).toEqual({ ...plane, gearDown: false, throttle: 0.6 });
    press('KeyR');
    expect(read()).toEqual({ ...plane, reset: true });
    expect(read()).toEqual(plane);
    input.dispose();
    press('KeyZ');
    expect(read()).toEqual(plane);
  });
});

describe('Navball in ENU', () => {
  it('reads both reference craft spawn frames, including the zenith singularity', () => {
    const runway = new SimWorld({ craftId: 'xplane-0' }).getSnapshot();
    const pad = new SimWorld({ craftId: 'sounding-0' }).getSnapshot();
    for (const snapshot of [runway, pad]) {
      const { pitch, heading, roll } = projectAttitude(snapshot.quatLocalEnu);
      expect(pitch).toBeCloseTo(snapshot === runway ? 0 : 90);
      expect(heading).toBeCloseTo(90);
      expect(roll).toBeCloseTo(0);
      expect(projectVelocity(snapshot)).toBeNull();
    }
  });

  it('resolves combined pitch, roll and heading continuously across north', () => {
    // Level north is a half turn about the diagonal between ENU north and up.
    const north = new Quaternion(0, Math.SQRT1_2, Math.SQRT1_2, 0);
    const rotate = (axis: Vector3, angle: number) =>
      new Quaternion().setFromAxisAngle(axis, MathUtils.degToRad(angle));
    for (const heading of [359, 0, 1, 180, 270]) {
      const attitude = rotate(new Vector3(0, 0, 1), -heading).multiply(north)
        .multiply(rotate(new Vector3(1, 0, 0), -22))
        .multiply(rotate(new Vector3(0, 0, 1), -34));
      const result = projectAttitude(new Float64Array(attitude.toArray()));
      expect(result.pitch).toBeCloseTo(22);
      expect(result.roll).toBeCloseTo(-34);
      expect(result.heading).toBeCloseTo(heading);
    }
  });

  it('projects velocity to pilot right and below, with antipodal retrograde', () => {
    const { quatLocalEnu } = new SimWorld({ craftId: 'xplane-0' }).getSnapshot();
    const forward = projectVelocity({ quatLocalEnu, velocityLocalEnuMS: new Float64Array([100, -10, -10]) });
    expect(forward?.retrograde).toBe(false);
    expect(forward!.x).toBeGreaterThan(0);
    expect(forward!.y).toBeGreaterThan(0);
    const reverse = projectVelocity({ quatLocalEnu, velocityLocalEnuMS: new Float64Array([-100, 10, 10]) });
    expect(reverse).toEqual({ ...forward, retrograde: true });
  });
});

describe('Chase and orbit', () => {
  it('smoothly transitions to inertial framing and bounds the zoom and polar angle', () => {
    expect(inertialBlend(-10)).toBe(0);
    expect(inertialBlend(40_000)).toBe(0);
    expect(inertialBlend(40_001)).toBeLessThan(1e-8);
    expect(inertialBlend(60_000)).toBeCloseTo(0.5);
    expect(inertialBlend(100_000)).toBe(1);
    expect(clampOrbit(-Math.PI, -1)).toEqual({ elevation: -1.45, distance: 3 });
    expect(clampOrbit(Math.PI, 1e6)).toEqual({ elevation: 1.45, distance: 180 });
  });

  it('orbits, zooms, clears the ground and recovers the chase preset', () => {
    const camera = new PerspectiveCamera();
    const canvas = Object.assign(new EventTarget(), {
      style: { touchAction: 'auto' }, setPointerCapture: () => {},
    });
    const control = new FlightCameraController(camera, canvas as unknown as HTMLElement, parseSceneRoute(''));
    const snapshot = new SimWorld({ craftId: 'xplane-0' }).getSnapshot();
    control.update(snapshot, 0);
    const start = camera.position.clone();
    const pointer = { button: 0, pointerId: 1, clientX: 0, clientY: 0 };
    canvas.dispatchEvent(Object.assign(new Event('pointerdown'), pointer));
    canvas.dispatchEvent(Object.assign(new Event('pointermove'), pointer, { clientX: 300, clientY: -600 }));
    canvas.dispatchEvent(Object.assign(new Event('lostpointercapture'), pointer));
    control.update(snapshot, 1);
    expect(camera.position.distanceTo(start)).toBeGreaterThan(5);
    expect(camera.position.y + snapshot.aglM).toBeGreaterThanOrEqual(0.599);
    expect(camera.position.length()).toBeCloseTo(start.length());
    canvas.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: 120, deltaMode: 0 }));
    control.update(snapshot, 1);
    expect(camera.position.length()).toBeGreaterThan(start.length());
    canvas.dispatchEvent(new Event('dblclick'));
    control.update(snapshot, 2);
    expect(camera.position.distanceTo(start)).toBeLessThan(1e-5);
    control.dispose();
  });

  it('frames the gallery plinth from the sample rail side after resizing', () => {
    const camera = new PerspectiveCamera(50);
    const canvas = Object.assign(new EventTarget(), { style: { touchAction: 'auto' } });
    const route = parseSceneRoute('?scene=gallery');
    const control = new FlightCameraController(camera, canvas as unknown as HTMLElement, route);
    for (const aspect of [16 / 9, 9 / 16]) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      control.update(null, 1 / 60);
      camera.updateMatrixWorld();
      expect(camera.position.z).toBeGreaterThan(6.5);
      for (const x of [-10, 10]) for (const y of [0, 5.5]) for (const z of [-6.5, 6.5]) {
        const projected = new Vector3(x, y, z).project(camera);
        expect(Math.abs(projected.x)).toBeLessThan(0.95);
        expect(Math.abs(projected.y)).toBeLessThan(0.95);
      }
    }
    control.dispose();
  });

  it('follows a floating target and preserves ECI up in space', () => {
    const camera = new PerspectiveCamera();
    const canvas = Object.assign(new EventTarget(), { style: { touchAction: 'auto' } });
    const control = new FlightCameraController(camera, canvas as unknown as HTMLElement, parseSceneRoute(''));
    const snap = new SimWorld({ craftId: 'xplane-0' }).getSnapshot();
    const target = new Vector3(42, 5, 13);
    control.update(snap, 0, target);
    expect(camera.position.x).toBeLessThan(target.x);
    expect(camera.up.toArray()).toEqual([0, 1, 0]);
    expect(camera.getWorldDirection(new Vector3()).dot(target.clone().sub(camera.position).normalize()))
      .toBeCloseTo(1);
    const space = { ...snap, aglM: 95_000, altitudeM: 95_000, posEciM: new Float64Array([1, 0, 0]) };
    control.update(space, 1);
    control.update({ ...space, posEciM: new Float64Array([0, 1, 0]) }, 1);
    expect(camera.up.x).toBeCloseTo(-1);
    expect(camera.up.y).toBeCloseTo(0);
    control.update(snap, 1);
    expect(camera.up.toArray()).toEqual([0, 1, 0]);
    control.dispose();
    expect(canvas.style.touchAction).toBe('auto');
  });
});

describe('Atmospheric sound', () => {
  it('attenuates continuously to vacuum silence and caps gain at sea level', () => {
    expect(pressureGain(-1)).toBe(0);
    expect(pressureGain(0)).toBe(0);
    expect(pressureGain(0.032)).toBeLessThan(0.001);
    expect(pressureGain(101_325 / 4)).toBeCloseTo(0.5);
    expect(pressureGain(101_325)).toBe(1);
    expect(pressureGain(200_000)).toBe(1);
  });
});
