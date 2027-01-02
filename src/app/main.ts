import { WebGLRenderer } from 'three';
import { ACESFilmicToneMapping, PerspectiveCamera, Scene, WebGPURenderer } from 'three/webgpu';
import type { FlightReply, GameSessionSnapshot, SceneRoute, SimSnapshot } from '../contracts/index.ts';
import { mountScene } from './scenes.ts';
import { loadSession, resolveAppRoute } from './sessionHost.ts';

interface Inspection {
  readonly route: SceneRoute;
  readonly backend: 'webgpu' | 'webgl';
  readonly frameCount: number;
  getSnapshot(): SimSnapshot | null;
  getWorkerFrame(): FlightReply | null;
  minimumClearanceM(): number;
  stepAutostart?: (seconds: number) => Promise<SimSnapshot>;
  session(): GameSessionSnapshot;
  readonly workspace: unknown;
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
  const route = resolveAppRoute(location.search);
  let session = loadSession(route);

  const { renderer, backend } = await createRenderer();
  console.info('[Karman] renderer', backend === 'webgpu' ? 'WebGPU' : 'WebGL2', 'scene', route.scene);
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

  const mounted = await mountScene({
    route,
    backend,
    root,
    canvas,
    scene,
    camera,
    getSession: () => session,
    setSession: next => { session = next; },
  });
  if (!mounted.render3d) canvas.style.display = 'none';

  let frameCount = 0;
  window.__karman = {
    route,
    backend,
    get frameCount() { return frameCount; },
    getSnapshot: () => mounted.getSnapshot(),
    getWorkerFrame: () => mounted.getWorkerFrame(),
    minimumClearanceM: () => mounted.minimumClearanceM(),
    session: () => session.getSnapshot(),
    workspace: mounted.workspace,
    ...(mounted.stepAutostart && { stepAutostart: mounted.stepAutostart }),
  };

  let lastMs: number | undefined;
  let frame = 0;
  function render(now: number) {
    const seconds = lastMs === undefined ? 0 : Math.min(0.25, Math.max(0, now - lastMs) / 1000);
    lastMs = now;
    if (mounted.update(seconds)) {
      if (mounted.render3d) renderer.render(scene, camera);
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
    mounted.dispose();
    renderer.dispose();
  });
}

void boot().catch(error => {
  console.error('Karman failed to start', error);
  document.querySelector('#app')!.textContent = 'Unable to start Karman. Check WebGPU or WebGL2 support.';
});
