# Karman: Authoritative Vision & Architecture

> **Status: Binding North Star.**
> **Karman** is a standalone aerospace engineering and space-program game built from first principles. This constitution works alongside four binding companions:
> - [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md) (our creative standard for warmth, tactile craftsmanship, audio, lighting, and crew identity)
> - [SYSTEMS.md](SYSTEMS.md) (first-principles specification of all 16 aerospace and space-program systems)
> - [PARTS_AND_ART.md](PARTS_AND_ART.md) (the cohesive part set, Component Workbench, procedural detail grammar, and PBR Art Bible)
> - [ROADMAP_AND_PIPELINE.md](ROADMAP_AND_PIPELINE.md) (incremental playable Slices 0-5, frozen contracts, and the Design-vs-Execution development pipeline)
>
> Every agent and contributor working in `seankd3/karman` must build strictly to this canon. (The legacy KSP mod prototype is archived under git tags `archive/legacy-ksp-wrapper-0.3` and `archive/legacy-ksp-tank-editor` and is not part of this codebase.)

---

## 1. The Core Thesis

Kerbal Space Program proved that letting players touch real orbital mechanics and spacecraft engineering creates lifelong wonder. Realism Overhaul (RO) and RP-1 proved how unforgettable that becomes at real Solar System scale, while games like Stormworks proved the joy of engineering your own reusable subsystems.

Yet KSP 1 is permanently trapped by its 2011 single-threaded physics engine, 2.5 km physics bubble, and 75-mod glue stack, while clones like SimpleRockets / Juno feel like sterile plastic sliders ("Temu KSP") with none of the soul.

**Karman is the clean-slate successor:** a standalone, deeply loved aerospace engineering and space-program game built on modern WebGPU and 64-bit simulation. It combines KSP's warm, tactile snap-together magic with real Solar System physics, procedural engine and pod engineering, living buildable spaceports, and automated fleet logistics.

### Scope Focus Guardrail (What Karman IS and IS NOT)
- **Karman IS:** The ultimate **Aerospace Engineering & Space Program** game: aircraft, supersonic X-planes, air-launch carriers, rockets, custom engines and capsules, space stations, living Earth Spaceports, and off-world Moon/Mars bases.
- **Karman is NOT:** A survival/hunger/crafting game, a general sea-rescue/trucking simulator, or a tedious voxel-block-by-block VAB builder. Every ground, sea, or air vehicle (cargo planes, helicopters, launch crawlers, cranes, planetary rovers, drone ships) exists strictly to serve your aerospace program, and micro-engineering lives cleanly inside the optional **Test Stand** and **Component Workbench**.

---

## 2. Four Unifying Engines (How This Scope Stays Clean and Buildable)

Instead of 30 disconnected subsystems, Karman collapses its entire ambition into **four clean, load-bearing engines**:

1. **One Authoritative 64-Bit Physics & Vessel Spine (`SimCore`)**
   - Rockets, X-planes, air-launch carriers, spaceplanes, space stations, planetary rotorcraft, rovers, cranes, and test articles all run on **one unified vessel graph** in native 64-bit `Float64Array` coordinates (zero floating-origin Kraken!).
   - **True N-Body Orbital Mechanics** (Earth J2 oblateness, Sun-Synchronous Orbits, L1/L2 Lagrange halos, low-energy transfers, orbital decay) and **FAR-Grade Voxel Aerodynamics** (transonic wave drag, area ruling, supersonic/hypersonic flight, Max-Q loads, lifting reentry) are core pillars from Slice 0.
   - Supports **multi-bubble simultaneous simulation** (so a first-stage booster can autonomously land on a drone ship while your upper stage burns to orbit) and drives propulsion, boiloff, ullage, ignitions, thermal/reentry, power, comms/signal delay, life support, radiation, robotics, reliability, and the tech-earned **Native Flight Computer**.

2. **One Parametric Foundry & Qualification Pipeline (`Hardware` + `Facilities`)**
   - Everything you engineer shares **one Parametric Component + Internal Packing + Qualification + Production Catalog pipeline**:
     - **The Test Stand:** Procedurally engineer, static-fire, mature, and certify your own **Rocket, Jet, Ramjet, and Scramjet Engine Families**.
     - **The Component Workbench:** Step into a micro-engineering lab to design and qualify your own reusable **Capsules, Crew Pods, Cockpits (with custom IVA panels), Probe Buses, Avionics Bays, and Lander Cores**.
     - **Parametric Airframes:** Tanks, fuselages, fairings, interstages, wings, and heatshields generate rich, tactile aerospace geometry (stringers, weld rings, raceways, bolted flanges, rivets, TPS tiles) using one WebGPU PBR material standard.
   - Curated **Reference Blueprints** are always ready for fast builds; deep micro-engineering is always one click away.

