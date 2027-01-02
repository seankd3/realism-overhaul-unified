# Karman

**Build the engine. Build the ship. Build the spaceport. Cross the line.**

**Karman** is a standalone, studio-grade aerospace engineering and space program simulation built from first principles. It unites the tactile snap-together joy and warmth of Kerbal Space Program with real Solar System scale, true N-body orbital mechanics, FAR-grade aerodynamics, procedural engine and spacecraft engineering, a living buildable spaceport, and prove-it-once automated fleet operations.

## Core Pillars

- **The Test Stand:** Procedurally engineer, static-fire, mature, and certify your own rocket, jet, ramjet, and scramjet engine families in a playable concrete flame trench with volumetric plumes and live telemetry.
- **The Component Workbench:** Step inside a Stormworks-inspired micro-engineering lab to design and qualify your own reusable crew capsules, cockpits (including custom IVA panels), probe buses, avionics bays, and landers, while keeping VAB/Hangar building fast and tactile.
- **Living Buildable Spaceports & Off-World Bases:** Grow your coastal launch complex, desert flight-test range, ground propellant tank farms, crawlerways, and DSN arrays over decades, then use the exact same engine to assemble lunar and Martian bases with cranes, winches, umbilical hoses, and ISRU refineries.
- **Two-Axis Progression:** Advance **Engineering & Materials Science** through real hardware testing, X-plane and rocket flights, and failure investigation (unlocking alloys, cycles, manufacturing, and flight software that upgrade *all* hardware across the board). Use **Scientific Discovery** to drive prestige, funding, planetary intel, landing maps, and ISRU.
- **Honest Physics & Huge Worlds Made Fun:** True N-body orbital mechanics (J2 Sun-Synchronous Orbits, L1/L2 Lagrange halos), FAR-grade voxel aerodynamics for X-planes and spaceplanes, sealed 3D commercial customer payloads, and **Prove-It-Once Automated Fleets** so your flight-tested cargo planes, helicopters, tankers, and ferries work across real-scale worlds under their actual engineering limits.

## Tech Stack

- **Language & Shell:** TypeScript (strict) + Vite + HTML/CSS/SVG UI
- **3D Engine & Shaders:** Three.js WebGPU (`WebGPURenderer` + WGSL/TSL shaders with automatic WebGL2 fallback for planetary coastlines, orbital cloud deck, Rayleigh/Mie atmosphere, Mach-diamond exhaust plumes, and reentry bow-shock plasma)
- **Simulation Core:** Deterministic 64-bit `Float64Array` simulation + `@dimforge/rapier3d-compat` (Rust WASM)
- **Verification:** Vitest (55 headless physics & architecture test suites, 515 tests) + Playwright (automated WebGPU visual playtests across all playable scenes)

## Quick Start

```bash
npm install
npm run dev       # Launch Karman locally (opens the 3D Space Center)
npm run check     # TypeScript strict check + full 515-test Vitest suite
npm run build     # Production Vite bundle
```

### Playable Scenes (`?scene=`)

Boot directly into any facility or mission via query parameter, or navigate from the Space Center dock (`BUILD | OPERATIONS | MISSIONS`):

- **Build:** `?scene=spacecenter` (3D Space Center), `?scene=teststand` (3D Engine Test Stand, Injector/Igniter Architecture & Root-Cause Faults), `?scene=vab` (Multi-Stage VAB/Hangar, Wind Tunnel, Full-Burn CoM/CoT Sweeper & Blueprint Sim), `?scene=lab` (Two-Axis Engineering Mastery & Aerospace Factory Tooling), `?scene=workbench` (3D Cutaway Component Workbench & Spacecraft Power/Thermal/ECLSS/LES), `?scene=spaceport` (Freeform Cities-Style Spaceport Builder), `?scene=gallery` (Hardware & Engine Showroom)
- **Operations:** `?scene=flight&craft=xplane-0&site=desert` (Mojave X-Plane Flight), `?scene=flight&craft=sounding-0&site=cape` (Coastal Sounding Launch), `?scene=flight&craft=orbiter-1&site=cape` (2-Stage PVG Orbital Launch & 3D Maneuver Nodes), `?scene=ops` (Seamless 3D Globe, Fog of Exploration, Living Weather, RO Comms & Launch Director Hold-Down), `?scene=contracts` (Sealed 3D Customer Payloads), `?scene=heritage` (Astronaut Corps, Serial-Numbered Fleet Continuity, Launch Pad GSE & Heritage Hall)
- **Missions:** `?scene=frontier` (Frontier Aviation Regional Network & Proving Dispatch), `?scene=docking` (6-DOF Clohessy-Wiltshire Rendezvous & Magnetic Docking), `?scene=reentry` (64-Bit Atmospheric Reentry Plasma, Lifting Corridor & Parachutes), `?scene=recovery` (Multi-Era Booster Recovery & Propulsive Hoverslam), `?scene=lunar` (Twin Moon Cinder TLI & Powered Crater Landing), `?scene=alien&world=veridis` / `?scene=alien&world=kestrel` (Flyable Alien Worlds)

### Flight & Docking Controls

- **Attitude & Throttle:** `W`/`S` Pitch, `A`/`D` Roll, `Q`/`E` Yaw, `Shift`/`Ctrl` Throttle, `Z`/`X` Full/Cut, `Space` Stage, `G` Gear, `R` Reset
- **Views & Flight Ops:** `C` Toggle Playable First-Person Cockpit IVA (era-gated: Steam Dials → DSKY → Glass MFD), `M` Toggle 3D Orbital Map & Maneuver Node Planner, `.` Toggle 8× Frontier Cruise Warp
- **Orbital Docking RCS:** `I`/`K` Up/Down, `J`/`L` Left/Right, `H`/`N` Fore/Aft

## Build With Us (Building in Public)

**Karman** is being built openly from day one, and we warmly welcome collaborators! Whether you are excited by 64-bit N-body astrodynamics, FAR-grade aerodynamics, WebGPU planetary and plume shaders, procedural aerospace craftsmanship, Mission Control UI/UX, sound design, or playtesting, there is a clean, self-contained place to jump in.

- Read [CONTRIBUTING.md](CONTRIBUTING.md) for how our 6-module architecture, Slice workflow, and verification gates work.
- Start with [VISION.md](VISION.md) and [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md) to align on the big picture and quality bar.
- Open an Issue or Discussion if you want to collaborate on a subsystem, propose a design improvement, or test early playable Slices.

## Authoritative Design Canon

Read these documents in order before contributing:

1. [VISION.md](VISION.md) — North Star constitution, the 4 Unifying Engines, scope guardrails, and architectural laws
2. [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md) — The Anti-"Temu KSP" standard for tactile craftsmanship, warmth, audio, lighting, and crew identity
3. [SYSTEMS.md](SYSTEMS.md) — First-principles specification of all 16 aerospace and space-program systems
4. [PARTS_AND_ART.md](PARTS_AND_ART.md) — Cohesive part set, procedural aerospace detail grammar, Component Workbench, and PBR Art Bible
5. [ROADMAP_AND_PIPELINE.md](ROADMAP_AND_PIPELINE.md) — Incremental playable Slices 0-5, frozen module contracts, and the Design-vs-Execution pipeline
6. [AGENTS.md](AGENTS.md) — Binding instructions for all autonomous agents
7. [docs/slices/SLICE-0.md](docs/slices/SLICE-0.md) — Executable specification for Slice 0 (The Clean Spine)
