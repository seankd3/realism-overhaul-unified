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
    'teststand-faults',
    'frontier-aviation',
    'vab-multistage',
    'cinder-lunar-landing',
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
    // 1. Test Stand Hardware Uncertainty & Root-Cause Fault Discovery
    currentStep = report.steps[0];
    console.log('Slice 4 [1/4] Test Stand Fault Discovery & Root-Cause Fix Cards');
    await page.goto(new URL('?scene=teststand&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'teststand');
    const badge = page.locator('[data-maturity-badge]');
    check(currentStep, 'maturity badge visible', await badge.isVisible());
    check(currentStep, 'initial maturity is PROTOTYPE', ((await badge.textContent()) ?? '').includes('PROTOTYPE'));
    await page.click('button[data-speed]');
    await page.click('button[data-ignite]');
    await page.waitForSelector('.ts-fault-card [data-apply-fix]', { state: 'visible', timeout: 25_000 });
    await page.waitForSelector('.ts-fault-card [data-apply-fix]:not([disabled])', { state: 'visible', timeout: 25_000 });
    check(currentStep, 'Root-Cause Engineering Fix Card appears and unlocks after static fire completes', await page.locator('.ts-fault-card [data-apply-fix]:not([disabled])').count() >= 1);
    await assertNoHudOverlap(page, currentStep, ['.ts-topbar', '.ts-deck', '.ts-console-wrap']);
    await capture(page, currentStep, 'teststand-faults', true);
    currentStep.status = 'passed';

    // 2. Frontier Aviation Operations Map & STOL Briefing
    currentStep = report.steps[1];
    console.log('Slice 4 [2/4] Frontier Aviation Operations Map & STOL/Density-Altitude Briefing');
    await page.goto(new URL('?scene=frontier', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'frontier');
    check(currentStep, 'Frontier dispatch desk mounted', await page.locator('.km-frontier').count() === 1);
    check(currentStep, 'all 7 Aurelia airfields rendered on SVG map', await page.locator('.km-fr-map-stage svg [data-airfield-id]').count() === 7);
    await page.click('button.km-fr-af-btn[data-airfield-id="canyon-ore"]');
    const inspectorText = (await page.locator('.km-fr-inspector').textContent()) ?? '';
    const daText = (await page.locator('[data-field="density-altitude"]').textContent()) ?? '';
    const fitText = (await page.locator('[data-field="fit-rating"]').textContent()) ?? '';
    check(currentStep, 'selected Canyon Ore Outpost corridor', inspectorText.includes('Canyon Ore Outpost'));
    check(currentStep, 'STOL & density-altitude briefing visible', daText.includes('m') && fitText.trim().length > 0);
    await assertNoHudOverlap(page, currentStep, ['.km-fr-header', '.km-fr-map-panel', '.km-fr-inspector', '.km-fr-milestones-panel']);
    await capture(page, currentStep, 'frontier-aviation', false);
    currentStep.status = 'passed';

    // 3. Multi-Stage VAB Orbital Stack (Karman-1 Orbital 2-Stage)
    currentStep = report.steps[2];
    console.log('Slice 4 [3/4] Multi-Stage VAB Stack (S1/S2 Pills + ORBIT CAPABLE)');
    await page.goto(new URL('?scene=vab', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'vab');
    check(currentStep, 'VAB UI visible', await page.locator('.km-vab').count() === 1);
    await page.selectOption('.km-vab-top select', 'orbiter-1');
    await page.waitForSelector('.km-vab-orbit-badge:not([hidden])', { state: 'visible', timeout: 10_000 });
    const s1Count = await page.locator('.km-vab-stage-pill[data-stage="1"]').count();
    const s2Count = await page.locator('.km-vab-stage-pill[data-stage="2"]').count();
    const orbitText = (await page.locator('.km-vab-orbit-badge').textContent()) ?? '';
    check(currentStep, 'S1 and S2 stage pills rendered', s1Count >= 1 && s2Count >= 1);
    check(currentStep, 'ORBIT CAPABLE badge visible', orbitText.includes('ORBIT CAPABLE'));
    await assertNoHudOverlap(page, currentStep, ['.km-vab-top', '.km-vab-left', '.km-vab-right']);
    await capture(page, currentStep, 'vab-multistage', true);
    currentStep.status = 'passed';

    // 4. Twin Moon Cinder Powered Landing
    currentStep = report.steps[3];
    console.log('Slice 4 [4/4] Twin Moon Cinder Powered Landing');
    await page.goto(new URL('?scene=lunar', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'lunar');
    const transferText = (await page.locator('[data-lunar="transfer-summary"]').textContent()) ?? '';
    check(currentStep, 'TLI/LOI Transfer Brief rendered', transferText.includes('TLI') && transferText.includes('LOI'));
    const landedSnap = await page.evaluate(() => window.__karman.workspace.stepToTouchdown());
    await waitFrames(page, 3);
    const liveSnap = await page.evaluate(() => window.__karman.workspace.getSnapshot());
    const phaseText = ((await page.locator('[data-lunar="phase"]').textContent()) ?? '').trim();
    currentStep.landing = {
      descentPhase: liveSnap.descentPhase,
      touchdownVerticalSpeedMS: liveSnap.touchdownVerticalSpeedMS,
      touchdownHorizontalSpeedMS: liveSnap.touchdownHorizontalSpeedMS,
      aglM: liveSnap.aglM,
      eastM: liveSnap.eastM,
      propellantKg: liveSnap.propellantKg,
    };
    check(currentStep, 'reached LANDED phase', landedSnap.descentPhase === 'landed' && liveSnap.descentPhase === 'landed' && phaseText === 'LANDED');
    check(
      currentStep,
      'soft vertical touchdown (|vVert| < 3 m/s)',
      liveSnap.touchdownVerticalSpeedMS !== null && Math.abs(liveSnap.touchdownVerticalSpeedMS) < 3,
    );
    await assertNoHudOverlap(page, currentStep, ['.km-lunar-topbar', '.km-lunar-brief', '.km-lunar-bottom']);
    await capture(page, currentStep, 'cinder-lunar-landing', true);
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
  await writeFile(new URL('slice4-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
