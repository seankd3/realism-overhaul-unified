import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { serveDist } from './server.mjs';

const output = new URL('../../artifacts/playtest/', import.meta.url);
const viewport = { width: 1600, height: 900 };
const allowFallback = process.env.KARMAN_ALLOW_WEBGL_FALLBACK === '1';

const report = {
  startedAt: new Date().toISOString(),
  viewport,
  mode: allowFallback ? 'fallback-smoke' : 'webgpu-acceptance',
  passed: false,
  steps: [
    'ops-globe-fog',
    'flight-map-fog',
    'docking-approach',
    'docking-capture',
  ].map(name => ({ name, status: 'pending', checks: [], captures: [], browserErrors: [] })),
};

function check(step, name, passed) {
  step.checks.push({ name, passed: Boolean(passed) });
  if (!passed) throw Error(`[${step.name}] ${name}`);
}

async function inspectPng({ encoded, requireCanvas }) {
  const image = new Image();
  image.src = 'data:image/png;base64,' + encoded;
  await image.decode();
  let x = 0, y = 0, width = image.width, height = image.height;
  if (requireCanvas) {
    const canvas = document.querySelector('canvas');
    if (!canvas?.width || !canvas.height || !canvas.checkVisibility({ opacityProperty: true })) {
      throw Error('Missing or hidden viewport canvas');
    }
    const rect = canvas.getBoundingClientRect();
    x = rect.x; y = rect.y; width = rect.width; height = rect.height;
    if (width < 1 || height < 1 || x < 0 || y < 0 ||
        x + width > image.width + 1 || y + height > image.height + 1) {
      throw Error('Canvas outside screenshot');
    }
  }
  const ctx = new OffscreenCanvas(96, 54).getContext('2d');
  ctx.drawImage(image, x + width * 0.15, y + height * 0.15, width * 0.7, height * 0.7, 0, 0, 96, 54);
  const pixels = ctx.getImageData(0, 0, 96, 54).data;
  const rgb = [0, 0, 0];
  const luma = [];
  for (let i = 0; i < pixels.length; i += 4) {
    for (let j = 0; j < 3; j++) rgb[j] += pixels[i + j];
    luma.push(0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]);
  }
  luma.sort((a, b) => a - b);
  const spread = luma[Math.floor(luma.length * 0.99)] - luma[Math.floor(luma.length * 0.01)];
  return { width, height, meanRgb: rgb.map(sum => sum / luma.length), lumaSpread: spread };
}

async function waitFrames(page, count = 2) {
  const start = await page.evaluate(() => window.__karman?.frameCount ?? 0);
  await page.waitForFunction(target => (window.__karman?.frameCount ?? 0) >= target, start + count, { timeout: 20_000 });
}

async function verifyBackend(page, step, expectedScene) {
  await page.waitForFunction(
    scene => Boolean(window.__karman && window.__karman.route.scene === scene && window.__karman.frameCount > 1),
    expectedScene,
    { timeout: 30_000 },
  );
  const info = await page.evaluate(() => ({
    scene: window.__karman.route.scene,
    backend: window.__karman.backend,
    frameCount: window.__karman.frameCount,
  }));
  step.backend = info.backend === 'webgl' ? 'webgl2' : info.backend;
  check(step, `loaded scene=${expectedScene}`, info.scene === expectedScene);
  check(
    step,
    'WebGPU active (unless fallback smoke requested)',
    info.backend === 'webgpu' || (allowFallback && info.backend === 'webgl'),
  );
}

async function assertNoHudOverlap(page, step, selectors) {
  const result = await page.evaluate(sels => {
    const rects = sels.map(sel => {
      const el = document.querySelector(sel);
      if (!el || !el.checkVisibility({ opacityProperty: true })) return { sel, missing: true, rect: null };
      const r = el.getBoundingClientRect();
      return { sel, missing: false, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } };
    });
    const overlaps = [];
    for (let i = 0; i < rects.length; i++) {
      const a = rects[i].rect;
      if (!a) continue;
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j].rect;
        if (!b) continue;
        const eps = 1;
        if (!(a.right <= b.left + eps || a.left >= b.right - eps || a.bottom <= b.top + eps || a.top >= b.bottom - eps)) {
          overlaps.push(`${rects[i].sel} overlaps ${rects[j].sel}`);
        }
      }
    }
    return { missing: rects.filter(r => r.missing).map(r => r.sel), overlaps };
  }, selectors);
  check(step, `all HUD panels visible (${selectors.join(', ')})`, result.missing.length === 0);
  check(step, `zero HUD bounding-box overlap (${result.overlaps.join('; ') || 'clean'})`, result.overlaps.length === 0);
}

