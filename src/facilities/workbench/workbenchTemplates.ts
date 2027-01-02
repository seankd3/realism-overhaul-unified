import type { WorkbenchDesign, WorkbenchSafetyRule, WorkbenchTemplateId } from '../../contracts/workbench.ts';

export const SAFETY_RULE_PRESETS: readonly WorkbenchSafetyRule[] = [
  { id: 'abort-chamber', category: 'abort', conditionLabel: 'Chamber Pressure < 60%', actionLabel: 'Fire Escape Tower', enabled: true },
  { id: 'reentry-drogue', category: 'reentry', conditionLabel: 'Alt < 6 km & Mach < 0.8', actionLabel: 'Deploy Drogue', enabled: true },
  { id: 'avionics-failover', category: 'avionics', conditionLabel: 'Bus A Fails', actionLabel: 'Failover Backup Computer', enabled: true, requiresBus: 'backupAvionics' },
  { id: 'power-shed', category: 'power', conditionLabel: 'Battery < 15%', actionLabel: 'Shed Non-Essential Loads', enabled: true },
  { id: 'thermal-purge', category: 'thermal', conditionLabel: 'Cabin Temp > 310 K', actionLabel: 'Switch Secondary Coolant Loop', enabled: false, requiresBus: 'coolantLoop' },
  { id: 'reentry-main', category: 'reentry', conditionLabel: 'Alt < 2.2 km & Descent > 12 m/s', actionLabel: 'Deploy Main Chutes', enabled: true },
];

const rulesFor = (ids: readonly string[]): readonly WorkbenchSafetyRule[] =>
  SAFETY_RULE_PRESETS.map(r => ({ ...r, enabled: ids.includes(r.id) }));

