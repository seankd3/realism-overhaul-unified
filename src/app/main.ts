import {
  formatSceneRoute,
  parseSceneRoute,
  type SceneRoute,
  type SimSnapshot,
} from '../contracts/index.ts';
import { CRAFT_BLUEPRINTS, MATERIAL_IDS, MATERIALS } from '../data/index.ts';
import { createInitialProgramState } from '../program/index.ts';
import { SimWorld } from '../sim/index.ts';

const QUICK_ROUTES: readonly { readonly label: string; readonly route: SceneRoute }[] = [
  {
    label: 'Gallery (Day)',
    route: { scene: 'gallery', site: 'desert', craft: 'xplane-0', time: 'day', autostart: false },
  },
  {
    label: 'Gallery (Twilight)',
    route: {
      scene: 'gallery',
      site: 'desert',
      craft: 'xplane-0',
      time: 'twilight',
      autostart: false,
    },
  },
  {
    label: 'Desert X-Plane',
    route: { scene: 'flight', site: 'desert', craft: 'xplane-0', time: 'day', autostart: true },
  },
  {
    label: 'Cape Sounding Rocket',
    route: { scene: 'flight', site: 'cape', craft: 'sounding-0', time: 'day', autostart: true },
  },
];

function applyBaseStyles(): void {
  const style = document.createElement('style');
  style.textContent = `
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      background: #14171c;
      color: #e4e7ec;
      line-height: 1.45;
    }
    .shell { max-width: 960px; margin: 0 auto; padding: 24px; }
    .header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #2b313c; padding-bottom: 12px; margin-bottom: 18px; }
    .title { font-size: 18px; letter-spacing: 0.08em; text-transform: uppercase; color: #f3c969; margin: 0; }
    .badge { font-size: 12px; color: #9aa4b2; }
    .nav { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 20px; }
    .nav a {
      color: #dce1e8; text-decoration: none; font-size: 12px;
      padding: 6px 10px; border: 1px solid #323946; border-radius: 4px; background: #1c2129;
    }
    .nav a:hover { border-color: #f3c969; color: #f3c969; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
    .card { background: #1b2028; border: 1px solid #2a303b; border-radius: 6px; padding: 12px; }
    .label { font-size: 11px; color: #8c96a6; text-transform: uppercase; letter-spacing: 0.06em; }
    .value { font-size: 20px; color: #f4f6f8; margin-top: 4px; }
    .swatch { display: inline-block; width: 14px; height: 14px; border-radius: 3px; vertical-align: middle; margin-right: 8px; border: 1px solid #485263; }
    .controls { display: flex; gap: 10px; margin-top: 16px; }
    button {
      font: inherit; font-size: 12px; padding: 7px 14px; border-radius: 4px;
      border: 1px solid #f3c969; background: #26221a; color: #f3c969; cursor: pointer;
    }
    button:hover { background: #362f21; }
  `;
  document.head.appendChild(style);
}

