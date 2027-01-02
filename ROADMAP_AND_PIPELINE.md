# Karman: Incremental Playable Roadmap & Development Pipeline

> **Status: Binding Execution Roadmap & Pipeline Specification.**
> Companion to [VISION.md](VISION.md), [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md), [SYSTEMS.md](SYSTEMS.md), and [PARTS_AND_ART.md](PARTS_AND_ART.md). Defines how **Karman** is built in standalone playable slices and how the **Design Thread** and **Execution Thread** work together deterministically with maximum token efficiency.

---

## 1. Two-Thread Operating Model: Design vs. Execution

### Thread A: Chief Architect & Design Studio (Design Thread)
- Owns the authoritative Design Canon (`VISION.md`, `SOUL_AND_CRAFT.md`, `SYSTEMS.md`, `PARTS_AND_ART.md`, `ROADMAP_AND_PIPELINE.md`, `AGENTS.md`).
- Authors each executable **Slice Specification** (`docs/slices/SLICE-N.md`) before execution starts, locking down exact interfaces, `?scene=` test URLs, gameplay loops, and binary exit gates.
- Resolves product/design tradeoffs escalated from Execution and evaluates completed slices against `SOUL_AND_CRAFT.md`.

### Thread B: Deterministic Execution Engine (Execution Thread)
- Works strictly one Slice at a time against the active `docs/slices/SLICE-N.md`.
- Never improvises product direction, never breaks module boundaries, and never micro-polishes past the Slice's exit checks.
- Runs five deterministic stages per Slice:
  1. **Contract Freeze:** Commit/update frozen TypeScript interfaces in `src/contracts/` for the active slice.
  2. **Parallel Module Swarm:** Fan out independent module worktrees (`World`, `Hardware`, `SimCore`, `Facilities`, `Program`, `Experience`) with strict file ownership and `<400`-line file discipline.
  3. **Fast Headless CI (`npm run check`):** Strict `tsc --noEmit` + Vitest deterministic physics, N-body, FAR aero, propulsion, boiloff, reliability, and progression suites running in seconds on CPU.
  4. **Independent First-Principles Code Review:** Fresh read-only reviewer audits every PR against `VISION.md`, `SOUL_AND_CRAFT.md`, and `AGENTS.md` (rejecting bloat, band-aids, cross-module leaks, and plastic visuals).
  5. **Automated WebGPU Playwright Gate (`npm run playtest`):** Boots directly into each Slice's `?scene=` URLs on real GPU/WebGPU, verifies zero console/page errors, checks frame-time budgets, runs scripted behavioral playtests, and captures sunlit + twilight visual proof.
- **Model Tiering for Token Efficiency:** Reserve frontier reasoning models for architecture, hard physics (`SimCore`), WebGPU WGSL shaders (`World`), and independent review; use fast, inexpensive models inside tight contracts for declarative data tables, UI styling, and straightforward unit tests.
- **Escalation Rule:** If Execution hits an unspecified product tradeoff, it pauses only that decision and surfaces a concise recommendation + tradeoff to Sean / the Design Thread.

---

## 2. Clean Repository Architecture

```text
karman/
  README.md                     # Public overview & collaboration guide
  CONTRIBUTING.md               # Contributor workflow & craft bar
  VISION.md                     # Binding North Star
  SOUL_AND_CRAFT.md             # Anti-"Temu KSP" creative charter
  SYSTEMS.md                    # All 16 systems from first principles
  PARTS_AND_ART.md              # Part set, Component Workbench & PBR Art Bible
  ROADMAP_AND_PIPELINE.md       # Slices 0-5 & Execution Pipeline
  AGENTS.md                     # Binding rules for all autonomous agents
  docs/slices/                  # Executable per-slice contracts (SLICE-0.md .. SLICE-5.md)
  src/
    contracts/                  # Frozen cross-module TS interfaces & typed-array schemas (zero deps)
    data/                       # Strongly typed declarative tables (materials, propellants, tech, worlds, payloads)
    sim/                        # SimCore (headless Worker, Float64Array N-body, FAR voxel aero, Rapier3D WASM)
    program/                    # Program (headless Two-Axis tree, Programs, Ground Fuel, Fleets, Reusability)
    world/                      # World (WebGPU streamed planets, WGSL atmosphere/clouds/plumes, Spaceports/Bases)
    hardware/                   # Hardware (PBR shaders, procedural airframes/engines, Workbench, kits, payloads)
    facilities/                 # Facilities (Test Stand, Workbench, VAB/Hangar, Site Builder workspaces)
    experience/                 # Experience (UI design system, Flight HUD, Mission Planner, Telemetry, Web Audio)
    app/                        # Thin bootstrap, `?scene=` router, desktop bridge (Tauri/Electron)
  tests/
    unit/                       # Fast Vitest headless physics & logic suites
    playtest/                   # Playwright WebGPU visual & behavioral gates
```

