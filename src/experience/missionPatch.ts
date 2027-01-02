export type MissionPatchMotif = 'xplane' | 'karman' | 'orbit' | 'lunar' | 'mars';

export interface MissionPatchPalette {
  readonly primary: string;
  readonly secondary: string;
  readonly accent: string;
  readonly rim: string;
}

export interface MissionPatchSpec {
  readonly id: string;
  readonly missionNumber: number;
  readonly title: string;
  readonly craftName: string;
  readonly date: string;
  readonly crewCallsigns: readonly string[];
  readonly milestone: string;
  readonly motif: MissionPatchMotif;
  readonly palette: MissionPatchPalette;
}

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function toRoman(num: number): string {
  const n = Math.max(1, Math.min(99, Math.floor(Number.isFinite(num) ? num : 1)));
  const table: readonly [number, string][] = [
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let rem = n;
  let out = '';
  for (const [val, sym] of table) {
    while (rem >= val) {
      out += sym;
      rem -= val;
    }
  }
  return out;
}

function sanitizeId(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'patch';
}

function seededStars(seedText: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const dots: string[] = [];
  for (let i = 0; i < 14; i++) {
    hash = Math.imul(hash ^ (i + 19), 2654435761) >>> 0;
    const angle = ((hash & 0xffff) / 0xffff) * Math.PI * 2;
    const radius = 22 + (((hash >>> 16) & 0xff) / 255) * 60;
    const cx = (120 + Math.cos(angle) * radius).toFixed(1);
    const cy = (108 + Math.sin(angle) * radius * 0.78).toFixed(1);
    if (Number(cy) > 152) continue;
    const r = (i % 4 === 0 ? 1.8 : 1.05).toFixed(1);
    const fill = i % 5 === 0 ? '#ffc477' : '#fff6e3';
    dots.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" opacity="${i % 3 === 0 ? '0.92' : '0.62'}"/>`);
  }
  return dots.join('');
}

function renderMotifArt(spec: MissionPatchSpec): string {
  const { accent, rim } = spec.palette;
  switch (spec.motif) {
    case 'xplane':
      return `
        <path d="M48 168 Q112 138 186 154" fill="none" stroke="${rim}" stroke-width="2" stroke-dasharray="4 3" opacity="0.7"/>
        <path d="M62 154 Q118 118 162 76" fill="none" stroke="${accent}" stroke-width="3.2" stroke-linecap="round"/>
        <path d="M138 74 L172 68 L155 98 L148 86 Z" fill="#fff6e3" stroke="#18232d" stroke-width="1.3"/>
        <path d="M134 94 L168 70 L144 106 Z" fill="${accent}" opacity="0.85"/>
        <path d="M150 61 Q167 74 176 94" fill="none" stroke="#fff6e3" stroke-width="1.8" opacity="0.75"/>
        <path d="M158 56 Q178 73 185 96" fill="none" stroke="${accent}" stroke-width="1.2" opacity="0.55"/>`;
    case 'karman':
      return `
        <path d="M42 134 Q120 88 198 134" fill="none" stroke="${rim}" stroke-width="2.2" stroke-dasharray="5 3"/>
        <path d="M72 172 Q104 120 120 62" fill="none" stroke="${accent}" stroke-width="3.5" stroke-linecap="round"/>
        <path d="M120 50 L127 72 L120 68 L113 72 Z" fill="#fff6e3" stroke="#12212d" stroke-width="1.2"/>
        <path d="M115 72 L111 82 L118 78 Z M125 72 L129 82 L122 78 Z" fill="${rim}"/>
        <circle cx="120" cy="44" r="3" fill="${accent}"/>`;
    case 'orbit':
      return `
        <ellipse cx="120" cy="118" rx="68" ry="27" transform="rotate(-22 120 118)" fill="none" stroke="${accent}" stroke-width="2.6"/>
        <ellipse cx="120" cy="118" rx="68" ry="27" transform="rotate(-22 120 118)" fill="none" stroke="#fff6e3" stroke-width="1" stroke-dasharray="3 5" opacity="0.7"/>
        <circle cx="120" cy="118" r="22" fill="#23577a" stroke="${rim}" stroke-width="2"/>
        <path d="M104 114 Q118 104 134 112 Q126 126 108 124 Z" fill="#63b590" opacity="0.75"/>
        <g transform="translate(174 96) rotate(24)">
          <path d="M0 -8 L6 6 H-6 Z" fill="#fff6e3" stroke="#14202b" stroke-width="1.2"/>
          <rect x="-5" y="6" width="10" height="4" fill="${rim}"/>
        </g>`;
    case 'lunar':
      return `
        <circle cx="154" cy="96" r="22" fill="#e9dfc7" stroke="${rim}" stroke-width="1.6"/>
        <circle cx="163" cy="91" r="19" fill="${spec.palette.primary}" opacity="0.82"/>
        <circle cx="143" cy="94" r="3.4" fill="#c7b89c" opacity="0.6"/>
        <circle cx="149" cy="106" r="2.2" fill="#c7b89c" opacity="0.55"/>
        <path d="M68 158 C78 112 118 82 146 92 C164 98 156 128 126 130 C98 132 82 148 74 162" fill="none" stroke="${accent}" stroke-width="2.4"/>
        <circle cx="116" cy="96" r="3.6" fill="#fff6e3"/>`;
    case 'mars':
      return `
        <circle cx="148" cy="102" r="24" fill="#b94e32" stroke="${rim}" stroke-width="1.8"/>
        <path d="M135 84 Q148 79 161 84 Q148 89 135 84 Z" fill="#fff2de" opacity="0.85"/>
        <path d="M132 104 Q146 98 164 106 Q152 118 134 114 Z" fill="#7d2c1b" opacity="0.65"/>
        <path d="M60 156 Q92 98 148 102" fill="none" stroke="${accent}" stroke-width="2.8" stroke-dasharray="6 3"/>
        <path d="M126 98 L138 100 L129 107 Z" fill="#fff6e3"/>`;
  }
}

export function renderMissionPatchSvg(spec: MissionPatchSpec, sizePx = 180): string {
  const uid = `km-mp-${sanitizeId(spec.id)}-${spec.missionNumber}`;
  const titleText = escapeXml(spec.title.trim().toUpperCase().slice(0, 26) || `MISSION ${spec.missionNumber}`);
  const crewText = escapeXml(
    (spec.crewCallsigns.length > 0 ? spec.crewCallsigns.join(' · ') : 'UNCREWED')
      .toUpperCase()
      .slice(0, 32),
  );
  const roman = toRoman(spec.missionNumber);
  const ariaLabel = escapeXml(`Mission ${spec.missionNumber} patch: ${spec.title} (${spec.milestone})`);
  const { primary, secondary, accent, rim } = spec.palette;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="${sizePx}" height="${sizePx}" role="img" aria-label="${ariaLabel}">
    <defs>
      <radialGradient id="${uid}-space" cx="50%" cy="38%" r="65%">
        <stop offset="0%" stop-color="${secondary}"/>
        <stop offset="72%" stop-color="${primary}"/>
        <stop offset="100%" stop-color="#080c12"/>
      </radialGradient>
      <linearGradient id="${uid}-limb" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${accent}" stop-opacity="0.78"/>
        <stop offset="28%" stop-color="${secondary}"/>
        <stop offset="100%" stop-color="#0b151e"/>
      </linearGradient>
      <clipPath id="${uid}-inner">
        <circle cx="120" cy="120" r="88"/>
      </clipPath>
      <path id="${uid}-top-arc" d="M 32,120 A 88,88 0 0,1 208,120"/>
      <path id="${uid}-bot-arc" d="M 28,124 A 92,92 0 0,0 212,124"/>
    </defs>

    <circle cx="120" cy="120" r="115" fill="${primary}" stroke="${rim}" stroke-width="7"/>
    <circle cx="120" cy="120" r="115" fill="none" stroke="#fff4d8" stroke-width="1.3" stroke-dasharray="3.5 3.5" opacity="0.65"/>
    <circle cx="120" cy="120" r="108" fill="none" stroke="${rim}" stroke-width="1.4" opacity="0.65"/>
    <circle cx="120" cy="120" r="88" fill="url(#${uid}-space)" stroke="${rim}" stroke-width="2.2"/>

    <g clip-path="url(#${uid}-inner)">
      ${seededStars(`${spec.id}-${spec.missionNumber}-${spec.title}`)}
      <circle cx="120" cy="242" r="96" fill="url(#${uid}-limb)" stroke="${accent}" stroke-width="1.8"/>
      ${renderMotifArt(spec)}
    </g>

    <rect x="97" y="168" width="46" height="19" rx="9.5" fill="${primary}" stroke="${rim}" stroke-width="1.5"/>
    <text x="120" y="181.5" text-anchor="middle" fill="${accent}" font-family="ui-monospace, monospace" font-size="11.5" font-weight="700" letter-spacing="1.4">${roman}</text>

    <text fill="#fff6e3" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" letter-spacing="1.8">
      <textPath href="#${uid}-top-arc" startOffset="50%" text-anchor="middle">${titleText}</textPath>
    </text>
    <text fill="${accent}" font-family="ui-monospace, monospace" font-size="10.5" font-weight="700" letter-spacing="1.4">
      <textPath href="#${uid}-bot-arc" startOffset="50%" text-anchor="middle">${crewText}</textPath>
    </text>
  </svg>`;
}