function renderGallery(container: HTMLElement, route: SceneRoute): void {
  const cards = MATERIAL_IDS.map((id) => {
    const mat = MATERIALS[id];
    return `
      <div class="card">
        <div class="label"><span class="swatch" style="background:${mat.pbr.albedoHex}"></span>${mat.id}</div>
        <div style="margin-top:4px;font-size:14px;">${mat.name}</div>
        <div class="badge" style="margin-top:6px;">
          ${mat.detailPreset} · ${mat.densityKgM3} kg/m³ · Tmax ${mat.maxTempK} K
        </div>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="badge" style="margin-bottom:12px;">
      PBR Material Registry (${MATERIAL_IDS.length} materials) · Lighting: ${route.time} · Craft: ${Object.keys(CRAFT_BLUEPRINTS).join(', ')}
    </div>
    <div class="grid">${cards}</div>
  `;
}

function renderFlightSnapshot(container: HTMLElement, snap: SimSnapshot): void {
  const propPct =
    snap.propellantCapacityKg > 0
      ? ((snap.propellantKg / snap.propellantCapacityKg) * 100).toFixed(1)
      : '0.0';
  const apogeeKm = Number.isFinite(snap.apogeeAltM) ? (snap.apogeeAltM / 1000).toFixed(2) : 'INF';

  const metrics: readonly [string, string][] = [
    ['Phase', snap.phase.toUpperCase()],
    ['Altitude MSL', `${(snap.altitudeM / 1000).toFixed(3)} km`],
    ['Vertical Speed', `${snap.verticalSpeedMS.toFixed(1)} m/s`],
    ['Surface Speed', `${snap.surfaceSpeedMS.toFixed(1)} m/s`],
    ['Mach', snap.mach.toFixed(2)],
    ['Dynamic Pressure Q', `${(snap.dynamicPressurePa / 1000).toFixed(2)} kPa`],
    ['Thrust', `${(snap.thrustN / 1000).toFixed(1)} kN`],
    ['Propellant', `${propPct}% (${snap.propellantKg.toFixed(0)} kg)`],
    ['Apogee Est.', `${apogeeKm} km`],
    ['G-Load', `${snap.gLoad.toFixed(2)} g`],
    ['AoA', `${((snap.alphaRad * 180) / Math.PI).toFixed(1)}°`],
    ['MET', `T+${snap.simTimeSec.toFixed(1)} s`],
  ];

  container.innerHTML = `<div class="grid">${metrics
    .map(
      ([label, value]) => `
        <div class="card">
          <div class="label">${label}</div>
          <div class="value">${value}</div>
        </div>
      `,
    )
    .join('')}</div>`;
}

function boot(): void {
  applyBaseStyles();
  const root = document.getElementById('app');
  if (!root) {
    return;
  }

  const route = parseSceneRoute(window.location.search);
  const program = createInitialProgramState();

  const navHtml = QUICK_ROUTES.map(
    ({ label, route: r }) => `<a href="${formatSceneRoute(r)}">${label}</a>`,
  ).join('');

  root.innerHTML = `
    <div class="shell">
      <div class="header">
        <h1 class="title">Karman · Slice 0 Spine</h1>
        <span class="badge">${program.agencyName} · scene=${route.scene} · site=${route.site} · craft=${route.craft} · time=${route.time}</span>
      </div>
      <nav class="nav">${navHtml}</nav>
      <main id="scene-body"></main>
      <div class="controls" id="flight-controls"></div>
    </div>
  `;

  const body = document.getElementById('scene-body');
  const controls = document.getElementById('flight-controls');
  if (!body || !controls) {
    return;
  }

  if (route.scene === 'gallery') {
    renderGallery(body, route);
    return;
  }

  const sim = new SimWorld({ craftId: route.craft, siteId: route.site });
  if (route.autostart) {
    sim.applyCommand({
      throttle: 1,
      ignite: true,
      releaseClamps: true,
      pitch: route.craft === 'xplane-0' ? 0.35 : 0,
    });
  }

  const btnIgnite = document.createElement('button');
  btnIgnite.textContent = 'Full Throttle / Launch';
  btnIgnite.addEventListener('click', () => {
    sim.applyCommand({ throttle: 1, ignite: true, releaseClamps: true });
  });

  const btnReset = document.createElement('button');
  btnReset.textContent = 'Reset';
  btnReset.addEventListener('click', () => {
    sim.reset();
    renderFlightSnapshot(body, sim.getSnapshot());
  });

  controls.append(btnIgnite, btnReset);
  renderFlightSnapshot(body, sim.getSnapshot());

  let lastMs = performance.now();
  const tick = (nowMs: number): void => {
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastMs) / 1000));
    lastMs = nowMs;
    sim.step(dt);
    renderFlightSnapshot(body, sim.getSnapshot());
    window.requestAnimationFrame(tick);
  };
  window.requestAnimationFrame(tick);
}

boot();