3. **One Unified Spaceport, Base & Automated Fleet Engine (`World` + `Program`)**
   - **Buildable Earth Spaceports and Off-World Moon/Mars Bases run on the exact same city-builder site and resource-network engine.**
   - Grow your coastal launch complex, desert flight-test range, hangars, VABs, factories, Test Stands, **Ground Propellant Tank Farms** (purchasing, storing, liquefying, and piping real fuels), crawlerways, blast-safety setbacks, DSN tracking arrays, and offshore drone ships. Then use the exact same system off-world for lunar and Martian bases, sintered landing pads, and ISRU refineries.
   - **Prove It Once, Automate Your Fleet:** Engineer a cargo plane, heavy helicopter, reusable orbital shuttle, propellant tanker, or lunar LOX ferry; put *your* design through a real Flight Test & Route Qualification program; once proven, hire pilots / assign automated ops to fly it across huge 1:1 worlds strictly constrained by its real payload, range, speed, tank-farm fuel burn, runway/pad class, and wear.

4. **One Two-Axis Progression Engine (`Program`)**
   - **Axis A: Engineering Mastery & Cross-Cutting Materials Science (6 Disciplines).** Driven by Test Stand runs, X-plane/rocket flight telemetry, failure anomaly investigations, and hardware-accelerated lab R&D. Every unlock improves real physical parameters across *all* applicable hardware (tanks, engines, wings, heatshields, avionics, production cost).
   - **Axis B: Scientific Discovery & Exploration.** Driven by automated experiments, orbital mapping, and physical sample returns. Drives prestige, program budgets, Program authorization, shrinking real planetary uncertainty (fog of discovery), high-res landing zones, and ISRU resource discovery.

---

## 3. Locked Tech Stack & Agent-Velocity Architecture

Karman is engineered explicitly for **both high runtime performance (60-120 FPS) and maximum AI-agent build velocity and token efficiency**:

| Layer | Locked Choice | Why |
|---|---|---|
| **Language & Build** | TypeScript (strict) + Vite | Sub-second rebuilds, zero binary editor/GUID files, highest LLM accuracy and token efficiency |
| **3D Renderer & Shaders** | Three.js WebGPU (`WebGPURenderer` + WGSL/TSL compute shaders) | Native Vulkan/D3D12/Metal-class GPU performance; real compute shaders for streamed planetary terrain LOD, Rayleigh/Mie atmospheres, volumetric clouds, oceans, and Mach-diamond exhaust plumes |
| **UI Layer** | HTML / CSS / SVG (thin reactive UI) over the WebGPU viewport | Builds crisp aerospace telemetry, VAB inspectors, Workbench layouts, Tech Trees, and N-Body planners 10x faster and cleaner than native engine UI toolkits |
| **Physics & SimCore** | Deterministic `Float64Array` Web Worker simulation + `@dimforge/rapier3d` (Rust WASM); targeted Rust-WASM drop-ins only where profiled | Native `f64` precision for N-body orbits with zero floating-origin jitter; Rapier3D gives fast Rust rigid-body collisions/joints; clean Worker isolation allows hot-swapping any CPU bottleneck to Rust-WASM without touching UI or renderer |
| **Testing & Delivery** | Vitest (fast CPU physics CI) + Playwright (automated visual playtests via direct `?scene=` jump URLs) + Tauri/Electron native desktop packaging | 1.5-second boot directly to any scene for visual self-verification; runs in browser during dev and ships as a 1-click native desktop app with local NASA/USGS tile caching and gamepad/HOTAS support |

### Six Agent-Velocity Laws (Mandatory for Every Contributor)
1. **Direct Scene-Jump URLs:** Every scene and major state must be directly bootable via URL query parameters (e.g., `?scene=teststand`, `?scene=vab`, `?scene=flight&site=cape`, `?scene=spaceport`) so Playwright checks verify changes in 2 seconds instead of clicking through menus.
2. **Small, Single-Purpose Files (< 400 Lines):** Keep files small and focused so agents only load tight context windows.
3. **Frozen Cross-Module Contracts:** Modules communicate strictly through `src/contracts/` with zero circular imports and zero rendering/DOM code inside `SimCore` or `Program`.
4. **Data-Driven Content:** Materials, propellants, tech nodes, planets, customer payloads, facility types, and reference blueprints live in strongly typed declarative data tables, not imperative spaghetti.
5. **Procedural Geometry + PBR Materials:** Author reusable parametric geometry kernels and WebGPU PBR shaders in code so every asset can be verified visually in Playwright without manual 3D-editor bottlenecks.
6. **Slice Discipline:** Ship each slice to its binary exit checks and move on; do not burn budget micro-polishing one shader before the full vertical architecture is standing.

---

## 4. Non-Negotiable Architectural Laws

1. **One authoritative vessel and world model.** Never duplicate physics, mass, aero, thermal, comms, life-support, or unlock calculations in UI code.
2. **Hardware experience drives engineering; space science drives exploration.** Never gate metallurgy, propulsion, or structural engineering purely behind science clicks.
3. **Cross-cutting technology, not isolated part boxes.** Every engineering breakthrough upgrades physical limits across all relevant hardware.
4. **Never look or feel like "Temu KSP."** Follow [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md): zero plastic untextured cylinders, zero sterile blue-slider UX, zero lifeless empty launchpads.
5. **Honest 64-bit N-body and FAR-grade aerodynamics.** Never hardcode stock patched-conic or soup-air shortcuts into `src/contracts/`.
6. **Verify every slice in both Vitest and live WebGPU Playwright.** Headless math tests prove physics; live Playwright runs prove rendering, frame budgets, zero console/page errors, and playable workflows.

