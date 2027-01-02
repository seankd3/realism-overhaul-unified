# Contributing to Karman

We are building **Karman** in public and warmly welcome contributors who love aerospace engineering, orbital mechanics, flight simulation, graphics programming, procedural art, sound design, and clean game UI.

## Start Here

Before opening an issue or pull request, read our authoritative design canon:
1. [VISION.md](VISION.md) — Core thesis, 4 Unifying Engines, scope guardrails, and locked tech stack
2. [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md) — Our Anti-"Temu KSP" standard for tactile craftsmanship, atmosphere, and warmth
3. [SYSTEMS.md](SYSTEMS.md) — Deep first-principles design of all 16 systems
4. [PARTS_AND_ART.md](PARTS_AND_ART.md) — Cohesive part set, Component Workbench, and WebGPU PBR Art Bible
5. [ROADMAP_AND_PIPELINE.md](ROADMAP_AND_PIPELINE.md) — Incremental playable Slices 0-5 and module boundaries

## Where You Can Jump In

- **Physics & Astrodynamics (`src/sim/`):** 64-bit N-body integrators (J2 oblateness, symplectic/high-order propagators), FAR-grade voxel aerodynamics, rocket/jet propulsion thermodynamics, cryogenic boiloff, reentry heating, and Flight Computer guidance (PVG, rendezvous, propulsive landing).
- **WebGPU Graphics & Worlds (`src/world/`):** WGSL/TSL compute shaders for streamed real-scale planetary terrain (NASA/USGS/ESA data pipelines), Rayleigh/Mie atmospheric scattering, volumetric clouds, ocean reflections, and pressure-adaptive Mach-diamond exhaust plumes.
- **Procedural Aerospace Art (`src/hardware/`):** Parametric Three.js geometry kernels for detailed tanks, wings, fairings, procedural rocket/jet engines, Component Workbench pods/IVA, robotics/winches, and calibrated PBR weathering shaders.
- **Aerospace UI & Audio (`src/facilities/`, `src/experience/`):** Crisp mid-century-to-modern Mission Control interfaces (Test Stand telemetry, VAB Preflight Engineer, Visual Wind Tunnel, N-Body Mission Planner, Spaceport Builder) and physically driven Web Audio synthesis.
- **Playtesting & Calibration:** Trying playable Slices, stress-testing aerodynamics and orbital mechanics, and filing clear reproductions.

## Engineering Standards

- **Respect module boundaries:** All cross-module types live in `src/contracts/`. Keep `src/sim/` and `src/program/` strictly headless (zero Three.js or DOM imports).
- **Keep files crisp and focused:** Aim for `< 400` lines per file and prefer declarative data tables in `src/data/` over hardcoded special cases.
- **Simplicity and elegance first:** Solve root causes structurally rather than stacking band-aid guards.
- **Verify every change:**
  - `npm run check` (strict TypeScript + Vitest headless physics/logic suite)
  - `npm run playtest` (Playwright WebGPU visual and behavioral verification via direct `?scene=` URLs)
- **Honor the Soul Charter:** No plastic untextured placeholders or sterile slider walls in shipped slices.

## Opening Issues & PRs

- **Design proposals & big ideas:** Open a GitHub Discussion or Issue referencing which section of `VISION.md` or `SYSTEMS.md` it affects.
- **Implementation PRs:** Tie your PR to an active Slice in `docs/slices/`, keep diffs focused on one module or contract, and include both headless test output and screenshots for visual/UI changes.
