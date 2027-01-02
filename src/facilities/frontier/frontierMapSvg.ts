import {
  FRONTIER_AIRFIELD_LIST,
  type FrontierAirfieldDef,
  type FrontierAirfieldId,
} from '../../data/frontierNetwork.ts';
import {
  computeRouteLeg,
  type FrontierNetworkState,
  type ProvenFrontierRoute,
} from '../../program/frontierAviation.ts';

export type MapAirfieldFit = 'clear' | 'marginal' | 'overweight';
export type MapSectorId = 'desert' | 'cape';

export interface FrontierMapNodePoint {
  readonly airfield: FrontierAirfieldDef;
  readonly sector: MapSectorId;
  readonly x: number;
  readonly y: number;
  readonly nx: number;
  readonly ny: number;
}

export interface FrontierMapRenderOptions {
  readonly frontier: FrontierNetworkState;
  readonly originId: FrontierAirfieldId;
  readonly destinationId: FrontierAirfieldId;
  readonly pickMode?: 'origin' | 'destination';
  readonly fitByAirfield?: Readonly<Partial<Record<FrontierAirfieldId, MapAirfieldFit>>>;
}

interface SectorFrame {
  readonly id: MapSectorId;
  readonly title: string;
  readonly subtitle: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly padX: number;
  readonly padY: number;
}

const SECTOR_FRAMES: readonly SectorFrame[] = [
  {
    id: 'desert',
    title: 'SECTOR WEST · MOJAVE HIGH-DESERT',
    subtitle: 'Flight-Test Lakebed, Mesa & Canyon STOL Strip',
    x: 22, y: 44, w: 412, h: 394, padX: 74, padY: 66,
  },
  {
    id: 'cape',
    title: 'SECTOR EAST · CAPE AURELIA & ATOLL',
    subtitle: 'Coastal Hub, Highland Weather & Equatorial Pad',
    x: 486, y: 44, w: 412, h: 394, padX: 74, padY: 56,
  },
];

function escapeXml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function sectorFor(af: FrontierAirfieldDef): MapSectorId {
  if (af.role === 'hub') return af.id === 'desert' ? 'desert' : 'cape';
  return af.hubId === 'desert' ? 'desert' : 'cape';
}

interface SectorProjection {
  readonly frame: SectorFrame;
  readonly minLat: number;
  readonly maxLat: number;
  readonly minLon: number;
  readonly maxLon: number;
  readonly nodes: readonly FrontierMapNodePoint[];
}

function projectSector(frame: SectorFrame): SectorProjection {
  const airfields = FRONTIER_AIRFIELD_LIST.filter(af => sectorFor(af) === frame.id);
  const lats = airfields.map(af => af.latDeg);
  const lons = airfields.map(af => af.lonDeg);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const meanLatRad = ((minLat + maxLat) * 0.5 * Math.PI) / 180;
  const cosLat = Math.max(0.25, Math.cos(meanLatRad));
  const spanLon = Math.max(0.2, (maxLon - minLon) * cosLat);
  const spanLat = Math.max(0.2, maxLat - minLat);

  const innerW = frame.w - frame.padX * 2;
  const innerH = frame.h - frame.padY * 2;

  const nodes = airfields.map(airfield => {
    const nx = ((airfield.lonDeg - minLon) * cosLat) / spanLon;
    const ny = 1 - (airfield.latDeg - minLat) / spanLat;
    const x = frame.x + frame.padX + nx * innerW;
    const y = frame.y + frame.padY + ny * innerH;
    return { airfield, sector: frame.id, x, y, nx, ny };
  });

  return { frame, minLat, maxLat, minLon, maxLon, nodes };
}

export function projectFrontierAirfields(): readonly FrontierMapNodePoint[] {
  return SECTOR_FRAMES.flatMap(frame => projectSector(frame).nodes);
}

