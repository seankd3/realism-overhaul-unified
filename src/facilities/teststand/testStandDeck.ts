import type {
  Cooling, EngineAnalysis, EngineDesign, JetCycle, LiquidPropellantId, RocketCycle,
} from '../../contracts/engine.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import { getEngineMaturityMetrics, type EngineMaturity } from '../../program/hardwareFaults.ts';
import {
  COOLING_OPTIONS, JET_CYCLES, LIQUID_PROPELLANTS, NOZZLE_ALLOYS, ROCKET_CYCLES,
  jetIspS, requirementForAlloy, requirementForCooling, requirementForCycle, requirementForPropellant,
} from './testStandConfig.ts';

interface RangeControl {
  readonly wrap: HTMLElement;
  readonly input: HTMLInputElement;
  readonly val: HTMLElement;
  readonly safeBar?: HTMLElement;
}

function makeRange(
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
  withSafeBar = false,
): RangeControl {
  const wrap = document.createElement('div');
  wrap.className = 'ts-field';
  wrap.innerHTML = `<div class="ts-field-head"><span>${label}</span><strong></strong></div>`
    + `<div class="ts-slider-wrap"><input type="range" min="${min}" max="${max}" step="${step}" value="${value}">`
    + (withSafeBar ? `<div class="ts-safe-bar"><span class="ts-safe-mark"></span></div>` : '')
    + `</div>`;
  return {
    wrap,
    input: wrap.querySelector<HTMLInputElement>('input')!,
    val: wrap.querySelector<HTMLElement>('strong')!,
    safeBar: wrap.querySelector<HTMLElement>('.ts-safe-bar') ?? undefined,
  };
}

function makeSelect(label: string): { wrap: HTMLElement; select: HTMLSelectElement } {
  const wrap = document.createElement('div');
  wrap.className = 'ts-field';
  wrap.innerHTML = `<div class="ts-field-head"><span>${label}</span></div><select class="ts-select"></select>`;
  return { wrap, select: wrap.querySelector<HTMLSelectElement>('select')! };
}

export interface DeckContext {
  readonly capabilities: ProgramCapabilities;
  readonly getLastLiquidProp: () => LiquidPropellantId;
  readonly onCommit: (next: EngineDesign, rebuild: boolean) => void;
}

