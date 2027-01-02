import type { GroundFluid, SpaceportState } from '../../program/spaceport.ts';
import {
  BUILD_CATEGORIES, BUILDER_CATALOG, CATALOG_BY_KEY, getAllSiteFacilities, getFacilityRadii,
  getMaxPurchasableKg, getPadReadiness, isUnderConstruction, PRIMARY_FLUIDS,
  type BuildCatalogEntry, type BuildCategory, type PlacementPreview,
} from './builderState.ts';
import './builder.css';

export interface SpaceportBuilderUiOptions {
  readonly root: HTMLElement;
  readonly site: SpaceportState;
  readonly funds: number;
  readonly calendarDate?: string;
  readonly onSelectTool: (entry: BuildCatalogEntry | null) => void;
  readonly onBuyPropellant: (farmId: string, fluid: GroundFluid, kg: number) => void;
  readonly onFastForward: () => void;
  readonly onRecenter: () => void;
  readonly onCloseInspector: () => void;
  readonly onNavigateBack: () => void;
}

function fmtFunds(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function fmtKg(n: number): string {
  return n >= 10_000 ? `${(n / 1_000).toFixed(1)}t` : `${Math.round(n).toLocaleString()} kg`;
}

export class SpaceportBuilderUi {
  private readonly el = document.createElement('section');
  private readonly events = new AbortController();
  private readonly opts: SpaceportBuilderUiOptions;
  private site: SpaceportState;
  private funds: number;
  private calendarDate: string | undefined;
  private selectedId: string | null = null;
  private activeTool: BuildCatalogEntry | null = null;
  private activeCategory: BuildCategory = 'pads';
  private preview: PlacementPreview | null = null;
  private previewPos: { xM: number; zM: number } | null = null;
  private toast: { text: string; tone: 'ok' | 'err' } | null = null;

  private readonly siteEl: HTMLElement;
  private readonly dayEl: HTMLElement;
  private readonly fundsEl: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly buildCountEl: HTMLElement;
  private readonly ffBtn: HTMLButtonElement;
  private readonly bannerEl: HTMLElement;
  private readonly inspectorEl: HTMLElement;
  private readonly tabsEl: HTMLElement;
  private readonly cardsEl: HTMLElement;
  private readonly cancelBtn: HTMLButtonElement;

  constructor(options: SpaceportBuilderUiOptions) {
    this.opts = options;
    this.site = options.site;
    this.funds = options.funds;
    this.calendarDate = options.calendarDate;

    this.el.className = 'km-sb';
    this.el.setAttribute('aria-label', 'Spaceport Builder');
    this.el.innerHTML = `
      <header class="km-sb-topbar km-sb-panel">
        <div class="km-sb-brand">
          <span class="km-sb-badge" data-f="site">CAPE SPACEPORT</span>
          <span class="km-sb-day" data-f="day">Day 0</span>
        </div>
        <dl class="km-sb-metrics">
          <div class="km-sb-metric"><dt>Funds</dt><dd data-f="funds" data-tone="green">$0</dd></div>
          <div class="km-sb-metric"><dt>Facilities</dt><dd data-f="count">0</dd></div>
          <div class="km-sb-metric"><dt>Building</dt><dd data-f="building" data-tone="amber">0</dd></div>
        </dl>
        <div class="km-sb-actions">
          <button type="button" class="km-sb-primary" data-a="ff">Fast-Forward Construction</button>
          <button type="button" data-a="recenter">Recenter</button>
          <button type="button" data-a="back">Space Center</button>
        </div>
      </header>
      <aside class="km-sb-inspector km-sb-panel" data-open="false" aria-live="polite"></aside>
      <div class="km-sb-palette-wrap">
        <div class="km-sb-banner km-sb-panel" data-visible="false" role="status"></div>
        <footer class="km-sb-palette km-sb-panel">
          <div class="km-sb-tabs">
            <div class="km-sb-tab-list">
              ${BUILD_CATEGORIES.map(c =>
                `<button type="button" data-cat="${c.id}" data-active="${c.id === 'pads'}">${c.label}</button>`,
              ).join('')}
            </div>
            <button type="button" data-a="cancel" style="display:none">Cancel Build (Esc)</button>
          </div>
          <div class="km-sb-cards"></div>
        </footer>
      </div>
    `;

    this.siteEl = this.el.querySelector('[data-f="site"]')!;
    this.dayEl = this.el.querySelector('[data-f="day"]')!;
    this.fundsEl = this.el.querySelector('[data-f="funds"]')!;
    this.countEl = this.el.querySelector('[data-f="count"]')!;
    this.buildCountEl = this.el.querySelector('[data-f="building"]')!;
    this.ffBtn = this.el.querySelector('[data-a="ff"]')!;
    this.bannerEl = this.el.querySelector('.km-sb-banner')!;
    this.inspectorEl = this.el.querySelector('.km-sb-inspector')!;
    this.tabsEl = this.el.querySelector('.km-sb-tab-list')!;
    this.cardsEl = this.el.querySelector('.km-sb-cards')!;
    this.cancelBtn = this.el.querySelector('[data-a="cancel"]')!;

    this.bindEvents();
    this.render();
    options.root.append(this.el);
  }

  setState(
    site: SpaceportState,
    funds: number,
    selectedId: string | null,
    activeTool: BuildCatalogEntry | null,
    calendarDate?: string,
  ): void {
    this.site = site;
    this.funds = funds;
    this.calendarDate = calendarDate;
    this.selectedId = selectedId;
    this.activeTool = activeTool;
    this.render();
  }

  setPlacementPreview(preview: PlacementPreview | null, pos: { xM: number; zM: number } | null): void {
    this.preview = preview;
    this.previewPos = pos;
    this.renderBanner();
  }

  showNotice(text: string, tone: 'ok' | 'err'): void {
    this.toast = { text, tone };
    this.renderBanner();
  }

  dispose(): void {
    this.events.abort();
    this.el.remove();
  }

  private bindEvents(): void {
    const { signal } = this.events;
    this.ffBtn.addEventListener('click', () => this.opts.onFastForward(), { signal });
    this.el.querySelector('[data-a="recenter"]')!.addEventListener('click', () => this.opts.onRecenter(), { signal });
    this.el.querySelector('[data-a="back"]')!.addEventListener('click', () => this.opts.onNavigateBack(), { signal });
    this.cancelBtn.addEventListener('click', () => this.opts.onSelectTool(null), { signal });

    this.tabsEl.addEventListener('click', e => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-cat]');
      if (!btn) return;
      this.activeCategory = btn.dataset.cat as BuildCategory;
      this.renderPalette();
    }, { signal });

    this.cardsEl.addEventListener('click', e => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-key]');
      if (!btn) return;
      const entry = CATALOG_BY_KEY.get(btn.dataset.key ?? '') ?? null;
      const next = entry && this.activeTool?.key === entry.key ? null : entry;
      this.toast = null;
      this.opts.onSelectTool(next);
    }, { signal });

    this.inspectorEl.addEventListener('click', e => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-a="close-insp"]')) {
        this.opts.onCloseInspector();
        return;
      }
      if (target.closest('[data-a="ff-insp"]')) {
        this.opts.onFastForward();
        return;
      }
      const buyBtn = target.closest<HTMLButtonElement>('button[data-buy-fluid]');
      if (buyBtn && this.selectedId) {
        const fluid = buyBtn.dataset.buyFluid as GroundFluid;
        const kg = Number(buyBtn.dataset.buyKg);
        if (Number.isFinite(kg) && kg > 0) this.opts.onBuyPropellant(this.selectedId, fluid, kg);
      }
    }, { signal });

    window.addEventListener('keydown', e => {
      if (e.key === 'Escape' && this.activeTool) this.opts.onSelectTool(null);
    }, { signal });
  }

  private render(): void {
    this.siteEl.textContent = `${this.site.siteId.toUpperCase()} SPACEPORT`;
    this.dayEl.textContent = this.calendarDate
      ? `${this.calendarDate} · Day ${Math.round(this.site.day)}`
      : `Day ${Math.round(this.site.day)}`;
    this.fundsEl.textContent = fmtFunds(this.funds);
    this.countEl.textContent = String(this.site.facilities.filter(f => f.type !== 'crawlerway').length);
    const pending = this.site.construction.filter(j => j.facility.type !== 'crawlerway');
    this.buildCountEl.textContent = String(pending.length);
    const maxDay = this.site.construction.reduce((m, j) => Math.max(m, j.completionDay), this.site.day);
    const rem = Math.ceil(maxDay - this.site.day);
    this.ffBtn.textContent = rem > 0 ? `Fast-Forward (+${rem}d)` : 'Advance +15d';
    this.cancelBtn.style.display = this.activeTool ? '' : 'none';
    this.renderPalette();
    this.renderInspector();
    this.renderBanner();
  }

  private renderPalette(): void {
    for (const btn of this.tabsEl.querySelectorAll<HTMLButtonElement>('button[data-cat]')) {
      btn.dataset.active = String(btn.dataset.cat === this.activeCategory);
    }
    const items = BUILDER_CATALOG.filter(e => e.category === this.activeCategory);
    this.cardsEl.innerHTML = items.map(e => {
      const afford = this.funds >= e.costFunds;
      const specs = e.blastRadiusM > 0
        ? `${e.days}d · Blast ${e.blastRadiusM}m${e.acousticRadiusM > 0 ? ` · Acoustic ${e.acousticRadiusM}m` : ''}`
        : `${e.days}d · Footprint ${e.footprintRadiusM}m`;
      return `
        <button type="button" class="km-sb-card" data-key="${e.key}" data-selected="${this.activeTool?.key === e.key}">
          <span class="km-sb-card-head">
            <span>${e.name}</span>
            <span class="km-sb-card-cost" data-afford="${afford}">${fmtFunds(e.costFunds)}</span>
          </span>
          <span class="km-sb-card-meta">${specs}</span>
          <span class="km-sb-card-desc">${e.description}</span>
        </button>
      `;
    }).join('');
  }

  private renderBanner(): void {
    if (this.activeTool && this.preview && this.previewPos) {
      const links: string[] = [];
      if (this.preview.autoLinkFarmId) links.push(`Pipeline → ${this.preview.autoLinkFarmId}`);
      if (this.preview.autoLinkHallId) links.push(`Crawlerway → ${this.preview.autoLinkHallId}`);
      const posStr = `(${this.previewPos.xM}m, ${this.previewPos.zM}m)`;
      this.bannerEl.dataset.visible = 'true';
      this.bannerEl.dataset.tone = this.preview.valid ? 'ok' : 'err';
      this.bannerEl.textContent = this.preview.valid
        ? `${this.activeTool.shortName} ${posStr} · Valid${links.length ? ` · ${links.join(' · ')}` : ''}`
        : `${this.activeTool.shortName} ${posStr} · ${this.preview.reason ?? 'Setback violation'}`;
      return;
    }
    if (this.toast) {
      this.bannerEl.dataset.visible = 'true';
      this.bannerEl.dataset.tone = this.toast.tone;
      this.bannerEl.textContent = this.toast.text;
      return;
    }
    this.bannerEl.dataset.visible = 'false';
  }

  private renderInspector(): void {
    const facility = this.selectedId
      ? getAllSiteFacilities(this.site).find(f => f.id === this.selectedId)
      : null;
    if (!facility) {
      this.inspectorEl.dataset.open = 'false';
      return;
    }
    this.inspectorEl.dataset.open = 'true';
    const radii = getFacilityRadii(facility);
    const pending = isUnderConstruction(this.site, facility.id);
    const statusPill = pending
      ? `<span class="km-sb-pill" data-tone="warn">Building · ${pending.remainingDays}d left</span>`
      : `<span class="km-sb-pill" data-tone="ok">Operational</span>`;

    let body = '';
    if ('class' in facility) {
      const r = getPadReadiness(this.site, facility.id);
      const pipeLabel = r.pipeline ? `Connected (${r.farmId})` : r.farmId ? `Queued (${r.farmId})` : 'Disconnected';
      const pipeTone = r.pipeline ? 'ok' : r.farmId ? 'warn' : 'err';
      const roadRow = facility.type === 'launch-pad'
        ? `<div class="km-sb-readiness-row"><span>Crawlerway</span><span class="km-sb-pill" data-tone="${r.crawlerway ? 'ok' : r.hallId ? 'warn' : 'err'}">Crawlerway: ${r.crawlerway ? `Connected (${r.hallId})` : r.hallId ? `Queued (${r.hallId})` : 'Not Linked'}</span></div>`
        : '';
      body += `
        <div class="km-sb-readiness">
          <div class="km-sb-readiness-row"><span>Vehicle Class</span><span class="km-sb-pill">${facility.class.toUpperCase()}</span></div>
          <div class="km-sb-readiness-row"><span>Propellant Line</span><span class="km-sb-pill" data-tone="${pipeTone}">Pipeline: ${pipeLabel}</span></div>
          ${roadRow}
        </div>
      `;
    }

    if (facility.type === 'tank-farm') {
      const stock = this.site.farms[facility.id] ?? {};
      body += `<div class="km-sb-fuels">${PRIMARY_FLUIDS.map(spec => {
        const cap = facility.capacityKg[spec.id] ?? 0;
        const cur = stock[spec.id] ?? 0;
        const pct = cap > 0 ? Math.min(100, (cur / cap) * 100) : 0;
        const maxBuy = pending ? 0 : getMaxPurchasableKg(this.site, facility.id, spec.id, this.funds);
        const batch = Math.min(spec.batchKg, maxBuy);
        const batchCost = batch * spec.pricePerKg;
        const fillCost = maxBuy * spec.pricePerKg;
        const boil = spec.boiloffPctPerDay > 0 ? ` · -${spec.boiloffPctPerDay.toFixed(1)}%/d` : '';
        return `
          <div class="km-sb-fuel">
            <div class="km-sb-fuel-top">
              <span class="km-sb-fuel-name">${spec.label}</span>
              <span class="km-sb-fuel-val">${fmtKg(cur)} / ${fmtKg(cap)}</span>
            </div>
            <div class="km-sb-bar"><i style="width:${pct.toFixed(1)}%"></i></div>
            <div class="km-sb-fuel-btns">
              <span class="km-sb-fuel-meta">$${spec.pricePerKg.toFixed(2)}/kg${boil}</span>
              <span>
                <button type="button" data-buy-fluid="${spec.id}" data-buy-kg="${batch}" ${batch <= 0 ? 'disabled' : ''}>+${fmtKg(batch || spec.batchKg)} (${fmtFunds(batchCost || spec.batchKg * spec.pricePerKg)})</button>
                <button type="button" data-buy-fluid="${spec.id}" data-buy-kg="${maxBuy}" ${maxBuy <= 0 ? 'disabled' : ''}>Fill (${fmtFunds(fillCost)})</button>
              </span>
            </div>
          </div>
        `;
      }).join('')}</div>`;
    }

    if (pending) {
      body += `<div style="margin-top:10px"><button type="button" class="km-sb-primary" style="width:100%" data-a="ff-insp">Fast-Forward Construction (+${pending.remainingDays}d)</button></div>`;
    }

    this.inspectorEl.innerHTML = `
      <div class="km-sb-insp-head">
        <div>
          <h2>${facility.id}</h2>
          <div class="km-sb-insp-sub">${facility.type} · (${Math.round(facility.xM)}m, ${Math.round(facility.zM)}m)</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center">
          ${statusPill}
          <button type="button" data-a="close-insp" aria-label="Close inspector">×</button>
        </div>
      </div>
      <div class="km-sb-specs">
        <div class="km-sb-spec"><span>Footprint</span><strong>${radii.footprintRadiusM} m</strong></div>
        <div class="km-sb-spec"><span>Blast Zone</span><strong>${radii.blastRadiusM > 0 ? `${radii.blastRadiusM} m` : 'None'}</strong></div>
        <div class="km-sb-spec"><span>Acoustic</span><strong>${radii.acousticRadiusM > 0 ? `${radii.acousticRadiusM} m` : 'None'}</strong></div>
      </div>
      ${body}
    `;
  }
}
