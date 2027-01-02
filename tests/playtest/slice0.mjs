import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { installProbe } from './probe.mjs';
import { serveDist } from './server.mjs';

const output = new URL('../../artifacts/playtest/', import.meta.url);
const viewport = { width: 1600, height: 900 };
const sampleCount = 120;
const allowFallback = process.env.KARMAN_ALLOW_WEBGL_FALLBACK === '1';
const headed = process.env.KARMAN_HEADED === '1';
const pacingOnly = process.env.KARMAN_PACING_ONLY === '1';
const p95BudgetMs = 25;
const report = {
  startedAt: new Date().toISOString(),
  viewport, p95BudgetMs,
  mode: allowFallback ? 'fallback-smoke' : headed ? 'webgpu-visual-xvfb' : pacingOnly ? 'webgpu-pacing' : 'webgpu-acceptance',
  passed: false,
  scenarios: [
    '?scene=gallery&time=day',
    '?scene=gallery&time=twilight',
    '?scene=flight&site=desert&craft=xplane-0&autostart=1',
    '?scene=flight&site=cape&craft=sounding-0&autostart=1',
  ].map(query => ({ query, status: 'pending', checks: [], captures: [], browserErrors: [] })),
};

function check(run, name, passed) {
  run.checks.push({ name, passed: Boolean(passed) });
  if (!passed) throw Error(name);
}

function pacing(intervals) {
  if (!intervals.length) return { samples: 0 };
  const sorted = [...intervals].sort((a, b) => a - b);
  const quantile = p => sorted[Math.ceil(sorted.length * p) - 1];
  const meanMs = intervals.reduce((sum, ms) => sum + ms, 0) / intervals.length;
  return {
    samples: sorted.length, fps: 1000 / meanMs, meanMs,
    p50Ms: quantile(0.5), p95Ms: quantile(0.95), p99Ms: quantile(0.99),
    maxMs: sorted.at(-1), intervalsMs: intervals,
  };
}

async function collect(page, run) {
  const data = await page.evaluate(() => window.__playtest.data);
  const { intervalsMs, backend, ...observations } = data;
  Object.assign(run, observations, {
    backend: backend === 'webgl' ? 'webgl2' : backend,
    pacing: pacing(intervalsMs.slice(0, sampleCount)),
  });
}