export function renderRocketFields(
  host: HTMLElement,
  d: Extract<EngineDesign, { kind: 'rocket' }>,
  ctx: DeckContext,
): void {
  const caps = ctx.capabilities;
  const cycleSel = makeSelect('Engine Cycle');
  for (const opt of ROCKET_CYCLES) {
    const req = requirementForCycle(opt.id, caps);
    const option = document.createElement('option');
    option.value = opt.id;
    option.textContent = req ? `${opt.label} [Locked: ${req}]` : opt.label;
    option.selected = d.cycle === opt.id;
    cycleSel.select.append(option);
  }
  cycleSel.select.addEventListener('change', () => {
    const cycle = cycleSel.select.value as RocketCycle;
    if (cycle === 'solid') {
      ctx.onCommit({
        kind: 'rocket', cycle: 'solid', propellant: 'composite-solid', cooling: 'ablative',
        chamberPressureBar: d.chamberPressureBar, throatDiameterM: d.throatDiameterM,
        expansionRatio: d.expansionRatio, nozzleAlloy: d.nozzleAlloy, gimbalDeg: d.gimbalDeg,
      }, true);
    } else {
      const cooling: Cooling = cycle === 'expander' ? 'regenerative'
        : (d.cycle === 'solid' ? 'film' : d.cooling);
      ctx.onCommit({
        kind: 'rocket', cycle, propellant: ctx.getLastLiquidProp(), cooling,
        chamberPressureBar: d.chamberPressureBar, throatDiameterM: d.throatDiameterM,
        expansionRatio: d.expansionRatio, nozzleAlloy: d.nozzleAlloy,
        gimbalDeg: d.gimbalDeg ?? 4, minThrottle: Math.max(caps.minThrottle, 0.6),
      }, true);
    }
  });
  host.append(cycleSel.wrap);

  if (d.cycle !== 'solid') {
    const propSel = makeSelect('Propellant');
    for (const opt of LIQUID_PROPELLANTS) {
      const req = requirementForPropellant(opt.id, caps);
      const option = document.createElement('option');
      option.value = opt.id;
      option.textContent = req ? `${opt.label} [Locked: ${req}]` : opt.label;
      option.selected = d.propellant === opt.id;
      propSel.select.append(option);
    }
    propSel.select.addEventListener('change', () => {
      ctx.onCommit({ ...d, propellant: propSel.select.value as LiquidPropellantId }, false);
    });
    host.append(propSel.wrap);
  }

  const maxBar = Math.max(80, Math.round(caps.maxChamberPressureBar * 2));
  const pRange = makeRange('Chamber Pressure', 10, maxBar, 1, d.chamberPressureBar, true);
  const syncP = (bar: number) => {
    const safePct = Math.max(5, Math.min(95, ((caps.maxChamberPressureBar - 10) / (maxBar - 10)) * 100));
    pRange.safeBar?.style.setProperty('--safe-pct', `${safePct.toFixed(1)}%`);
    pRange.val.textContent = `${bar} bar (safe <= ${caps.maxChamberPressureBar})`;
    pRange.val.dataset.tone = bar > caps.maxChamberPressureBar ? 'critical'
      : bar > caps.maxChamberPressureBar * 0.85 ? 'caution' : 'normal';
  };
  syncP(d.chamberPressureBar);
  pRange.input.addEventListener('input', () => {
    const chamberPressureBar = Number(pRange.input.value);
    syncP(chamberPressureBar);
    ctx.onCommit({ ...d, chamberPressureBar }, false);
  });
  host.append(pRange.wrap);

  const tRange = makeRange('Throat Diameter', 0.06, 0.42, 0.01, d.throatDiameterM);
  tRange.val.textContent = `${(d.throatDiameterM * 100).toFixed(0)} cm`;
  tRange.input.addEventListener('input', () => {
    const throatDiameterM = Number(tRange.input.value);
    tRange.val.textContent = `${(throatDiameterM * 100).toFixed(0)} cm`;
    ctx.onCommit({ ...d, throatDiameterM }, false);
  });
  host.append(tRange.wrap);

  const eRange = makeRange('Nozzle Expansion Ratio', 4, 60, 1, d.expansionRatio);
  eRange.val.textContent = `${d.expansionRatio}:1`;
  eRange.input.addEventListener('input', () => {
    const expansionRatio = Number(eRange.input.value);
    eRange.val.textContent = `${expansionRatio}:1`;
    ctx.onCommit({ ...d, expansionRatio }, false);
  });
  host.append(eRange.wrap);

  if (d.cycle !== 'solid') {
    const coolSel = makeSelect('Chamber Cooling');
    for (const opt of COOLING_OPTIONS) {
      const req = requirementForCooling(opt.id, caps);
      const option = document.createElement('option');
      option.value = opt.id;
      option.textContent = req ? `${opt.label} [Locked: ${req}]` : opt.label;
      option.selected = d.cooling === opt.id;
      option.disabled = d.cycle === 'expander' && opt.id !== 'regenerative';
      coolSel.select.append(option);
    }
    coolSel.select.addEventListener('change', () => {
      ctx.onCommit({ ...d, cooling: coolSel.select.value as Cooling }, false);
    });
    host.append(coolSel.wrap);
  }

  const alloySel = makeSelect('Nozzle Alloy');
  for (const opt of NOZZLE_ALLOYS) {
    const req = requirementForAlloy(opt.id, caps);
    const option = document.createElement('option');
    option.value = opt.id;
    option.textContent = req ? `${opt.label} [Locked: ${req}]` : `${opt.label} (${opt.hint})`;
    option.selected = d.nozzleAlloy === opt.id;
    alloySel.select.append(option);
  }
  alloySel.select.addEventListener('change', () => {
    ctx.onCommit({ ...d, nozzleAlloy: alloySel.select.value as 'stainless' | 'nozzle-alloy' }, false);
  });
  host.append(alloySel.wrap);
}

