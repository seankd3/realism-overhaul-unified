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
    'spaceport-builder',
    'workbench-cutaway',
    'vab-blueprint-sim',
    'flight-crew-hud',
    'heritage-hall',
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
    currentStep = report.steps[0];
    console.log('Slice 2 [1/5] Spaceport Builder');
    await page.goto(new URL('?scene=spaceport&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'spaceport');
    check(currentStep, 'Spaceport Builder UI visible', await page.locator('.km-sb').count() === 1);
    check(currentStep, 'starter Cape facilities listed', Number(await page.locator('[data-f="count"]').textContent()) >= 8);
    const catalogCard = page.locator('.km-sb-card').first();
    check(currentStep, 'build catalog cards rendered', await catalogCard.count() === 1);
    await catalogCard.click();
    check(currentStep, 'selecting a facility tool arms placement', await page.locator('button[data-a="cancel"]').isVisible());
    const canvas = page.locator('canvas');
    const box = await canvas.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.48);
      await page.mouse.click(box.x + box.width * 0.62, box.y + box.height * 0.48);
    }
    await capture(page, currentStep, 'spaceport-builder', true);
    currentStep.status = 'passed';

    currentStep = report.steps[1];
    console.log('Slice 2 [2/5] Component Workbench Cutaway');
    await page.goto(new URL('?scene=workbench', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'workbench');
    check(currentStep, 'Workbench UI visible', await page.locator('.km-wb').count() === 1);
    check(currentStep, 'cutaway view is the default hull mode', await page.locator('.km-wb-seg button.is-active').textContent() === 'Cutaway');
    const comBefore = await page.locator('.km-wb-strip').textContent();
    check(currentStep, 'CoM readout present', Boolean(comBefore?.includes('ΔR')));
    const slot = page.locator('.km-wb-slot-btn').first();
    if (await slot.count()) await slot.click();
    const railShift = page.locator('.km-wb-card button', { hasText: '→ STARBOARD' }).first();
    if (await railShift.count()) await railShift.click();
    else {
      const lateral = page.locator('.km-wb-card input[type="range"]').first();
      if (await lateral.count()) await setRangeInput(page, '.km-wb-card input[type="range"]', 0.24);
    }
    const comAfter = await page.locator('.km-wb-strip').textContent();
    check(currentStep, 'rail shift or offset changes CoM packing readout', Boolean(comAfter && comAfter !== comBefore));
    await capture(page, currentStep, 'workbench-cutaway', true);
    currentStep.status = 'passed';

    currentStep = report.steps[2];
    console.log('Slice 2 [3/5] VAB Blueprint Simulator');
    await page.goto(new URL('?scene=vab', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'vab');
    await page.click('button[data-action="blueprint-sim"]');
    await page.waitForSelector('.km-sim-modal-backdrop', { timeout: 10_000 });
    check(currentStep, 'Blueprint Sim modal opened', await page.locator('.km-sim-modal-backdrop').count() === 1);
    await page.click('button[data-action="run"]');
    await page.waitForSelector('.km-sim-svg polygon', { timeout: 30_000 });
    check(currentStep, 'uncertainty fan rendered', await page.locator('.km-sim-svg polygon').count() >= 1);
    await capture(page, currentStep, 'vab-blueprint-sim', true);
    currentStep.status = 'passed';

    currentStep = report.steps[3];
    console.log('Slice 2 [4/5] Flight Crew HUD');
    await page.goto(new URL('?scene=flight&site=desert&craft=xplane-0&autostart=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'flight');
    await page.waitForFunction(() => Boolean(window.__karman?.getSnapshot?.()), { timeout: 20_000 });
    await page.waitForSelector('.km-crew-widget', { timeout: 10_000 });
    check(currentStep, 'live crew portrait widget mounted', await page.locator('.km-crew-widget svg').count() >= 1);
    check(currentStep, 'crew callsign badge visible', Boolean((await page.locator('.km-crew-callsign').textContent())?.trim()));
    await capture(page, currentStep, 'flight-crew-hud', true);
    currentStep.status = 'passed';

    currentStep = report.steps[4];
    console.log('Slice 2 [5/5] Heritage Hall');
    await page.goto(new URL('?scene=heritage', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'heritage');
    check(currentStep, 'Astronaut Corps Dossiers rendered', await page.locator('.km-her-dossier').count() >= 4);
    await page.click('button[data-wing="patches"]');
    check(currentStep, 'Mission Patch Wall wing opens', await page.locator('[aria-label="Mission Patch Wall"], .km-her-empty').count() >= 1);
    await page.click('button[data-wing="gallery"]');
    check(currentStep, 'Retired Hardware Gallery wing opens', await page.locator('[aria-label="Retired Hardware Gallery"], .km-her-empty').count() >= 1);
    await page.click('button[data-wing="corps"]');
    await capture(page, currentStep, 'heritage-hall', false);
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
  await writeFile(new URL('slice2-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
