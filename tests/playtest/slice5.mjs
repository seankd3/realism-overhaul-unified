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
    'cockpit-iva-flight',
    'reentry-plasma',
    'alien-veridis',
    'alien-kestrel',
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
    // 1. Playable C-Key Cockpit IVA (1950s Analog Steam Dials in active flight)
    currentStep = report.steps[0];
    console.log('Slice 5 [1/4] Playable C-Key Cockpit IVA (1950s Analog Steam Dials)');
    await page.goto(new URL('?scene=flight&site=desert&craft=xplane-0&autostart=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'flight');
    await page.waitForFunction(() => Boolean(window.__karman?.getSnapshot?.() && window.__karman?.stepAutostart), { timeout: 20_000 });
    const flightSnap = await page.evaluate(async () => {
      await window.__karman.stepAutostart(30);
      return window.__karman.getSnapshot();
    });
    check(currentStep, 'X-Plane airborne under autostart', Boolean(flightSnap && flightSnap.heightAboveSurfaceM > 50));
    await page.keyboard.press('KeyC');
    await waitFrames(page, 3);
    const ivaState = await page.evaluate(() => ({
      active: window.__karman.workspace.isIvaActive(),
      era: document.querySelector('.km-iva')?.getAttribute('data-era'),
      visible: document.querySelector('.km-iva')?.getAttribute('data-visible'),
      analogBayCount: document.querySelectorAll('.km-iva [data-bay="analog"] .km-iva-dial-card').length,
    }));
    currentStep.iva = ivaState;
    check(currentStep, 'KeyC toggled Cockpit IVA active', ivaState.active === true && ivaState.visible === 'true');
    check(currentStep, '1950s Analog Steam Dials active for Tier 1 craft', ivaState.era === 'analog' && ivaState.analogBayCount === 5);
    await assertNoHudOverlap(page, currentStep, ['.km-iva-topbar', '.km-iva-bay-wrap']);
    await capture(page, currentStep, 'cockpit-iva-flight', true);

    await page.keyboard.press('KeyM');
    await waitFrames(page, 2);
    const mapAfterIva = await page.evaluate(() => ({
      iva: window.__karman.workspace.isIvaActive(),
      map: window.__karman.workspace.isMapActive(),
    }));
    check(currentStep, 'KeyM switches cleanly from IVA to Orbital Map (mutually exclusive)', !mapAfterIva.iva && mapAfterIva.map);

    await page.keyboard.press('KeyC');
    await waitFrames(page, 2);
    const ivaAfterMap = await page.evaluate(() => ({
      iva: window.__karman.workspace.isIvaActive(),
      map: window.__karman.workspace.isMapActive(),
    }));
    check(currentStep, 'KeyC switches cleanly from Orbital Map back to IVA (mutually exclusive)', ivaAfterMap.iva && !ivaAfterMap.map);

    await page.keyboard.press('KeyC');
    await waitFrames(page, 2);
    const ivaExited = await page.evaluate(() => ({
      iva: window.__karman.workspace.isIvaActive(),
      map: window.__karman.workspace.isMapActive(),
      visible: document.querySelector('.km-iva')?.getAttribute('data-visible'),
    }));
    check(currentStep, 'KeyC exits Cockpit IVA cleanly back to chase view', !ivaExited.iva && !ivaExited.map && ivaExited.visible === 'false');
    currentStep.status = 'passed';

    // 2. Orbital Reentry Bow-Shock Plasma & Comms Blackout
    currentStep = report.steps[1];
    console.log('Slice 5 [2/4] Orbital Reentry Plasma & Comms Blackout');
    await page.goto(new URL('?scene=reentry', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'reentry');
    const plasmaSnap = await page.evaluate(() => window.__karman.workspace.stepToPlasma());
    await waitFrames(page, 3);
    const liveReentry = await page.evaluate(() => ({
      snap: window.__karman.workspace.getSnapshot(),
      blackoutVisible: Boolean(document.querySelector('[data-reentry="blackout"]')?.checkVisibility({ opacityProperty: true })),
    }));
    currentStep.reentry = {
      phase: liveReentry.snap.phase,
      altitudeKm: liveReentry.snap.altitudeM / 1000,
      mach: liveReentry.snap.mach,
      heatFluxMWM2: liveReentry.snap.heatFluxWM2 / 1_000_000,
      commsBlackout: liveReentry.snap.commsBlackout,
      heatshieldRemainingMm: liveReentry.snap.heatshieldRemainingMm,
    };
    check(currentStep, 'peak bow-shock heat flux > 1.0 MW/m²', plasmaSnap.heatFluxWM2 > 1_000_000 && liveReentry.snap.heatFluxWM2 > 1_000_000);
    check(currentStep, 'COMMS BLACKOUT pill visible during plasma blackout', liveReentry.snap.commsBlackout === true && liveReentry.blackoutVisible);
    await assertNoHudOverlap(page, currentStep, ['.km-reentry-topbar', '.km-reentry-bank', '.km-reentry-bottom']);
    await capture(page, currentStep, 'reentry-plasma', true);
    currentStep.status = 'passed';

    // 3. Alien World Veridis (2.4 bar Dense Jet Sky & Volcanic Archipelago)
    currentStep = report.steps[2];
    console.log('Slice 5 [3/4] Alien World Veridis (2.4 bar Volcanic Archipelago)');
    await page.goto(new URL('?scene=alien&world=veridis', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'alien');
    const veridisInfo = await page.evaluate(() => ({
      worldId: window.__karman.workspace.getWorldId(),
      atmo: window.__karman.workspace.getAtmosphere(),
      siteElevationM: window.__karman.workspace.getSiteElevationM(),
      minimumClearanceM: window.__karman.minimumClearanceM(),
      pressureText: document.querySelector('[data-alien="pressure"]')?.textContent ?? '',
    }));
    currentStep.veridis = veridisInfo;
    check(currentStep, 'Veridis active with ~2.4 bar surface pressure', veridisInfo.worldId === 'veridis' && veridisInfo.atmo.pressurePa / 101_325 > 2.2 && veridisInfo.pressureText.includes('2.4'));
    check(currentStep, 'Veridis vessel grounded with zero underground burial', Math.abs(veridisInfo.minimumClearanceM) < 0.05);
    await assertNoHudOverlap(page, currentStep, ['.km-alien-topbar', '.km-alien-switcher', '.km-alien-bottom']);
    await capture(page, currentStep, 'alien-veridis', true);
    currentStep.status = 'passed';

    // 4. Alien World Kestrel (0.03 bar Rift Canyons & Red Stratified Walls)
    currentStep = report.steps[3];
    console.log('Slice 5 [4/4] Alien World Kestrel (0.03 bar Stratified Red Canyons)');
    await page.goto(new URL('?scene=alien&world=kestrel', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'alien');
    const kestrelInfo = await page.evaluate(() => ({
      worldId: window.__karman.workspace.getWorldId(),
      atmo: window.__karman.workspace.getAtmosphere(),
      siteElevationM: window.__karman.workspace.getSiteElevationM(),
      minimumClearanceM: window.__karman.minimumClearanceM(),
      pressureText: document.querySelector('[data-alien="pressure"]')?.textContent ?? '',
    }));
    currentStep.kestrel = kestrelInfo;
    check(currentStep, 'Kestrel active with ~0.03 bar canyon atmosphere', kestrelInfo.worldId === 'kestrel' && kestrelInfo.atmo.pressurePa / 101_325 < 0.05 && kestrelInfo.siteElevationM < -1_000 && kestrelInfo.pressureText.includes('0.03'));
    check(currentStep, 'Kestrel vessel grounded with zero underground burial', Math.abs(kestrelInfo.minimumClearanceM) < 0.05);
    await assertNoHudOverlap(page, currentStep, ['.km-alien-topbar', '.km-alien-switcher', '.km-alien-bottom']);
    await capture(page, currentStep, 'alien-kestrel', true);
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
  await writeFile(new URL('slice5-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
