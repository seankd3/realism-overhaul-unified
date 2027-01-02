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
    'spacecenter',
    'teststand',
    'vab',
    'custom-flight',
    'engineering-lab',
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

async function setRangeInput(page, selector, value) {
  await page.locator(selector).evaluate((el, val) => {
    const input = el;
    input.value = String(val);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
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
    // 1. Space Center (?scene=spacecenter&fresh=1)
    currentStep = report.steps[0];
    console.log('Slice 1 [1/5] Space Center');
    await page.goto(new URL('?scene=spacecenter&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'spacecenter');
    const scSnap = await page.evaluate(() => window.__karman.session());
    check(currentStep, 'fresh 1951-01-01 session booted', scSnap.calendarDate === '1951-01-01');
    check(currentStep, 'Space Center HUD visible', await page.locator('.km-sc-dock button').count() >= 5);
    await capture(page, currentStep, 'spacecenter', true);
    currentStep.status = 'passed';

    // 2. Test Stand (?scene=teststand): scale throat, fire, capture plume, certify
    currentStep = report.steps[1];
    console.log('Slice 1 [2/5] Test Stand Static Fire & Certification');
    await page.goto(new URL('?scene=teststand', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'teststand');
    const initialCertified = await page.evaluate(() => window.__karman.session().certifiedEngines.length);
    await page.fill('.ts-name-input', 'K-2A Vanguard Sustainer');
    await setRangeInput(page, '.ts-deck-fields .ts-field:has-text("Throat Diameter") input[type="range"]', 0.28);
    await page.click('button[data-speed]');
    await page.click('button[data-ignite]');
    await page.waitForFunction(() => {
      const s = window.__karman?.workspace?.getRunnerState?.();
      return s && s.state === 'firing' && s.burnSec >= 2 && s.thrustN > 0;
    }, { timeout: 20_000 });
    await capture(page, currentStep, 'teststand-fire', true);
    await page.waitForFunction(() => {
      const s = window.__karman?.workspace?.getRunnerState?.();
      return s && (s.state === 'completed' || s.state === 'aborted' || s.state === 'failed');
    }, { timeout: 30_000 });
    const burnResult = await page.evaluate(() => window.__karman.workspace.getRunnerState());
    check(currentStep, 'static fire completed cleanly', burnResult.state === 'completed');
    await page.waitForFunction(() => !document.querySelector('button[data-certify]')?.disabled, { timeout: 10_000 });
    await page.click('button[data-certify]');
    const afterCert = await page.evaluate(() => window.__karman.session());
    check(currentStep, 'certified engine registered in session', afterCert.certifiedEngines.length > initialCertified);
    currentStep.status = 'passed';

    // 3. Hangar / VAB (?scene=vab): load rocket, equip certified engine, scrub Wind Tunnel Mach
    currentStep = report.steps[2];
    console.log('Slice 1 [3/5] Hangar/VAB & Visual Wind Tunnel');
    await page.goto(new URL('?scene=vab', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'vab');
    await page.selectOption('select[aria-label="Starter Template"]', 'sounding-0');
    const engineButtons = page.locator('.km-vab-eng button');
    const engineCount = await engineButtons.count();
    check(currentStep, 'certified engines available in VAB', engineCount >= 4);
    await engineButtons.nth(engineCount - 1).click();
    await setRangeInput(page, 'input[data-windtunnel="mach"]', 1.6);
    const machLabel = await page.locator('.km-vab-right').textContent();
    check(currentStep, 'Wind Tunnel scrubbed to Mach 1.60', Boolean(machLabel?.includes('M 1.60')));
    await capture(page, currentStep, 'vab-windtunnel', true);
    currentStep.status = 'passed';

    // 4. Launch custom craft -> Flight -> Recover & Debrief
    currentStep = report.steps[3];
    console.log('Slice 1 [4/5] Custom Craft Flight & Post-Flight Debrief');
    await Promise.all([
      page.waitForURL(url => url.searchParams.get('scene') === 'flight' && Boolean(url.searchParams.get('custom')), { timeout: 20_000 }),
      page.click('button.km-vab-launch'),
    ]);
    await verifyBackend(page, currentStep, 'flight');
    const flightRoute = await page.evaluate(() => window.__karman.route);
    check(currentStep, 'launched custom craft route', Boolean(flightRoute.customCraftId));
    await page.waitForFunction(() => Boolean(window.__karman?.getSnapshot?.()), { timeout: 20_000 });
    await page.keyboard.press('Space');
    await page.waitForFunction(() => {
      const s = window.__karman?.getSnapshot?.();
      return s && s.simTimeSec >= 2.5 && (s.altitudeM > 30 || s.surfaceSpeedMS > 15);
    }, { timeout: 25_000 });
    await page.click('button[data-action="recover"]');
    await page.waitForFunction(() => Boolean(window.__karman?.workspace?.isDebriefVisible?.()), { timeout: 10_000 });
    const postFlightSnap = await page.evaluate(() => window.__karman.session());
    check(currentStep, 'post-flight debrief recorded into session', Boolean(postFlightSnap.lastDebrief));
    await capture(page, currentStep, 'custom-flight', true);
    currentStep.status = 'passed';

    // 5. Engineering Lab (?scene=lab): verify 6 disciplines & unlock/analyze if available
    currentStep = report.steps[4];
    console.log('Slice 1 [5/5] Engineering & Materials Lab');
    await Promise.all([
      page.waitForURL(url => url.searchParams.get('scene') === 'lab', { timeout: 20_000 }),
      page.click('.km-debrief-backdrop button[data-action="lab"]'),
    ]);
    await verifyBackend(page, currentStep, 'lab');
    const discCount = await page.locator('.km-lab-disc').count();
    check(currentStep, 'all 6 engineering disciplines rendered', discCount === 6);
    const unlockBtn = page.locator('button[data-action="unlock"], button[data-action="analyze"]').first();
    if (await unlockBtn.count() > 0) {
      await unlockBtn.click();
    }
    const labSnap = await page.evaluate(() => window.__karman.session());
    check(currentStep, 'mastery points accumulated from hardware tests',
      (labSnap.masteryPoints.propulsion ?? 0) > 0 && (labSnap.masteryPoints.materials ?? 0) > 0);
    await capture(page, currentStep, 'engineering-lab', false);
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
  await writeFile(new URL('slice1-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
