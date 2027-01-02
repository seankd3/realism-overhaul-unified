import {
  getEngineMaturityMetrics,
  type EngineFaultState,
  type EngineMaturity,
  type HardwareFaultId,
} from '../../program/hardwareFaults.ts';

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

export function formatMaturityBadgeText(maturity: EngineMaturity): string {
  const m = getEngineMaturityMetrics(maturity);
  return `${m.maturityLabel} · Thrust ±${m.thrustDispersionPct.toFixed(1)}% · ISP ±${m.ispDispersionPct.toFixed(1)}%`;
}

export class TestStandFaultPanel {
  private lastBadgeKey = '';
  private lastFaultKey = '';

  constructor(
    private readonly badgeEl: HTMLElement,
    private readonly alertEl: HTMLElement,
    private readonly cardsEl: HTMLElement,
    private readonly onApplyFix: (faultId: HardwareFaultId) => void,
  ) {
    this.cardsEl.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-apply-fix]');
      if (!target || target.disabled) return;
      const faultId = target.dataset.applyFix as HardwareFaultId | undefined;
      if (faultId) this.onApplyFix(faultId);
    });
  }

  update(maturity: EngineMaturity, activeFaults: readonly EngineFaultState[], firing = false): void {
    this.renderBadge(maturity);
    this.renderFaults(maturity, activeFaults, firing);
  }

  private renderBadge(maturity: EngineMaturity): void {
    const m = getEngineMaturityMetrics(maturity);
    const key = [
      maturity.designKey,
      m.maturityLabel,
      m.thrustDispersionPct,
      m.ispDispersionPct,
      m.thermalDispersionPct,
      m.addedDryMassKg,
      m.openFaultCount,
      maturity.totalBurnSec.toFixed(1),
    ].join('|');
    if (key === this.lastBadgeKey) return;
    this.lastBadgeKey = key;

    const metaParts = [`${maturity.totalBurnSec.toFixed(1)}s burn`];
    if (m.addedDryMassKg > 0) metaParts.push(`+${m.addedDryMassKg} kg fixes`);
    if (m.openFaultCount > 0) {
      metaParts.push(`${m.openFaultCount} open fault${m.openFaultCount > 1 ? 's' : ''}`);
    }

    this.badgeEl.dataset.tier = m.maturityLabel;
    this.badgeEl.innerHTML = `
      <div class="ts-maturity-head">
        <span class="ts-maturity-tier" data-tier="${m.maturityLabel}">${m.maturityLabel}</span>
        <span class="ts-maturity-meta">${escapeHtml(metaParts.join(' · '))}</span>
      </div>
      <div class="ts-maturity-bands">
        Thrust <strong>±${m.thrustDispersionPct.toFixed(1)}%</strong> ·
        ISP <strong>±${m.ispDispersionPct.toFixed(1)}%</strong> ·
        Thermal <strong>±${m.thermalDispersionPct.toFixed(1)}%</strong>
      </div>`;
  }

  private renderFaults(maturity: EngineMaturity, activeFaults: readonly EngineFaultState[], firing: boolean): void {
    const discovered = maturity.faults.filter((f) => f.status === 'discovered');
    const resolved = maturity.faults.filter((f) => f.status === 'resolved');
    const key = [
      maturity.designKey,
      String(firing),
      activeFaults.map((f) => f.id).join(','),
      discovered.map((f) => f.id).join(','),
      resolved.map((f) => f.id).join(','),
    ].join('|');
    if (key === this.lastFaultKey) return;
    this.lastFaultKey = key;

    if (activeFaults.length === 0) {
      this.alertEl.hidden = true;
      this.alertEl.innerHTML = '';
    } else {
      const severity = activeFaults.length > 1 || activeFaults.some((f) => f.id === 'combustion-instability')
        ? 'crimson' : 'amber';
      this.alertEl.hidden = false;
      this.alertEl.dataset.severity = severity;
      const names = activeFaults.map((f) => f.name.toUpperCase()).join(' + ');
      const regimes = activeFaults.map((f) => f.regimeLabel).join('; ');
      this.alertEl.innerHTML = `
        <div class="ts-fault-alert-title">TELEMETRY FAULT ALERT · ${escapeHtml(names)}</div>
        <div class="ts-fault-alert-sub">Triggered in regime: ${escapeHtml(regimes)}</div>`;
    }

    if (discovered.length === 0 && resolved.length === 0) {
      this.cardsEl.hidden = true;
      this.cardsEl.innerHTML = '';
      return;
    }

    this.cardsEl.hidden = false;
    const openHtml = discovered.map((fault) => {
      const marginPct = Math.round(fault.marginDelta * 100);
      return `
        <article class="ts-panel ts-fault-card" data-fault-id="${fault.id}">
          <div class="ts-fault-card-head">
            <strong>${escapeHtml(fault.name)}</strong>
            <span class="ts-fault-tag">ROOT-CAUSE FAULT</span>
          </div>
          <div class="ts-fault-regime">Regime: ${escapeHtml(fault.regimeLabel)}</div>
          <div class="ts-fault-copy"><span>Symptom:</span> ${escapeHtml(fault.symptom)}</div>
          <div class="ts-fault-copy"><span>Root Cause:</span> ${escapeHtml(fault.rootCause)}</div>
          <div class="ts-fault-copy"><span>Fix Principle:</span> ${escapeHtml(fault.fixPrinciple)}</div>
          <div class="ts-fault-actions">
            <button type="button" class="ts-btn ts-btn-fix" data-apply-fix="${fault.id}"${firing ? ' disabled' : ''}>
              ${firing
                ? 'Finish or abort burn to install fix'
                : `Apply Fix: Add ${escapeHtml(fault.fixName)} (+${fault.fixMassKg} kg dry mass · +${marginPct}% margin)`}
            </button>
          </div>
        </article>`;
    }).join('');

    const resolvedHtml = resolved.length > 0
      ? `<div class="ts-fault-resolved-row">${resolved.map((fault) =>
          `<span class="ts-fault-resolved">FIXED ✓ ${escapeHtml(fault.fixName)} (+${fault.fixMassKg} kg)</span>`,
        ).join('')}</div>`
      : '';

    this.cardsEl.innerHTML = openHtml + resolvedHtml;
  }
}
