import { WebGLRenderer } from 'three';
import { ACESFilmicToneMapping, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu';
import { parseSceneRoute, type FlightReply, type SceneRoute, type SimSnapshot } from '../contracts/index.ts';
import { CRAFT_BLUEPRINTS } from '../data/craft.ts';
import { ExperienceController } from '../experience/index.ts';
import { buildGalleryStage, buildVesselMesh } from '../hardware/index.ts';
import { createWorldScene } from '../world/index.ts';
import { createFlight } from './flight.ts';

interface Inspection {
  readonly route: SceneRoute;
  readonly backend: 'webgpu' | 'webgl';
  readonly frameCount: number;
  getSnapshot(): SimSnapshot | null;
  getWorkerFrame(): FlightReply | null;
  minimumClearanceM(): number;
  stepAutostart?: (seconds: number) => Promise<SimSnapshot>;
}

declare global {
  interface Window { __karman: Inspection }
}

async function createRenderer() {
  const options = { antialias: true, alpha: false };
  if (navigator.gpu) {
    try {
      const renderer = new WebGPURenderer({ ...options });
      await renderer.init();
      // Three can internally select WebGL2 if WebGPU adapter creation fails.
      if ('isWebGPUBackend' in renderer.backend) return { renderer, backend: 'webgpu' } as const;
      renderer.dispose();
    } catch (error) {
      console.warn('WebGPU initialization failed, switching to WebGL2', error);
    }
  }
  return { renderer: new WebGLRenderer(options), backend: 'webgl' } as const;
}

async function boot() {
  const root = document.querySelector<HTMLElement>('#app')!;
  const route = parseSceneRoute(location.search);
  const { renderer, backend } = await createRenderer();
  console.info('[Karman] renderer', backend === 'webgpu' ? 'WebGPU' : 'WebGL2');
  const canvas = renderer.domElement;
  root.append(canvas);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  const scene = new Scene();
  const camera = new PerspectiveCamera(48, 1, 0.15, 60_000);
  const resize = () => {
    const width = Math.max(1, root.clientWidth), height = Math.max(1, root.clientHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener('resize', resize);

  const world = createWorldScene(scene, route);
  const experience = new ExperienceController({ root, canvas, camera, route });
  const flight = route.scene === 'flight' ? createFlight(route, experience) : null;
  const vessel = flight ? buildVesselMesh(CRAFT_BLUEPRINTS[route.craft]) : null;
  if (vessel) world.craftFrame.add(vessel);
  else scene.add(buildGalleryStage(route.time));
  const updateFallback = backend === 'webgl'
    ? (await import('../world/webgl.ts')).enableWebGL(world, route, camera) : undefined;

  let frameCount = 0;
  let rendered: FlightReply | null = null;
  window.__karman = {
    route, backend,
    get frameCount() { return frameCount; },
    getSnapshot: () => rendered?.snapshot ?? null,
    getWorkerFrame: () => rendered,
    minimumClearanceM: () => rendered && vessel ? rendered.snapshot.heightAboveSurfaceM + vessel.minimumWorldY() : NaN,
    ...(flight?.stepAutostart && { stepAutostart: flight.stepAutostart }),
  };

  let lastMs: number | undefined, lastSimTime = 0;
  let frame = 0;
  function render(now: number) {
    const seconds = lastMs === undefined ? 0 : Math.min(0.25, Math.max(0, now - lastMs) / 1000);
    lastMs = now;
    flight?.advance(seconds);
    rendered = flight?.reply ?? null;
    const snapshot = rendered?.snapshot ?? null;
    if (snapshot && vessel) {
      const elapsed = Math.max(0, snapshot.simTimeSec - lastSimTime);
      lastSimTime = snapshot.simTimeSec;
      world.updateWorld(snapshot, elapsed);
      vessel.setControls(snapshot);
      vessel.setGearDeployment(snapshot.gearDown ? 1 : 0);
    }
    if (!flight || snapshot) {
      experience.update(snapshot, seconds);
      updateFallback?.(snapshot);
      renderer.render(scene, camera);
      frameCount++;
    }
    frame = requestAnimationFrame(render);
  }
  frame = requestAnimationFrame(render);
  document.addEventListener('visibilitychange', () => { lastMs = undefined; });
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    flight?.dispose();
    experience.dispose();
    world.dispose();
    renderer.dispose();
  });
}

void boot().catch(error => {
  console.error('Karman failed to start', error);
  document.querySelector('#app')!.textContent = 'Unable to start the flight lab. Check WebGPU or WebGL2 support.';
});
