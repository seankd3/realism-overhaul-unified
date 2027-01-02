import type { SimSnapshot } from '../contracts/sim.ts';

export type CrewMood = 'calm' | 'focused' | 'thrilled' | 'strained' | 'awe' | 'alarm';

export interface CrewMoodEvaluation {
  readonly mood: CrewMood;
  readonly callout: string;
  readonly gLoad: number;
}

export interface CrewPortraitProfile {
  readonly name: string;
  readonly callsign: string;
  readonly role: 'commander' | 'pilot' | 'flight-engineer';
  readonly status?: 'active' | 'assigned' | 'retired' | 'memorial';
  readonly portraitSeed: number;
}

export interface CrewPortraitWidgetOptions {
  readonly root?: HTMLElement;
  readonly crew: CrewPortraitProfile;
  readonly sizePx?: number;
}

const KARMAN_LINE_M = 100_000;
const PORTRAIT_STYLE_ID = 'km-crew-portrait-styles';

const SKIN_TONES = ['#f0c6a4', '#dfad86', '#c68b63', '#e7be9a', '#8d5a3b', '#d19b74'] as const;
const HAIR_TONES = ['#2a201b', '#4d3222', '#1d1c22', '#6a442a', '#3a2b22', '#7d5b3b'] as const;

const ROLE_CODES: Readonly<Record<CrewPortraitProfile['role'], { readonly tag: string; readonly trim: string }>> = {
  commander: { tag: 'CDR', trim: '#ffc477' },
  pilot: { tag: 'PLT', trim: '#7ec8e3' },
  'flight-engineer': { tag: 'ENG', trim: '#89e8bc' },
};

const MOOD_LABELS: Readonly<Record<CrewMood, string>> = {
  calm: 'NOMINAL',
  focused: 'ON PROFILE',
  thrilled: 'SUPERSONIC',
  strained: 'HIGH-G',
  awe: 'SPACEFLIGHT',
  alarm: 'ALERT',
};

const PORTRAIT_CSS = `
.km-crew-widget {
  --ink: #fff6e3; --dim: #c5c4ba; --green: #89e8bc; --amber: #ffc477; --red: #ff8584; --cyan: #7ec8e3;
  --mono: ui-monospace, 'SFMono-Regular', Consolas, 'Liberation Mono', monospace;
  display: inline-flex; align-items: center; gap: 11px; padding: 8px 11px;
  border-radius: 8px; color: var(--ink); font: 500 12px/1.25 system-ui, sans-serif;
  background: linear-gradient(170deg, rgb(41 47 48 / 95%), rgb(23 25 27 / 94%));
  border: 1px solid #eee1bb47; box-shadow: 0 3px 10px #0c0d0e70, inset 0 1px #ffefd118;
  font-variant-numeric: tabular-nums;
}
.km-crew-widget[data-mood="alarm"] { border-color: rgb(255 133 132 / 80%); }
.km-crew-widget[data-mood="awe"] { border-color: rgb(126 200 227 / 75%); }
.km-crew-widget[data-mood="thrilled"] { border-color: rgb(255 196 119 / 75%); }
.km-crew-portrait-frame {
  flex: none; border-radius: 7px; overflow: hidden; border: 1px solid #eee1bb3a; background: #141920;
}
.km-crew-portrait-frame svg { display: block; }
.km-crew-meta { display: flex; flex-direction: column; gap: 4px; min-width: 152px; max-width: 220px; }
.km-crew-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.km-crew-callsign { font: 700 11.5px/1.1 var(--mono); letter-spacing: 0.06em; color: var(--ink); text-transform: uppercase; }
.km-crew-pill {
  padding: 2px 6px; border-radius: 999px; font: 700 9.5px/1.2 var(--mono);
  letter-spacing: 0.06em; text-transform: uppercase;
  background: rgb(137 232 188 / 16%); color: var(--green); border: 1px solid rgb(137 232 188 / 42%);
}
.km-crew-widget[data-mood="focused"] .km-crew-pill { background: rgb(255 246 227 / 10%); color: var(--ink); border-color: #eee1bb40; }
.km-crew-widget[data-mood="thrilled"] .km-crew-pill { background: rgb(255 196 119 / 20%); color: var(--amber); border-color: rgb(255 196 119 / 55%); }
.km-crew-widget[data-mood="strained"] .km-crew-pill { background: rgb(255 162 104 / 22%); color: #ffb37e; border-color: rgb(255 162 104 / 58%); }
.km-crew-widget[data-mood="awe"] .km-crew-pill { background: rgb(126 200 227 / 22%); color: var(--cyan); border-color: rgb(126 200 227 / 58%); }
.km-crew-widget[data-mood="alarm"] .km-crew-pill { background: rgb(255 133 132 / 24%); color: var(--red); border-color: rgb(255 133 132 / 65%); }
.km-crew-callout { color: var(--dim); font-size: 11.5px; line-height: 1.3; }
.km-crew-g { font: 600 10px/1 var(--mono); color: var(--amber); letter-spacing: 0.04em; }`;

