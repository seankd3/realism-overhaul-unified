import { formatSceneRoute, type SceneRoute, type TimeOfDay } from '../../contracts/scenes.ts';
import type { GameSessionSnapshot } from '../../contracts/session.ts';
import {
  CUSTOMER_PAYLOAD_CONTRACTS,
  checkFairingFit,
  getAvailableContracts,
  type CustomerPayloadContract,
} from '../../program/payloads.ts';
import { ORBITER_FAIRING_DIAMETER_M, ORBITER_FAIRING_LENGTH_M } from './contractsPreview.ts';
import './contracts.css';

export interface ContractsUiOptions {
  readonly root: HTMLElement;
  readonly snapshot: GameSessionSnapshot;
  readonly time: TimeOfDay;
  readonly onSelectContract: (contract: CustomerPayloadContract) => void;
  readonly onAcceptContract: (contractId: string) => void;
  readonly onLaunchOrbital: (contractId: string) => void;
  readonly onNavigate: (route: SceneRoute) => void;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function formatFunds(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function formatOrbitSummary(c: CustomerPayloadContract): string {
  const t = c.targetOrbit;
  if (t.minPeriapsisKm < 0) {
    return `Suborbital AP ${t.minApoapsisKm}–${t.maxApoapsisKm} km`;
  }
  return `PE ≥ ${t.minPeriapsisKm} km · AP ${t.minApoapsisKm.toLocaleString()}–${t.maxApoapsisKm.toLocaleString()} km`;
}

export class ContractsUi {
  private readonly element = document.createElement('main');
  private readonly events = new AbortController();
  private snapshot: GameSessionSnapshot;
  private selectedId: string;

  constructor(private readonly options: ContractsUiOptions) {
    this.snapshot = options.snapshot;
    this.selectedId = options.snapshot.activeContractId ?? CUSTOMER_PAYLOAD_CONTRACTS[0]!.id;
    this.element.className = 'km-contracts';
    this.element.setAttribute('aria-label', 'Mission Control Customer Payloads Board');

    this.element.addEventListener('click', event => {
      const target = event.target instanceof HTMLElement ? event.target.closest('button, a') : null;
      if (!target) return;
      if (target instanceof HTMLAnchorElement && target.dataset.nav) {
        event.preventDefault();
        const scene = target.dataset.nav as SceneRoute['scene'];
        const route: SceneRoute = scene === 'flight'
          ? { scene: 'flight', site: 'cape', craft: 'orbiter-1', time: this.options.time, autostart: false }
          : { scene, site: 'cape', craft: 'orbiter-1', time: this.options.time, autostart: false };
        this.options.onNavigate(route);
        return;
      }
      if (!(target instanceof HTMLButtonElement) || target.disabled) return;
      if (target.dataset.contractId) {
        this.select(target.dataset.contractId);
      } else if (target.dataset.action === 'accept') {
        this.options.onAcceptContract(this.selectedId);
      } else if (target.dataset.action === 'launch-orbital') {
        this.options.onLaunchOrbital(this.selectedId);
      }
    }, { signal: this.events.signal });

    this.render();
    options.root.append(this.element);
  }

  getSelectedContract(): CustomerPayloadContract {
    return CUSTOMER_PAYLOAD_CONTRACTS.find(c => c.id === this.selectedId) ?? CUSTOMER_PAYLOAD_CONTRACTS[0]!;
  }

  select(contractId: string): void {
    const found = CUSTOMER_PAYLOAD_CONTRACTS.find(c => c.id === contractId);
    if (!found) return;
    this.selectedId = found.id;
    this.render();
    this.options.onSelectContract(found);
  }

  setSnapshot(snapshot: GameSessionSnapshot): void {
    this.snapshot = snapshot;
    this.render();
  }

  private contractStatus(c: CustomerPayloadContract, availableIds: ReadonlySet<string>) {
    const completed = new Set(this.snapshot.completedContractIds ?? []);
    if (completed.has(c.id)) return 'completed' as const;
    if (this.snapshot.activeContractId === c.id) return 'active' as const;
    return availableIds.has(c.id) ? 'available' as const : 'locked' as const;
  }

  private render(): void {
    const available = new Set(
      getAvailableContracts(this.snapshot.prestige, this.snapshot.unlockedTechIds).map(c => c.id),
    );
    const completed = new Set(this.snapshot.completedContractIds ?? []);
    const selected = this.getSelectedContract();
    const selStatus = this.contractStatus(selected, available);
    const fit = checkFairingFit(selected, ORBITER_FAIRING_DIAMETER_M, ORBITER_FAIRING_LENGTH_M);
    const activeContract = CUSTOMER_PAYLOAD_CONTRACTS.find(c => c.id === this.snapshot.activeContractId);

    const navItems: readonly [SceneRoute['scene'], string][] = [
      ['spacecenter', 'Space Center'],
      ['vab', 'Hangar / VAB'],
      ['lab', 'Engineering Lab'],
      ['flight', 'Orbital Pad'],
    ];

    const lockReasons: string[] = [];
    if (this.snapshot.prestige < selected.minPrestige) {
      lockReasons.push(`Prestige ${selected.minPrestige} required (current ${Math.round(this.snapshot.prestige)})`);
    }
    const unlockedSet = new Set(this.snapshot.unlockedTechIds);
    const missingTech = selected.requiredTechIds.filter(id => !unlockedSet.has(id));
    if (missingTech.length > 0) {
      lockReasons.push(`Tech required: ${missingTech.join(', ')}`);
    }

    const cardsHtml = CUSTOMER_PAYLOAD_CONTRACTS.map(c => {
      const st = this.contractStatus(c, available);
      const badgeLabel = st === 'active' ? 'ACTIVE' : st === 'completed' ? 'DELIVERED' : st === 'available' ? 'OPEN' : 'LOCKED';
      return `<button type="button" class="km-con-card" data-contract-id="${escapeHtml(c.id)}"
        data-status="${st}" aria-selected="${c.id === selected.id}">
        <div class="km-con-card-top">
          <strong>${escapeHtml(c.name)}</strong>
          <span class="km-con-badge is-${st}">${badgeLabel}</span>
        </div>
        <span class="km-con-customer">${escapeHtml(c.customer)} · ${escapeHtml(c.era.toUpperCase())}</span>
        <div class="km-con-card-meta">
          <span>${c.massKg.toLocaleString()} kg · Ø${c.diameterM.toFixed(2)}m × ${c.lengthM.toFixed(2)}m</span>
          <span class="km-con-payout">${formatFunds(c.payoutFunds)} · +${c.prestigeReward}★</span>
        </div>
      </button>`;
    }).join('');

    const acceptLabel = selStatus === 'active'
      ? 'Contract Accepted (Manifest Active)'
      : selStatus === 'completed'
        ? 'Contract Completed'
        : 'Accept Contract';
    const canAccept = selStatus === 'available';
    const canLaunch = (selStatus === 'available' || selStatus === 'active') && fit.fits;

    this.element.innerHTML = `
      <header class="km-con-panel km-con-header">
        <div>
          <div class="km-con-eyebrow">${escapeHtml(this.snapshot.agencyName)} · ${escapeHtml(this.snapshot.calendarDate)} · MISSION CONTROL</div>
          <h1 class="km-con-title">Customer Payload Contracts</h1>
        </div>
        <div class="km-con-kpis">
          <div class="km-con-kpi"><span>Funds</span><strong class="is-green">${formatFunds(this.snapshot.funds)}</strong></div>
          <div class="km-con-kpi"><span>Prestige</span><strong class="is-amber">${Math.round(this.snapshot.prestige)}</strong></div>
          <div class="km-con-kpi"><span>Manifest</span><strong class="is-cyan" data-field="active-contract">${activeContract ? escapeHtml(activeContract.name) : 'None'}</strong></div>
          <div class="km-con-kpi"><span>Delivered</span><strong>${completed.size} / ${CUSTOMER_PAYLOAD_CONTRACTS.length}</strong></div>
        </div>
        <nav class="km-con-nav" aria-label="Facility navigation">
          ${navItems.map(([scene, label]) => `<a href="${formatSceneRoute({
            scene, site: 'cape', craft: 'orbiter-1', time: this.options.time, autostart: false,
          })}" data-nav="${scene}">${label}</a>`).join('')}
        </nav>
      </header>