### Core Cross-Module Contracts (`src/contracts/`)
- `world.ts` (`IWorldQuery`): Deterministic terrain height, biome/regolith properties, atmospheric density/temperature/composition, gravity/ephemerides, solar/eclipse occlusion, and ground-station line-of-sight.
- `hardware.ts` (`MaterialDef`, `EngineSpec`, `ComponentBlueprint`, `VesselBlueprint`): Declarative material library, procedural engine specs, Workbench pod/bus blueprints, and vehicle assembly graphs.
- `sim.ts` (`SimCommand`, `SimSnapshot`, `IAeroSolver`, `IOrbitalPropagator`): Typed-array snapshots streamed from the `SimCore` Worker to the renderer/UI, plus deterministic FAR voxel aero and 64-bit N-body propagation interfaces.
- `program.ts` (`IProgramState`, `TechDiscipline`, `CertifiedRoute`, `SiteLayout`, `CustomerPayload`): Two-Axis progression, certified engines/pods/routes, ground propellant inventories, facility layouts, and commercial contracts.
- `scenes.ts` (`SceneRoute`): Strongly typed `?scene=` jump targets shared by the app router and Playwright test harness.

---

## 3. Incremental Playable Roadmap (Player-Experience Order, Slices 0 through 5)

**Player-Order Delivery Law:** Build strictly in the order a new player experiences the game from Minute 1. Never spend tokens writing invisible late-game backend systems ahead of what the player can click, see, and play. Every slice ships a **complete, standalone playable loop** with zero throwaway prototypes:

### Slice 0: The Clean Spine (Foundation & Playable Flight Sandbox)
- **Standalone Fun Loop:** Boot directly into a sunlit coastal Cape pad or desert dry-lakebed runway on a real-scale curved WebGPU Earth; fly a sleek procedural test jet through real FAR aerodynamics or fire a test rocket upward toward the Karman line with real N-body physics and crisp telemetry.
- **Core Systems Proved:** Full TS + Vite + Three.js WebGPU + Rapier3D WASM + Worker `SimCore` scaffold; `?scene=` router; streamed Earth LOD + Rayleigh/Mie atmosphere + ocean + volumetric plume shader v1; unified PBR material shader v1 with real aerospace seams/welds; 64-bit N-body propagator spine; FAR voxel aero spine; Vitest + Playwright GPU CI green.
- **Full Executable Spec:** [docs/slices/SLICE-0.md](docs/slices/SLICE-0.md).

### Slice 1: Wings, Mach & The Test Stand (The Aviation & Engine Lab)
- **Standalone Fun Loop:** Engineer and static-fire your own jet and early rocket engines in a playable concrete Test Stand; snap together supersonic X-planes and sounding rockets in the Hangar/VAB with the Visual Wind Tunnel; break Mach 1-3 and 100 km; investigate failures; watch cross-cutting Metallurgy/Propulsion/Aero breakthroughs visibly upgrade your entire catalog.
- **Deliverables:** Playable **Test Stand** (vertical booster stand + jet cell, water deluge steam, volumetric plumes, live telemetry) + **Procedural 3D PBR Engine Generator** (turbojet, afterburner, Alcohol/LOX, Kerolox, composite solids); tactile **VAB/Hangar** with snap-nodes, symmetry, gizmos & **Visual Wind Tunnel**; **Cohesive Part Set v1**; physical failure modes & Anomaly Reports; **Two-Axis Progression v1**; cycle-accurate Web Audio engine & supersonic soundscape.
- **Live Playwright Gate:** `?scene=teststand` static-fire + telemetry pass -> `?scene=vab` snap-build + Wind Tunnel check -> `?scene=flight` supersonic X-plane past Mach 1.5 and sounding rocket past 100 km -> hardware-earned Metallurgy unlock visibly reduces tank dry mass and raises chamber-pressure ceiling.

