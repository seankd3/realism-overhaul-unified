import {
  BoxGeometry, Color, CylinderGeometry, Euler, Group, InstancedMesh, MathUtils, Matrix4, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, MeshStandardNodeMaterial, PlaneGeometry, PointLight,
  Quaternion, RingGeometry, SphereGeometry, Sprite, SpriteNodeMaterial, Vector3,
} from 'three/webgpu';
import { mix, mx_noise_float, positionLocal, smoothstep, uv, vec2, vec3 } from 'three/tsl';
import type { TimeOfDay } from '../contracts/scenes.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import { EARTH_BODY, LAUNCH_SITES, PAD_DECK_M } from '../data/worlds.ts';

type XYZ = [number, number, number];
const steel = 0x65737b, dark = 0x323740, safety = 0xffb33a, ivory = 0xece6d2, red = 0xcd452d;
const tau = Math.PI * 2;
export { PAD_DECK_M };

// Batch stationary members. Instance colour keeps paint variations in one draw.
class Members {
  private readonly parts: { matrix: Matrix4; color: Color }[] = [];

  add(color: number, size: XYZ, center: XYZ, rotation: XYZ = [0, 0, 0]) {
    const orientation = new Quaternion().setFromEuler(new Euler(...rotation));
    const matrix = new Matrix4().compose(new Vector3(...center), orientation, new Vector3(...size));
    this.parts.push({ matrix, color: new Color(color) });
  }

  build(parent: Group, name: string, metalness = 0.36) {
    const material = new MeshStandardMaterial({ metalness, roughness: 0.69 });
    const batch = new InstancedMesh(new BoxGeometry(), material, this.parts.length);
    batch.name = name;
    batch.castShadow = batch.receiveShadow = true;
    this.parts.forEach(({ matrix, color }, i) => {
      batch.setMatrixAt(i, matrix);
      batch.setColorAt(i, color);
    });
    parent.add(batch);
  }
}

function lamp(parent: Group, center: XYZ, color: number, intensity: number) {
  const lens = new Mesh(new SphereGeometry(0.22, 12, 8), new MeshBasicMaterial({ color }));
  lens.position.set(...center);
  lens.scale.set(1.8, 1, 1);
  parent.add(lens);
  if (intensity > 0) {
    const light = new PointLight(color, intensity, 32);
    light.position.copy(lens.position);
    parent.add(light);
  }
  return lens;
}

function serviceTower(frame: Members) {
  const x = -5, z = -3;
  for (const side of [-1, 1]) {
    for (const cross of [-1, 1]) {
      frame.add(steel, [0.24, 21, 0.24], [x + side * 1.5, 10.5, z + cross * 1.5]);
    }
    for (let level = 0; level < 7; level++) {
      const y = 3 * level + 1.5;
      const angle = (level % 2 ? -1 : 1) * Math.PI / 4;
      frame.add(steel, [0.14, 4.25, 0.14], [x, y, z + side * 1.5], [0, 0, angle]);
      frame.add(steel, [0.14, 4.25, 0.14], [x + side * 1.5, y, z], [angle, 0, 0]);
      frame.add(safety, [3.6, 0.055, 0.055], [x, y + 2.45, z + side * 1.75]);
      for (const post of [-1.7, 0, 1.7]) {
        frame.add(safety, [0.05, 1, 0.05], [x + post, y + 2, z + side * 1.75]);
      }
    }
  }
  for (let y = 3; y <= 21; y += 3) frame.add(dark, [3.65, 0.18, 3.65], [x, y, z]);
  for (let y = 0.25; y < 21; y += 0.33) frame.add(ivory, [0.59, 0.04, 0.04], [x, y, z + 1.77]);
  for (const dx of [-0.3, 0.3]) frame.add(steel, [0.048, 21, 0.06], [x + dx, 10.5, z + 1.77]);
}

function tankFarm(parent: Group, frame: Members) {
  for (const z of [-11, -20, -29]) {
    const vessel = new Mesh(new SphereGeometry(3.45, 32, 24),
      new MeshStandardMaterial({ color: ivory, metalness: 0.27, roughness: 0.37 }));
    vessel.position.set(-24, 4.5, z);
    parent.add(vessel);
    const band = new Mesh(new CylinderGeometry(3.47, 3.47, 0.32, 32, 1, true),
      new MeshStandardMaterial({ color: z === -20 ? red : 0x407598 }));
    band.position.copy(vessel.position);
    parent.add(band);
    for (const dx of [-2, 2]) for (const dz of [-2, 2]) {
      frame.add(steel, [0.32, 3.5, 0.32], [-24 + dx, 1.75, z + dz]);
    }
    frame.add(ivory, [4, 0.26, 0.26], [-22, 1.2, z]);
  }
  frame.add(ivory, [0.3, 0.3, 26], [-20, 1.2, -16]);
  frame.add(ivory, [15, 0.3, 0.3], [-12.5, 1.2, -3]);
  for (let x = -20; x <= -6; x += 2) frame.add(steel, [0.26, 1, 0.8], [x, 0.5, -3]);
}

