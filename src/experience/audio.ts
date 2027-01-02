import type { SimSnapshot } from '../contracts/sim.ts';

export type AcousticState = Pick<
  SimSnapshot,
  'craftId' | 'thrustN' | 'throttle' | 'surfaceSpeedMS' | 'dynamicPressurePa'
> & {
  readonly mach?: number;
  readonly ivaActive?: boolean;
};

const SPEED_OF_SOUND_SL_MS = 340.29;
const TRANSONIC_LOW = 0.94;
const TRANSONIC_HIGH = 1.06;
const TRANSONIC_HALF_BAND = (TRANSONIC_HIGH - TRANSONIC_LOW) * 0.5;
const CABIN_HUM_GAIN = 0.018;

function saturate(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function pressureGain(ambientPressurePa: number): number {
  return Math.sqrt(saturate(ambientPressurePa / 101_325));
}

/** Smooth raised-cosine buffet envelope across Mach 0.94..1.06, peaking at Mach 1.0. */
export function transonicBuffetGain(mach: number): number {
  if (!Number.isFinite(mach)) return 0;
  const dist = Math.abs(mach - 1) / TRANSONIC_HALF_BAND;
  return dist >= 1 ? 0 : 0.5 * (1 + Math.cos(Math.PI * dist));
}

function resolveMach(snapshot: Pick<AcousticState, 'surfaceSpeedMS' | 'mach'>): number {
  if (typeof snapshot.mach === 'number' && Number.isFinite(snapshot.mach)) {
    return Math.max(0, snapshot.mach);
  }
  return Math.max(0, snapshot.surfaceSpeedMS / SPEED_OF_SOUND_SL_MS);
}

function level(context: AudioContext, destination: AudioNode): GainNode {
  const node = context.createGain();
  node.gain.value = 0;
  node.connect(destination);
  return node;
}

function createNoiseBuffer(context: AudioContext, sparse = false): AudioBuffer {
  const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) {
    if (!sparse || Math.random() < 0.015) samples[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function loopingNoise(context: AudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.start();
  return source;
}

function createMixer(context: AudioContext) {
  const compressor = context.createDynamicsCompressor();
  compressor.connect(context.destination);
  const masterNode = level(context, compressor);
  const atmosphereNode = level(context, masterNode);
  const whiteBuffer = createNoiseBuffer(context, false);
  const sparseBuffer = createNoiseBuffer(context, true);
  const air = loopingNoise(context, whiteBuffer);

  function layer(type: BiquadFilterType, hz: number, source = air, q = 0.8) {
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = q;
    const volume = level(context, atmosphereNode);
    source.connect(filter).connect(volume);
    return { frequency: filter.frequency, gain: volume.gain };
  }

  const turbine = context.createOscillator();
  const whine = level(context, atmosphereNode);
  turbine.connect(whine);
  turbine.start();

  // 400 Hz aerospace AC bus inverter hum routed to master so IVA stays tactile in vacuum.
  const inverter = context.createOscillator();
  inverter.type = 'sine';
  inverter.frequency.value = 400;
  const cabinHum = level(context, masterNode);
  inverter.connect(cabinHum);
  inverter.start();

  return {
    masterNode,
    atmosphereNode,
    whiteBuffer,
    master: masterNode.gain,
    atmosphere: atmosphereNode.gain,
    cabinHum: cabinHum.gain,
    turbine: turbine.frequency,
    whine: whine.gain,
    roar: layer('lowpass', 450),
    rumble: layer('lowpass', 108),
    crackle: layer('bandpass', 1150, loopingNoise(context, sparseBuffer)),
    ignition: layer('lowpass', 3100),
    wind: layer('bandpass', 320, loopingNoise(context, whiteBuffer)),
    buffet: layer('bandpass', 68, air, 1.5),
  };
}

export class KarmanAudioEngine {
  private context?: AudioContext;
  private mixer?: ReturnType<typeof createMixer>;
  private readonly events = new AbortController();
  private rocketFiring = false;
  private pendingIgnition = false;
  private machRegime: 'subsonic' | 'supersonic' | null = null;
  private silent = false;

  constructor(target: Window = window) {
    const unlock = (event: Event) => {
      if (event.isTrusted) this.unlock();
    };
    const { signal } = this.events;
    target.addEventListener('pointerdown', unlock, { signal });
    target.addEventListener('click', unlock, { signal });
    target.addEventListener('keydown', unlock, { signal });
  }

  /** Call only from an activation event. A denied resume can retry on the next gesture. */
  private unlock(): void {
    if (this.silent || this.context?.state === 'running' || typeof AudioContext === 'undefined') return;
    try {
      this.context ??= new AudioContext();
      this.mixer ??= createMixer(this.context);
      this.mixer.master.setTargetAtTime(0.65, this.context.currentTime, 0.015);
      void this.context.resume().catch(() => {});
    } catch {
      // Browsers without an available output device must still allow flight.
    }
  }

  get muted(): boolean {
    return this.silent;
  }

  setMuted(value: boolean): void {
    this.silent = value;
    if (this.context && this.mixer) {
      this.mixer.master.setTargetAtTime(value ? 0 : 0.65, this.context.currentTime, 0.012);
    }
  }

  private ready(): { context: AudioContext; mix: ReturnType<typeof createMixer>; now: number } | null {
    if (this.silent || !this.mixer || !this.context || this.context.state !== 'running') return null;
    return { context: this.context, mix: this.mixer, now: this.context.currentTime };
  }

  private scheduleTone(
    context: AudioContext,
    destination: AudioNode,
    type: OscillatorType,
    startHz: number,
    endHz: number,
    startTime: number,
    attackSec: number,
    decaySec: number,
    peakGain: number,
  ): void {
    const osc = context.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(startHz, startTime);
    if (endHz !== startHz) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, endHz), startTime + decaySec);
    }
    const env = level(context, destination);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + attackSec);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + decaySec);
    osc.connect(env);
    osc.start(startTime);
    osc.stop(startTime + decaySec + 0.02);
  }

  private scheduleNoiseBurst(
    context: AudioContext,
    buffer: AudioBuffer,
    destination: AudioNode,
    filterType: BiquadFilterType,
    hz: number,
    q: number,
    startTime: number,
    attackSec: number,
    decaySec: number,
    peakGain: number,
  ): void {
    const src = context.createBufferSource();
    src.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = hz;
    filter.Q.value = q;
    const env = level(context, destination);
    env.gain.setValueAtTime(0.0001, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + attackSec);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + decaySec);
    src.connect(filter).connect(env);
    src.start(startTime);
    src.stop(startTime + decaySec + 0.02);
  }

  private fireSonicBoom(context: AudioContext, mix: ReturnType<typeof createMixer>, now: number): void {
    this.scheduleTone(context, mix.atmosphereNode, 'sine', 112, 32, now, 0.006, 0.28, 0.9);
    this.scheduleNoiseBurst(context, mix.whiteBuffer, mix.atmosphereNode, 'lowpass', 220, 0.9, now, 0.005, 0.19, 0.55);
  }

  /** Tactile pyrotechnic separation bolt thump + metallic release chime. */
  triggerStageClunk(): void {
    const audio = this.ready();
    if (!audio) return;
    const { context, mix, now } = audio;
    this.scheduleTone(context, mix.masterNode, 'triangle', 165, 42, now, 0.004, 0.16, 0.58);
    this.scheduleTone(context, mix.masterNode, 'sine', 920, 880, now + 0.004, 0.003, 0.22, 0.15);
    this.scheduleTone(context, mix.masterNode, 'sine', 1380, 1340, now + 0.006, 0.003, 0.18, 0.09);
    this.scheduleNoiseBurst(context, mix.whiteBuffer, mix.masterNode, 'bandpass', 1800, 1.4, now, 0.003, 0.055, 0.22);
  }

  /** Brief high-passed cold-gas nitrogen hiss for orbital docking & attitude maneuvering. */
  triggerRcsPuff(intensity = 1): void {
    const level01 = saturate(intensity);
    if (level01 <= 0) return;
    const audio = this.ready();
    if (!audio) return;
    const { context, mix, now } = audio;
    this.scheduleNoiseBurst(
      context, mix.whiteBuffer, mix.masterNode,
      'highpass', 2800, 0.7, now, 0.008, 0.14, 0.2 * level01,
    );
  }

  /** Crisp two-tone aerospace master-caution chime (440/880 Hz damped sine). */
  triggerCautionChime(): void {
    const audio = this.ready();
    if (!audio) return;
    const { context, mix, now } = audio;
    this.scheduleTone(context, mix.masterNode, 'sine', 440, 440, now, 0.005, 0.16, 0.22);
    this.scheduleTone(context, mix.masterNode, 'sine', 880, 880, now + 0.13, 0.005, 0.22, 0.24);
  }

  update(snapshot: AcousticState, ambientPressurePa: number, ivaActive?: boolean): void {
    const firing = snapshot.craftId !== 'xplane-0' && snapshot.thrustN > 0;
    // Keep the first Space press audible if resume() finishes after this frame.
    if (!firing || this.silent) this.pendingIgnition = false;
    else if (!this.rocketFiring && this.context) this.pendingIgnition = true;
    this.rocketFiring = firing;

    const mach = resolveMach(snapshot);
    let crossedMach1 = false;
    if (this.machRegime === null) {
      this.machRegime = mach >= 1 ? 'supersonic' : 'subsonic';
    } else if (this.machRegime === 'subsonic' && mach >= 1) {
      this.machRegime = 'supersonic';
      crossedMach1 = true;
    } else if (this.machRegime === 'supersonic' && mach <= TRANSONIC_LOW) {
      this.machRegime = 'subsonic';
    }

    const mix = this.mixer;
    if (!mix || this.context?.state !== 'running') return;

    const now = this.context.currentTime;
    const smooth = (param: AudioParam, value: number, lag = 0.07) =>
      param.setTargetAtTime(value, now, lag);
    const atmGain = pressureGain(ambientPressurePa);
    const power = snapshot.thrustN > 0 ? saturate(snapshot.throttle) : 0;
    const speed = saturate(snapshot.surfaceSpeedMS / 650);
    const q = Math.sqrt(saturate(snapshot.dynamicPressurePa / 65_000));
    const buffet = transonicBuffetGain(mach);
    const cabinOn = Boolean(ivaActive ?? snapshot.ivaActive);

    smooth(mix.atmosphere, atmGain, 0.035);
    smooth(mix.cabinHum, cabinOn ? CABIN_HUM_GAIN : 0, 0.12);
    smooth(mix.wind.gain, 0.035 + 0.42 * q);
    smooth(mix.wind.frequency, 220 + 850 * q);
    smooth(mix.buffet.gain, buffet * (0.28 + 0.55 * q), 0.045);
    smooth(mix.buffet.frequency, 52 + 48 * buffet + 35 * q, 0.05);

    const jet = firing ? 0 : power;
    const burner = saturate((jet - 0.8) * 5);
    smooth(mix.turbine, 310 + jet * 1160 + speed * 200, 0.24);
    smooth(mix.whine, jet * 0.035, 0.18);
    smooth(mix.roar.frequency, 330 + speed * 530 + burner * 800);
    smooth(mix.roar.gain, jet * (0.48 + speed * 0.24) + burner * 0.58);

    const rocket = firing ? Math.sqrt(power) : 0;
    smooth(mix.rumble.gain, 3.4 * rocket);
    smooth(mix.crackle.gain, 1.7 * rocket);

    if (crossedMach1 && atmGain > 0.01 && !this.silent) {
      this.fireSonicBoom(this.context, mix, now);
    }

    if (this.pendingIgnition) {
      this.pendingIgnition = false;
      const attack = mix.ignition.gain;
      attack.cancelScheduledValues(now);
      attack.setValueAtTime(0, now);
      attack.linearRampToValueAtTime(1.6, now + 0.008);
      attack.exponentialRampToValueAtTime(0.0001, now + 0.65);
      attack.setValueAtTime(0, now + 0.66);
    }
  }

  dispose(): void {
    this.events.abort();
    if (this.context) void this.context.close().catch(() => {});
    this.context = undefined;
    this.mixer = undefined;
    this.rocketFiring = false;
    this.pendingIgnition = false;
    this.machRegime = null;
  }
}
