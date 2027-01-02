import type { TechDisciplineId } from '../contracts/program.ts';
import type { FlightDebriefSummary } from '../contracts/session.ts';
import type { FlightTelemetrySample, SimSnapshot } from '../contracts/sim.ts';
import type { SiteId } from '../contracts/world.ts';
import { sampleRegimeExcitation, type ScienceRegimeId } from '../data/science.ts';
import { EARTH_BODY } from '../data/worlds.ts';

export const KARMAN_LINE_M = 100_000;
export type FlightOutcome = 'recovered' | 'anomaly-survived' | 'lost';

export interface AchievedOrbitRecord {
  readonly periapsisAltM: number;
  readonly apoapsisAltM: number;
  readonly inclinationRad: number;
}

export interface FlightRecord {
  readonly peakAltitudeM: number; readonly peakMach: number;
  readonly peakDynamicPressurePa: number; readonly peakGLoad: number;
  readonly durationSec: number; readonly anomalyCause: string | null;
  readonly milestonesHit: readonly string[]; readonly regimeSamples: readonly FlightTelemetrySample[];
  readonly regimeExposureSec: Partial<Record<ScienceRegimeId, number>>;
  readonly regimeSampleCount: number;
  readonly launched: boolean;
  readonly outcome: FlightOutcome;
  readonly achievedOrbit?: AchievedOrbitRecord;
}