function finiteOr(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function seedPick<T>(seed: number, list: readonly T[], salt: number): T {
  const hash = Math.abs(Math.imul(Math.floor(seed) ^ salt, 2654435761)) >>> 0;
  return list[hash % list.length]!;
}

export function evaluateCrewMood(snapshot: SimSnapshot | null, isAbort = false): CrewMoodEvaluation {
  const gLoad = snapshot ? finiteOr(snapshot.gLoad, 1) : 1;

  if (isAbort) {
    return { mood: 'alarm', callout: 'ABORT! Hands on handle!', gLoad };
  }
  if (!snapshot) {
    return { mood: 'calm', callout: 'Standing by in ready room.', gLoad: 1 };
  }

  const mach = finiteOr(snapshot.mach, 0);
  const altM = finiteOr(snapshot.altitudeM, 0);
  const heatFlux = finiteOr(snapshot.stagnationHeatFluxWM2, 0);
  const dynQ = finiteOr(snapshot.dynamicPressurePa, 0);
  const aglM = finiteOr(snapshot.aglM, 0);
  const vSpeed = finiteOr(snapshot.verticalSpeedMS, 0);
  const thrustN = finiteOr(snapshot.thrustN, 0);
  const surfSpeed = finiteOr(snapshot.surfaceSpeedMS, 0);

  if (gLoad >= 9 || heatFlux >= 350_000 || dynQ >= 95_000 || (!snapshot.onGround && aglM < 120 && vSpeed < -35)) {
    const callout = heatFlux >= 350_000
      ? 'Peak heating! Watch thermal limits!'
      : !snapshot.onGround && aglM < 120 && vSpeed < -35
        ? 'Sink rate! Pull up now!'
        : 'Redline! Watch the gauges!';
    return { mood: 'alarm', callout, gLoad };
  }

  if (gLoad >= 4.5) {
    return { mood: 'strained', callout: `Pulling ${gLoad.toFixed(1)}G — holding steady.`, gLoad };
  }

  if (altM >= KARMAN_LINE_M || snapshot.phase === 'orbit') {
    const callout = snapshot.phase === 'orbit'
      ? 'In orbit. Look at that blue horizon.'
      : 'Past Karman Line — stars in daylight.';
    return { mood: 'awe', callout, gLoad };
  }

  if (mach >= 1.0 && !snapshot.onGround) {
    const callout = mach >= 2.0
      ? `Mach ${mach.toFixed(1)} — smooth as glass!`
      : `Through Mach ${mach.toFixed(2)}! Clean shock cone!`;
    return { mood: 'thrilled', callout, gLoad };
  }

  if (!snapshot.onGround || thrustN > 0 || surfSpeed > 5) {
    const callout = snapshot.onGround
      ? 'Spooling up — centerline locked.'
      : 'On profile. Gauges all green.';
    return { mood: 'focused', callout, gLoad };
  }

  const callout = snapshot.phase === 'landed'
    ? 'Wheels stopped. What a bird.'
    : 'All switches green. Ready to fly.';
  return { mood: 'calm', callout, gLoad };
}

function renderFaceExpression(mood: CrewMood, hairColor: string): string {
  switch (mood) {
    case 'alarm':
      return `<path d="M35 46 L46 49 M65 46 L54 49" stroke="${hairColor}" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="42" cy="54" r="4.1" fill="#fffaf0"/><circle cx="58" cy="54" r="4.1" fill="#fffaf0"/>
        <circle cx="42" cy="54" r="2.2" fill="#181c22"/><circle cx="58" cy="54" r="2.2" fill="#181c22"/>
        <ellipse cx="50" cy="68" rx="5.5" ry="4.5" fill="#4f1c1d" stroke="#2c1512" stroke-width="1.4"/>`;
    case 'strained':
      return `<path d="M34 49 L46 52 M66 49 L54 52" stroke="${hairColor}" stroke-width="2.8" stroke-linecap="round"/>
        <path d="M37 55 Q42 53 46 55 M54 55 Q58 53 63 55" fill="none" stroke="#1b1c20" stroke-width="2.4" stroke-linecap="round"/>
        <ellipse cx="36" cy="62" rx="4.2" ry="2.2" fill="#d96b64" opacity="0.45"/>
        <ellipse cx="64" cy="62" rx="4.2" ry="2.2" fill="#d96b64" opacity="0.45"/>
        <rect x="42" y="65" width="16" height="5" rx="2.5" fill="#fff4e4" stroke="#3a231c" stroke-width="1.5"/>
        <path d="M45 67.5 H55" stroke="#5b3b32" stroke-width="1"/>`;
    case 'awe':
      return `<path d="M35 46 Q42 42 47 46 M53 46 Q58 42 65 46" fill="none" stroke="${hairColor}" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="42" cy="54" r="4.3" fill="#fffaf0"/><circle cx="58" cy="54" r="4.3" fill="#fffaf0"/>
        <circle cx="42.5" cy="53.5" r="2.5" fill="#132234"/><circle cx="58.5" cy="53.5" r="2.5" fill="#132234"/>
        <circle cx="43.7" cy="52.3" r="1.1" fill="#ffffff"/><circle cx="59.7" cy="52.3" r="1.1" fill="#ffffff"/>
        <circle cx="41.2" cy="54.8" r="0.6" fill="#7ec8e3"/><circle cx="57.2" cy="54.8" r="0.6" fill="#7ec8e3"/>
        <ellipse cx="50" cy="68" rx="3.4" ry="2.8" fill="#63332d"/>`;
    case 'thrilled':
      return `<path d="M35 48 Q42 44 47 47 M53 47 Q58 44 65 48" fill="none" stroke="${hairColor}" stroke-width="2.3" stroke-linecap="round"/>
        <circle cx="42" cy="54" r="3.4" fill="#181c22"/><circle cx="58" cy="54" r="3.4" fill="#181c22"/>
        <circle cx="43.2" cy="52.8" r="1.2" fill="#fffdf6"/><circle cx="59.2" cy="52.8" r="1.2" fill="#fffdf6"/>
        <path d="M41 65 Q50 74 59 65 Z" fill="#fff6e8" stroke="#3a231c" stroke-width="1.4" stroke-linejoin="round"/>`;
    case 'focused':
      return `<path d="M35 49 L47 50 M53 50 L65 49" stroke="${hairColor}" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="42" cy="55" r="3.1" fill="#181c22"/><circle cx="58" cy="55" r="3.1" fill="#181c22"/>
        <circle cx="43" cy="54" r="0.95" fill="#fffaf0"/><circle cx="59" cy="54" r="0.95" fill="#fffaf0"/>
        <path d="M44 67 H56" stroke="#3a231c" stroke-width="2.1" stroke-linecap="round"/>`;
    case 'calm':
    default:
      return `<path d="M35 49 Q42 46 47 48 M53 48 Q58 46 65 49" fill="none" stroke="${hairColor}" stroke-width="2.2" stroke-linecap="round"/>
        <circle cx="42" cy="55" r="3.1" fill="#181c22"/><circle cx="58" cy="55" r="3.1" fill="#181c22"/>
        <circle cx="43.1" cy="53.9" r="1" fill="#fffaf0"/><circle cx="59.1" cy="53.9" r="1" fill="#fffaf0"/>
        <path d="M43 66 Q50 71 57 66" fill="none" stroke="#3a231c" stroke-width="2.1" stroke-linecap="round"/>`;
  }
}

function renderHair(styleIdx: number, color: string): string {
  if (styleIdx === 0) {
    return `<path d="M31 48 C32 34 42 30 51 31 C61 31 68 37 69 48 C64 41 56 39 46 40 C39 41 34 44 31 48 Z" fill="${color}"/>`;
  }
  if (styleIdx === 1) {
    return `<path d="M30 49 C30 33 41 29 50 30 C61 30 70 35 70 49 C66 42 61 39 50 39 C39 39 34 42 30 49 Z" fill="${color}"/>`;
  }
  return `<path d="M32 47 C33 35 43 31 53 31 C63 32 68 38 68 47 C62 42 54 38 43 41 C38 42 34 44 32 47 Z" fill="${color}"/>`;
}

function renderVisorReflection(mood: CrewMood, isMemorial: boolean): string {
  if (isMemorial) {
    return `<path d="M27 38 Q50 28 73 38" fill="none" stroke="#e8c47a" stroke-width="1.5" opacity="0.55"/>
      <circle cx="50" cy="24" r="2.2" fill="#ffc477"/>`;
  }
  if (mood === 'awe') {
    return `<path d="M26 42 Q50 31 74 42 L74 37 Q50 26 26 37 Z" fill="#64c4f0" opacity="0.34"/>
      <path d="M27 42 Q50 32 73 42" fill="none" stroke="#9be5ff" stroke-width="1.6" opacity="0.72"/>
      <circle cx="35" cy="34" r="1.1" fill="#fff8e3" opacity="0.9"/>
      <circle cx="64" cy="33" r="0.9" fill="#fff8e3" opacity="0.85"/>
      <circle cx="52" cy="31" r="1" fill="#ffc477" opacity="0.85"/>`;
  }
  if (mood === 'alarm') {
    return `<path d="M28 41 Q50 33 72 41" fill="none" stroke="#ff8584" stroke-width="2.4" opacity="0.55"/>`;
  }
  const sheen = mood === 'thrilled' ? '#ffc477' : '#d8f1ff';
  return `<path d="M29 41 Q46 31 67 36" fill="none" stroke="${sheen}" stroke-width="3.2" stroke-linecap="round" opacity="0.28"/>`;
}

export function renderCrewPortraitSvg(
  profile: CrewPortraitProfile,
  mood: CrewMood = 'calm',
  sizePx = 76,
): string {
  const isMemorial = profile.status === 'memorial';
  const skin = seedPick(profile.portraitSeed, SKIN_TONES, 17);
  const hair = seedPick(profile.portraitSeed, HAIR_TONES, 43);
  const hairStyle = Math.abs(Math.floor(profile.portraitSeed)) % 3;
  const roleMeta = ROLE_CODES[profile.role];
  const trim = isMemorial ? '#c7a76c' : roleMeta.trim;
  const bgTop = isMemorial ? '#222126' : mood === 'alarm' ? '#3a1d20' : mood === 'awe' ? '#0e1d33' : '#182633';
  const bgBot = isMemorial ? '#131317' : '#0f1419';
  const uid = `km-cp-${Math.abs(Math.floor(profile.portraitSeed)) % 9973}`;
  const label = escapeXml(`${roleMeta.tag} ${profile.name} "${profile.callsign}" (${mood})`);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${sizePx}" height="${sizePx}" role="img" aria-label="${label}">
    <defs>
      <linearGradient id="${uid}-bg" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${bgTop}"/><stop offset="100%" stop-color="${bgBot}"/>
      </linearGradient>
      <linearGradient id="${uid}-helmet" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f5ecd8"/><stop offset="65%" stop-color="#dfd3b9"/><stop offset="100%" stop-color="#b7aa8f"/>
      </linearGradient>
      <linearGradient id="${uid}-visor" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#9ad6f2" stop-opacity="0.24"/>
        <stop offset="100%" stop-color="#ffd58f" stop-opacity="0.1"/>
      </linearGradient>
    </defs>
    <rect width="100" height="100" fill="url(#${uid}-bg)"/>
    <circle cx="16" cy="16" r="1" fill="#fff6e3" opacity="0.5"/>
    <circle cx="84" cy="20" r="1.1" fill="#ffc477" opacity="0.55"/>
    <circle cx="80" cy="12" r="0.8" fill="#fff6e3" opacity="0.4"/>
    <path d="M16 100 C18 82 32 76 50 76 C68 76 82 82 84 100 Z" fill="#dcd2bc" stroke="#998f79" stroke-width="1.5"/>
    <path d="M30 80 L50 86 L70 80 L66 100 H34 Z" fill="#27323b"/>
    <rect x="28" y="75" width="44" height="8" rx="4" fill="#6f757c" stroke="#2d3238" stroke-width="1.3"/>
    <rect x="38" y="88" width="24" height="8" rx="2.5" fill="#171d22" stroke="${trim}" stroke-width="1.1"/>
    <text x="50" y="94" text-anchor="middle" fill="${trim}" font-family="ui-monospace, monospace" font-size="5.6" font-weight="700">${escapeXml(profile.callsign.slice(0, 8).toUpperCase())}</text>
    <ellipse cx="50" cy="51" rx="30" ry="31" fill="url(#${uid}-helmet)" stroke="#8b806a" stroke-width="1.8"/>
    <circle cx="22" cy="53" r="4.5" fill="#777c82" stroke="#2e3439" stroke-width="1.2"/>
    <circle cx="78" cy="53" r="4.5" fill="#777c82" stroke="#2e3439" stroke-width="1.2"/>
    <rect x="24" y="29" width="52" height="45" rx="22" fill="#1c232a" stroke="#5c6268" stroke-width="1.6"/>
    <ellipse cx="50" cy="55" rx="20" ry="20" fill="${skin}"/>
    ${renderHair(hairStyle, hair)}
    <path d="M48 59 Q50 61.5 52 59" fill="none" stroke="#8a5a44" stroke-width="1.3" stroke-linecap="round"/>
    ${renderFaceExpression(isMemorial ? 'calm' : mood, hair)}
    <path d="M72 62 Q64 67 57 67" fill="none" stroke="#353b42" stroke-width="2" stroke-linecap="round"/>
    <circle cx="56" cy="67" r="2.1" fill="#23282e"/>
    <rect x="25" y="30" width="50" height="43" rx="21" fill="url(#${uid}-visor)"/>
    ${renderVisorReflection(mood, isMemorial)}
  </svg>`;
}

function ensurePortraitStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(PORTRAIT_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = PORTRAIT_STYLE_ID;
  style.textContent = PORTRAIT_CSS;
  document.head.append(style);
}

export class CrewPortraitWidget {
  readonly element: HTMLElement;
  private readonly frameEl: HTMLDivElement;
  private readonly callsignEl: HTMLSpanElement;
  private readonly pillEl: HTMLSpanElement;
  private readonly calloutEl: HTMLDivElement;
  private readonly gEl: HTMLDivElement;
  private readonly sizePx: number;
  private crew: CrewPortraitProfile;
  private lastMood: CrewMood | null = null;
  private lastCrewKey = '';

  constructor(options: CrewPortraitWidgetOptions) {
    ensurePortraitStyles();
    this.crew = options.crew;
    this.sizePx = options.sizePx ?? 64;

    this.element = document.createElement('section');
    this.element.className = 'km-crew-widget';
    this.element.setAttribute('aria-label', 'Flight crew portrait');
    this.element.innerHTML = `<div class="km-crew-portrait-frame"></div>
      <div class="km-crew-meta">
        <div class="km-crew-top">
          <span class="km-crew-callsign"></span>
          <span class="km-crew-pill"></span>
        </div>
        <div class="km-crew-callout"></div>
        <div class="km-crew-g"></div>
      </div>`;

    this.frameEl = this.element.querySelector('.km-crew-portrait-frame')!;
    this.callsignEl = this.element.querySelector('.km-crew-callsign')!;
    this.pillEl = this.element.querySelector('.km-crew-pill')!;
    this.calloutEl = this.element.querySelector('.km-crew-callout')!;
    this.gEl = this.element.querySelector('.km-crew-g')!;

    this.update(null, false);
    if (options.root) options.root.append(this.element);
  }

  setCrew(crew: CrewPortraitProfile): void {
    this.crew = crew;
    this.lastCrewKey = '';
    this.renderPortrait(this.lastMood ?? 'calm');
  }

  update(snapshot: SimSnapshot | null, isAbort = false): CrewMoodEvaluation {
    const evalResult = evaluateCrewMood(snapshot, isAbort);
    const crewKey = `${this.crew.name}:${this.crew.callsign}:${this.crew.role}:${this.crew.status ?? ''}:${this.crew.portraitSeed}`;

    if (evalResult.mood !== this.lastMood || crewKey !== this.lastCrewKey) {
      this.lastMood = evalResult.mood;
      this.lastCrewKey = crewKey;
      this.element.dataset.mood = evalResult.mood;
      this.renderPortrait(evalResult.mood);
      this.pillEl.textContent = MOOD_LABELS[evalResult.mood];
    }

    if (this.calloutEl.textContent !== evalResult.callout) {
      this.calloutEl.textContent = evalResult.callout;
    }
    const gText = `${evalResult.gLoad.toFixed(1)}G LOAD`;
    if (this.gEl.textContent !== gText) {
      this.gEl.textContent = gText;
    }
    return evalResult;
  }

  private renderPortrait(mood: CrewMood): void {
    const roleTag = ROLE_CODES[this.crew.role].tag;
    this.callsignEl.textContent = `${roleTag} · ${this.crew.callsign}`;
    this.frameEl.innerHTML = renderCrewPortraitSvg(this.crew, mood, this.sizePx);
  }

  dispose(): void {
    this.element.remove();
  }
}