async function capture(page, step, name, requireCanvas = true) {
  await waitFrames(page, 2);
  const file = name + '.png';
  const png = await page.screenshot({ path: fileURLToPath(new URL(file, output)), timeout: 20_000 });
  const stats = await page.evaluate(inspectPng, { encoded: png.toString('base64'), requireCanvas });
  step.captures.push({ file, ...stats });
  check(step, `${file} has visible detail`, stats.lumaSpread > 5);
  return stats;
}

let server, browser, base, currentStep;
let interrupt;
const stopped = new Promise((_, reject) => { interrupt = reject; });
stopped.catch(() => {});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(sig, () => interrupt(Error(sig)));
}
process.on('unhandledRejection', interrupt);

await mkdir(output, { recursive: true });
try {
  if (!process.env.KARMAN_URL) server = await serveDist();
  base = process.env.KARMAN_URL || server.url;
  const { chromium } = await import('playwright');
  const headed = process.env.KARMAN_HEADED === '1';
  browser = await chromium.launch({
    headless: !headed,
    executablePath: process.env.CHROME_PATH || undefined,
    channel: process.env.CHROME_PATH ? undefined : 'chromium',
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    args: [
      ...(headed ? [] : ['--use-gl=angle', '--use-angle=vulkan']),
      '--enable-features=Vulkan', '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist', '--no-sandbox',
    ],
  });
  report.chromium = browser.version();

  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, colorScheme: 'dark' });
  const failBrowser = error => {
    if (currentStep) currentStep.browserErrors.push(error.stack ?? String(error));
    interrupt(error);
  };
  page.on('pageerror', failBrowser);
  page.on('crash', () => failBrowser(Error('Chromium page crashed')));
  page.on('console', msg => {
    if (msg.type() === 'error') failBrowser(Error('console.error: ' + msg.text()));
  });

  const runLoop = async () => {
    // 1. Mission Control Seamless 3D Globe with Exploration Fog, Living Weather & Countdown
    currentStep = report.steps[0];
    console.log('Slice 6 [1/4] Mission Control 3D Seamless Globe & Exploration Fog');
    await page.goto(new URL('?scene=ops&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'ops');
    const opsInfo = await page.evaluate(() => {
      const ws = window.__karman.workspace;
      const exp = ws.getExploration();
      const covText = document.querySelector('[data-ops="coverage"]')?.textContent ?? '';
      const covNumeric = Number.parseFloat(covText);
      const wxText = document.querySelector('[data-ops="wx-wind"]')?.textContent ?? '';
      const cdText = document.querySelector('[data-ops="cd-phase"]')?.textContent ?? '';
      return {
        worldId: ws.getWorldId(),
        aureliaRegions: exp.worlds.aurelia.regions.length,
        covText,
        covNumeric,
        wxText,
        cdText,
        weatherTier: ws.getWeatherReport().intelTier,
        countdownPhase: ws.getCountdownState().phase,
      };
    });
    currentStep.ops = opsInfo;
    check(
      currentStep,
      'Aurelia Exploration Fog active with initial hub coverage > 0',
      opsInfo.worldId === 'aurelia'
        && opsInfo.aureliaRegions >= 2
        && opsInfo.covText !== '0.0%'
        && opsInfo.covText !== '0.00%'
        && Number.isFinite(opsInfo.covNumeric)
        && opsInfo.covNumeric > 0,
    );
    check(currentStep, 'Living Weather & Launch Director Countdown strip visible', opsInfo.wxText.includes('m/s') && opsInfo.cdText === 'IDLE');
    await assertNoHudOverlap(page, currentStep, ['.km-ops-topbar', '.km-ops-deck', '.km-ops-bottom']);
    await capture(page, currentStep, 'ops-globe-fog', true);
    currentStep.status = 'passed';

    // 2. Active Flight 3D Orbital Map with Globe Exploration Fog
    currentStep = report.steps[1];
    console.log('Slice 6 [2/4] Active Flight 3D Map + Globe Exploration Fog');
    await page.goto(new URL('?scene=flight&site=desert&craft=xplane-0&autostart=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'flight');
    await page.waitForFunction(() => Boolean(window.__karman?.getSnapshot?.() && window.__karman?.stepAutostart), { timeout: 20_000 });
    const flightSnap = await page.evaluate(() => window.__karman.stepAutostart(25));
    await waitFrames(page, 2);
    check(currentStep, 'X-Plane airborne under autostart', Boolean(flightSnap && flightSnap.heightAboveSurfaceM > 20));
    await page.keyboard.press('KeyM');
    await waitFrames(page, 3);
    const mapInfo = await page.evaluate(() => ({
      mapActive: window.__karman.workspace.isMapActive(),
      fogAttached: window.__karman.workspace.isGlobeOverlayAttached(),
      explorationLine: document.querySelector('[data-map="exploration"]')?.textContent ?? '',
      commsText: document.querySelector('[data-fc="comms"]')?.textContent ?? '',
    }));
    currentStep.flightMap = mapInfo;
    check(currentStep, 'KeyM activates 3D Orbital Map with GlobeOverlayRig attached', mapInfo.mapActive === true && mapInfo.fogAttached === true);
    check(currentStep, 'Map banner shows Control Center & Aurelia Exploration status', mapInfo.explorationLine.includes('AURELIA EXPLORED'));
    await assertNoHudOverlap(page, currentStep, ['.km-hud .km-tools', '.km-hud nav', '.km-map-banner', '.km-instruments']);
    await capture(page, currentStep, 'flight-map-fog', true);
    currentStep.status = 'passed';

    // 3. 6-DOF Orbital Docking Approach (Station + Chaser + Radar Corridor + COAS Reticle)
    currentStep = report.steps[2];
    console.log('Slice 6 [3/4] 6-DOF Orbital Docking Approach');
    await page.goto(new URL('?scene=docking', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'docking');
    const approachInfo = await page.evaluate(() => {
      const snap = window.__karman.workspace.getSnapshot();
      const coasVisible = Boolean(document.querySelector('.km-dock-coas svg')?.checkVisibility({ opacityProperty: true }));
      return {
        mode: snap.mode,
        rangeM: snap.rangeM,
        radarCorridorVisible: snap.radarCorridorVisible,
        captureState: snap.captureState,
        coasVisible,
      };
    });
    currentStep.dockingApproach = approachInfo;
    check(currentStep, 'Radar Corridor cone and COAS reticle visible on approach', approachInfo.radarCorridorVisible === true && approachInfo.coasVisible === true && approachInfo.rangeM > 10);
    await assertNoHudOverlap(page, currentStep, ['.km-dock-topbar', '.km-dock-panel', '.km-dock-bottom']);
    await capture(page, currentStep, 'docking-approach', true);
    currentStep.status = 'passed';

    // 4. 6-DOF Orbital Docking Capture (Auto-Dock Glide-Slope -> Hard Docked)
    currentStep = report.steps[3];
    console.log('Slice 6 [4/4] 6-DOF Orbital Docking Capture');
    const captureInfo = await page.evaluate(() => {
      const snap = window.__karman.workspace.stepAutoDock();
      const badgeText = document.querySelector('[data-dock="status-badge"]')?.textContent ?? '';
      return {
        captureState: snap.captureState,
        rangeM: snap.rangeM,
        rcsPropellantKg: snap.rcsPropellantKg,
        rcsPropellantCapacityKg: snap.rcsPropellantCapacityKg,
        badgeText,
      };
    });
    await waitFrames(page, 3);
    currentStep.dockingCapture = captureInfo;
    check(currentStep, 'Auto-Dock reaches hard-docked capture state', captureInfo.captureState === 'hard-docked');
    check(currentStep, 'RCS monopropellant consumed during rendezvous', captureInfo.rcsPropellantKg < captureInfo.rcsPropellantCapacityKg);
    check(currentStep, 'HARD DOCKED badge visible', captureInfo.badgeText === 'HARD DOCKED');
    await assertNoHudOverlap(page, currentStep, ['.km-dock-topbar', '.km-dock-panel', '.km-dock-bottom']);
    await capture(page, currentStep, 'docking-capture', true);
    currentStep.status = 'passed';
  };

  await Promise.race([runLoop(), stopped]);
  await Promise.race([page.close(), stopped]);
  for (const step of report.steps) {
    check(step, 'no browser errors', step.browserErrors.length === 0);
  }
  report.passed = true;
} catch (error) {
  report.error = error?.stack ?? String(error);
  if (currentStep) {
    currentStep.status = 'failed';
    if (!currentStep.checks.some(c => !c.passed)) {
      currentStep.checks.push({ name: error?.message ?? String(error), passed: false });
    }
  }
  console.error(report.error);
  process.exitCode = 1;
} finally {
  const cleanup = await Promise.allSettled([browser?.close(), server?.close()]);
  for (const result of cleanup) {
    if (result.status === 'rejected') {
      report.cleanupError = String(result.reason);
      report.passed = false;
      process.exitCode = 1;
    }
  }
  report.finishedAt = new Date().toISOString();
  await writeFile(new URL('slice6-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