function finiteNonNeg(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function pickTelemetry(s: SimSnapshot): FlightTelemetrySample {
  return {
    onGround: s.onGround, clampsAttached: s.clampsAttached, mach: s.mach,
    dynamicPressurePa: s.dynamicPressurePa, altitudeM: s.altitudeM, maxAltitudeM: s.maxAltitudeM,
    verticalSpeedMS: s.verticalSpeedMS, stagnationHeatFluxWM2: s.stagnationHeatFluxWM2,
    phase: s.phase, perigeeAltM: s.perigeeAltM,
  };
}

/** Pure headless flight-telemetry accumulator driven directly from live SimSnapshot ticks. */
export class FlightRecordTracker {
  private _peakAltitudeM = 0; private _peakMach = 0;
  private _peakDynamicPressurePa = 0; private _peakGLoad = 0;
  private _durationSec = 0; private _anomalyCause: string | null = null;
  private readonly _milestones = new Set<string>();
  private peakAtmoMachSample: FlightTelemetrySample | null = null;
  private peakAltitudeSample: FlightTelemetrySample | null = null;
  private reentrySample: FlightTelemetrySample | null = null;
  private orbitSample: FlightTelemetrySample | null = null;
  private bestOrbit: AchievedOrbitRecord | null = null;
  private startTimeSec: number | null = null;
  private lastSampleTimeSec: number | null = null;
  private launched = false; private wasAirborne = false; private prevVerticalSpeedMS = 0;
  private lost = false;
  private readonly _regimeExposureSec: Partial<Record<ScienceRegimeId, number>> = {};
  private _regimeSampleCount = 0;

  get peakAltitudeM(): number { return this._peakAltitudeM; }
  get peakMach(): number { return this._peakMach; }
  get peakDynamicPressurePa(): number { return this._peakDynamicPressurePa; }
  get peakGLoad(): number { return this._peakGLoad; }
  get durationSec(): number { return this._durationSec; }
  get anomalyCause(): string | null { return this._anomalyCause; }
  get milestonesHit(): readonly string[] { return [...this._milestones]; }

  record(snapshot: SimSnapshot): void {
    const t = Number.isFinite(snapshot.simTimeSec) ? snapshot.simTimeSec : 0;
    const clamped = snapshot.clampsAttached || snapshot.phase === 'pad-clamped';
    if (!this.launched && clamped) {
      this.startTimeSec = t;
    } else {
      if (this.startTimeSec === null) this.startTimeSec = t;
      this.launched = true;
      this._durationSec = Math.max(this._durationSec, Math.max(0, t - this.startTimeSec));
    }

    const dtSec = this.lastSampleTimeSec === null ? 0 : Math.min(5, Math.max(0, t - this.lastSampleTimeSec));
    this.lastSampleTimeSec = t;
    if (dtSec > 0) {
      const excitation = sampleRegimeExcitation({ ...pickTelemetry(snapshot), dtSec });
      const keys = Object.keys(excitation) as ScienceRegimeId[];
      if (keys.length > 0) {
        this._regimeSampleCount += 1;
        for (const id of keys) {
          const weight = excitation[id] ?? 0;
          if (weight > 0) this._regimeExposureSec[id] = (this._regimeExposureSec[id] ?? 0) + dtSec * weight;
        }
      }
    }

    const alt = Math.max(finiteNonNeg(snapshot.altitudeM), finiteNonNeg(snapshot.maxAltitudeM));
    this._peakAltitudeM = Math.max(this._peakAltitudeM, alt);
    this._peakMach = Math.max(this._peakMach, finiteNonNeg(snapshot.mach));
    this._peakDynamicPressurePa = Math.max(this._peakDynamicPressurePa, finiteNonNeg(snapshot.dynamicPressurePa));
    this._peakGLoad = Math.max(this._peakGLoad, finiteNonNeg(snapshot.gLoad));

    const airborne = !snapshot.onGround && !clamped && snapshot.phase !== 'runway' && snapshot.phase !== 'landed';
    if (airborne) {
      this.wasAirborne = true;
      if (!this.peakAltitudeSample || (Number.isFinite(snapshot.altitudeM) && snapshot.altitudeM >= this.peakAltitudeSample.altitudeM)) {
        this.peakAltitudeSample = pickTelemetry(snapshot);
      }
      const inAtmo = snapshot.altitudeM < EARTH_BODY.atmosphereHeightM
        && Number.isFinite(snapshot.dynamicPressurePa)
        && snapshot.dynamicPressurePa >= 1000
        && Number.isFinite(snapshot.mach);
      if (inAtmo) {
        if (!this.peakAtmoMachSample || snapshot.mach > this.peakAtmoMachSample.mach) {
          this.peakAtmoMachSample = pickTelemetry(snapshot);
        }
        if (snapshot.mach >= 1) this._milestones.add('Mach 1');
        if (snapshot.mach >= 2) this._milestones.add('Mach 2');
        if (snapshot.mach >= 3) this._milestones.add('Mach 3');
        if (snapshot.mach >= 6) this._milestones.add('Mach 6');
      }
      if (snapshot.altitudeM >= 15_000) this._milestones.add('Stratosphere (15 km)');
      if (snapshot.altitudeM >= KARMAN_LINE_M) this._milestones.add('Karman Line (100 km)');
      const el = snapshot.orbitalElements;
      const pe = el?.periapsisAltM ?? snapshot.perigeeAltM;
      const ap = el?.apoapsisAltM ?? snapshot.apogeeAltM;
      const inc = el?.inclinationRad ?? 0;
      const exoatmosphericOrOrbital = snapshot.altitudeM >= EARTH_BODY.atmosphereHeightM || pe > 0;
      if (exoatmosphericOrOrbital && Number.isFinite(pe) && Number.isFinite(ap) && Number.isFinite(inc)) {
        const better = !this.bestOrbit
          || (pe > 0 && pe >= this.bestOrbit.periapsisAltM)
          || (this.bestOrbit.periapsisAltM <= 0 && (pe > 0 || ap >= this.bestOrbit.apoapsisAltM));
        if (better) {
          this.bestOrbit = { periapsisAltM: pe, apoapsisAltM: ap, inclinationRad: inc };
        }
      }
      if (snapshot.phase === 'orbit' && snapshot.perigeeAltM > EARTH_BODY.atmosphereHeightM && snapshot.perigeeAltM <= snapshot.altitudeM + 1) {
        this._milestones.add('Earth Orbit');
        if (!this.orbitSample || snapshot.perigeeAltM > this.orbitSample.perigeeAltM) this.orbitSample = pickTelemetry(snapshot);
      }
      if (
        snapshot.maxAltitudeM >= KARMAN_LINE_M && snapshot.altitudeM < KARMAN_LINE_M
        && snapshot.verticalSpeedMS < 0 && snapshot.stagnationHeatFluxWM2 >= 50_000
      ) {
        this._milestones.add('Atmospheric Reentry');
        if (!this.reentrySample || snapshot.stagnationHeatFluxWM2 > this.reentrySample.stagnationHeatFluxWM2) {
          this.reentrySample = pickTelemetry(snapshot);
        }
      }
    } else if (this.wasAirborne && snapshot.onGround) {
      this.wasAirborne = false;
      const descentMS = Math.max(0, -this.prevVerticalSpeedMS);
      const gearUpSpeedMS = snapshot.gearDown ? 0 : finiteNonNeg(snapshot.surfaceSpeedMS);
      const impactG = finiteNonNeg(snapshot.gLoad);
      if (descentMS > 22 || gearUpSpeedMS > 35 || impactG > 15) {
        this.lost = true;
        if (!this._anomalyCause) {
          this._anomalyCause = descentMS > 22
            ? `Hard surface impact (${descentMS.toFixed(1)} m/s descent)`
            : gearUpSpeedMS > 35
              ? `Gear-up crash impact (${gearUpSpeedMS.toFixed(1)} m/s)`
              : `Catastrophic impact load (${impactG.toFixed(1)} g)`;
        }
      } else if (!this._anomalyCause && descentMS > 12) {
        this._anomalyCause = `Hard landing (${descentMS.toFixed(1)} m/s descent)`;
      }
    }

    if (Number.isFinite(snapshot.verticalSpeedMS)) this.prevVerticalSpeedMS = snapshot.verticalSpeedMS;
  }

  recordAnomaly(cause: string): void {
    const trimmed = cause.trim();
    if (trimmed) this._anomalyCause = trimmed;
  }

  toSummary(options: {
    readonly id?: string; readonly craftName: string; readonly siteId: SiteId;
    readonly masteryGained?: Readonly<Partial<Record<TechDisciplineId, number>>>;
    readonly prestigeGained?: number; readonly fundsDelta?: number;
    readonly milestonesHit?: readonly string[]; readonly anomalyCause?: string | null;
  }): FlightDebriefSummary {
    return {
      id: options.id ?? `flight-${Date.now()}`,
      craftName: options.craftName, siteId: options.siteId,
      durationSec: this._durationSec, peakAltitudeM: this._peakAltitudeM, peakMach: this._peakMach,
      peakDynamicPressurePa: this._peakDynamicPressurePa, peakGLoad: this._peakGLoad,
      milestonesHit: options.milestonesHit ?? this.milestonesHit,
      anomalyCause: options.anomalyCause !== undefined ? options.anomalyCause : this._anomalyCause,
      masteryGained: options.masteryGained ?? {},
      prestigeGained: options.prestigeGained ?? 0, fundsDelta: options.fundsDelta ?? 0,
    };
  }

  getRecord(): FlightRecord {
    const regimeSamples = [
      this.peakAtmoMachSample, this.peakAltitudeSample, this.reentrySample, this.orbitSample,
    ].filter((s): s is FlightTelemetrySample => s !== null);
    const outcome: FlightOutcome = this.lost ? 'lost'
      : this._anomalyCause ? 'anomaly-survived' : 'recovered';
    return {
      peakAltitudeM: this._peakAltitudeM, peakMach: this._peakMach,
      peakDynamicPressurePa: this._peakDynamicPressurePa, peakGLoad: this._peakGLoad,
      durationSec: this._durationSec, anomalyCause: this._anomalyCause,
      milestonesHit: this.milestonesHit, regimeSamples,
      regimeExposureSec: { ...this._regimeExposureSec },
      regimeSampleCount: this._regimeSampleCount,
      launched: this.launched,
      outcome,
      ...(this.bestOrbit ? { achievedOrbit: this.bestOrbit } : {}),
    };
  }

  reset(): void {
    this._peakAltitudeM = 0; this._peakMach = 0; this._peakDynamicPressurePa = 0;
    this._peakGLoad = 0; this._durationSec = 0; this._anomalyCause = null;
    this._milestones.clear();
    this.peakAtmoMachSample = null; this.peakAltitudeSample = null;
    this.reentrySample = null; this.orbitSample = null; this.bestOrbit = null;
    this.startTimeSec = null; this.lastSampleTimeSec = null;
    this.launched = false; this.wasAirborne = false; this.prevVerticalSpeedMS = 0;
    this.lost = false; this._regimeSampleCount = 0;
    for (const key of Object.keys(this._regimeExposureSec) as ScienceRegimeId[]) delete this._regimeExposureSec[key];
  }
}