export class CapePadSite extends Group {
  readonly clamps: Group[] = [];
  readonly umbilical = new Group();
  private readonly vapor: Sprite[] = [];
  private swing = 0;
  private clock = 0;

  constructor(time: TimeOfDay) {
    super();
    this.name = LAUNCH_SITES.cape.name;
    const frame = new Members();
    const apron = new Members();
    serviceTower(frame);
    tankFarm(this, frame);
    apron.add(0x242226, [28, 0.1, 2.6], [0, 0.05, 0]);
    for (const side of [-1, 1]) {
      for (let i = -3; i <= 3; i++) {
        apron.add(i % 2 ? 0xa79e92 : 0xb2a99d, [3.98, PAD_DECK_M, 9], [i * 4, 0.6, side * 5.8]);
      }
      frame.add(dark, [28, 0.35, 0.24], [0, 1.03, side * 1.35]);
      frame.add(safety, [28, 0.02, 0.15], [0, 1.21, side * 1.65]);
      frame.add(steel, [0.22, 9.7, 0.22], [side * 10, 4.85, 7]);
      frame.add(dark, [1.3, 0.7, 0.44], [side * 10, 9.75, 7]);
      lamp(this, [side * 10, 9.75, 6.72], side === 1 ? 0xffad58 : 0xabdbff, time === 'twilight' ? 580 : 0);
      for (const sign of [-1, 1]) {
        const clamp = new Group();
        clamp.position.set(sign * 0.85, PAD_DECK_M, side * 1.46);
        const jaw = new Members();
        jaw.add(dark, [0.4, 1.2, 0.42], [0, 0.6, 0]);
        jaw.add(red, [0.29, 0.3, 1.34], [-sign * 0.24, 1.1, -side * 0.53], [0, side * sign * 0.42, 0]);
        jaw.build(clamp, 'Hold-down jaw');
        this.clamps.push(clamp);
        this.add(clamp);
      }
    }
    for (let i = 0; i < 340; i++) {
      const a = i * 2.4, r = 34 + (i % 17) * 2.9;
      for (const tilt of [-0.45, 0, 0.45]) {
        frame.add(i % 3 ? 0x84803c : 0x526537, [0.14, 1 + 0.32 * Math.sin(i), 0.11],
          [r * Math.sin(a), 0.4, r * Math.cos(a)], [tilt, a, tilt]);
      }
    }
    apron.build(this, 'Flame trench and concrete expansion joints', 0);
    frame.build(this, 'Range steelwork and sea oats');
    const arm = new Members();
    arm.add(steel, [4, 0.26, 0.45], [2, 0, 0]);
    arm.add(ivory, [4, 0.13, 0.16], [2, 0.2, 0]);
    arm.add(red, [0.25, 0.54, 0.5], [3.9, 0, 0]);
    arm.build(this.umbilical, 'Cryogenic service arm');
    this.umbilical.position.set(-4, 11.7, -2);
    this.add(this.umbilical);
    const mist = new SpriteNodeMaterial({ depthWrite: false, color: 0xe8f7ff });
    mist.opacityNode = smoothstep(0, 0.5, uv().sub(0.5).length()).oneMinus().mul(0.27);
    for (let i = 0; i < 18; i++) {
      const puff = new Sprite(mist);
      this.vapor.push(puff);
      this.add(puff);
    }
    this.animatePad(true, 0);
  }

  private animatePad(attached: boolean, dtSec: number) {
    this.clock += dtSec;
    this.swing = attached ? 0 : Math.min(1, this.swing + dtSec * 2.5);
    this.umbilical.rotation.y = -Math.atan(0.5) + this.swing * 1.6;
    for (const clamp of this.clamps) clamp.rotation.x = Math.sign(clamp.position.z) * this.swing * 1.45;
    this.vapor.forEach((puff, i) => {
      const age = (this.clock * 0.42 + i / this.vapor.length) % 1;
      puff.visible = attached;
      puff.position.set(-0.4 + age * 3, 11.9 - age * 1.4 + age * Math.sin(i), 0.2 + age * (2 + Math.cos(i)));
      puff.scale.setScalar(0.25 + 2.1 * Math.sin(age * Math.PI));
    });
  }

  update(snapshot: SimSnapshot, dtSec: number) {
    this.animatePad(snapshot.clampsAttached, dtSec);
  }
}

const runwayRadius = EARTH_BODY.radiusM + LAUNCH_SITES.desert.elevationM;
function surfaceY(x: number) { return -x * x / (2 * runwayRadius); }

