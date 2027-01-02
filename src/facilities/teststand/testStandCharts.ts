import type { TelemetrySample, TestStandRunnerSnapshot } from './testStandRunner.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';
const VIEW_W = 240;
const VIEW_H = 56;
const PAD_T = 5;
const PAD_B = 5;
const PLOT_H = VIEW_H - PAD_T - PAD_B;

interface ChartChannel {
  readonly root: HTMLElement;
  readonly valueEl: HTMLElement;
  readonly limitEl: HTMLElement;
  readonly redline: SVGLineElement;
  readonly trace: SVGPolylineElement;
  readonly fill: SVGPolygonElement;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}

function createChannel(title: string, color: string): ChartChannel {
  const root = document.createElement('div');
  root.className = 'ts-chart';
  root.innerHTML = `<div class="ts-chart-head"><span>${title}</span><strong class="ts-chart-val">—</strong></div>`
    + `<div class="ts-chart-sub"></div>`;
  const valueEl = root.querySelector<HTMLElement>('.ts-chart-val')!;
  const limitEl = root.querySelector<HTMLElement>('.ts-chart-sub')!;

  const svg = svgEl('svg', { viewBox: `0 0 ${VIEW_W} ${VIEW_H}`, preserveAspectRatio: 'none' });
  for (const frac of [0.25, 0.5, 0.75]) {
    const y = (PAD_T + PLOT_H * frac).toFixed(1);
    svg.append(svgEl('line', {
      x1: '0', x2: String(VIEW_W), y1: y, y2: y,
      stroke: 'rgba(255, 240, 208, 0.10)', 'stroke-width': '1',
    }));
  }
  const redline = svgEl('line', {
    x1: '0', x2: String(VIEW_W), y1: '10', y2: '10',
    stroke: '#ff7066', 'stroke-width': '1.2', 'stroke-dasharray': '4 3',
  });
  const fill = svgEl('polygon', { fill: color, 'fill-opacity': '0.16', points: '' });
  const trace = svgEl('polyline', {
    fill: 'none', stroke: color, 'stroke-width': '1.8',
    'stroke-linejoin': 'round', 'stroke-linecap': 'round', points: '',
  });
  svg.append(fill, redline, trace);
  root.append(svg);
  return { root, valueEl, limitEl, redline, trace, fill };
}

function plotSeries(
  channel: ChartChannel,
  samples: readonly TelemetrySample[],
  pick: (s: TelemetrySample) => number,
  minVal: number,
  maxVal: number,
  limitVal: number | null,
  strokeColor?: string,
): void {
  const span = Math.max(1e-6, maxVal - minVal);
  const toY = (v: number) => {
    const norm = Math.max(0, Math.min(1, (v - minVal) / span));
    return PAD_T + PLOT_H * (1 - norm);
  };

  if (limitVal === null) {
    channel.redline.setAttribute('opacity', '0');
  } else {
    const ly = toY(limitVal).toFixed(1);
    channel.redline.setAttribute('y1', ly);
    channel.redline.setAttribute('y2', ly);
    channel.redline.setAttribute('opacity', '0.9');
  }

  if (strokeColor) {
    channel.trace.setAttribute('stroke', strokeColor);
    channel.fill.setAttribute('fill', strokeColor);
  }

  if (samples.length < 2) {
    channel.trace.setAttribute('points', '');
    channel.fill.setAttribute('points', '');
    return;
  }

  const pts: string[] = [];
  const lastIdx = samples.length - 1;
  for (let i = 0; i < samples.length; i++) {
    const x = (i / lastIdx) * VIEW_W;
    const y = toY(pick(samples[i]!));
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const poly = pts.join(' ');
  const bottom = (PAD_T + PLOT_H).toFixed(1);
  channel.trace.setAttribute('points', poly);
  channel.fill.setAttribute('points', `0,${bottom} ${poly} ${VIEW_W},${bottom}`);
}

export class TestStandStripCharts {
  readonly element: HTMLElement;
  private readonly pressure: ChartChannel;
  private readonly temp: ChartChannel;
  private readonly thrust: ChartChannel;

  constructor() {
    this.element = document.createElement('div');
    this.element.className = 'ts-charts';
    this.pressure = createChannel('CHAMBER PRESS', '#ffc477');
    this.temp = createChannel('THROAT TEMP', '#89e8bc');
    this.thrust = createChannel('THRUST', '#7cd4ff');
    this.element.append(this.pressure.root, this.temp.root, this.thrust.root);
  }

  update(state: TestStandRunnerSnapshot): void {
    const pCeil = Math.max(state.pressureLimitBar * 1.35, state.peakPressureBar * 1.15, 20);
    this.pressure.valueEl.textContent = `${state.chamberPressureBar.toFixed(1)} bar`;
    this.pressure.limitEl.textContent = `Limit ${state.pressureLimitBar.toFixed(0)} bar`;
    const pOver = state.chamberPressureBar > state.pressureLimitBar;
    this.pressure.valueEl.dataset.tone = pOver ? 'critical' : 'normal';
    plotSeries(
      this.pressure,
      state.history,
      s => s.pressureBar,
      0,
      pCeil,
      state.pressureLimitBar,
      pOver ? '#ff8584' : '#ffc477',
    );

    const tCeil = Math.max(state.tempLimitK * 1.18, state.peakTempK * 1.05, 800);
    const tColor = state.thermalZone === 'crimson'
      ? '#ff8584'
      : state.thermalZone === 'amber'
        ? '#ffc477'
        : '#89e8bc';
    this.temp.valueEl.textContent = `${Math.round(state.throatTempK)} K`;
    this.temp.limitEl.textContent = `Redline ${Math.round(state.tempLimitK)} K`;
    this.temp.valueEl.dataset.tone = state.thermalZone === 'crimson'
      ? 'critical'
      : state.thermalZone === 'amber'
        ? 'caution'
        : 'normal';
    plotSeries(this.temp, state.history, s => s.tempK, 250, tCeil, state.tempLimitK, tColor);

    const fCeil = Math.max(state.maxThrustN * 1.15, state.peakThrustN * 1.1, 1000);
    this.thrust.valueEl.textContent = `${(state.thrustN / 1000).toFixed(1)} kN`;
    this.thrust.limitEl.textContent = state.ispS > 0 ? `ISP ${Math.round(state.ispS)} s` : 'Standby';
    this.thrust.valueEl.dataset.tone = 'normal';
    plotSeries(this.thrust, state.history, s => s.thrustN, 0, fCeil, null);
  }
}