export const RAW_WORKBENCH_TEMPLATES: Record<WorkbenchTemplateId, Omit<WorkbenchDesign, 'railBase'>> = {
  'mercury-capsule': {
    id: 'wb-mercury-capsule', name: 'Mercury-Class 1-Seat Capsule', templateId: 'mercury-capsule',
    spec: {
      kind: 'capsule', shape: 'conical', diameterM: 2.0, lengthM: 2.3, alloy: 'stainless', heatshieldMm: 45,
      maxWetMassKg: 2400, seats: 1, eclss: 'expendable', oxygenKg: 12, waterKg: 40, foodKg: 10, liOHKg: 8,
      computers: 2, batteryKg: 95, fuelCellReactantsKg: 0, rcsPropellantKg: 18, radiationShieldKg: 45,
      whippleKg: 8, instrumentKg: 6, panel: 'analog',
    },
    slots: [
      { slotId: 'slot-seat-1', rail: 'center', kind: 'crew-seat', label: 'Pilot Couch', offsetM: [0, 0.04, 0.96] },
      { slotId: 'slot-batt-1', rail: 'ventral', kind: 'battery', label: 'Primary Silver-Zinc Batt', offsetM: [0, -0.62, 0.56] },
      { slotId: 'slot-o2-1', rail: 'port', kind: 'o2-tank', label: 'O2 Pressure Sphere', offsetM: [-0.56, -0.08, 0.78] },
      { slotId: 'slot-h2o-1', rail: 'ventral', kind: 'water-wall', label: 'Potable Water Tank', offsetM: [0.04, -0.58, 0.98] },
      { slotId: 'slot-av-1', rail: 'starboard', kind: 'avionics', label: 'Guidance Stack A/B', offsetM: [0.52, -0.14, 1.05] },
      { slotId: 'slot-rcs-1', rail: 'aft', kind: 'rcs-pod', label: 'H2O2 Attitude Thrusters', offsetM: [0, 0, 1.85] },
    ],
    buses: { powerRedundant: true, coolantLoop: true, backupAvionics: true },
    rules: rulesFor(['abort-chamber', 'reentry-drogue', 'avionics-failover', 'power-shed', 'reentry-main']),
  },
  'xplane-cockpit': {
    id: 'wb-xplane-cockpit', name: 'X-Plane Pressurized Cockpit', templateId: 'xplane-cockpit',
    spec: {
      kind: 'cockpit', shape: 'lifting-body', diameterM: 1.9, lengthM: 3.1, alloy: 'stainless', heatshieldMm: 22,
      maxWetMassKg: 2200, seats: 1, eclss: 'expendable', oxygenKg: 8, waterKg: 14, foodKg: 4, liOHKg: 4,
      computers: 2, batteryKg: 70, fuelCellReactantsKg: 0, rcsPropellantKg: 14, radiationShieldKg: 6,
      whippleKg: 6, instrumentKg: 16, panel: 'analog',
    },
    slots: [
      { slotId: 'slot-seat-1', rail: 'center', kind: 'crew-seat', label: 'Ejection Seat', offsetM: [0, 0.06, 1.55] },
      { slotId: 'slot-batt-1', rail: 'ventral', kind: 'battery', label: 'Belly Battery Pack', offsetM: [0, -0.55, 0.95] },
      { slotId: 'slot-o2-1', rail: 'port', kind: 'o2-tank', label: 'LOX Breathing Bottle', offsetM: [-0.52, -0.05, 1.1] },
      { slotId: 'slot-av-1', rail: 'starboard', kind: 'avionics', label: 'SAS Stability Computer', offsetM: [0.52, -0.08, 1.8] },
      { slotId: 'slot-sci-1', rail: 'dorsal', kind: 'science', label: 'Flight Test Telemetry', offsetM: [0, 0.48, 2.25] },
      { slotId: 'slot-rcs-1', rail: 'aft', kind: 'rcs-pod', label: 'Ballistic Nose RCS', offsetM: [0, 0, 2.68] },
    ],
    buses: { powerRedundant: true, coolantLoop: false, backupAvionics: true },
    rules: rulesFor(['abort-chamber', 'avionics-failover', 'power-shed']),
  },
  'probe-bus': {
    id: 'wb-probe-bus', name: 'Deep-Space Survey Probe Bus', templateId: 'probe-bus',
    spec: {
      kind: 'probe-bus', shape: 'cylindrical', diameterM: 1.8, lengthM: 2.0, alloy: 'stainless', heatshieldMm: 0,
      maxWetMassKg: 1600, seats: 0, eclss: 'expendable', oxygenKg: 0, waterKg: 0, foodKg: 0, liOHKg: 0,
      computers: 2, batteryKg: 115, fuelCellReactantsKg: 18, rcsPropellantKg: 32, radiationShieldKg: 24,
      whippleKg: 18, instrumentKg: 42, panel: 'none',
    },
    slots: [
      { slotId: 'slot-av-1', rail: 'port', kind: 'avionics', label: 'Rad-Hard Flight Computer', offsetM: [-0.5, 0, 1.0] },
      { slotId: 'slot-batt-1', rail: 'starboard', kind: 'battery', label: 'Primary Bus Battery', offsetM: [0.5, 0, 0.9] },
      { slotId: 'slot-fc-1', rail: 'ventral', kind: 'fuel-cell', label: 'Fuel Cell Power Unit', offsetM: [0, -0.5, 0.72] },
      { slotId: 'slot-sci-1', rail: 'dorsal', kind: 'science', label: 'Spectrometer & Imager', offsetM: [0, 0.52, 1.35] },
      { slotId: 'slot-rcs-1', rail: 'aft', kind: 'rcs-pod', label: 'Cold-Gas Attitude Quads', offsetM: [0, 0, 0.35] },
    ],
    buses: { powerRedundant: true, coolantLoop: true, backupAvionics: true },
    rules: rulesFor(['avionics-failover', 'power-shed', 'thermal-purge']),
  },
  'lunar-lander': {
    id: 'wb-lunar-lander', name: '2-Seat Lunar Lander Core', templateId: 'lunar-lander',
    spec: {
      kind: 'lander-core', shape: 'spherical', diameterM: 2.8, lengthM: 2.8, alloy: 'stainless', heatshieldMm: 0,
      maxWetMassKg: 4600, seats: 2, eclss: 'expendable', oxygenKg: 26, waterKg: 90, foodKg: 20, liOHKg: 18,
      computers: 3, batteryKg: 145, fuelCellReactantsKg: 28, rcsPropellantKg: 48, radiationShieldKg: 140,
      whippleKg: 22, instrumentKg: 18, panel: 'analog',
    },
    slots: [
      { slotId: 'slot-seat-1', rail: 'port', kind: 'crew-seat', label: 'Commander Station', offsetM: [-0.42, 0.05, 1.42] },
      { slotId: 'slot-seat-2', rail: 'starboard', kind: 'crew-seat', label: 'Lander Pilot Station', offsetM: [0.42, 0.05, 1.42] },
      { slotId: 'slot-h2o-1', rail: 'dorsal', kind: 'water-wall', label: 'Dorsal Storm-Shelter Wall', offsetM: [0, 0.82, 1.42] },
      { slotId: 'slot-h2o-2', rail: 'ventral', kind: 'water-wall', label: 'Ventral Water-Wall Shield', offsetM: [0, -0.82, 1.38] },
      { slotId: 'slot-o2-1', rail: 'port', kind: 'o2-tank', label: 'High-Pressure O2 Bank', offsetM: [-0.78, -0.22, 0.92] },
      { slotId: 'slot-batt-1', rail: 'starboard', kind: 'battery', label: 'Ascent Battery Bank', offsetM: [0.78, -0.22, 0.92] },
      { slotId: 'slot-fc-1', rail: 'aft', kind: 'fuel-cell', label: 'Reactant Fuel Cell', offsetM: [0, -0.35, 0.56] },
      { slotId: 'slot-av-1', rail: 'center', kind: 'avionics', label: 'Triple-TMR Guidance Bay', offsetM: [0, 0.45, 2.02] },
      { slotId: 'slot-rcs-1', rail: 'aft', kind: 'rcs-pod', label: '4x4 RCS Thruster Clusters', offsetM: [0, 0, 2.38] },
    ],
    buses: { powerRedundant: true, coolantLoop: true, backupAvionics: true },
    rules: rulesFor(['abort-chamber', 'avionics-failover', 'power-shed', 'thermal-purge']),
  },
};
