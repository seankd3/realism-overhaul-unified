import type {
  Cooling, EngineAnalysis, EngineDesign, JetCycle, LiquidPropellantId, RocketCycle,
} from '../../contracts/engine.ts';
import type { ProgramCapabilities } from '../../data/tech.ts';
import type { EngineMaturity } from '../../program/hardwareFaults.ts';
import { applyMaturityToAnalysis } from '../../program/sessionWave6.ts';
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
  readonly getDesign: () => EngineDesign;
  readonly getLastLiquidProp: () => LiquidPropellantId;
  readonly getArchitectureDefaults?: () => { readonly minThrottle: number; readonly restarts: number; readonly gimbalDeg: number };
  readonly onCommit: (next: EngineDesign, rebuild: boolean) => void;
}

export function renderRocketFields(
  host: HTMLElement,
  d: Extract<EngineDesign, { kind: 'rocket' }>,
  ctx: DeckContext,
): void {
  const caps = ctx.capabilities;
  const current = (): Extract<EngineDesign, { kind: 'rocket' }> => {
    const live = ctx.getDesign();
    return live.kind === 'rocket' ? live : d;
  };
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
    const cur = current();
    const cycle = cycleSel.select.value as RocketCycle;
    if (cycle === 'solid') {
      ctx.onCommit({
        kind: 'rocket', cycle: 'solid', propellant: 'composite-solid', cooling: 'ablative',
        chamberPressureBar: cur.chamberPressureBar, throatDiameterM: cur.throatDiameterM,
        expansionRatio: cur.expansionRatio, nozzleAlloy: cur.nozzleAlloy, gimbalDeg: cur.gimbalDeg,
      }, true);
    } else {
      const cooling: Cooling = cycle === 'expander' ? 'regenerative'
        : (cur.cycle === 'solid' ? 'film' : cur.cooling);
      const prev = cur.cycle === 'solid' ? undefined : cur;
      const arch = ctx.getArchitectureDefaults?.();
      ctx.onCommit({
        kind: 'rocket', cycle, propellant: ctx.getLastLiquidProp(), cooling,
        chamberPressureBar: cur.chamberPressureBar, throatDiameterM: cur.throatDiameterM,
        expansionRatio: cur.expansionRatio, nozzleAlloy: cur.nozzleAlloy,
        gimbalDeg: cur.gimbalDeg ?? arch?.gimbalDeg ?? 4,
        minThrottle: prev?.minThrottle ?? arch?.minThrottle ?? 0.6,
        restarts: prev?.restarts ?? arch?.restarts ?? 0,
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
      const cur = current();
      if (cur.cycle !== 'solid') ctx.onCommit({ ...cur, propellant: propSel.select.value as LiquidPropellantId }, false);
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
    ctx.onCommit({ ...current(), chamberPressureBar }, false);
  });
  host.append(pRange.wrap);

  const tRange = makeRange('Throat Diameter', 0.06, 0.42, 0.01, d.throatDiameterM);
  tRange.val.textContent = `${(d.throatDiameterM * 100).toFixed(0)} cm`;
  tRange.input.addEventListener('input', () => {
    const throatDiameterM = Number(tRange.input.value);
    tRange.val.textContent = `${(throatDiameterM * 100).toFixed(0)} cm`;
    ctx.onCommit({ ...current(), throatDiameterM }, false);
  });
  host.append(tRange.wrap);

  const eRange = makeRange('Nozzle Expansion Ratio', 4, 60, 1, d.expansionRatio);
  eRange.val.textContent = `${d.expansionRatio}:1`;
  eRange.input.addEventListener('input', () => {
    const expansionRatio = Number(eRange.input.value);
    eRange.val.textContent = `${expansionRatio}:1`;
    ctx.onCommit({ ...current(), expansionRatio }, false);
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
      const cur = current();
      if (cur.cycle !== 'solid') ctx.onCommit({ ...cur, cooling: coolSel.select.value as Cooling }, false);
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
    ctx.onCommit({ ...current(), nozzleAlloy: alloySel.select.value as 'stainless' | 'nozzle-alloy' }, false);
  });
  host.append(alloySel.wrap);
}

export function renderJetFields(
  host: HTMLElement,
  d: Extract<EngineDesign, { kind: 'jet' }>,
  ctx: DeckContext,
): void {
  const caps = ctx.capabilities;
  const current = (): Extract<EngineDesign, { kind: 'jet' }> => {
    const live = ctx.getDesign();
    return live.kind === 'jet' ? live : d;
  };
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
    const cur = current();
    const cycle = cycleSel.select.value as JetCycle;
    if (cycle === 'ramjet') {
      ctx.onCommit({ kind: 'jet', cycle: 'ramjet', airFlowKgS: cur.airFlowKgS, combustorTempK: 1850, inletMach: 2.0 }, true);
    } else if (cycle === 'turbofan') {
      ctx.onCommit({ kind: 'jet', cycle: 'turbofan', airFlowKgS: cur.airFlowKgS, pressureRatio: 12, turbineInletTempK: 1080, bypassRatio: 4 }, true);
    } else {
      ctx.onCommit({ kind: 'jet', cycle, airFlowKgS: cur.airFlowKgS, pressureRatio: 9, turbineInletTempK: 1080 }, true);
    }
  });
  host.append(cycleSel.wrap);

  const flowRange = makeRange('Airflow Rate', 20, 220, 5, d.airFlowKgS);
  flowRange.val.textContent = `${d.airFlowKgS} kg/s`;
  flowRange.input.addEventListener('input', () => {
    const airFlowKgS = Number(flowRange.input.value);
    flowRange.val.textContent = `${airFlowKgS} kg/s`;
    ctx.onCommit({ ...current(), airFlowKgS }, false);
  });
  host.append(flowRange.wrap);

  if (d.cycle === 'ramjet') {
    const mRange = makeRange('Test Inlet Mach', 1.5, 4.0, 0.1, d.inletMach);
    mRange.val.textContent = `M ${d.inletMach.toFixed(1)}`;
    mRange.input.addEventListener('input', () => {
      const inletMach = Number(mRange.input.value);
      mRange.val.textContent = `M ${inletMach.toFixed(1)}`;
      const cur = current();
      if (cur.cycle === 'ramjet') ctx.onCommit({ ...cur, inletMach }, false);
    });
    const cRange = makeRange('Combustor Temp', 1300, 2200, 25, d.combustorTempK);
    cRange.val.textContent = `${d.combustorTempK} K`;
    cRange.input.addEventListener('input', () => {
      const combustorTempK = Number(cRange.input.value);
      cRange.val.textContent = `${combustorTempK} K`;
      const cur = current();
      if (cur.cycle === 'ramjet') ctx.onCommit({ ...cur, combustorTempK }, false);
    });
    host.append(mRange.wrap, cRange.wrap);
    return;
  }

  const prRange = makeRange('Pressure Ratio', 4, 28, 0.5, d.pressureRatio);
  prRange.val.textContent = `${d.pressureRatio.toFixed(1)}:1`;
  prRange.input.addEventListener('input', () => {
    const pressureRatio = Number(prRange.input.value);
    prRange.val.textContent = `${pressureRatio.toFixed(1)}:1`;
    const cur = current();
    if (cur.cycle !== 'ramjet') ctx.onCommit({ ...cur, pressureRatio }, false);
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
    const cur = current();
    if (cur.cycle !== 'ramjet') ctx.onCommit({ ...cur, turbineInletTempK }, false);
  });
  host.append(titRange.wrap);
}

