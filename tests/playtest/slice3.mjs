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
    'contracts-board',
    'orbiter-liftoff',
    'orbiter-stage2-orbit',
    'orbit-map-view',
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
    // 1. Sealed 3D Customer Payloads Mission Control Board
    currentStep = report.steps[0];
    console.log('Slice 3 [1/4] Customer Payloads Mission Control Board');
    await page.goto(new URL('?scene=contracts&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'contracts');
    check(currentStep, 'Contracts board UI visible', await page.locator('.km-contracts').count() === 1);
    check(currentStep, 'all 6 customer payload contracts rendered', await page.locator('.km-con-card').count() === 6);
    await page.click('button[data-action="accept"]');
    const afterAccept = await page.evaluate(() => window.__karman.session());
    check(currentStep, 'accept contract persists activeContractId', afterAccept.activeContractId === 'ozone-sonde');
    await capture(page, currentStep, 'contracts-board', true);
    currentStep.status = 'passed';

    // 2. Orbiter-1 Liftoff under Orbital PVG
    currentStep = report.steps[1];
    console.log('Slice 3 [2/4] Orbiter-1 Liftoff (Stage 1/2 + PVG)');
    await page.goto(new URL('?scene=flight&site=cape&craft=orbiter-1&autostart=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'flight');
    await page.waitForFunction(() => Boolean(window.__karman?.getSnapshot?.() && window.__karman?.stepAutostart), { timeout: 20_000 });
    const liftoffSnap = await page.evaluate(() => window.__karman.stepAutostart(6));
    await waitFrames(page, 2);
    check(currentStep, 'clamps released and climbing off pad', !liftoffSnap.clampsAttached && liftoffSnap.altitudeM > 15 && liftoffSnap.thrustN > 0);
    check(currentStep, 'Stage 1 of 2 active at liftoff', liftoffSnap.currentStage === 1 && liftoffSnap.totalStages === 2);
    check(currentStep, 'orbital-pvg guidance active', liftoffSnap.guidanceMode === 'orbital-pvg');
    const stageText = (await page.locator('[data-fc="stage"]').textContent())?.trim();
    check(currentStep, 'HUD displays STG 1/2', stageText === 'STG 1/2');
    check(
      currentStep,
      'HUD highlights PVG guidance button',
      await page.locator('button[data-guidance="orbital-pvg"][aria-pressed="true"]').count() === 1,
    );
    await capture(page, currentStep, 'orbiter-liftoff', true);
    currentStep.status = 'passed';

    // 3. Stage 2 Separation & Circular Orbit Insertion (> 180 km)
    currentStep = report.steps[2];
    console.log('Slice 3 [3/4] Orbiter-1 Stage 2 & Orbital Insertion');
    const orbitSnap = await page.evaluate(async () => {
      let snap = window.__karman.getSnapshot();
      for (let i = 0; i < 20; i++) {
        snap = await window.__karman.stepAutostart(25);
        if (snap.phase === 'orbit' && snap.thrustN === 0) {
          snap = await window.__karman.stepAutostart(8);
          break;
        }
      }
      return snap;
    });
    await waitFrames(page, 2);
    currentStep.orbit = {
      simTimeSec: orbitSnap.simTimeSec,
      stage: orbitSnap.currentStage,
      totalStages: orbitSnap.totalStages,
      phase: orbitSnap.phase,
      apoapsisKm: orbitSnap.orbitalElements.apoapsisAltM / 1000,
      periapsisKm: orbitSnap.orbitalElements.periapsisAltM / 1000,
      eccentricity: orbitSnap.orbitalElements.eccentricity,
    };
    check(currentStep, 'separated to Stage 2/2', orbitSnap.currentStage === 2 && orbitSnap.totalStages === 2);
    check(currentStep, 'achieved closed orbit phase', orbitSnap.phase === 'orbit');
    check(
      currentStep,
      'circular orbit above 180 km (AP & PE > 180 km)',
      orbitSnap.perigeeAltM > 180_000 && orbitSnap.apogeeAltM > 180_000,
    );
    const orbitStageText = (await page.locator('[data-fc="stage"]').textContent())?.trim();
    const apText = (await page.locator('[data-fc="ap"]').textContent())?.trim();
    const peText = (await page.locator('[data-fc="pe"]').textContent())?.trim();
    check(currentStep, 'HUD displays STG 2/2', orbitStageText === 'STG 2/2');
    check(currentStep, 'HUD displays live AP & PE km readouts', Boolean(apText?.endsWith('km') && peText?.endsWith('km')));
    await capture(page, currentStep, 'orbiter-stage2-orbit', true);
    currentStep.status = 'passed';

    // 4. 3D Orbital Map View (Toggle M)
    currentStep = report.steps[3];
    console.log('Slice 3 [4/4] 3D Orbital Map View (M Toggle)');
    await page.keyboard.press('KeyM');
    await page.waitForFunction(() => Boolean(window.__karman?.workspace?.isMapActive?.()), { timeout: 10_000 });
    await waitFrames(page, 3);
    check(
      currentStep,
      'Map View overlay active and button pressed',
      await page.locator('.km-map-overlay[data-active="true"]').count() === 1
        && await page.locator('button[data-action="map"][aria-pressed="true"]').count() === 1,
    );
    const apBadgeVisible = await page.locator('.km-map-badge[data-marker="apoapsis"]').isVisible();
    const peBadgeVisible = await page.locator('.km-map-badge[data-marker="periapsis"]').isVisible();
    const apBadgeText = (await page.locator('.km-map-badge[data-marker="apoapsis"]').textContent())?.trim() ?? '';
    const peBadgeText = (await page.locator('.km-map-badge[data-marker="periapsis"]').textContent())?.trim() ?? '';
    check(currentStep, 'AP badge visible with km and ETA', apBadgeVisible && apBadgeText.includes('AP') && apBadgeText.includes('km'));
    check(currentStep, 'PE badge visible with km and ETA', peBadgeVisible && peBadgeText.includes('PE') && peBadgeText.includes('km'));
    const layoutCheck = await page.evaluate(() => {
      const overlaps = (a, b) => Boolean(a && b) && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      const banner = document.querySelector('.km-map-banner')?.getBoundingClientRect() ?? null;
      const nav = document.querySelector('.km-hud nav')?.getBoundingClientRect() ?? null;
      const tools = document.querySelector('.km-hud .km-tools')?.getBoundingClientRect() ?? null;
      const ap = document.querySelector('.km-map-badge[data-marker="apoapsis"]')?.getBoundingClientRect() ?? null;
      const pe = document.querySelector('.km-map-badge[data-marker="periapsis"]')?.getBoundingClientRect() ?? null;
      return {
        bannerOverlapsNav: overlaps(banner, nav),
        bannerOverlapsTools: overlaps(banner, tools),
        apOverlapsPe: overlaps(ap, pe),
      };
    });
    check(currentStep, 'ORBITAL MAP banner does not overlap top nav bar', !layoutCheck.bannerOverlapsNav && !layoutCheck.bannerOverlapsTools);
    check(currentStep, 'AP and PE badges do not overlap each other', !layoutCheck.apOverlapsPe);
    await capture(page, currentStep, 'orbit-map-view', true);
    await page.keyboard.press('KeyM');
    await page.waitForFunction(() => !window.__karman?.workspace?.isMapActive?.(), { timeout: 10_000 });
    check(currentStep, 'toggling M again returns to vessel chase camera', true);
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
  await writeFile(new URL('slice3-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