      <div class="km-con-body">
        <aside class="km-con-panel km-con-list" aria-label="Available Customer Payloads">
          <div class="km-con-sec-title">Sealed Customer Payloads (${CUSTOMER_PAYLOAD_CONTRACTS.length})</div>
          ${cardsHtml}
        </aside>

        <div class="km-con-stage-caption">
          3D Sealed Payload Inspection · Drag to Orbit · Scroll to Zoom · Wireframe = Orbiter-1 Fairing (Ø${ORBITER_FAIRING_DIAMETER_M}m × ${ORBITER_FAIRING_LENGTH_M}m)
        </div>

        <aside class="km-con-panel km-con-dossier" aria-label="Selected Payload Dossier">
          <div>
            <div class="km-con-sec-title">${escapeHtml(selected.customer)} · ${escapeHtml(selected.era.toUpperCase())}</div>
            <h2>${escapeHtml(selected.name)}</h2>
          </div>

          <dl class="km-con-grid">
            <div class="km-con-stat"><dt>Payload Mass</dt><dd>${selected.massKg.toLocaleString()} kg</dd></div>
            <div class="km-con-stat"><dt>Envelope</dt><dd>Ø${selected.diameterM.toFixed(2)}m × ${selected.lengthM.toFixed(2)}m</dd></div>
            <div class="km-con-stat"><dt>Load Limit</dt><dd>${selected.maxGLoad.toFixed(1)} g</dd></div>
            <div class="km-con-stat"><dt>Max-Q Limit</dt><dd>${(selected.maxDynamicPressurePa / 1000).toFixed(0)} kPa</dd></div>
            <div class="km-con-stat"><dt>Contract Payout</dt><dd style="color:var(--green)">${formatFunds(selected.payoutFunds)}</dd></div>
            <div class="km-con-stat"><dt>Loss Penalty</dt><dd style="color:var(--red)">-${formatFunds(selected.penaltyOnLossFunds)}</dd></div>
          </dl>