export function renderSpecGrid(
  specsEl: HTMLElement,
  analysis: EngineAnalysis,
  maturity?: EngineMaturity,
): void {
  const adjusted = applyMaturityToAnalysis(analysis, maturity);
  const addedMass = Math.round((adjusted.dryMassKg - analysis.dryMassKg) * 100) / 100;
  const marginPct = Math.round(adjusted.designMargin * 100);
  const marginTone = adjusted.designMargin < 0 ? 'critical' : adjusted.designMargin < 0.12 ? 'caution' : 'normal';
  const marginText = `${marginPct >= 0 ? '+' : ''}${marginPct}% ${adjusted.designMargin < 0 ? 'OVERLIMIT' : adjusted.designMargin < 0.12 ? 'TIGHT' : 'SAFE'}`;
  const massText = addedMass > 0
    ? `${Math.round(adjusted.dryMassKg)} kg (+${addedMass})`
    : `${Math.round(adjusted.dryMassKg)} kg`;

  const cells: [string, string, string?][] = adjusted.kind === 'rocket'
    ? [
        ['SL / Vac Thrust', `${(adjusted.maxThrustSLN / 1000).toFixed(1)} / ${(adjusted.maxThrustVacN / 1000).toFixed(1)} kN`],
        ['SL / Vac ISP', `${Math.round(adjusted.ispSLS)} / ${Math.round(adjusted.ispVacS)} s`],
        ['SL TWR', `${adjusted.thrustWeightRatio.toFixed(1)}`],
        ['Dry Mass', massText],
        ['Design Margin', marginText, marginTone],
        ['Flow Status', adjusted.flowSeparation ? 'SEPARATED' : 'ATTACHED', adjusted.flowSeparation ? 'caution' : 'normal'],
      ]
    : [
        ['Static Thrust', `${(adjusted.thrustN / 1000).toFixed(1)} kN`],
        ['Specific Impulse', `${Math.round(jetIspS(adjusted))} s`],
        ['TWR', `${adjusted.thrustWeightRatio.toFixed(1)}`],
        ['Dry Mass', massText],
        ['Design Margin', marginText, marginTone],
        ['Operability', adjusted.operable ? 'NOMINAL' : 'NO-LIGHT', adjusted.operable ? 'normal' : 'critical'],
      ];
  specsEl.innerHTML = cells.map(([label, val, tone]) =>
    `<div class="ts-spec"><span>${label}</span><strong${tone ? ` data-tone="${tone}"` : ''}>${val}</strong></div>`,
  ).join('');
}
