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
    'spacecenter-aaa-dock',
    'heritage-fleet-pad-gse',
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

async function assertDockFitsViewport(page, step, label) {
  const metrics = await page.evaluate(() => {
    const dock = document.querySelector('.km-sc-dock');
    const buttons = [...document.querySelectorAll('.km-sc-dock button[data-facility]')];
    const groups = [...document.querySelectorAll('.km-sc-dock-group')].map(g => g.getAttribute('data-dock-group'));
    if (!dock) return { ok: false, reason: 'missing dock', groups, buttonCount: 0 };
    const dr = dock.getBoundingClientRect();
    const clipped = buttons.filter(b => {
      const r = b.getBoundingClientRect();
      return r.left < 0 || r.right > window.innerWidth + 1 || r.top < 0 || r.bottom > window.innerHeight + 1;
    }).map(b => b.getAttribute('data-facility'));
    return {
      ok: dock.scrollWidth <= dock.clientWidth + 1 && dr.left >= 0 && dr.right <= window.innerWidth + 1 && dr.bottom <= window.innerHeight + 1 && clipped.length === 0,
      scrollWidth: dock.scrollWidth,
      clientWidth: dock.clientWidth,
      clipped,
      groups,
      buttonCount: buttons.length,
    };
  });
  check(step, `${label}: 3 categorized dock groups & 18 facility hooks`, metrics.groups.length === 3 && metrics.buttonCount === 18);
  check(step, `${label}: zero horizontal clipping/overflow`, metrics.ok);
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
    // 1. Space Center AAA Categorized Dock & Fleet/Pad Readiness Pill
    currentStep = report.steps[0];
    console.log('Slice 9 [1/2] Space Center AAA Categorized Dock & Readiness Pill');
    await page.goto(new URL('?scene=spacecenter&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'spacecenter');
    const readinessText = await page.locator('[data-field="fleet-pad"]').textContent();
    check(currentStep, 'top bar displays live Fleet & Pad readiness', Boolean(readinessText?.includes('Fleet: 3 Ready') && readinessText?.includes('Pad 100%')));
    await assertDockFitsViewport(page, currentStep, '1600x900');
    await assertNoHudOverlap(page, currentStep, ['.km-sc-topbar', '.km-sc-dock']);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 2);
    await assertDockFitsViewport(page, currentStep, '1280x720');
    await assertNoHudOverlap(page, currentStep, ['.km-sc-topbar', '.km-sc-dock']);
    await page.setViewportSize(viewport);
    await capture(page, currentStep, 'spacecenter-aaa-dock', true);
    currentStep.status = 'passed';

    // 2. Unified Fleet Continuity, Pad GSE & Heritage Hall
    currentStep = report.steps[1];
    console.log('Slice 9 [2/2] Heritage Fleet Continuity & Launch Pad GSE');
    await page.goto(new URL('?scene=heritage&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'heritage');
    const beforeSnap = await page.evaluate(() => window.__karman.session());
    await page.click('button[data-wing="fleet"]');
    check(currentStep, 'Fleet & Launch Pads view opens with starter serials', await page.locator('.km-her-fleet-card').count() >= 3);
    await page.click('button[data-fleet-action="rollout"][data-serial-id="B-101"]');
    await page.click('button[data-pad-action="upgrade"][data-pad-id="cape-pad-1"][data-upgrade-kind="waterDeluge"]');
    const afterUpgradeSnap = await page.evaluate(() => window.__karman.session());
    check(currentStep, 'water deluge upgrade deducts real funds ($150k)', afterUpgradeSnap.funds === beforeSnap.funds - 150_000);
    await page.click('.km-her-ops-bar button[data-fleet-action="advance-days"][data-days="3"]');
    const afterAdvanceSnap = await page.evaluate(() => window.__karman.session());
    check(currentStep, 'calendar advances +3 days cleanly', afterAdvanceSnap.calendarDate === '1951-01-04');

    // Reload without fresh=1 to verify persisted session funds, fleet rollout & pad upgrade
    await page.goto(new URL('?scene=heritage', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'heritage');
    await page.click('button[data-wing="fleet"]');
    const persisted = await page.evaluate(() => ({
      snap: window.__karman.session(),
      b101Status: document.querySelector('.km-her-fleet-card[data-serial-id="B-101"]')?.getAttribute('data-vehicle-status'),
      padText: document.querySelector('.km-her-pad-card[data-pad-id="cape-pad-1"]')?.textContent ?? '',
    }));
    currentStep.fleetPad = persisted;
    check(currentStep, 'persisted funds and calendar survive reload', persisted.snap.funds === beforeSnap.funds - 150_000 && persisted.snap.calendarDate === '1951-01-04');
    check(currentStep, 'B-101 rollout and cape-pad-1 deluge upgrade persisted', persisted.b101Status === 'rolling-out' && persisted.padText.includes('Basic Pad Spray Ring') && persisted.padText.includes('2.8 MN'));
    await assertNoHudOverlap(page, currentStep, ['.km-her-header', '.km-her-tabs', '.km-her-ops-bar', '.km-her-fleet-section', '.km-her-pads-section']);
    await capture(page, currentStep, 'heritage-fleet-pad-gse', false);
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
  await writeFile(new URL('slice9-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