export function renderJetFields(
  host: HTMLElement,
  d: Extract<EngineDesign, { kind: 'jet' }>,
  ctx: DeckContext,
): void {
  const caps = ctx.capabilities;
  const cycleSel = makeSelect('Jet Cycle');
  for (const opt of JET_CYCLES) {
    const req = requirementForCycle(opt.id, caps);
    const option = document.createElement('option');
    option.value = opt.id;
    option.textContent = req ? `${opt.label} [Locked: ${req}]` : opt.label;
    option.selected = d.cycle === opt.id;
    cycleSel.select.append(option);
  }
  cycleSel.select.addEventListener('change', () => {
    const cycle = cycleSel.select.value as JetCycle;
    if (cycle === 'ramjet') {
      ctx.onCommit({ kind: 'jet', cycle: 'ramjet', airFlowKgS: d.airFlowKgS, combustorTempK: 1850, inletMach: 2.0 }, true);
    } else if (cycle === 'turbofan') {
      ctx.onCommit({ kind: 'jet', cycle: 'turbofan', airFlowKgS: d.airFlowKgS, pressureRatio: 12, turbineInletTempK: 1080, bypassRatio: 4 }, true);
    } else {
      ctx.onCommit({ kind: 'jet', cycle, airFlowKgS: d.airFlowKgS, pressureRatio: 9, turbineInletTempK: 1080 }, true);
    }
  });
  host.append(cycleSel.wrap);

  const flowRange = makeRange('Airflow Rate', 20, 220, 5, d.airFlowKgS);
  flowRange.val.textContent = `${d.airFlowKgS} kg/s`;
  flowRange.input.addEventListener('input', () => {
    const airFlowKgS = Number(flowRange.input.value);
    flowRange.val.textContent = `${airFlowKgS} kg/s`;
    ctx.onCommit({ ...d, airFlowKgS }, false);
  });
  host.append(flowRange.wrap);

  if (d.cycle === 'ramjet') {
    const mRange = makeRange('Test Inlet Mach', 1.5, 4.0, 0.1, d.inletMach);
    mRange.val.textContent = `M ${d.inletMach.toFixed(1)}`;
    mRange.input.addEventListener('input', () => {
      const inletMach = Number(mRange.input.value);
      mRange.val.textContent = `M ${inletMach.toFixed(1)}`;
      ctx.onCommit({ ...d, inletMach }, false);
    });
    const cRange = makeRange('Combustor Temp', 1300, 2200, 25, d.combustorTempK);
    cRange.val.textContent = `${d.combustorTempK} K`;
    cRange.input.addEventListener('input', () => {
      const combustorTempK = Number(cRange.input.value);
      cRange.val.textContent = `${combustorTempK} K`;
      ctx.onCommit({ ...d, combustorTempK }, false);
    });
    host.append(mRange.wrap, cRange.wrap);
    return;
  }

  const prRange = makeRange('Pressure Ratio', 4, 28, 0.5, d.pressureRatio);
  prRange.val.textContent = `${d.pressureRatio.toFixed(1)}:1`;
  prRange.input.addEventListener('input', () => {
    const pressureRatio = Number(prRange.input.value);
    prRange.val.textContent = `${pressureRatio.toFixed(1)}:1`;
    ctx.onCommit({ ...d, pressureRatio }, false);
  });
  host.append(prRange.wrap);

  const maxTit = Math.max(1550, caps.maxTurbineInletTempK + 350);
  const titRange = makeRange('Turbine Inlet Temp', 850, maxTit, 10, d.turbineInletTempK, true);
  const syncTit = (k: number) => {
    const safePct = Math.max(5, Math.min(95, ((caps.maxTurbineInletTempK - 850) / (maxTit - 850)) * 100));
    titRange.safeBar?.style.setProperty('--safe-pct', `${safePct.toFixed(1)}%`);
    titRange.val.textContent = `${k} K (safe <= ${caps.maxTurbineInletTempK} K)`;
    titRange.val.dataset.tone = k > caps.maxTurbineInletTempK ? 'critical'
      : k > caps.maxTurbineInletTempK * 0.92 ? 'caution' : 'normal';
  };
  syncTit(d.turbineInletTempK);
  titRange.input.addEventListener('input', () => {
    const turbineInletTempK = Number(titRange.input.value);
    syncTit(turbineInletTempK);
    ctx.onCommit({ ...d, turbineInletTempK }, false);
  });
  host.append(titRange.wrap);
}

export function renderSpecGrid(
  specsEl: HTMLElement,
  analysis: EngineAnalysis,
  maturity?: EngineMaturity,
): void {
  const metrics = maturity ? getEngineMaturityMetrics(maturity) : null;
  const addedMass = metrics?.addedDryMassKg ?? 0;
  const effectiveMargin = analysis.designMargin + (metrics?.marginBonus ?? 0);
  const effectiveMassKg = analysis.dryMassKg + addedMass;
  const effectiveTwr = addedMass > 0 && effectiveMassKg > 0
    ? analysis.thrustWeightRatio * (analysis.dryMassKg / effectiveMassKg)
    : analysis.thrustWeightRatio;
  const marginPct = Math.round(effectiveMargin * 100);
  const marginTone = effectiveMargin < 0 ? 'critical' : effectiveMargin < 0.12 ? 'caution' : 'normal';
  const marginText = `${marginPct >= 0 ? '+' : ''}${marginPct}% ${effectiveMargin < 0 ? 'OVERLIMIT' : effectiveMargin < 0.12 ? 'TIGHT' : 'SAFE'}`;
  const massText = addedMass > 0
    ? `${Math.round(effectiveMassKg)} kg (+${addedMass})`
    : `${Math.round(analysis.dryMassKg)} kg`;

  const cells: [string, string, string?][] = analysis.kind === 'rocket'
    ? [
        ['SL / Vac Thrust', `${(analysis.maxThrustSLN / 1000).toFixed(1)} / ${(analysis.maxThrustVacN / 1000).toFixed(1)} kN`],
        ['SL / Vac ISP', `${Math.round(analysis.ispSLS)} / ${Math.round(analysis.ispVacS)} s`],
        ['SL TWR', `${effectiveTwr.toFixed(1)}`],
        ['Dry Mass', massText],
        ['Design Margin', marginText, marginTone],
        ['Flow Status', analysis.flowSeparation ? 'SEPARATED' : 'ATTACHED', analysis.flowSeparation ? 'caution' : 'normal'],
      ]
    : [
        ['Static Thrust', `${(analysis.thrustN / 1000).toFixed(1)} kN`],
        ['Specific Impulse', `${Math.round(jetIspS(analysis))} s`],
        ['TWR', `${effectiveTwr.toFixed(1)}`],
        ['Dry Mass', massText],
        ['Design Margin', marginText, marginTone],
        ['Operability', analysis.operable ? 'NOMINAL' : 'NO-LIGHT', analysis.operable ? 'normal' : 'critical'],
      ];
  specsEl.innerHTML = cells.map(([label, val, tone]) =>
    `<div class="ts-spec"><span>${label}</span><strong${tone ? ` data-tone="${tone}"` : ''}>${val}</strong></div>`,
  ).join('');
}
