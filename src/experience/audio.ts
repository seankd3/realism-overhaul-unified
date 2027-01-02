import type { SimSnapshot } from '../contracts/sim.ts';

type AcousticState = Pick<SimSnapshot,
  'craftId' | 'thrustN' | 'throttle' | 'surfaceSpeedMS' | 'dynamicPressurePa'>;

function saturate(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function pressureGain(ambientPressurePa: number): number {
  return Math.sqrt(saturate(ambientPressurePa / 101_325));
}

function level(context: AudioContext, destination: AudioNode): GainNode {
  const node = context.createGain();
  node.gain.value = 0;
  node.connect(destination);
  return node;
}

function noise(context: AudioContext, sparse = false): AudioBufferSourceNode {
  const buffer = context.createBuffer(1, context.sampleRate * 3, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) {
    if (!sparse || Math.random() < 0.015) samples[i] = Math.random() * 2 - 1;
  }
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.start();
  return source;
}

function createMixer(context: AudioContext) {
  const compressor = context.createDynamicsCompressor();
  compressor.connect(context.destination);
  const master = level(context, compressor);
  const atmosphere = level(context, master);
  const air = noise(context);

  function layer(type: BiquadFilterType, hz: number, source = air) {
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = 0.8;
    const volume = level(context, atmosphere);
    source.connect(filter).connect(volume);
    return { frequency: filter.frequency, gain: volume.gain };
  }

  const turbine = context.createOscillator();
  const whine = level(context, atmosphere);
  turbine.connect(whine);
  turbine.start();
  return {
    master: master.gain, atmosphere: atmosphere.gain,
    turbine: turbine.frequency, whine: whine.gain,
    roar: layer('lowpass', 450),
    rumble: layer('lowpass', 108),
    crackle: layer('bandpass', 1150, noise(context, true)),
    ignition: layer('lowpass', 3100),
    wind: layer('bandpass', 320, noise(context)),
  };
}

export class KarmanAudioEngine {
  private context?: AudioContext;
  private mixer?: ReturnType<typeof createMixer>;
  private readonly events = new AbortController();
  private rocketFiring = false;
  private pendingIgnition = false;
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

  update(snapshot: AcousticState, ambientPressurePa: number): void {
    const firing = snapshot.craftId === 'sounding-0' && snapshot.thrustN > 0;
    // Keep the first Space press audible if resume() finishes after this frame.
    if (!firing || this.silent) this.pendingIgnition = false;
    else if (!this.rocketFiring && this.context) this.pendingIgnition = true;
    this.rocketFiring = firing;
    const mix = this.mixer;
    if (!mix || this.context?.state !== 'running') return;

    const now = this.context.currentTime;
    const smooth = (param: AudioParam, value: number, lag = 0.07) =>
      param.setTargetAtTime(value, now, lag);
    const power = snapshot.thrustN > 0 ? saturate(snapshot.throttle) : 0;
    const speed = saturate(snapshot.surfaceSpeedMS / 650);
    const q = Math.sqrt(saturate(snapshot.dynamicPressurePa / 65_000));
    smooth(mix.atmosphere, pressureGain(ambientPressurePa), 0.035);
    smooth(mix.wind.gain, 0.035 + 0.42 * q);
    smooth(mix.wind.frequency, 220 + 850 * q);

    const jet = firing ? 0 : power;
    const burner = saturate((jet - 0.8) * 5);
    smooth(mix.turbine, 310 + jet * 1160 + speed * 200, 0.24);
    smooth(mix.whine, jet * 0.035, 0.18);
    smooth(mix.roar.frequency, 330 + speed * 530 + burner * 800);
    smooth(mix.roar.gain, jet * (0.48 + speed * 0.24) + burner * 0.58);

    const rocket = firing ? Math.sqrt(power) : 0;
    smooth(mix.rumble.gain, 3.4 * rocket);
    smooth(mix.crackle.gain, 1.7 * rocket);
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
  }
}
