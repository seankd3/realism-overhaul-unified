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
    'vab-com-cot-sweep',
    'teststand-injector-architecture',
    'lab-factory-tooling',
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
    // 1. VAB CoM/CoT Full-Burn Envelope Sweep & Max-Q Timeline Sequencer
    currentStep = report.steps[0];
    console.log('Slice 8 [1/3] VAB CoM/CoT Full-Burn Sweep & Max-Q Timeline Sequencer');
    await page.goto(new URL('?scene=vab&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'vab');
    await assertNoHudOverlap(page, currentStep, ['.km-vab-top', '.km-vab-left', '.km-vab-right']);
    await page.selectOption('.km-vab-top select', 'orbiter-1');
    await waitFrames(page, 2);
    await page.click('button[data-action="com-cot-sweep"]');
    await page.waitForFunction(
      () => Boolean(document.querySelector('.km-vab-env-backdrop:not([hidden])')),
      { timeout: 10_000 },
    );
    await page.click('button[data-seq-preset="46"]');
    await waitFrames(page, 2);

    const vabInfo = await page.evaluate(vp => {
      const badge = document.querySelector('.km-vab-env-badge');
      const svg = document.querySelector('.km-vab-env-svg');
      const modal = document.querySelector('.km-vab-env-modal');
      const seqBody = document.querySelector('.km-vab-env-seq-body');
      const r = modal?.getBoundingClientRect();
      return {
        badgeText: badge?.textContent?.trim() ?? '',
        badgeStatus: badge?.getAttribute('data-status') ?? '',
        svgVisible: Boolean(svg?.checkVisibility({ opacityProperty: true })),
        hasCurve: Boolean(svg?.querySelector('[data-chart="gimbal-curve"]')),
        hasLimit: Boolean(svg?.querySelector('[data-chart="gimbal-limit"]')),
        hasActiveSample: Boolean(svg?.querySelector('[data-chart="active-sample"]')),
        svgHasNaN: Boolean(svg?.innerHTML.includes('NaN')),
        seqText: seqBody?.textContent ?? '',
        modalInBounds: Boolean(r && r.left >= -1 && r.top >= -1 && r.right <= vp.width + 1 && r.bottom <= vp.height + 1),
      };
    }, viewport);
    currentStep.vabSweep = vabInfo;
    check(
      currentStep,
      'CoM/CoT Sweep badge reports CONTROLLABLE ACROSS FULL BURN',
      vabInfo.badgeStatus === 'controllable' && vabInfo.badgeText === 'CONTROLLABLE ACROSS FULL BURN',
    );
    check(
      currentStep,
      'SVG gimbal authority chart rendered cleanly with zero NaN',
      vabInfo.svgVisible && vabInfo.hasCurve && vabInfo.hasLimit && vabInfo.hasActiveSample && !vabInfo.svgHasNaN,
    );
    check(
      currentStep,
      'Max-Q Timeline Sequencer displays T+46s MAX-Q BUCKET at 72% throttle',
      vabInfo.seqText.includes('MAX-Q BUCKET') && vabInfo.seqText.includes('72%'),
    );
    check(currentStep, 'CoM/CoT Sweep modal fits inside viewport', vabInfo.modalInBounds);
    await assertNoHudOverlap(page, currentStep, [
      '.km-vab-env-head',
      '.km-vab-env-section:nth-of-type(1)',
      '.km-vab-env-section:nth-of-type(2)',
    ]);
    await capture(page, currentStep, 'vab-com-cot-sweep', true);
    currentStep.status = 'passed';

    // 2. Test Stand Propulsion Architecture & Summerfield Flow Separation
    currentStep = report.steps[1];
    console.log('Slice 8 [2/3] Test Stand Propulsion Architecture & Summerfield Flow Separation');
    await page.goto(new URL('?scene=teststand&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'teststand');
    await page.click('button[data-arch-injector="pintle"]');
    await page.click('button[data-arch-igniter="hypergolic-teateb"]');
    await waitFrames(page, 2);

    const aureliaStandInfo = await page.evaluate(() => {
      const igniteBtn = document.querySelector('button[data-ignite]');
      return {
        igniteDisabled: Boolean(igniteBtn?.disabled),
        unpricedLevelBtnCount: document.querySelectorAll('button[data-stand-level]').length,
        tierBadgeCount: document.querySelectorAll('[data-stand-tier]').length,
      };
    });
    check(
      currentStep,
      'IGNITE stays enabled in Aurelia SL with Pintle + TEA-TEB selected and unpriced level buttons are removed',
      aureliaStandInfo.igniteDisabled === false
        && aureliaStandInfo.unpricedLevelBtnCount === 0
        && aureliaStandInfo.tierBadgeCount === 3,
    );

    await page.click('button[data-arch-env="vacuum"]');
    await page.evaluate(() => {
      document.querySelector('[data-propulsion-arch]')?.scrollIntoView({ block: 'center' });
    });
    await waitFrames(page, 2);

    const standInfo = await page.evaluate(() => {
      const vm = window.__karman.workspace.getArchitectureView();
      const panelText = document.querySelector('.ts-deck [data-propulsion-arch]')?.textContent ?? '';
      const igniteBtn = document.querySelector('button[data-ignite]');
      return {
        injector: vm.selection.injector,
        igniter: vm.selection.igniter,
        environment: vm.selection.environment,
        minThrottle: vm.profile?.minThrottle ?? null,
        restarts: vm.profile?.restarts ?? null,
        vacuumCellLocked: vm.vacuumCellLocked,
        vacuumIgniteDisabled: Boolean(igniteBtn?.disabled),
        instrumentLevel: vm.instrumentLevel,
        panelText,
      };
    });
    currentStep.testStand = { ...standInfo, aureliaIgniteDisabled: aureliaStandInfo.igniteDisabled };
    check(
      currentStep,
      'Pintle 12% injector and TEA-TEB 5 restarts active in live architecture view',
      standInfo.injector === 'pintle'
        && standInfo.igniter === 'hypergolic-teateb'
        && standInfo.minThrottle === 0.12
        && standInfo.restarts === 5,
    );
    check(
      currentStep,
      'Vacuum Cell preview at Lv 1 locks IGNITE and renders Summerfield Flow panel inside .ts-deck',
      standInfo.environment === 'vacuum'
        && standInfo.vacuumCellLocked === true
        && standInfo.vacuumIgniteDisabled === true
        && standInfo.panelText.includes('Summerfield Flow')
        && standInfo.panelText.includes('Vacuum')
        && standInfo.panelText.includes('Lv 3 Vacuum Cell'),
    );
    await assertNoHudOverlap(page, currentStep, ['.ts-topbar', '.ts-deck', '.ts-console-wrap']);
    await capture(page, currentStep, 'teststand-injector-architecture', true);
    currentStep.status = 'passed';

    // 3. Engineering Lab Rocket Factory Tooling & Wright's Law Serial Production
    currentStep = report.steps[2];
    console.log('Slice 8 [3/3] Engineering Lab Factory Tooling & Wright\'s Law Serial Production');
    await page.goto(new URL('?scene=lab&fresh=1', base).href, { waitUntil: 'domcontentloaded' });
    await verifyBackend(page, currentStep, 'lab');
    const initialSession = await page.evaluate(() => ({
      funds: window.__karman.session().funds,
      calendarDate: window.__karman.session().calendarDate,
    }));

    await page.click('button.km-lab-tab[data-tab="factory"]');
    await page.waitForFunction(
      () => Boolean(document.querySelector('[data-factory-panel]')),
      { timeout: 10_000 },
    );
    await page.click('button[data-factory-unlock="cnc-5axis"]');
    await page.click('button[data-factory-deliver="aluminumKg"]');
    await page.click('button[data-factory-deliver="steelKg"]');
    await page.click('button[data-factory-deliver="steelKg"]');
    await page.click('button[data-factory-assign="k1a-engine"]');
    await page.click('button[data-factory-advance="30"]');
    await waitFrames(page, 2);

    const labInfo = await page.evaluate(() => {
      const snap = window.__karman.session();
      const factory = window.__karman.workspace.getFactory();
      const rawStored = localStorage.getItem('karman.session.v1');
      const stored = rawStored ? JSON.parse(rawStored) : null;
      const lineText = document.querySelector('.km-fac-line')?.textContent ?? '';
      const fundsHeaderText = document.querySelector('.km-lab-stat strong.is-funds')?.textContent ?? '';
      return {
        funds: snap.funds,
        calendarDate: snap.calendarDate,
        fundsHeaderText,
        unlockedTooling: factory.unlockedTooling,
        lineCount: factory.productionLines.length,
        unitsReady: factory.inventory['k1a-sustainer']?.unitsReady ?? 0,
        factoryDay: factory.day,
        storedFunds: stored?.programState?.funds ?? null,
        storedTooling: stored?.factory?.unlockedTooling ?? [],
        storedUnitsReady: stored?.factory?.inventory?.['k1a-sustainer']?.unitsReady ?? 0,
        lineText,
      };
    });
    currentStep.labFactory = { ...labInfo, initialFunds: initialSession.funds, initialDate: initialSession.calendarDate };
    check(
      currentStep,
      '5-Axis Isogrid CNC deducts exact $180k from live GameSession funds and persists to storage',
      labInfo.funds === initialSession.funds - 180_000
        && labInfo.storedFunds === initialSession.funds - 180_000
        && labInfo.unlockedTooling.includes('cnc-5axis')
        && labInfo.storedTooling.includes('cnc-5axis'),
    );
    check(
      currentStep,
      'Serial production line completes unit and displays live Wright\'s Law readout',
      labInfo.lineCount === 1
        && labInfo.unitsReady >= 1
        && labInfo.storedUnitsReady >= 1
        && labInfo.lineText.includes('K-1A Sustainer Engine')
        && labInfo.lineText.includes("Wright's Law")
        && labInfo.lineText.includes('88%'),
    );
    check(
      currentStep,
      'Factory +30d advances unified GameSession calendar and factory day together',
      labInfo.factoryDay === 30 && labInfo.calendarDate !== initialSession.calendarDate,
    );
    await assertNoHudOverlap(page, currentStep, [
      '.km-lab-header',
      '.km-lab-caps',
      '.km-lab-tabs',
      '[data-factory-panel]',
    ]);
    await assertNoHudOverlap(page, currentStep, [
      '.km-fac-grid > div:first-child',
      '.km-fac-grid > div:last-child',
    ]);
    await capture(page, currentStep, 'lab-factory-tooling', false);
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
  await writeFile(new URL('slice8-report.json', output), JSON.stringify(report, null, 2) + '\n');
}
