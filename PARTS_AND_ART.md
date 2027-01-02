# Kármán: Part Set, Component Workbench & WebGPU PBR Art Bible

> **Status: Binding Hardware & Visual Standard.**
> Companion to [VISION.md](VISION.md), [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md), and [SYSTEMS.md](SYSTEMS.md). Governs `Hardware` and `World` asset cohesion so that **Kármán** looks tactile, studio-crafted, and breathtaking under WebGPU lighting while staying unmistakably joyful to build in.

---

## 1. Visual Standard: Tactile Aerospace Craftsmanship

Every mesh in Kármán—whether procedurally generated or sculpted—obeys one single WebGPU PBR Art Bible:
- **Zero blank plastic cylinders.** Procedural tanks, fuselages, fairings, interstages, and wings dynamically generate real surface architecture: circumferential weld rings, bolted adapter flanges, longitudinal stiffening stringers, external cryo raceways, access panels with fasteners, and tile seams scaled in physical meters (never UV-stretched).
- **Dynamic wear & environment response:** Frost and drifting cryo vapor on LOX/LH2 tanks at the pad; heat-tint rainbows on stainless steel; dark charred phenolic ablators after reentry; realistic exhaust soot around engine skirts across reuse flights.
- **Consistent human scale cues:** standardized bolts, handrails, hatches, window bezels, and ground walkways keep scale immediately legible from a 1 m probe to a 10 m heavy-lift booster.

---

## 2. Unified WebGPU PBR Material Library

All materials are defined declaratively in `src/hardware/materials/` and compiled to shared WGSL/TSL PBR shaders:

| Material Class | Visual Character | Gameplay / Tech Coupling |
|---|---|---|
| **Painted Aerospace White / Tracking Black** | Matte/semi-gloss thermal paint with panel seams, crisp stencils, and subtle soot weathering | Standard finish; supports aligned stage-wide livery and roll patterns |
| **Bare Aerospace Aluminum & Al-Li** | Brushed/milled metallic sheen with circumferential weld seams and subtle panel tonal shifts | Unlocked via Metallurgy; saves paint mass on performance stages |
| **Cryogenic SOFI Foam (Orange/Tan)** | Textured spray-on foam with rib bands and pad frost accumulation | Cuts LOX/LH2 boiloff; visibly frosts and vents during countdown |
| **Stainless Steel (300-Series / High-Temp)** | Reflective rolled metal rings, weld lines, and reentry heat-tint discoloration | High temperature margin and durable reusable airframes |
| **Carbon-Fiber Composite** | Fine matte weave with stiffening ribs | Ultra-low dry mass airframes, fairings, and aircraft structures |
| **Gold & Silver MLI Foil** | Crinkled multi-layer thermal blankets | Deep-space boiloff and thermal protection |
| **Thermal Protection (Ablative & Ceramic Tiles)** | Matte phenolic resin (chars dark post-reentry) and hexagonal/rectangular black-and-white ceramic tiles | Visually reflects thermal wear and refurbishment state |
| **Engine Nozzle & Turbine Alloys** | Dark ablative carbon, milled copper regen channels, silver-grey Inconel, glowing radiative niobium/C-C | Driven directly by Test Stand cooling and metallurgy selection |
| **Glazing, Solar & Radiators** | Protected optical glass windows, deep-blue/gold multi-junction solar cells, white/glowing thermal radiators | Automatically masked and protected during stage-wide painting |

### Stage-Wide Livery & Aligned Surface Detail
- Applying a paint scheme, tracking stripes, agency emblem, or mission patch can target one part or an **entire stage/airframe** with live preview and single-action undo.
- Stripes and markings align seamlessly across tanks, adapters, interstages, and fairings while automatically protecting windows, engine bells, TPS tiles, and solar arrays.

---

## 3. Two-Zoom Hardware Model (Macro Building + Micro Engineering)

