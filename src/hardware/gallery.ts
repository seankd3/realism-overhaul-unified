import * as THREE from 'three/webgpu';
import type { TimeOfDay } from '../contracts/scenes.ts';
import { SOUNDING_0, XPLANE_0 } from '../data/craft.ts';
import { MATERIAL_IDS, MATERIALS } from '../data/materials.ts';
import { band, batchRigid, block, group, ring, shell } from './geometry.ts';
import { buildVesselMesh } from './vesselBuilder.ts';

/** Front is +Z. Frame the 20 m plinth looking at (0, 2.4, 0) from above the sample rail. */
export function buildGalleryStage(time: TimeOfDay = 'day') {
  const stage = new THREE.Group();
  stage.name = 'gallery';
  const twilight = time === 'twilight';
  const plinth = group(stage, 'plinth');
  block(plinth, 'carbon', [19.6, 0.31, 12.6], [0, 0.155, 0]);
  block(plinth, 'al-bare', [20, 0.09, 13], [0, 0.355, 0]);
  block(plinth, 'paint-black', [19.92, 0.075, 12.92], [0, 0.4375, 0]);
  const deck = 0.475;
  block(plinth, 'paint-black', [18.7, 0.38, 1.55], [0, deck + 0.19, 5.39]);
  block(plinth, 'al-bare', [18.72, 0.045, 1.57], [0, deck + 0.39, 5.39]);
  const jet = buildVesselMesh(XPLANE_0);
  jet.rotation.y = 1.17;
  jet.position.set(-0.45, deck + XPLANE_0.gearHeightM, -0.28);
  stage.add(jet);

  const rocket = buildVesselMesh(SOUNDING_0);
  rocket.rotation.y = -Math.PI / 2;
  rocket.position.set(0.9, 4.37, -4.75);
  stage.add(rocket);
  for (const x of [-3.35, 4.3]) {
    block(plinth, 'paint-black', [0.39, 3.31, 0.48], [x, deck + 1.655, -4.75]);
    block(plinth, 'al-bare', [1.19, 0.15, 1.36], [x, deck + 0.075, -4.75]);
    block(plinth, 'stainless', [0.48, 0.12, 0.9], [x, 3.77, -4.75]);
  }
  const samples = group(stage, 'samples');
  MATERIAL_IDS.forEach((id, i) => {
    const x = (i - (MATERIAL_IDS.length - 1) / 2) * 1.78;
    const sample = group(samples, id, x, deck + 1.12, 5.39);
    sample.rotation.x = -Math.PI / 2;
    sample.userData.materialId = id;
    const body = shell(sample, id, [[0.52, -0.72], [0.52, 0.53], [0.515, 0.58],
      [0.48, 0.62], [0.43, 0.64], [0, 0.64]]);
    body.name = MATERIALS[id].name;
    band(sample, 'nozzle-alloy', 0.51, -0.69, 0.14, 0.08);
    ring(sample, 'stainless', 0.522, 0.018, 0.51);
    ring(sample, 'stainless', 0.522, 0.018, -0.54);
    batchRigid(sample);
    stationNumber(plinth, x, i + 1);
  });
  batchRigid(plinth);

  // Paired warm and cool raking lights pick up brushed metal and foil at grazing angles.
  for (const side of [-1, 1]) {
    const light = new THREE.PointLight(side < 0 ? 0xffce98 : 0xb3dfff, twilight ? 145 : 90, 23);
    light.position.set(side * 6, 5.7, 7);
    stage.add(light);
  }
  const rim = new THREE.DirectionalLight(twilight ? 0xff984e : 0xfff1de, twilight ? 1.5 : 2.1);
  rim.position.set(-4, 5, -6);
  stage.add(rim, rim.target);
  return stage;
}

// Recessed rail station numbers, built from the same seven stamped strokes.
function stationNumber(rail: THREE.Group, x: number, number: number) {
  const digits = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg', 'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];
  const strokes = [[0, 1], [1, 0.5], [1, -0.5], [0, -1], [-1, -0.5], [-1, 0.5], [0, 0]] as const;
  for (const [i, digit] of [...String(number).padStart(2, '0')].entries()) {
    for (const letter of digits[Number(digit)]!) {
      const [dx, dy] = strokes[letter.charCodeAt(0) - 97]!;
      block(rail, 'paint-white', dx ? [0.018, 0.075, 0.008] : [0.082, 0.018, 0.008],
        [x + (i - 0.5) * 0.152 + dx * 0.049, 0.665 + dy * 0.094, 6.166]);
    }
  }
}