          <div class="km-con-stat">
            <dt>Target Orbit · Inc ${selected.targetOrbit.targetInclinationDeg.toFixed(1)}° (±${selected.targetOrbit.inclinationTolDeg}°)</dt>
            <dd style="font-size:12px">${escapeHtml(formatOrbitSummary(selected))}</dd>
          </div>

          <div class="km-con-fit ${fit.fits ? 'is-ok' : 'is-warn'}" data-fit="${fit.fits}">
            <strong>${fit.fits ? '✓ Fits Orbiter-1 Fairing' : '✕ Exceeds Orbiter-1 Fairing'}</strong>
            <small>Diameter margin: ${fit.diameterClearanceM >= 0 ? '+' : ''}${fit.diameterClearanceM.toFixed(2)} m · Length margin: ${fit.lengthClearanceM >= 0 ? '+' : ''}${fit.lengthClearanceM.toFixed(2)} m</small>
          </div>

          ${selStatus === 'locked' && lockReasons.length ? `<div class="km-con-lock-note">${escapeHtml(lockReasons.join(' · '))}</div>` : ''}

          <div class="km-con-actions">
            <button type="button" class="km-con-btn" data-action="accept" ${canAccept ? '' : 'disabled'}>${acceptLabel}</button>
            <button type="button" class="km-con-btn is-launch" data-action="launch-orbital" ${canLaunch ? '' : 'disabled'}>Launch Orbital Mission →</button>
          </div>
        </aside>
      </div>
    `;
  }

  dispose(): void {
    this.events.abort();
    this.element.remove();
  }
}
