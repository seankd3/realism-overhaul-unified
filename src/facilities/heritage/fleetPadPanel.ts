import {
  isRetrievalAutomationUnlocked,
  type FleetContinuityState, type FleetVehicleRecord, type FleetVehicleStatus, type RetrievalAssetKind,
} from '../../program/fleetContinuity.ts';
import {
  computePadIntegrationDays, computePadRepairQuote, FLAME_TRENCH_SPECS, STRONGBACK_SPECS, WATER_DELUGE_SPECS,
  type FlameTrenchTier, type LaunchPadGseState, type PadNetworkState, type PadOperationalStatus,
  type PadSurfaceType, type PadUpgradeKind, type PadUpgradeTierMap, type StrongbackTier, type WaterDelugeTier,
} from '../../program/padInfrastructure.ts';
import { RETRIEVAL_ASSET_SPECS, summarizeFleetPadReadiness } from '../../program/sessionWave11.ts';

export interface FleetPadCommandPort {
  getFleet(): FleetContinuityState;
  getPads(): PadNetworkState;
  getFunds(): number;
  getCalendarDate(): string;
  rolloutVehicle(serialId: string, padId: string): { readonly ok: boolean; readonly reason?: string };
  dispatchRetrieval(serialId: string, assetKind: RetrievalAssetKind, automated?: boolean): { readonly ok: boolean; readonly reason?: string };
  retireVehicle(serialId: string): { readonly ok: boolean; readonly reason?: string };
  upgradePadGse<K extends PadUpgradeKind>(padId: string, kind: K, targetTier: PadUpgradeTierMap[K]): { readonly ok: boolean; readonly reason?: string };
  repairPad(padId: string): { readonly ok: boolean; readonly reason?: string };
  advanceDays(days: number): void;
}

const VEHICLE_STATUS_LABELS: Readonly<Record<FleetVehicleStatus, string>> = {
  'hangar-ready': 'HANGAR READY', 'rolling-out': 'ROLLING OUT', 'on-pad': 'ON PAD',
  'in-flight': 'IN FLIGHT', 'awaiting-retrieval': 'AWAITING RETRIEVAL',
  'in-transit': 'IN TRANSIT', refurbishing: 'REFURBISHING', retired: 'RETIRED', lost: 'LOST',
};

const PAD_STATUS_LABELS: Readonly<Record<PadOperationalStatus, string>> = {
  ready: 'READY', refurbishing: 'REFURBISHING', damaged: 'DAMAGED', repairing: 'REPAIRING',
};

const FLAME_TRENCH_ORDER: readonly FlameTrenchTier[] = ['concrete-slab', 'refractory-trench', 'water-cooled-deflector'];
const WATER_DELUGE_ORDER: readonly WaterDelugeTier[] = ['none', 'basic-spray', 'high-flow-acoustic'];
const STRONGBACK_ORDER: readonly StrongbackTier[] = ['fixed-rail', 'tilting-erector', 'retractable-umbilical-tower'];