// Decode the actual compositor screenshot. Reading WebGPU's canvas directly
// after presentation can produce an empty buffer even for a visible scene.
async function inspectPng(encoded) {
  const image = new Image();
  image.src = 'data:image/png;base64,' + encoded;
  await image.decode();
  const canvas = document.querySelector('canvas');
  if (!canvas?.width || !canvas.height || !canvas.checkVisibility({ opacityProperty: true })) {
    throw Error('Missing or hidden viewport canvas');
  }
  const { x, y, width, height } = canvas.getBoundingClientRect();
  if (width < 1 || height < 1 || x < 0 || y < 0 ||
      x + width > image.width + 1 || y + height > image.height + 1) {
    throw Error('Canvas outside screenshot');
  }

  // Keep HUD strips and gallery navigation out of the blank-frame test.
  const ctx = new OffscreenCanvas(96, 54).getContext('2d');
  ctx.drawImage(image, x + width * 0.2, y + height * 0.2, width * 0.6, height * 0.6, 0, 0, 96, 54);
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

async function capture(page, run, name) {
  const file = name + '.png';
  const png = await page.screenshot({ path: fileURLToPath(new URL(file, output)), timeout: 15_000 });
  const stats = await page.evaluate(inspectPng, png.toString('base64'));
  run.captures.push({ file, ...stats });
  if (!pacingOnly) check(run, file + ' has visible detail', stats.lumaSpread > 5);
  return stats;
}

async function advance(page, run, event) {
  await page.evaluate(name => window.__playtest.advanceTo(name), event);
  try {
    await page.waitForFunction(name => Boolean(window.__playtest.data.flight?.events[name]), event,
      { timeout: 60_000 });
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error;
    await collect(page, run);
    throw Error('Flight did not reach ' + event, { cause: error });
  }
  // Let the renderer present the new pose before capturing the compositor.
  const frame = await page.evaluate(() => window.__karman.frameCount);
  await page.waitForFunction(start => window.__karman.frameCount >= start + 2, frame);
  await collect(page, run);
}

let daylight;
async function scenario(page, run) {
  await page.addInitScript(installProbe);
  await page.goto(new URL(run.query, base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__playtest.data.frameCount > 0);
  await collect(page, run);
  const { route, backend } = run;
  const params = new URLSearchParams(run.query);
  check(run, 'requested scene loaded', [...params].every(([key, value]) =>
    route[key] === (key === 'autostart' ? value === '1' : value)));
  check(run, 'WebGPU required unless fallback smoke was requested', backend === 'webgpu' ||
    (allowFallback && backend === 'webgl2'));

  if (route.scene === 'flight') {
    run.workers = page.workers().map(worker => worker.url());
    check(run, 'dedicated simulation Worker running', run.workers.some(url => /\/worker[.-]/.test(url)));
    if (route.craft === 'xplane-0') {
      await advance(page, run, 'climb');
      const { roll, rotation, climb } = run.flight.events;
      check(run, 'powered runway roll with ground clearance', roll && run.flight.minAglM > 0);
      check(run, 'rotation after roll and before climb', rotation && rotation.simTimeSec < climb.simTimeSec);
      check(run, 'climbing above 500 m AGL under positive lift', climb && run.flight.last.aglM > 500);
      await capture(page, run, 'xplane-flight');
    } else {
      await advance(page, run, 'liftoff');
      const { ignition, release, liftoff } = run.flight.events;
      check(run, 'engine ignition near pad', ignition);
      check(run, 'clamps released under thrust', release && release.simTimeSec <= liftoff.simTimeSec);
      check(run, 'powered liftoff near pad', liftoff && run.flight.last.aglM < 500);
      await capture(page, run, 'sounding-liftoff');
      await advance(page, run, 'karman');
      const { highAltitude, karman } = run.flight.events;
      check(run, 'ascending above 50 km', highAltitude);
      check(run, 'trajectory exceeds 100 km', karman);
      await capture(page, run, 'sounding-highalt');
    }
  }

  const initialTicks = run.flight?.workerTicks;
  // Measure normal playback separately from stepping and PNG encoding.
  await page.evaluate(() => window.__playtest.measure());
  await page.waitForFunction(count => window.__playtest.data.intervalsMs.length >= count, sampleCount);
  await collect(page, run);
  check(run, 'rendered frames advancing', run.pacing.samples === sampleCount && run.pacing.fps > 0);
  console.log(run.backend, run.pacing.samples, 'frames, mean', run.pacing.meanMs.toFixed(2),
    'ms, p95', run.pacing.p95Ms.toFixed(2), 'ms, budget', p95BudgetMs, 'ms');
  if (!headed) check(run, 'p95 frame time within ' + p95BudgetMs + ' ms', run.pacing.p95Ms <= p95BudgetMs);
  if (route.scene === 'flight') {
    check(run, 'Worker progresses during real-time playback', run.flight.workerTicks > initialTicks);
    check(run, 'one ground departure across all physics ticks', run.flight.groundTransitions === 1);
    check(run, 'minimum visible hardware clearance', run.flight.minClearanceM >= -0.05);
  }
  if (route.scene === 'gallery') {
    const image = await capture(page, run, 'gallery-' + route.time);
    if (route.time === 'day') daylight = image.meanRgb;
    else {
      run.lightingDelta = Math.max(...image.meanRgb.map((c, i) => Math.abs(c - daylight[i])));
      if (!pacingOnly) check(run, 'twilight lighting differs from day', run.lightingDelta > 3);
    }
  }
}

let server, browser, base, current;
let interrupt;
const stopped = new Promise((_, reject) => { interrupt = reject; });
stopped.catch(() => {}); // A signal may arrive during launch, before the first race.
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(name, () => interrupt(Error(name)));
}
process.on('unhandledRejection', interrupt);

await mkdir(output, { recursive: true });
try {
  if (!process.env.KARMAN_URL) server = await serveDist();
  base = process.env.KARMAN_URL || server.url;
  const { chromium } = await import('playwright');
  browser = await chromium.launch({
    headless: !headed, executablePath: process.env.CHROME_PATH || undefined,
    channel: process.env.CHROME_PATH ? undefined : 'chromium',
    handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
    args: [
      ...(headed ? [] : ['--use-gl=angle', '--use-angle=vulkan']),
      '--enable-features=Vulkan', '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist', '--no-sandbox',
    ],
  });
  report.chromium = browser.version();
  for (const run of report.scenarios) {
    current = run;
    console.log('Playtest', run.query);
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1, colorScheme: 'dark' });
    const failBrowser = error => {
      run.browserErrors.push(error.stack ?? String(error));
      interrupt(error);
    };
    page.on('pageerror', failBrowser);
    page.on('crash', () => failBrowser(Error('Chromium page crashed')));
    page.on('console', msg => {
      if (msg.type() === 'error') failBrowser(Error('console.error: ' + msg.text()));
    });
    await Promise.race([scenario(page, run), stopped]);
    await Promise.race([page.close(), stopped]);
    check(run, 'no browser errors or unhandled rejections', run.browserErrors.length === 0);
    run.status = 'passed';
    console.log(run.backend, run.pacing.fps.toFixed(1), 'FPS');
  }
  report.passed = true;
} catch (error) {
  report.error = error?.stack ?? String(error);
  if (current) {
    current.status = 'failed';
    if (!current.checks.some(check => !check.passed)) {
      current.checks.push({ name: error?.message ?? String(error), passed: false });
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
  await writeFile(new URL('report.json', output), JSON.stringify(report, null, 2) + '\n');
}
