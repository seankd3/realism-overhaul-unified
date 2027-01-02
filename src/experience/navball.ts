import { MathUtils, Quaternion, Vector3 } from 'three/webgpu';
import type { SimSnapshot } from '../contracts/sim.ts';

type Navigation = Pick<SimSnapshot, 'quatLocalEnu' | 'velocityLocalEnuMS'>;
const radius = 76;
const degrees = MathUtils.radToDeg;
const radians = MathUtils.degToRad;

/** Body axes are port, dorsal, nose. Heading increases clockwise from north. */
export function projectAttitude(quatLocalEnu: Float64Array) {
  const body = new Quaternion().fromArray(quatLocalEnu).normalize();
  const nose = new Vector3(0, 0, 1).applyQuaternion(body);
  const top = new Vector3(0, 1, 0).applyQuaternion(body);
  const port = new Vector3(1, 0, 0).applyQuaternion(body);
  const horizontal = Math.hypot(nose.x, nose.y);
  // At zenith/nadir heading and roll are degenerate. Use the pad's dorsal azimuth.
  const reference = horizontal < 1e-7 ? top : nose;
  return {
    pitch: degrees(Math.atan2(nose.z, horizontal)),
    roll: horizontal < 1e-7 ? 0 : degrees(Math.atan2(port.z, top.z)),
    heading: MathUtils.euclideanModulo(degrees(Math.atan2(reference.x, reference.y)), 360),
  };
}

/** Orthographic projection. Only the visible hemisphere carries a velocity symbol. */
export function projectVelocity({ quatLocalEnu, velocityLocalEnuMS }: Navigation) {
  const velocity = new Vector3().fromArray(velocityLocalEnuMS);
  if (velocity.lengthSq() < 0.01) return null;
  velocity.normalize().applyQuaternion(new Quaternion().fromArray(quatLocalEnu).normalize().invert());
  const sign = velocity.z >= 0 ? 1 : -1;
  return {
    retrograde: sign < 0,
    x: -velocity.x * sign * radius,
    y: -velocity.y * sign * radius,
  };
}

function compass(): string {
  return Array.from({ length: 72 }, (_, index) => {
    const angle = index * 5;
    const label = ['N', 'E', 'S', 'W'][angle / 90] ?? angle / 10;
    const major = angle % 30 === 0;
    const tick = major ? 7 : angle % 10 === 0 ? 5 : 3;
    return `<g transform="rotate(${angle})">
      <path d="M0 -79v-${tick}" stroke="currentColor" stroke-width="${major ? 2 : 1}"/>
      ${major ? `<text y="-88" fill="${angle === 0 ? '#ffc472' : 'currentColor'}">${label}</text>` : ''}
    </g>`;
  }).join('');
}

const rungs = Array.from({ length: 17 }, (_, index) => (index - 8) * 10).filter(Boolean);
let nextId = 0;

export class Navball {
  readonly element: SVGSVGElement;
  private readonly earth: SVGGElement;
  private readonly horizon: SVGPathElement;
  private readonly compass: SVGGElement;
  private readonly heading: SVGTextElement;
  private readonly ladder: NodeListOf<SVGGElement>;
  private readonly marker: SVGGElement;
  private readonly cross: SVGPathElement;

  constructor() {
    const id = `karman-ball-${nextId++}`;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '-102 -102 204 204');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Attitude, heading and surface velocity');
    svg.setAttribute('text-anchor', 'middle');
    svg.setAttribute('font-size', '11');
    svg.innerHTML = `
      <defs>
        <clipPath id="${id}"><circle r="${radius}"/></clipPath>
        <radialGradient id="${id}-shade" cx="45%" cy="40%" r="62%">
          <stop offset="0" stop-color="#fff1cc" stop-opacity=".1"/>
          <stop offset=".7" stop-color="#111820" stop-opacity=".05"/>
          <stop offset="1" stop-color="#070a0d" stop-opacity=".65"/>
        </radialGradient>
      </defs>
      <circle r="100" fill="#1b2225" stroke="#988e7b" stroke-width="2"/>
      <g data-ring>${compass()}</g>
      <g clip-path="url(#${id})">
        <circle r="${radius}" fill="#296282"/>
        <g data-earth fill="#fff6de">
          <path data-horizon fill="#905334" stroke="#fff2cf" stroke-width="2"/>
          ${rungs.map(angle => `<g data-rung>
            <path d="M-21 0h15M6 0h15" stroke="currentColor" stroke-width="1.5"
              ${angle < 0 ? 'stroke-dasharray="4 2"' : ''}/>
            ${angle % 20 === 0 ? `<text x="31" y="4">${Math.abs(angle)}</text>` : ''}
          </g>`).join('')}
        </g>
        <circle r="${radius}" fill="url(#${id}-shade)"/>
      </g>
      <g data-vector visibility="hidden" fill="none" stroke="#92ffc2" stroke-width="2.6">
        <circle r="7"/><path d="M0 -7v-6M-7 0h-6M7 0h6"/>
        <path data-cross d="M-5 -5L5 5M-5 5L5 -5"/>
      </g>
      <path d="M-48 0h19l5 6h9M48 0H29l-5 6h-9M-4 0h8" stroke="#ffbd52"
        stroke-width="4" fill="none" stroke-linejoin="round"/>
      <path fill="#ffbd52" d="M-5 -101h10L0 -93z"/>
      <rect x="-21" y="61" width="42" height="19" rx="3" fill="#131a1e"/>
      <text data-heading y="75" font-size="15" fill="#ffe1a3"></text>`;
    this.element = svg;
    this.earth = svg.querySelector('[data-earth]')!;
    this.horizon = svg.querySelector('[data-horizon]')!;
    this.compass = svg.querySelector('[data-ring]')!;
    this.heading = svg.querySelector('[data-heading]')!;
    this.ladder = svg.querySelectorAll('[data-rung]');
    this.marker = svg.querySelector('[data-vector]')!;
    this.cross = svg.querySelector('[data-cross]')!;
  }

  update(snapshot: Navigation): void {
    const { pitch, roll, heading } = projectAttitude(snapshot.quatLocalEnu);
    this.earth.setAttribute('transform', `rotate(${-roll})`);
    // The visible limb of a tilted great circle is a half ellipse.
    const height = radius * Math.sin(radians(pitch));
    const arc = `A${radius} ${Math.abs(height)} 0 0 ${height < 0 ? 1 : 0} ${radius} 0`;
    this.horizon.setAttribute('d', `M-${radius} 0${arc}V80H-${radius}Z`);
    this.ladder.forEach((rung, i) => {
      const offset = pitch - rungs[i]!;
      const y = radius * Math.sin(radians(offset));
      rung.setAttribute('visibility', Math.abs(offset) <= 58 ? 'visible' : 'hidden');
      rung.setAttribute('transform', `translate(0 ${y})`);
    });
    this.compass.setAttribute('transform', `rotate(${-heading})`);
    const label = String(Math.round(heading) % 360).padStart(3, '0') + '°';
    if (this.heading.textContent !== label) this.heading.textContent = label;
    const marker = projectVelocity(snapshot);
    this.marker.setAttribute('visibility', marker ? 'visible' : 'hidden');
    if (marker) {
      this.marker.setAttribute('transform', `translate(${marker.x} ${marker.y})`);
      this.marker.setAttribute('stroke', marker.retrograde ? '#ffab90' : '#92ffc2');
      this.cross.setAttribute('display', marker.retrograde ? 'inline' : 'none');
    }
  }
}