### Slice 2: Dawn of Orbit, Spaceport Builder & Customer Payloads
- **Standalone Fun Loop:** Build out your living Spaceport (ground propellant tank farms, fuel purchasing/storage, assembly bays, crawlerways, remote DSN dishes, 2nd Earth launch site); prove a cargo plane in flight tests and automate global logistics; build multi-stage rockets and air-launch carriers; launch your own probes AND **sealed 3D commercial Customer Payloads** into real J2 Sun-Synchronous and GTO orbits.
- **Deliverables:** **VAB Preflight Engineer** (ullage, ignitions, avionics tonnage, 1-click tank/pressurant matching, boiloff horizon, fairing clearance, reentry TPS predictor); **Component Workbench v1** (custom probe buses & avionics bays); **Sealed 3D Customer Payloads** + rideshare adapters; stage-wide PBR livery & decals; **Native Flight Computer (Tiers 1-3 + closed-loop PVG)**; automated pad hold-down & scrubs; **Spaceport Builder v1** + ground fuel economics; **Automated Fleet Logistics v1** (flight-tested cargo planes & helicopters); Strategic Multi-Year Programs & diameter/engine standardization learning curves.
- **Live Playwright Gate:** Expand Spaceport with LOX/RP-1 tank farm & orbital pad -> certify a cargo plane route -> load a sealed 3D SSO customer satellite -> fix a Preflight Engineer warning -> fly automated hold-down + PVG ascent to a real J2 Sun-Synchronous Orbit and verify orbital precession.

### Slice 3: Humans in Space, Custom Pods, Stations & Robotics
- **Standalone Fun Loop:** Engineer and qualify your own crew capsules and spaceplanes in the **Component Workbench** (complete with custom playable IVA!); fly expressive astronauts with life support, radiation shielding, and automated Launch Escape aborts; assemble modular **Space Stations** in orbit using **Canadarm robotics**; automate recurring crew/cargo resupply and orbital propellant tankers.
- **Deliverables:** **Component Workbench v2** (custom crew pods/cockpits, internal subsystem packing, custom IVA panels, drop/abort/reentry qualification); expressive astronaut crews, biographies, portraits & mission patches; **Space Station Modular Kit** & **Canadarm Orbital Robotics**; **Vacuum Test Cell** (Hydrolox, expander & staged combustion); Unified Crew Endurance Bar, Van Allen radiation & solar storms; **Flight Computer Tier 4** (precision N-body maneuvers, auto-rendezvous/docking, atmospheric fly-by-wire for runway-landing spaceplanes); **Automated Fleet Logistics v2** (proven orbital shuttles & tankers); optional Space Race Rivals.
- **Live Playwright Gate:** Engineer a 3-seat capsule in Workbench -> pass abort & reentry qualification -> assemble a 3-module station with Canadarm robotics -> dock a resupply craft and safely reenter crew.

### Slice 4: The Moon, N-Body Halos & Surface Bases
- **Standalone Fun Loop:** Navigate true Earth-Moon N-body Lagrange halos (L1/L2 Gateway) and ballistic transfers; map lunar polar ice from orbit; land wheeled cranes, rovers, winches, and umbilical hoses on a razor-sharp WebGPU Moon; construct a powered **Lunar Base & Polar LOX ISRU Launchpad**; automate Lunar LOX ferries to Gateway.
- **Deliverables:** Streamed high-res Moon in WebGPU (crater-scale LOD, regolith exhaust plumes, earthshine/eclipses); **N-Body Rotating-Frame Mission Planner**; 11.1 km/s lunar-return TPS; **Surface Robotics, Winches, Cranes & Flexible Umbilical Hoses**; sintered landing pads; unified **Off-World Base Builder**; Polar LOX/LH2 ISRU; **Automated Fleet Logistics v3** (Lunar LOX shuttles).
- **Live Playwright Gate:** Map lunar polar ice from orbit -> fly true N-body lunar transfer -> land hab, power tower, crane rover & ISRU unit -> position modules, plug umbilical power/cryo hoses into a lander, refuel with lunar LOX, and survive an 11.1 km/s Earth reentry.

### Slice 5: Reusability, Mars & Interplanetary Frontier
- **Standalone Fun Loop:** Master multi-bubble booster & ship reusability with autonomous pad/droneship landings and refurbishment turnarounds; conquer Mars, Venus, Titan, and outer worlds using signal-delay Flight Computer uploads; fly **Mars & Titan planetary rotorcraft/aircraft**; build Martian Sabatier Methalox ISRU launch complexes and automated interplanetary fleets.
- **Deliverables:** Multi-bubble autonomous booster/ship pad & offshore drone-ship landings; refurbishment turnaround economics; full-flow methalox, stainless/ceramic reusable TPS, nuclear thermal & electric propulsion; streamed Mars/Venus/Titan/Outer Worlds in WebGPU; **Flight Computer Tier 5** (supersonic retropropulsion, pinpoint landing, autonomous EDL, **Signal-Delay Command Uploads**); planetary rotorcraft/gliders; Martian Sabatier ISRU; deep-space DSN & optical relays; **Automated Interplanetary Fleets**; Tauri/Electron native desktop release polish.
- **Live Playwright Gate:** Launch a heavy methalox reusable rocket -> autonomously land and refurbish booster on offshore drone ship while upper stage reaches orbit -> deploy Mars orbiter, rotorcraft & Sabatier ISRU base under real light-speed delay -> manufacture Martian methalox and return crew to Earth.