function runway(length: number) {
  const geometry = new PlaneGeometry(length, 60, 180, 1).rotateX(-Math.PI / 2).translate(length / 2 - 65, 0, 0);
  const coords = geometry.getAttribute('position');
  for (let i = 0; i < coords.count; i++) coords.setY(i, surfaceY(coords.getX(i)) + 0.016);
  geometry.computeVertexNormals();
  const material = new MeshStandardNodeMaterial({ roughness: 0.92 });
  const x = positionLocal.x.add(65);
  const z = positionLocal.z.abs();
  const grit = mx_noise_float(positionLocal.xz.mul(2)).mul(0.038);
  const streak = mx_noise_float(positionLocal.xz.mul(vec2(0.025, 2))).mul(0.05);
  const track = smoothstep(0.1, 1.6, z.sub(2.4).abs()).oneMinus().mul(0.074);
  const concrete = vec3(0.26, 0.233, 0.194).add(grit).add(streak).sub(track);
  const edge = smoothstep(28, 28.05, z).mul(smoothstep(28.45, 28.5, z).oneMinus());
  const dash = smoothstep(0.24, 0.29, z).oneMinus().mul(x.div(44).fract().step(0.58).oneMinus());
  const threshold = x.min(x.negate().add(length));
  const bars = smoothstep(2, 2.1, threshold).mul(smoothstep(29, 29.1, threshold).oneMinus())
    .mul(z.div(3.7).fract().step(0.52)).mul(smoothstep(25, 25.1, z).oneMinus());
  material.colorNode = mix(concrete, vec3(0.86, 0.82, 0.68).add(grit), edge.max(dash).max(bars));
  const strip = new Mesh(geometry, material);
  strip.name = 'Dry lakebed • painted runway';
  strip.receiveShadow = true;
  return strip;
}

function distanceMarker(frame: Members, x: number, z: number, km: number) {
  const y = surfaceY(x) + 1;
  frame.add(dark, [0.2, 2, 1.8], [x, y, z]);
  // Seven-segment countdown, facing arriving aircraft.
  const strokes = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc'][km]!;
  for (const letter of strokes) {
    const index = 'agd'.indexOf(letter);
    if (index >= 0) frame.add(ivory, [0.03, 0.13, 0.85], [x - 0.11, y + 0.73 * (1 - index), z]);
    else frame.add(ivory, [0.03, 0.73, 0.13],
      [x - 0.11, y + ('fb'.includes(letter) ? 0.36 : -0.36), z + ('bc'.includes(letter) ? 0.4 : -0.4)]);
  }
}

export class DesertRunwaySite extends Group {
  private readonly sock = new Group();
  private readonly beacon;

  constructor() {
    super();
    const site = LAUNCH_SITES.desert;
    this.name = site.name;
    const field = new Group();
    field.rotation.y = MathUtils.degToRad(90 - site.headingDeg);
    this.add(field);
    const length = site.runwayLengthM!;
    field.add(runway(length));
    const frame = new Members();
    for (const side of [-1, 1]) {
      for (let km = 0; km <= 4; km++) distanceMarker(frame, length - 65 - km * 1000, side * 34, km);
      for (let x = -60; x < length - 65; x += 60) {
        frame.add(steel, [0.12, 0.48, 0.12], [x, surfaceY(x) + 0.24, side * 30]);
        frame.add(ivory, [0.27, 0.15, 0.27], [x, surfaceY(x) + 0.52, side * 30]);
      }
    }
    const rose = new Mesh(new RingGeometry(9.76, 10, 80), new MeshStandardMaterial({ color: dark }));
    rose.rotation.x = -Math.PI / 2;
    rose.position.set(25, 0.033, -48);
    field.add(rose);
    for (let i = 0; i < 16; i++) {
      const a = tau * i / 16, size = i % 4 ? 2 : 9;
      frame.add(i === 0 ? red : dark, [i % 4 ? 0.17 : 0.58, 0.018, size],
        [25 - (10 - size / 2) * Math.sin(a), 0.04, -48 - (10 - size / 2) * Math.cos(a)], [0, a, 0]);
    }
    for (const x of [85, 170]) {
      frame.add(steel, [60, 13, 34], [x, 6.5, -110]);
      frame.add(dark, [49, 11, 0.6], [x, 5.5, -92.9]);
      for (const side of [-1, 1]) {
        frame.add(0xbabcb5, [32, 0.55, 37], [x + 15 * side, 15.5, -110], [0, 0, -0.18 * side]);
      }
      for (let dx = -28; dx <= 28; dx += 4) frame.add(ivory, [0.23, 12, 0.4], [x + dx, 6, -92.5]);
    }
    frame.add(red, [0.18, 6, 0.18], [14, 3, 34]);
    this.sock.position.set(14, 5.7, 34);
    field.add(this.sock);
    for (let i = 0; i < 5; i++) {
      const shape = new CylinderGeometry(0.52 - i * 0.06, 0.46 - i * 0.06, 0.7, 16, 1, true);
      const stripe = new Mesh(shape, new MeshStandardMaterial({ color: i % 2 ? ivory : red }));
      stripe.rotation.z = Math.PI / 2;
      stripe.position.x = 0.35 + 0.7 * i;
      this.sock.add(stripe);
    }
    this.beacon = lamp(field, [14, 6.1, 34], 0xff3711, 0);
    frame.build(field, 'Runway distance boards, compass and hangars');
  }

  update(snapshot: SimSnapshot) {
    const t = snapshot.simTimeSec;
    this.sock.rotation.set(0, 0.42 + 0.18 * Math.sin(t * 1.7), -0.21 + Math.sin(t * 4) * 0.07);
    this.beacon.material.color.setScalar(0.12 + 5 * Math.max(0, Math.cos(4 * t)) ** 12).multiply(new Color(0xff3216));
  }
}