function renderSectorChrome(proj: SectorProjection): string {
  const { frame, minLat, maxLat, minLon, maxLon, nodes } = proj;
  const isCoast = frame.id === 'cape';
  const gridLines: string[] = [];

  for (let i = 1; i <= 3; i++) {
    const gx = frame.x + (frame.w * i) / 4;
    const gy = frame.y + (frame.h * i) / 4;
    const lon = minLon + ((maxLon - minLon) * i) / 4;
    const lat = maxLat - ((maxLat - minLat) * i) / 4;
    gridLines.push(
      `<line x1="${gx.toFixed(1)}" y1="${frame.y}" x2="${gx.toFixed(1)}" y2="${frame.y + frame.h}" stroke="#eee1bb" stroke-opacity="0.08" stroke-dasharray="2 5"/>`,
      `<line x1="${frame.x}" y1="${gy.toFixed(1)}" x2="${frame.x + frame.w}" y2="${gy.toFixed(1)}" stroke="#eee1bb" stroke-opacity="0.08" stroke-dasharray="2 5"/>`,
      `<text x="${(gx + 3).toFixed(1)}" y="${frame.y + frame.h - 6}" class="km-fr-grid-lbl">${Math.abs(lon).toFixed(1)}°W</text>`,
      `<text x="${frame.x + 6}" y="${(gy - 4).toFixed(1)}" class="km-fr-grid-lbl">${lat.toFixed(1)}°N</text>`,
    );
  }

  const reliefRings = nodes
    .filter(n => n.airfield.elevationM >= 400)
    .map(n => {
      const rings = n.airfield.elevationM >= 1200 ? [52, 36, 22] : [36, 22];
      return rings
        .map(
          (r, idx) =>
            `<ellipse cx="${n.x.toFixed(1)}" cy="${n.y.toFixed(1)}" rx="${(r * 1.25).toFixed(1)}" ry="${(r * 0.82).toFixed(1)}" fill="none" stroke="${n.airfield.elevationM >= 1200 ? '#d9a45b' : '#a89f8d'}" stroke-opacity="${(0.14 + idx * 0.08).toFixed(2)}" stroke-width="1" stroke-dasharray="${idx === 0 ? '4 4' : 'none'}"/>`,
        )
        .join('');
    })
    .join('');

  const oceanTint = isCoast
    ? `<path d="M ${frame.x + frame.w * 0.34} ${frame.y} Q ${frame.x + frame.w * 0.56} ${frame.y + frame.h * 0.52} ${frame.x + frame.w * 0.82} ${frame.y + frame.h} L ${frame.x + frame.w} ${frame.y + frame.h} L ${frame.x + frame.w} ${frame.y} Z" fill="url(#km-fr-ocean)"/>
       <path d="M ${frame.x + frame.w * 0.34} ${frame.y} Q ${frame.x + frame.w * 0.56} ${frame.y + frame.h * 0.52} ${frame.x + frame.w * 0.82} ${frame.y + frame.h}" fill="none" stroke="#7ec8e3" stroke-opacity="0.26" stroke-width="1.3" stroke-dasharray="5 3"/>`
    : `<rect x="${frame.x + 1}" y="${frame.y + 1}" width="${frame.w - 2}" height="${frame.h - 2}" rx="7" fill="url(#km-fr-desert)"/>`;

  return `<g class="km-fr-sector" data-sector="${frame.id}">
    <rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" rx="8" fill="#12181b" stroke="#eee1bb" stroke-opacity="0.24" stroke-width="1"/>
    ${oceanTint}
    ${gridLines.join('')}
    ${reliefRings}
    <text x="${frame.x + 12}" y="${frame.y - 16}" class="km-fr-sector-title">${escapeXml(frame.title)}</text>
    <text x="${frame.x + 12}" y="${frame.y - 5}" class="km-fr-sector-sub">${escapeXml(frame.subtitle)}</text>
  </g>`;
}

interface CorridorDraw {
  readonly fromId: FrontierAirfieldId;
  readonly toId: FrontierAirfieldId;
  readonly proven?: ProvenFrontierRoute;
}

