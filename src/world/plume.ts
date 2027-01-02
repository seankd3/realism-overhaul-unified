import { AdditiveBlending, BoxGeometry, MathUtils, Mesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { Fn, Loop, cameraPosition, float, mix, modelWorldMatrixInverse, positionLocal,
  smoothstep, step, uniform, vec3, vec4 } from 'three/tsl';
import type { EngineSpec } from '../contracts/hardware.ts';
import type { SimSnapshot } from '../contracts/sim.ts';
import { EARTH_BODY } from '../data/worlds.ts';

// Artistic envelope in nozzle radii. Continuous down to zero pressure.
export function plumeExpansionRatio(ambientPressurePa: number) {
  const fraction = MathUtils.clamp(ambientPressurePa / EARTH_BODY.seaLevelPressurePa, 0, 1);
  return 1 + 8 * (1 - Math.pow(fraction, 0.22));
}

/** Local origin is the nozzle exit. Gas travels down the negative body Z axis. */
export class ExhaustPlume extends Mesh<BoxGeometry, MeshBasicNodeMaterial> {
  private readonly vacuum = uniform(0);
  private readonly power = uniform(0);
  private readonly clock = uniform(0);
  private engine: EngineSpec;

  constructor(engine: EngineSpec) {
    const material = new MeshBasicNodeMaterial({
      transparent: true, blending: AdditiveBlending, depthWrite: false,
    });
    super(new BoxGeometry(2, 2, 1).translate(0, 0, -0.5), material);
    this.engine = engine;
    this.name = 'Exhaust • ' + engine.name;
    this.visible = false;
    const jet = engine.kind === 'jet';
    material.fragmentNode = Fn(() => {
      // Integrate emissivity along each ray inside the scaled bounding box.
      const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz;
      const dir = positionLocal.sub(eye).normalize();
      const farFace = step(vec3(0), dir).mul(2).sub(1).mul(vec3(1, 1, 0.5)).sub(vec3(0, 0, 0.5));
      const exit = farFace.sub(positionLocal).abs().div(dir.abs().max(0.00001));
      const path = exit.x.min(exit.y).min(exit.z);
      const samples = 20;
      const sum = vec3(0).toVar();
      const rare = this.vacuum;
      const flame = jet ? vec3(0.31, 0.33, 1) : vec3(1, 0.26, 0.047);
      const core = jet ? vec3(1.4, 0.76, 0.45) : vec3(1.9, 1.24, 0.71);
      Loop(samples, ({ i }) => {
        const p = positionLocal.add(dir.mul(path).mul(float(i).add(0.5).div(samples)));
        const t = p.z.negate().saturate();
        const ripple = t.mul(76).sub(this.clock.mul(24)).add(p.y.mul(8)).sin().mul(t).mul(0.05);
        const wave = t.mul(jet ? 23 : 34).add(ripple).sin().abs();
        const throat = float(jet ? 0.61 : 0.32).div(rare.mul(8).add(1));
        const width = mix(throat, 0.96, t.sqrt()).add(ripple);
        const radius = p.xy.length().div(width.max(0.01));
        const stream = radius.mul(radius).mul(-4.5).exp().mul(smoothstep(0.85, 1, radius).oneMinus());
        const diamond = radius.mul(1.9).sub(wave).abs();
        const shock = smoothstep(0.01, 0.25, diamond).oneMinus().mul(rare.oneMinus());
        const inner = radius.mul(radius).mul(-15).exp().mul(t.mul(-5).exp());
        const glow = mix(flame, vec3(0.39, 0.54, 1), rare).mul(stream);
        const hot = core.mul(inner.mul(4).add(stream.mul(shock).mul(2.5)));
        sum.addAssign(glow.add(hot).mul(t.oneMinus().pow(1.6)));
      });
      const energy = path.mul(this.power).mul(rare.mul(-0.82).add(1)).mul(5 / samples);
      return vec4(sum.mul(energy), 1);
    })();
  }

  setEngine(engine: EngineSpec) {
    this.engine = engine;
    this.name = 'Exhaust • ' + engine.name;
  }

  update(snap: SimSnapshot, ambientPressurePa: number) {
    this.visible = snap.thrustN > 0;
    if (!this.visible) return;
    const jet = this.engine.kind === 'jet';
    const expansion = jet ? 1 : plumeExpansionRatio(ambientPressurePa);
    const power = MathUtils.clamp(snap.thrustN / this.engine.maxThrustVacN, 0, 1);
    // SimCore reports lower specific impulse when the afterburner is lit.
    const burner = jet ? MathUtils.clamp(1 - snap.ispS / this.engine.ispSLS, 0, 1) : 0;
    const radius = Math.sqrt(this.engine.exitAreaM2 / Math.PI);
    const spread = radius * (jet ? 1.65 : 3.1) * expansion;
    const length = radius * (jet ? 3 + 29 * burner : 69 + 4 * expansion) * Math.sqrt(power);
    this.scale.set(spread, spread, length);
    this.vacuum.value = (expansion - 1) / 8;
    this.power.value = power * (jet ? 0.1 + 2.8 * burner : 1.65);
    this.clock.value = snap.simTimeSec;
  }
}
