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
    'flight-maneuver-node',
    'frontier-live-flight',
    'spacecenter-aaa-full',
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
    // 1. Interactive 3D Orbital Maneuver Node in Map View
    currentStep = report.steps[0];
    console.log('Slice 11 [1/3] Interactive 3D Orbital Maneuver Node (Map View)');
    await page.goto(new URL('?scene=flight&craft=orbiter-1&site=cape&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'flight');
    await waitFrames(page, 3);
    await page.keyboard.press('KeyM');
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-maneuver-panel]')?.checkVisibility({ opacityProperty: true })),
      { timeout: 10_000 },
    );
    await page.click('button[data-maneuver-preset="cinder-tli"]');
    await waitFrames(page, 3);

    const maneuverInfo = await page.evaluate(() => {
      const panel = document.querySelector('[data-maneuver-panel]');
      const ev = window.__karmanManeuver?.getEvaluation?.() ?? null;
      return {
        panelVisible: Boolean(panel?.checkVisibility({ opacityProperty: true })),
        dvText: panel?.querySelector('[data-maneuver="dv"]')?.textContent?.trim() ?? '',
        burnText: panel?.querySelector('[data-maneuver="burn"]')?.textContent?.trim() ?? '',
        apsisText: panel?.querySelector('[data-maneuver="apsis"]')?.textContent?.trim() ?? '',
        encounterText: panel?.querySelector('[data-maneuver="encounter"]')?.textContent?.trim() ?? '',
        panelHasNaN: Boolean(panel?.textContent?.includes('NaN')),
        deltaVMS: ev?.deltaVMS ?? 0,
        burnDurationSec: ev?.burnDurationSec ?? 0,
        encounterCaptured: Boolean(ev?.encounterCaptured),
      };
    });
    currentStep.maneuver = maneuverInfo;
    check(currentStep, 'Maneuver planner panel is visible in Map View', maneuverInfo.panelVisible);
    check(
      currentStep,
      'Cinder TLI preset evaluates non-zero delta-V and burn time without NaN',
      maneuverInfo.deltaVMS > 0 && maneuverInfo.burnDurationSec > 0 && !maneuverInfo.panelHasNaN,
    );
    await assertNoHudOverlap(page, currentStep, [
      '.km-tools',
      '.km-hud nav',
      '.km-map-banner',
      '[data-maneuver-panel]',
      '.km-instruments',
    ]);
    await capture(page, currentStep, 'flight-maneuver-node', true);
    currentStep.status = 'passed';

    // 2. Live Frontier Bush-Plane Flight Leg & 8x Cruise Warp HUD
    currentStep = report.steps[1];
    console.log('Slice 11 [2/3] Live Frontier Flight Leg & 8x Cruise Warp HUD');
    await page.goto(
      new URL('?scene=flight&craft=xplane-0&site=desert&from=mojave-lake&to=red-mesa-radar&fresh=1', base).href,
      { waitUntil: 'domcontentloaded' },
    );
    await verifyBackend(page, currentStep, 'flight');
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-frontier-hud]')?.checkVisibility({ opacityProperty: true })),
      { timeout: 10_000 },
    );
    await waitFrames(page, 2);

    const frontierInfo = await page.evaluate(() => {
      const hud = document.querySelector('[data-frontier-hud]');
      const warpBtn = hud?.querySelector('[data-frontier-action="toggle-warp"]');
      return {
        visible: Boolean(hud?.checkVisibility({ opacityProperty: true })),
        warpBtnVisible: Boolean(warpBtn?.checkVisibility({ opacityProperty: true })),
        routeText: hud?.querySelector('[data-frontier="route"]')?.textContent?.trim() ?? '',
        navText: hud?.querySelector('[data-frontier="nav"]')?.textContent?.trim() ?? '',
        phaseText: hud?.querySelector('[data-frontier="phase"]')?.textContent?.trim() ?? '',
        warpBtnText: warpBtn?.textContent?.trim() ?? '',
      };
    });
    currentStep.frontier = frontierInfo;
    check(
      currentStep,
      'Frontier Nav HUD and 8x Cruise Warp [.] button visible with active Mojave -> Red Mesa leg',
      frontierInfo.visible
        && frontierInfo.warpBtnVisible
        && frontierInfo.warpBtnText.includes('.')
        && frontierInfo.routeText.includes('Mojave')
        && frontierInfo.routeText.includes('Red Mesa')
        && frontierInfo.navText.includes('km'),
    );
    await assertNoHudOverlap(page, currentStep, [
      '.km-tools',
      '.km-hud nav',
      '[data-frontier-hud]',
      '.km-instruments',
    ]);
    await capture(page, currentStep, 'frontier-live-flight', true);
    currentStep.status = 'passed';

    // 3. Space Center AAA 3D Complex Full View
    currentStep = report.steps[2];
    console.log('Slice 11 [3/3] Space Center AAA 3D Complex');
    await page.goto(new URL('?scene=spacecenter&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'spacecenter');
    await assertNoHudOverlap(page, currentStep, ['.km-sc-topbar', '.km-sc-dock']);
    await capture(page, currentStep, 'spacecenter-aaa-full', true);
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
  await writeFile(new URL('slice11-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