function collectCorridors(provenRoutes: readonly ProvenFrontierRoute[]): readonly CorridorDraw[] {
  const byPair = new Map<string, CorridorDraw>();
  for (const af of FRONTIER_AIRFIELD_LIST) {
    if (af.role === 'outpost' && af.hubId) {
      byPair.set(`${af.hubId}->${af.id}`, { fromId: af.hubId, toId: af.id });
    }
  }
  for (const route of provenRoutes) {
    const key = `${route.originId}->${route.destinationId}`;
    const existing = byPair.get(key);
    if (!existing?.proven || route.maxPayloadKg > existing.proven.maxPayloadKg) {
      byPair.set(key, { fromId: route.originId, toId: route.destinationId, proven: route });
    }
  }
  return [...byPair.values()];
}

function renderCorridorLine(
  from: FrontierMapNodePoint,
  to: FrontierMapNodePoint,
  proven: ProvenFrontierRoute | undefined,
  isSelected: boolean,
): string {
  const leg = computeRouteLeg(from.airfield.id, to.airfield.id);
  const mx = (from.x + to.x) * 0.5;
  const my = (from.y + to.y) * 0.5;
  const crossSector = from.sector !== to.sector;
  const curveOffset = crossSector ? -32 : 0;
  const d = crossSector
    ? `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} Q ${mx.toFixed(1)} ${(my + curveOffset).toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`
    : `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} L ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
  const cls = [
    'km-fr-corridor',
    proven ? 'is-proven' : 'is-unproven',
    isSelected ? 'is-selected' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const stroke = proven ? '#89e8bc' : isSelected ? '#ffc477' : '#c5c4ba';
  const strokeWidth = isSelected ? '2.8' : proven ? '2.3' : '1.4';
  const opacity = isSelected ? '0.96' : proven ? '0.88' : '0.46';
  const dash = proven ? '' : 'stroke-dasharray="6 5"';
  const filter = proven ? 'filter="url(#km-fr-glow-green)"' : isSelected ? 'filter="url(#km-fr-glow-amber)"' : '';
  const marker = isSelected
    ? `marker-end="url(#${proven ? 'km-fr-arr-green' : 'km-fr-arr-amber'})"`
    : '';
  const lx = mx;
  const ly = my + (crossSector ? curveOffset * 0.55 : -7);
  const label = `${Math.round(leg.distanceKm)} km · ${Math.round(leg.initialBearingDeg).toString().padStart(3, '0')}°`;

  return `<g class="${cls}" data-corridor="${from.airfield.id}->${to.airfield.id}" data-proven="${Boolean(proven)}">
    <path d="${d}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-opacity="${opacity}" ${dash} ${filter} ${marker}/>
    <rect x="${(lx - 42).toFixed(1)}" y="${(ly - 10).toFixed(1)}" width="84" height="15" rx="3" fill="#101518" fill-opacity="0.86" stroke="${stroke}" stroke-opacity="${isSelected ? '0.75' : '0.3'}" stroke-width="0.8"/>
    <text x="${lx.toFixed(1)}" y="${(ly + 1).toFixed(1)}" text-anchor="middle" class="km-fr-leg-lbl${proven ? ' is-proven' : ''}">${label}</text>
  </g>`;
}

function renderAirfieldNode(
  node: FrontierMapNodePoint,
  options: FrontierMapRenderOptions,
): string {
  const { airfield: af, x, y, nx } = node;
  const isOrigin = af.id === options.originId;
  const isDest = af.id === options.destinationId;
  const fit = options.fitByAirfield?.[af.id] ?? 'clear';
  const milestoneUnlocked = Boolean(af.milestone && options.frontier.unlockedMilestoneIds.includes(af.milestone.id));
  const deliveredKg = options.frontier.cargoDeliveredKg[af.id] ?? 0;

  const anchor = nx > 0.65 ? 'end' : 'start';
  const labelX = nx > 0.65 ? x - 16 : x + 16;
  const roleTag = isOrigin ? 'DEP' : isDest ? 'ARR' : af.role === 'hub' ? 'HUB' : 'OUTPOST';
  const fitColor = fit === 'overweight' ? '#ff8584' : fit === 'marginal' ? '#ffc477' : '#89e8bc';
  const coreFill = milestoneUnlocked ? '#89e8bc' : af.role === 'hub' ? '#ffc477' : '#fff6e3';
  const rwyRad = ((af.runwayHeadingDeg - 90) * Math.PI) / 180;
  const rx = Math.cos(rwyRad) * 11;
  const ry = Math.sin(rwyRad) * 11;

  const selectionRing = isOrigin || isDest
    ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="15" fill="none" stroke="${isOrigin ? '#7ec8e3' : '#ffc477'}" stroke-width="2" stroke-dasharray="${isDest ? '4 2' : 'none'}"/>`
    : '';
  const hubRing = af.role === 'hub'
    ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="10.5" fill="#182126" stroke="#ffc477" stroke-width="1.6"/>`
    : `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="8.5" fill="#182126" stroke="${milestoneUnlocked ? '#89e8bc' : deliveredKg > 0 ? '#ffc477' : '#eee1bb'}" stroke-opacity="${milestoneUnlocked || deliveredKg > 0 ? '0.95' : '0.65'}" stroke-width="1.5"/>`;

  const metaLine = `${af.elevationM}m · RWY ${af.runwayLengthM}m${af.seaplaneCove ? ' · COVE' : ''}`;
  const selAttr = isOrigin ? 'origin' : isDest ? 'destination' : 'none';

  return `<g class="km-fr-node${isOrigin ? ' is-origin' : ''}${isDest ? ' is-dest' : ''}" data-airfield-id="${af.id}" data-role="${af.role}" data-selected="${selAttr}" data-fit="${fit}" role="button" tabindex="0" aria-label="${escapeXml(`${af.name}, ${af.elevationM} m elevation, ${af.runwayLengthM} m runway`)}">
    <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="19" fill="transparent"/>
    ${selectionRing}
    ${hubRing}
    <line x1="${(x - rx).toFixed(1)}" y1="${(y - ry).toFixed(1)}" x2="${(x + rx).toFixed(1)}" y2="${(y + ry).toFixed(1)}" stroke="${coreFill}" stroke-opacity="0.7" stroke-width="1.6"/>
    <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${af.role === 'hub' ? '4.2' : '3.4'}" fill="${coreFill}"/>
    <circle cx="${(x + 9).toFixed(1)}" cy="${(y - 9).toFixed(1)}" r="3.2" fill="${fitColor}" stroke="#101518" stroke-width="1"/>
    <text x="${labelX.toFixed(1)}" y="${(y - 3).toFixed(1)}" text-anchor="${anchor}" class="km-fr-node-name">${escapeXml(af.name)}</text>
    <text x="${labelX.toFixed(1)}" y="${(y + 10).toFixed(1)}" text-anchor="${anchor}" class="km-fr-node-meta">[${roleTag}] ${escapeXml(metaLine)}</text>
  </g>`;
}

export function renderFrontierMapSvg(options: FrontierMapRenderOptions): string {
  const projections = SECTOR_FRAMES.map(projectSector);
  const allNodes = projections.flatMap(p => p.nodes);
  const nodeById = new Map<FrontierAirfieldId, FrontierMapNodePoint>(
    allNodes.map(n => [n.airfield.id, n]),
  );

  const corridors = collectCorridors(options.frontier.provenRoutes);
  const selectedKey = `${options.originId}->${options.destinationId}`;
  const hasSelectedInCorridors = corridors.some(
    c => `${c.fromId}->${c.toId}` === selectedKey,
  );

  const corridorSvg = corridors
    .map(c => {
      const from = nodeById.get(c.fromId);
      const to = nodeById.get(c.toId);
      if (!from || !to) return '';
      return renderCorridorLine(from, to, c.proven, `${c.fromId}->${c.toId}` === selectedKey);
    })
    .join('');

  let customSelectedSvg = '';
  if (!hasSelectedInCorridors && options.originId !== options.destinationId) {
    const from = nodeById.get(options.originId);
    const to = nodeById.get(options.destinationId);
    if (from && to) {
      customSelectedSvg = renderCorridorLine(from, to, undefined, true);
    }
  }

  const transconKm = Math.round(computeRouteLeg('desert', 'cape').distanceKm);

  return `<svg class="km-fr-map-svg" viewBox="0 0 920 476" role="img" aria-label="Aurelia Frontier Aviation Regional Relief Map">
    <defs>
      <linearGradient id="km-fr-desert" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#2c2419" stop-opacity="0.44"/>
        <stop offset="100%" stop-color="#171b1c" stop-opacity="0.22"/>
      </linearGradient>
      <linearGradient id="km-fr-ocean" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#152b38" stop-opacity="0.58"/>
        <stop offset="100%" stop-color="#0d1b24" stop-opacity="0.82"/>
      </linearGradient>
      <filter id="km-fr-glow-green" x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="2.4" result="blur"/>
        <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
      <filter id="km-fr-glow-amber" x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="2" result="blur"/>
        <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
      <marker id="km-fr-arr-green" viewBox="0 0 10 10" refX="14" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#89e8bc"/>
      </marker>
      <marker id="km-fr-arr-amber" viewBox="0 0 10 10" refX="14" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#ffc477"/>
      </marker>
    </defs>

    ${projections.map(renderSectorChrome).join('')}

    <g class="km-fr-bridge" aria-hidden="true">
      <line x1="436" y1="240" x2="484" y2="240" stroke="#eee1bb" stroke-opacity="0.28" stroke-dasharray="3 4"/>
      <text x="460" y="232" text-anchor="middle" class="km-fr-grid-lbl">${transconKm}</text>
      <text x="460" y="253" text-anchor="middle" class="km-fr-grid-lbl">km</text>
    </g>

    <g class="km-fr-corridors">
      ${corridorSvg}
      ${customSelectedSvg}
    </g>

    <g class="km-fr-nodes">
      ${allNodes.map(n => renderAirfieldNode(n, options)).join('')}
    </g>

    <g class="km-fr-legend" transform="translate(24, 456)">
      <circle cx="6" cy="0" r="4.5" fill="#ffc477"/><text x="16" y="3.5" class="km-fr-legend-lbl">Hub</text>
      <circle cx="66" cy="0" r="4" fill="#fff6e3" stroke="#eee1bb"/><text x="76" y="3.5" class="km-fr-legend-lbl">Outpost</text>
      <line x1="146" y1="0" x2="176" y2="0" stroke="#c5c4ba" stroke-width="1.6" stroke-dasharray="5 4"/><text x="184" y="3.5" class="km-fr-legend-lbl">Unproven Leg</text>
      <line x1="286" y1="0" x2="316" y2="0" stroke="#89e8bc" stroke-width="2.4"/><text x="324" y="3.5" class="km-fr-legend-lbl">Proven Auto Corridor</text>
      <circle cx="478" cy="0" r="3.5" fill="#89e8bc"/><text x="486" y="3.5" class="km-fr-legend-lbl">Clear</text>
      <circle cx="536" cy="0" r="3.5" fill="#ffc477"/><text x="544" y="3.5" class="km-fr-legend-lbl">Marginal</text>
      <circle cx="614" cy="0" r="3.5" fill="#ff8584"/><text x="622" y="3.5" class="km-fr-legend-lbl">Overweight</text>
      <text x="872" y="3.5" text-anchor="end" class="km-fr-legend-lbl">N ↑ · Click Airfield to Set ${options.pickMode === 'origin' ? 'Origin' : 'Destination'}</text>
    </g>
  </svg>`;
}