function esc(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function fmtFunds(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${sign}$${Math.round(abs / 1_000)}k`;
  return `${sign}$${Math.round(abs)}`;
}

function isPadOccupied(fleet: FleetContinuityState, padId: string): boolean {
  return fleet.vehicles.some(
    v => (v.status === 'on-pad' && v.locationId === padId) || (v.status === 'rolling-out' && v.targetLocationId === padId),
  );
}

function pickDefaultPad(
  vehicle: FleetVehicleRecord, fleet: FleetContinuityState, pads: PadNetworkState,
): LaunchPadGseState | undefined {
  const surfaceType: PadSurfaceType = vehicle.vehicleClass === 'aircraft' ? 'runway' : 'launch-pad';
  const homeSite = vehicle.homeHangarId.startsWith('mojave') ? 'desert' : 'cape';
  const preferredId = surfaceType === 'runway' ? `${homeSite}-runway-1` : `${homeSite}-pad-1`;
  const matching = Object.values(pads.pads).filter(p => p.surfaceType === surfaceType);
  const ordered = [
    ...matching.filter(p => p.padId === preferredId),
    ...matching.filter(p => p.padId !== preferredId && p.siteId === homeSite),
    ...matching.filter(p => p.padId !== preferredId && p.siteId !== homeSite),
  ];
  const isOperational = (p: LaunchPadGseState) => p.status !== 'damaged' && p.status !== 'repairing';
  return ordered.find(p => p.status === 'ready' && !isPadOccupied(fleet, p.padId))
    ?? ordered.find(p => isOperational(p) && !isPadOccupied(fleet, p.padId))
    ?? ordered[0]
    ?? Object.values(pads.pads)[0];
}

function renderVehicleCard(vehicle: FleetVehicleRecord, fleet: FleetContinuityState, pads: PadNetworkState, funds: number): string {
  const wearPct = Math.round(vehicle.cumulativeWear * 100);
  const scorchPct = Math.round(vehicle.scorchLevel * 100);
  const targetPad = pickDefaultPad(vehicle, fleet, pads);
  let actionsHtml = '';

  if (vehicle.status === 'hangar-ready') {
    const padId = targetPad?.padId ?? 'cape-pad-1';
    const rolloutDays = targetPad ? computePadIntegrationDays(targetPad) : 10;
    const padDamaged = Boolean(targetPad && (targetPad.status === 'damaged' || targetPad.status === 'repairing'));
    const padOccupied = Boolean(targetPad && isPadOccupied(fleet, targetPad.padId));
    const padBlocked = !targetPad || padDamaged || padOccupied;
    const padTitle = !targetPad
      ? 'No matching pad available'
      : padDamaged
        ? `Pad damaged/repairing (${targetPad.status})`
        : padOccupied
          ? `Pad occupied (${targetPad.padId})`
          : `Roll out to ${padId} (${rolloutDays}d)`;
    actionsHtml = `<div class="km-her-actions km-her-fleet-actions">
      <button type="button" class="km-her-btn" data-fleet-action="rollout" data-serial-id="${esc(vehicle.serialId)}" data-pad-id="${esc(padId)}" ${padBlocked ? 'disabled' : ''} title="${esc(padTitle)}">
        Roll Out to ${esc(targetPad?.padId ?? padId)} (${rolloutDays}d)
      </button>
      <button type="button" class="km-her-btn is-secondary" data-fleet-action="retire" data-serial-id="${esc(vehicle.serialId)}">Retire to Hall</button>
    </div>`;
  } else if (vehicle.status === 'awaiting-retrieval') {
    const assets: readonly RetrievalAssetKind[] = vehicle.vehicleClass === 'aircraft'
      ? ['crane-rig', 'carrier-aircraft']
      : vehicle.vehicleClass === 'orbiter'
        ? ['recovery-ship', 'crane-rig', 'carrier-aircraft']
        : ['recovery-ship', 'crane-rig'];
    const btns = assets.map(kind => {
      const spec = RETRIEVAL_ASSET_SPECS[kind];
      const proven = fleet.provenRetrievalModes[kind] ?? 0;
      const autoUnlocked = isRetrievalAutomationUnlocked(fleet, kind);
      const canAfford = funds >= spec.costFunds;
      const badge = autoUnlocked ? `AUTO READY (${proven} proven)` : 'MANUAL FIRST (0 proven)';
      return `<div class="km-her-retrieval-row">
        <span class="km-her-r12-badge ${autoUnlocked ? 'is-auto' : 'is-manual'}">${esc(badge)}</span>
        <button type="button" class="km-her-btn" data-fleet-action="retrieve" data-serial-id="${esc(vehicle.serialId)}" data-asset="${kind}" data-automated="false" ${canAfford ? '' : 'disabled'}>
          Dispatch ${esc(spec.label)} (${fmtFunds(spec.costFunds)} · ${spec.transitDays}d)
        </button>
        ${autoUnlocked ? `<button type="button" class="km-her-btn is-secondary" data-fleet-action="retrieve" data-serial-id="${esc(vehicle.serialId)}" data-asset="${kind}" data-automated="true" ${canAfford ? '' : 'disabled'}>Auto-Dispatch</button>` : ''}
      </div>`;
    }).join('');
    actionsHtml = `<div class="km-her-retrieval-box">${btns}</div>`;
  } else if (vehicle.status === 'rolling-out' || vehicle.status === 'in-transit' || vehicle.status === 'refurbishing') {
    actionsHtml = `<div class="km-her-actions km-her-fleet-actions">
      <span class="km-her-step-note">${vehicle.daysRemainingInStep}d remaining${vehicle.targetLocationId ? ` → ${esc(vehicle.targetLocationId)}` : ''}</span>
      <button type="button" class="km-her-btn is-secondary" data-fleet-action="advance-days" data-days="3">Advance +3d</button>
    </div>`;
  }

  return `<article class="km-her-panel km-her-fleet-card" data-serial-id="${esc(vehicle.serialId)}" data-vehicle-status="${vehicle.status}">
    <header class="km-her-fleet-head">
      <div>
        <span class="km-her-serial-pill">${esc(vehicle.serialId)}</span>
        <span class="km-her-rank">${esc(vehicle.vehicleClass.toUpperCase())}</span>
        <h3>${esc(vehicle.name)}</h3>
      </div>
      <span class="km-her-vstatus is-${vehicle.status}">${VEHICLE_STATUS_LABELS[vehicle.status]}${vehicle.daysRemainingInStep > 0 ? ` · ${vehicle.daysRemainingInStep}d` : ''}</span>
    </header>
    <dl class="km-her-stats">
      <div><dt>Flights</dt><dd>${vehicle.flightCount}</dd></div>
      <div><dt>Wear</dt><dd>${wearPct}%</dd></div>
      <div><dt>Location</dt><dd>${esc(vehicle.locationId)}</dd></div>
      <div><dt>Scorch</dt><dd>${scorchPct}%</dd></div>
    </dl>
    <div class="km-her-scorch">
      <div class="km-her-scorch-head"><span>Airframe Scorch Patina</span><span>${scorchPct}%</span></div>
      <div class="km-her-scorch-bar"><i style="width:${scorchPct}%"></i></div>
    </div>
    ${actionsHtml}
  </article>`;
}

function renderPadUpgradeButton<K extends PadUpgradeKind>(
  pad: LaunchPadGseState, kind: K, label: string, order: readonly PadUpgradeTierMap[K][],
  specs: Readonly<Record<string, { readonly label: string; readonly upgradeCostFunds: number; readonly upgradeDays: number }>>,
  funds: number,
): string {
  const curTier = pad[kind];
  const idx = order.indexOf(curTier);
  const nextTier = idx >= 0 && idx + 1 < order.length ? order[idx + 1] : undefined;
  if (!nextTier) {
    return `<span class="km-her-badge">${esc(label)}: MAX (${esc(specs[curTier]!.label)})</span>`;
  }
  const curSpec = specs[curTier]!;
  const nextSpec = specs[nextTier]!;
  const deltaCost = Math.max(0, nextSpec.upgradeCostFunds - curSpec.upgradeCostFunds);
  const deltaDays = Math.max(1, nextSpec.upgradeDays - curSpec.upgradeDays);
  const disabled = funds < deltaCost || pad.status === 'damaged' || pad.status === 'repairing';
  return `<button type="button" class="km-her-btn is-secondary km-her-gse-btn" data-pad-action="upgrade" data-pad-id="${esc(pad.padId)}" data-upgrade-kind="${kind}" data-target-tier="${esc(nextTier)}" ${disabled ? 'disabled' : ''}>
    Upgrade ${esc(label)} → ${esc(nextSpec.label)} (${fmtFunds(deltaCost)} · ${deltaDays}d)
  </button>`;
}

function renderPadCard(pad: LaunchPadGseState, funds: number): string {
  const integrityPct = Math.round(pad.integrity * 100);
  const tone = integrityPct < 50 ? 'is-critical' : integrityPct < 80 ? 'is-worn' : 'is-healthy';
  const quote = computePadRepairQuote(pad);
  const canRepair = quote.needed && pad.status !== 'repairing' && funds >= quote.costFunds;

  return `<article class="km-her-panel km-her-pad-card" data-pad-id="${esc(pad.padId)}" data-pad-status="${pad.status}">
    <header class="km-her-fleet-head">
      <div>
        <span class="km-her-rank">${pad.surfaceType === 'runway' ? 'RUNWAY GSE' : 'LAUNCH PAD GSE'} · ${esc(pad.facilityClass.toUpperCase())}</span>
        <h3>${esc(pad.name)}</h3>
      </div>
      <span class="km-her-pstatus is-${pad.status}">${PAD_STATUS_LABELS[pad.status]}${pad.daysRemaining > 0 ? ` · ${pad.daysRemaining}d` : ''}</span>
    </header>
    <div class="km-her-integrity">
      <div class="km-her-scorch-head"><span>Structural Integrity</span><span>${integrityPct}%</span></div>
      <div class="km-her-integrity-bar ${tone}"><i style="width:${integrityPct}%"></i></div>
    </div>
    <dl class="km-her-stats">
      <div><dt>Rated Thrust</dt><dd>${pad.maxRatedThrustMN.toFixed(1)} MN</dd></div>
      <div><dt>Launches</dt><dd>${pad.cumulativeLaunches}</dd></div>
      <div><dt>Rollout</dt><dd>${computePadIntegrationDays(pad)}d</dd></div>
      <div><dt>Pad ID</dt><dd>${esc(pad.padId)}</dd></div>
    </dl>
    <div class="km-her-badges">
      <span class="km-her-badge">Trench: ${esc(FLAME_TRENCH_SPECS[pad.flameTrench].label)}</span>
      <span class="km-her-badge">Deluge: ${esc(WATER_DELUGE_SPECS[pad.waterDeluge].label)}</span>
      <span class="km-her-badge">Strongback: ${esc(STRONGBACK_SPECS[pad.strongback].label)}</span>
    </div>
    <div class="km-her-gse-actions">
      ${renderPadUpgradeButton(pad, 'waterDeluge', 'Water Deluge', WATER_DELUGE_ORDER, WATER_DELUGE_SPECS, funds)}
      ${renderPadUpgradeButton(pad, 'flameTrench', 'Flame Trench', FLAME_TRENCH_ORDER, FLAME_TRENCH_SPECS, funds)}
      ${renderPadUpgradeButton(pad, 'strongback', 'Strongback', STRONGBACK_ORDER, STRONGBACK_SPECS, funds)}
      ${quote.needed ? `<button type="button" class="km-her-btn km-her-repair-btn" data-pad-action="repair" data-pad-id="${esc(pad.padId)}" ${canRepair ? '' : 'disabled'}>
        Start Repair (${fmtFunds(quote.costFunds)} · ${quote.repairDays}d · ${Math.round(quote.steelKg / 1000)}t steel)
      </button>` : ''}
    </div>
  </article>`;
}

export function renderFleetAndPadsWing(port: FleetPadCommandPort, notice: string | null): string {
  const fleet = port.getFleet();
  const pads = port.getPads();
  const funds = port.getFunds();
  const padList = Object.values(pads.pads);
  const readiness = summarizeFleetPadReadiness(fleet, pads);

  return `<div class="km-her-fleet-wrap">
    <section class="km-her-panel km-her-ops-bar" aria-label="Fleet and pad operations controls">
      <div class="km-her-ops-metrics">
        <span>Program Funds: <strong class="is-green" data-fleet-field="funds">${fmtFunds(funds)}</strong></span>
        <span>Date: <strong data-fleet-field="date">${esc(port.getCalendarDate())}</strong></span>
        <span>Fleet Ready: <strong class="is-amber">${readiness.readyVehicles}/${readiness.activeVehicles}</strong></span>
        <span>Min Pad Integrity: <strong class="${readiness.minPadIntegrityPct < 50 ? 'is-memorial' : 'is-green'}">${readiness.minPadIntegrityPct}%</strong></span>
      </div>
      <div class="km-her-actions">
        <button type="button" class="km-her-btn" data-fleet-action="advance-days" data-days="3">Advance +3d</button>
        <button type="button" class="km-her-btn is-secondary" data-fleet-action="advance-days" data-days="7">Advance +7d</button>
      </div>
    </section>
    ${notice ? `<div class="km-her-panel km-her-ops-notice" data-fleet-notice role="status">${esc(notice)}</div>` : ''}
    <section class="km-her-fleet-section" aria-label="Serial-Numbered Active Fleet Manifest">
      <h2 class="km-her-section-title">Serial-Numbered Active Fleet Manifest</h2>
      <div class="km-her-fleet-grid">
        ${fleet.vehicles.map(v => renderVehicleCard(v, fleet, pads, funds)).join('')}
      </div>
    </section>
    <section class="km-her-pads-section" aria-label="Launch Pad GSE and Integrity Status">
      <h2 class="km-her-section-title">Launch Pad GSE &amp; Structural Integrity</h2>
      <div class="km-her-pad-grid">
        ${padList.map(p => renderPadCard(p, funds)).join('')}
      </div>
    </section>
  </div>`;
}

export function handleFleetPadAction(target: HTMLButtonElement, port: FleetPadCommandPort): { handled: boolean; notice: string | null } {
  const fleetAction = target.dataset.fleetAction;
  if (fleetAction === 'advance-days') {
    const days = Math.max(1, Number(target.dataset.days ?? '3') || 3);
    port.advanceDays(days);
    return { handled: true, notice: `Advanced program calendar by +${days} days (${port.getCalendarDate()}).` };
  }
  if (fleetAction === 'rollout' && target.dataset.serialId && target.dataset.padId) {
    const res = port.rolloutVehicle(target.dataset.serialId, target.dataset.padId);
    return { handled: true, notice: res.ok ? `${target.dataset.serialId} rolling out to ${target.dataset.padId}.` : (res.reason ?? 'Rollout failed.') };
  }
  if (fleetAction === 'retrieve' && target.dataset.serialId && target.dataset.asset) {
    const asset = target.dataset.asset as RetrievalAssetKind;
    const auto = target.dataset.automated === 'true';
    const res = port.dispatchRetrieval(target.dataset.serialId, asset, auto);
    return { handled: true, notice: res.ok ? `Dispatched ${RETRIEVAL_ASSET_SPECS[asset].label} for ${target.dataset.serialId}.` : (res.reason ?? 'Retrieval dispatch failed.') };
  }
  if (fleetAction === 'retire' && target.dataset.serialId) {
    const res = port.retireVehicle(target.dataset.serialId);
    return { handled: true, notice: res.ok ? `Retired ${target.dataset.serialId} to Spaceport Heritage Hall.` : (res.reason ?? 'Retirement failed.') };
  }
  const padAction = target.dataset.padAction;
  if (padAction === 'upgrade' && target.dataset.padId && target.dataset.upgradeKind && target.dataset.targetTier) {
    const kind = target.dataset.upgradeKind as PadUpgradeKind;
    const res = port.upgradePadGse(target.dataset.padId, kind, target.dataset.targetTier as PadUpgradeTierMap[typeof kind]);
    return { handled: true, notice: res.ok ? `Upgraded ${target.dataset.padId} ${kind} → ${target.dataset.targetTier}.` : (res.reason ?? 'Pad upgrade failed.') };
  }
  if (padAction === 'repair' && target.dataset.padId) {
    const res = port.repairPad(target.dataset.padId);
    return { handled: true, notice: res.ok ? `Started structural repair on ${target.dataset.padId}.` : (res.reason ?? 'Pad repair failed.') };
  }
  return { handled: false, notice: null };
}