### Macro Level (VAB & Hangar): Fast, Tactile Snap-Together Building
Eight clean functional categories (zero duplicate clones):
1. **Command & Pods** (Workbench-engineered capsules, cockpits, probe buses + curated Reference Blueprints)
2. **Propulsion** (Test-Stand-certified rocket, jet, turbofan, ramjet, scramjet, and electric engine families + RCS/ullage thrusters)
3. **Tanks & Airframes** (Parametric fuel tanks, aircraft fuselages, noses, adapters, interstages, decouplers, fairings, structural trusses)
4. **Aerodynamics & Thermal** (Parametric wings, fins, control surfaces, intakes, airbrakes, grid fins, heatshields, TPS panels)
5. **Power, Comms & Thermal Control** (Solar wings, batteries, fuel cells, RTGs, reactors, radiators, antennas/dishes, radiation & Whipple shields)
6. **Payload, Science & Cargo** (Instruments, sample-return canisters, cargo bays, payload adapters, **Sealed 3D Customer Payloads**)
7. **Docking, Stations & Recovery** (Docking/berthing collars, station modules, airlocks, parachutes, airbags, landing gear/legs)
8. **Robotics, Winches & Base Kits** (Hinges, rotors, pistons, Canadarm grapple arms, winches, umbilical hoses, crane booms, rover wheels, surface anchors, ISRU/habitat kits)

### Micro Level (Test Stand & Component Workbench): Engineer Reusable Parts
- **Test Stand (Engines):** Procedural mechanical geometry builder generating injector domes, combustion chambers, turbopump volutes, preburners, gas-generator ducts, feed pipes, gimbal actuators, regen bands, nozzle bells, cluster frames, and jet/turbofan/ramjet nacelles—paired with WGSL volumetric plumes.
- **Component Workbench (Pods, Capsules, Cockpits, Probe Buses, Landers):**
  - Sculpt outer hull shape, alloy, heatshield thickness, windows/hatches, docking collar, and chute/abort packs.
  - Pack internal equipment bays (life support, redundant computers, batteries/fuel cells, RCS, radiation/Whipple shielding, instruments, cargo) where real volume and mass govern the envelope.
  - Lay out playable **Cockpit / IVA instrument panels** (mid-century analog dials -> digital readouts -> modern glass MFDs).
  - Qualify through real tests and save to your catalog as a crisp snap-on part with its own manufacturing line.

---

## 4. Curated Modular Kits

1. **Crewed Capsule & Cockpit Base Shells:** 1-seat compact pod, 2-seat tandem/side-by-side pod, 3-seat conical deep-space capsule, 4-7 seat commercial reusable capsule, supersonic X-plane cockpit, heavy air-launch carrier flight deck, winged spaceplane nose, and 2-seat pressurized lunar/Mars lander cabin.
2. **Space Station Modular Kit:** Standardized docking/berthing rings, 4-port and 6-port nodes, lab/hab cylinders, cupola observation domes, EVA airlocks, expandable inflatable habs, structural trusses, folding radiator wings, CMG gyro pods, and orbital cryo depot manifolds.
3. **Robotics, Winches & Surface Construction Kit:** Powered hinges, rotors, telescoping pistons, multi-jointed Canadarm grapple arm, heavy cable winches, **flexible power & cryo umbilical hoses with snap-plugs**, wheeled crane booms, self-leveling hydraulic legs, ground anchors, sintered pad pavers, and deployable nuclear/solar/ISRU units.
4. **Sealed 3D Customer Payloads:** Spin-stabilized early comsats, folding-wing GEO telecom birds, optical/radar Sun-Synchronous imagers, MEO navigation satellites, L2 space telescopes, and multi-sat rideshare dispensers.
5. **Spaceport & Base Infrastructure Kit (`World`):** VABs, Horizontal Hangars, Factories, Cleanrooms, Launch Pads (small -> heavy -> super-heavy with auto-fitting hold-down clamps, umbilicals & flame trenches), Runways, Test Stands, Ground Propellant Tank Farms (cryo spheres, vertical fuel cylinders, N2/He pressure banks), Liquefaction Plants, Crawlerways/Transporters, DSN Arrays, and Offshore Drone Ships.

---

## 5. Procedural-First Asset Pipeline (Built for Agent Velocity)

1. **Deterministic Parametric Geometry Kernels:** All scalable hardware (tanks, fuselages, fairings, wings, engines, pads, ground fuel spheres) is generated cleanly in TypeScript geometry kernels under `src/hardware/geometry/` with exact matching Rapier3D colliders, attach nodes, and physically scaled PBR detail.
2. **Visual Verification Gate:** Every geometry generator and material class has a dedicated Playwright inspection route (e.g., `?scene=gallery&part=...`) verified under both sunlit and twilight/dark lighting so no placeholder boxes or broken shading ever ship.
