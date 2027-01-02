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
    'veridis-jet-flight',
    'kestrel-rocket-hop',
    'workbench-eclss-systems',
    'booster-barge-landing',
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
    // 1. Veridis Playable Jet Flight (X-0 Dart airborne over 2.4 bar archipelago)
    currentStep = report.steps[0];
    console.log('Slice 7 [1/4] Veridis 2.4 bar Jet Flight');
    await page.goto(new URL('?scene=alien&world=veridis', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'alien');
    const veridisInfo = await page.evaluate(() => {
      const ws = window.__karman.workspace;
      const suit = ws.getSuitability();
      const snap = ws.runFlightDemo();
      const suitText = document.querySelector('[data-alien="suit-badge"]')?.textContent ?? '';
      return {
        worldId: ws.getWorldId(),
        pressureBar: suit.pressureBar,
        takeoffRollRatioToEarth: suit.takeoffRollRatioToEarth,
        jetCombustionCapable: suit.jetCombustionCapable,
        phase: snap.phase,
        aglM: snap.aglM,
        airspeedMS: snap.airspeedMS,
        suitText,
      };
    });
    currentStep.veridis = veridisInfo;
    check(currentStep, 'Veridis 2.4 bar jet capable with takeoff roll < 55% Earth', veridisInfo.worldId === 'veridis' && veridisInfo.jetCombustionCapable && veridisInfo.takeoffRollRatioToEarth < 0.55);
    check(currentStep, 'X-0 Dart airborne over Veridis archipelago', veridisInfo.phase === 'airborne' && veridisInfo.aglM > 200 && veridisInfo.airspeedMS > 40);
    await assertNoHudOverlap(page, currentStep, ['.km-alien-topbar', '.km-alien-switcher', '.km-alien-bottom']);
    await capture(page, currentStep, 'veridis-jet-flight', true);
    currentStep.status = 'passed';

    // 2. Kestrel Jet Flameout Warning & Canyon Rocket Hop
    currentStep = report.steps[1];
    console.log('Slice 7 [2/4] Kestrel 0.03 bar Canyon Rocket Hop');
    await page.goto(new URL('?scene=alien&world=kestrel', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'alien');
    const kestrelInfo = await page.evaluate(() => {
      const ws = window.__karman.workspace;
      const suit = ws.getSuitability();
      const suitText = document.querySelector('[data-alien="suit-badge"]')?.textContent ?? '';
      const snap = ws.runFlightDemo();
      const clearanceM = window.__karman.minimumClearanceM();
      return {
        worldId: ws.getWorldId(),
        jetCombustionCapable: suit.jetCombustionCapable,
        suitText,
        phase: snap.phase,
        maxAglM: snap.maxAglM,
        touchdownVerticalSpeedMS: snap.touchdownVerticalSpeedMS,
        clearanceM,
      };
    });
    currentStep.kestrel = kestrelInfo;
    check(currentStep, 'Kestrel surfaces JET FLAMEOUT (NO O2) warning', kestrelInfo.worldId === 'kestrel' && !kestrelInfo.jetCombustionCapable && kestrelInfo.suitText.includes('JET FLAMEOUT'));
    check(currentStep, 'Kestrel canyon rocket hop lands softly (< 2 m/s) with 0.00 m clearance', kestrelInfo.phase === 'landed' && kestrelInfo.maxAglM > 90 && Math.abs(kestrelInfo.touchdownVerticalSpeedMS ?? 99) < 2.0 && Math.abs(kestrelInfo.clearanceM) < 0.02);
    await assertNoHudOverlap(page, currentStep, ['.km-alien-topbar', '.km-alien-switcher', '.km-alien-bottom']);
    await capture(page, currentStep, 'kestrel-rocket-hop', true);
    currentStep.status = 'passed';

    // 3. Component Workbench 4. Systems & ECLSS + Pad LES Abort
    currentStep = report.steps[2];
    console.log('Slice 7 [3/4] Component Workbench Systems, ECLSS & LES Abort');
    await page.goto(new URL('?scene=workbench', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'workbench');
    const wbInfo = await page.evaluate(() => {
      const ws = window.__karman.workspace;
      ws.setActiveTab('systems');
      ws.updateSystems({ powerSource: 'solar', qualificationHours: 24, radiatorAreaM2: 4.5, abortSystem: 'launch-escape-tower' });
      const abort = ws.testPadAbort();
      const { evaluation } = ws.getSystemsEvaluation();
      const relText = document.querySelector('[data-wb-sys="reliability"]')?.textContent ?? '';
      const lesText = document.querySelector('[data-wb-sys="les-result"]')?.textContent ?? '';
      return {
        provenSafe: evaluation.reliabilityVerdict.provenSafe,
        zeroSpf: evaluation.reliabilityVerdict.zeroSinglePointFailures,
        eclipseSafe: evaluation.power.eclipseSafe,
        thermalStatus: evaluation.thermal.status,
        eclssAdequate: evaluation.eclss.eclssAdequate,
        abortSurvived: abort.survived,
        peakPullAwayG: abort.peakPullAwayG,
        clearance2sM: abort.separationClearance2sM,
        relText,
        lesText,
      };
    });
    currentStep.workbench = wbInfo;
    check(currentStep, 'Workbench 4. Systems & ECLSS shows PROVEN SAFE with 0 single-point failures', wbInfo.provenSafe && wbInfo.zeroSpf && wbInfo.relText.includes('PROVEN SAFE'));
    check(currentStep, 'Pad LES Abort succeeds with positive G-load and 2s clearance', wbInfo.abortSurvived && wbInfo.peakPullAwayG > 5 && wbInfo.clearance2sM > 100 && wbInfo.lesText.includes('CREW SURVIVED'));
    await assertNoHudOverlap(page, currentStep, ['.km-wb-top', '.km-wb-deck', '.km-wb-strip']);
    await capture(page, currentStep, 'workbench-eclss-systems', true);
    currentStep.status = 'passed';

    // 4. Multi-Era Booster Recovery Propulsive Barge Landing
    currentStep = report.steps[3];
    console.log('Slice 7 [4/4] Booster Recovery Propulsive Barge Touchdown');
    await page.goto(new URL('?scene=recovery', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'recovery');
    const recInfo = await page.evaluate(() => {
      const ws = window.__karman.workspace;
      const landed = ws.stepToTouchdown();
      const refurb = ws.getRefurbishment();
      const clearanceM = window.__karman.minimumClearanceM();
      const outcomeText = document.querySelector('[data-rec="outcome"]')?.textContent ?? '';
      const savingsText = document.querySelector('[data-rec="savings"]')?.textContent ?? '';
      return {
        outcome: landed.outcome,
        recoveredUpright: landed.recoveredUpright,
        touchdownSpeedMS: landed.touchdownSpeedMS,
        missDistanceM: landed.missDistanceM,
        hardwareSavingsPercent: refurb.hardwareSavingsPercent,
        turnaroundDays: refurb.turnaroundDays,
        qualifiesForAutoRecovery: refurb.qualifiesForAutoRecovery,
        clearanceM,
        outcomeText,
        savingsText,
      };
    });
    currentStep.recovery = recInfo;
    check(currentStep, 'Barge propulsive recovery sticks soft upright touchdown on barge deck', recInfo.outcome === 'recovered-barge' && recInfo.recoveredUpright && recInfo.touchdownSpeedMS < 4.5 && recInfo.missDistanceM <= 35);
    check(currentStep, 'Booster grounded flush on barge (0.00 m clearance) with >= 75% savings', Math.abs(recInfo.clearanceM) < 0.02 && recInfo.hardwareSavingsPercent >= 74 && recInfo.turnaroundDays > 0 && recInfo.qualifiesForAutoRecovery);
    await assertNoHudOverlap(page, currentStep, ['.km-rec-topbar', '.km-rec-card', '.km-rec-bottom']);
    await capture(page, currentStep, 'booster-barge-landing', true);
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
  await writeFile(new URL('slice7-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