---

## 5. Six Clean Module Boundaries

| Module | Directory | Owns |
|---|---|---|
| **Contracts** | `src/contracts/` | Frozen TypeScript interfaces, typed-array buffer layouts, and declarative schema types (zero runtime dependencies) |
| **`World`** | `src/world/` | Streamed high-res Real Solar System (Earth, Moon, Mars, major bodies), WGSL/TSL atmosphere/clouds/oceans/eclipses/plumes, launch complexes, runways, Test Stand complex, and placeable Spaceport/Base structures |
| **`Hardware`** | `src/hardware/` | Unified WebGPU PBR Art Bible, procedural aerospace detail generators (tanks, fuselages, wings, fairings, interstages, heatshields), Procedural 3D Engine Generator, Component Workbench geometry & IVA layouts, robotics/winches/hoses, curated modular kits, and sealed 3D Customer Payloads |
| **`SimCore`** | `src/sim/` | Headless Web Worker 64-bit simulation: unified vessel graph, True N-Body propagator, FAR-grade voxel aero, Rapier3D rigid-body/joint integration, multi-bubble reuse, propulsion/boiloff/ullage/ignitions, thermal/reentry, power/comms/signal delay, life support/radiation, reliability/failures, ISRU, and tech-earned Native Flight Computer |
| **`Facilities`** | `src/facilities/` | Interactive workspaces: Test Stand (architect + live static fires), Component Workbench (pods/buses/IVA + qualification), VAB & Hangar (snap-together gizmos, Preflight Engineer, Visual Wind Tunnel, Reentry & Link-Budget Predictors, Simulator), and Spaceport/Base Site Builder |
| **`Program`** | `src/program/` | Pure-logic agency state: Two-Axis Progression (6 Engineering/Materials disciplines + Scientific Discovery & Planetary Intel), Strategic Multi-Year Programs, Customer Payload market, Ground Propellant Supply/Storage, Manufacturing & Standardization Learning Curves, Calendar Construction Time, Crew Training, Automated Fleet Logistics, Reusability Turnaround, and optional Space Race Rivals |
| **`Experience`** | `src/experience/` | Unified HTML/CSS/SVG design system, tactile Flight HUD (Navball, ullage, ignition pips, throttle floor, flight computer, hold-down countdown), N-Body Rotating-Frame Mission Planner, Telemetry Console, Program HQ, Crew Hall of Fame, and physically driven Web Audio synthesis/layering |

---

## 6. Incremental Playable Slices (Summary)

Full acceptance specs live in [ROADMAP_AND_PIPELINE.md](ROADMAP_AND_PIPELINE.md):

- **Slice 0 (The Clean Spine):** WebGPU streamed Earth (Cape + Desert Dry Lakebed), 6-module contracts, `?scene=` router, PBR shader pipeline, FAR voxel aero spine, True N-Body spine, Rapier3D vessel rig, basic flyable jet and rocket.
- **Slice 1 (Wings, Mach & The Test Stand):** Playable Test Stand + Procedural 3D Jet/Rocket Engine Generator, Hangar/VAB with tactile snap-building & Visual Wind Tunnel, Cohesive Part Set v1, supersonic X-planes & sounding rockets, Two-Axis Engineering Mastery v1.
- **Slice 2 (Dawn of Orbit, Spaceport & Customer Payloads):** Multi-stage rockets & air-launch carriers, Preflight Engineer, Native Flight Computer (up to PVG), J2 Sun-Synchronous Orbits, **Sealed 3D Customer Payloads**, Component Workbench v1 (probe buses), **Spaceport Builder v1** (ground fuel farms, fuel purchasing/storage, crawlerways, 2nd Earth site), and **Automated Fleet Logistics v1** (flight-tested cargo planes & helicopters).
- **Slice 3 (Humans, Custom Pods, Stations & Robotics):** **Component Workbench v2** (engineer & qualify your own crew capsules, cockpits & playable IVA!), expressive astronauts, life support & radiation shielding, Launch Escape aborts, runway-landing spaceplanes, modular Space Stations with **Canadarm robotics**, Vacuum Test Cell, and Automated Orbital Shuttles/Tankers.
- **Slice 4 (The Moon, N-Body Halos & Surface Bases):** Streamed high-res Moon, intuitive Earth-Moon N-body Lagrange halos & ballistic transfers, 11.1 km/s lunar TPS, orbital ice mapping, surface cranes/winches/umbilical hoses, sintered pads, Polar LOX ISRU, and Automated Lunar Ferries.
- **Slice 5 (Reusability, Mars & Interplanetary Frontier):** Autonomous booster/ship pad & drone-ship landings (multi-bubble!), refurbishment turnaround economics, full-flow methalox & reusable TPS, streamed Mars/Venus/Titan/Outer Worlds, planetary rotorcraft/aircraft, signal-delay Flight Computer uploads, Martian Sabatier ISRU, and Automated Interplanetary Fleets.
