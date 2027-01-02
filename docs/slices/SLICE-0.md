# Slice 0 Specification: The Clean Spine

> **Status: Ready for Execution.**
> Read [VISION.md](../../VISION.md), [SOUL_AND_CRAFT.md](../../SOUL_AND_CRAFT.md), [ROADMAP_AND_PIPELINE.md](../../ROADMAP_AND_PIPELINE.md), and [AGENTS.md](../../AGENTS.md) before writing code.

---

## 1. Objective

Stand up **Kármán's** complete standalone TypeScript + Three.js WebGPU + Rapier3D WASM + Worker `SimCore` architecture from scratch, and ship a **genuinely playable, visually impressive Slice 0 Flight Sandbox** on real-scale curved Earth with zero throwaway code.

When Slice 0 passes, a player (and automated Playwright playtests) can boot in under 2 seconds into:
1. **`?scene=gallery`** — Visual material & procedural-detail showcase verifying our Anti-"Temu KSP" WebGPU PBR craftsmanship under sunlit and twilight lighting.
2. **`?scene=flight&site=desert&craft=xplane-0`** — A procedural supersonic test jet on a sunlit desert dry-lakebed runway, immediately flyable with real FAR-grade aerodynamics, takeoff, climb, transonic/supersonic flight, and clean landing.
3. **`?scene=flight&site=cape&craft=sounding-0`** — A procedural sounding rocket on a coastal Cape launchpad (with pad clamps, cryo vapor venting, and coastal terrain/ocean horizon), firing a pressure-adaptive volumetric exhaust plume upward toward the 100 km Kármán line under true 64-bit N-body + J2 gravity.

---

## 2. Frozen Module Contracts (`src/contracts/`)

Freeze these five zero-dependency contract files first before fanning out module work:

1. **`src/contracts/world.ts`**
   - `CelestialBodyDef`: real 1:1 Earth constants (`radiusM = 6_371_000`, `mu = 3.986004418e14`, `j2 = 1.08262668e-3`, `rotationRateRadS`, `atmosphereHeightM = 140_000`), plus Moon & Sun ephemeris definitions for N-body gravity.
   - `LaunchSiteDef`: `cape` (28.5729° N, 80.6490° W, coastal pad + ocean east range) and `desert` (34.9054° N, 117.8839° W, dry lakebed runway).
   - `IWorldQuery`: deterministic `sampleTerrain(bodyId, latRad, lonRad)`, `sampleAtmosphere(bodyId, altM)` (standard US1976-grade density, pressure, temperature, speed of sound), and `computeGravityAccel(posEciM, epochSec)` (central + Earth J2 + Moon/Sun third-body perturbation).

2. **`src/contracts/hardware.ts`**
   - `MaterialId`: `'paint-white' | 'paint-black' | 'al-bare' | 'sofi-orange' | 'stainless' | 'carbon' | 'mli-gold' | 'tps-ablative' | 'nozzle-alloy' | 'glass'`.
   - `MaterialDef`: physical density, max temp, yield factor, thermal conductivity, PBR base parameters, and procedural surface-detail preset (welds, stringers, rivets, foam ribs, tiles).
   - `PartBlueprint` & `VesselBlueprint`: clean declarative craft assembly graph (node-to-node attachments, mass/inertia/propellant definitions, aerodynamic surfaces, engines).

3. **`src/contracts/sim.ts`**
   - `IOrbitalPropagator`: 64-bit (`Float64Array`) Symplectic / RK4-Yoshida N-body + J2 propagator with deterministic step and future trajectory sampling.
   - `IAeroSolver`: voxel/panel aerodynamic solver computing lift, induced drag, parasitic drag, transonic wave drag (Mach 0.8-1.4 peak), supersonic lift-slope shift, center-of-pressure shift, dynamic pressure (Max-Q), and stagnation heat flux.
   - `SimCommand` (throttle, pitch/yaw/roll/trim, stage/ignite, gear/brakes, timewarp, camera/site reset) & `SimSnapshot` (camera-relative positions/quaternions, 64-bit geodetic lat/lon/alt, orbital elements, surface/orbital velocity, Mach, AoA, dynamic pressure Q, G-load, active thrust, remaining propellant, mass).

4. **`src/contracts/program.ts`**
   - Stubbed clean interfaces for `IProgramState`, `TechDisciplineId`, `CertifiedComponent`, `SiteLayout`, and `CertifiedRoute` so Slice 1-2 drop cleanly onto frozen types without refactoring `src/contracts/`.

5. **`src/contracts/scenes.ts`**
   - Strongly typed `SceneRoute` parser for `?scene=gallery|flight`, `site=cape|desert`, `craft=xplane-0|sounding-0`, `time=day|twilight`, and `autostart=0|1`.

---

## 3. Deliverables by Module

All files must target `< 400` lines. `src/sim/` and `src/program/` must have **zero Three.js or DOM imports**.

### A. Project Scaffold & Tooling (`package.json`, `tsconfig.json`, `vite.config.ts`)
- Strict TypeScript, Vite dev/build, `three` (WebGPU build + graceful WebGL2 fallback only if headless environment lacks Vulkan/WebGPU, logging active backend clearly), `@dimforge/rapier3d-compat`, `vitest`, `playwright`.
- Scripts:
  - `npm run dev` — local Vite server
  - `npm run build` — `tsc --noEmit && vite build`
  - `npm run check` — `tsc --noEmit && vitest run`
  - `npm run playtest` — deterministic Playwright visual + behavioral verification across all 3 Slice 0 routes.
- GitHub Actions CI workflow (`.github/workflows/ci.yml`) running `npm run check` and `npm run build` on every push/PR.

### B. `src/sim/` (`SimCore` — Headless Worker + 64-Bit Physics)
- Dedicated Web Worker host + synchronous headless test runner sharing the exact same `SimWorld` class.
- **64-Bit N-Body + J2 Propagator:** Accurate Earth central gravity + J2 oblateness + Moon/Sun perturbations in `Float64Array` ECI coordinates.
- **FAR-Grade Aero Solver v1:** Real subsonic/transonic/supersonic lift, drag, wave-drag rise around Mach 1, AoA stall, control-surface moments, dynamic pressure `q`, and stagnation heating.
- **Propulsion v1:** Jet engine thrust/altitude/Mach curve (for `xplane-0`) and rocket engine ambient-pressure thrust/ISP curve + mass-flow depletion (for `sounding-0`).
- **Rapier3D Ground & Flight Integration:** Crisp runway rolling, gear suspension, brakes, launchpad hold-down clamp release, and smooth ground-to-flight transition with zero floating-origin jitter (camera-relative rendering transform computed from `Float64Array` truth).

### C. `src/world/` (`World` — Streamed WebGPU Earth & Living Sites)
- **Real-Scale Curved Earth (6,371 km radius):** Multi-resolution quadtree/CDLOD spherical terrain blending seamlessly from runway/pad ground detail to orbital curvature, with coastal shoreline & ocean glint around Cape Canaveral and desert salt-flat + distant mountain silhouettes around the Desert Flight Range.
- **Physically Based Atmosphere (WGSL/TSL):** Rayleigh + Mie atmospheric scattering giving warm daylight skies, golden twilight horizons, and smooth transition to velvet-black space + thin glowing blue limb as you climb toward 100 km.
- **Living Site Environments (Honoring `SOUL_AND_CRAFT.md`):**
  - **Cape Pad:** Concrete flame trench, steel launch tower & hold-down clamps, floodlights (glowing warm/cool at twilight), coastal vegetation/terrain variation, drifting cryo vapor vent particles.
  - **Desert Dry Lakebed:** Long painted runway with distance markers, compass rose, hangar silhouette, desert heat/horizon haze.
- **Pressure-Adaptive Volumetric Exhaust Plume Shader (WGSL/TSL):** Crisp bright core with Mach diamonds at sea level expanding into a wide translucent vacuum bloom as ambient pressure drops with altitude.

### D. `src/hardware/` (`Hardware` — PBR Material Bible & Procedural Craft)
- **Unified PBR Material Library (`src/data/materials.ts` + procedural normal/roughness/seam maps):** Every material in `MaterialId` renders with real aerospace welds, panel seams, rivets/bolts, foam texture, metallic roughness variation, and zero plastic flatness.
- **Procedural Geometry Kernels:** Parametric tanks (with domes, circumferential weld rings, end flanges, and cryo raceways), nose cones/fairings, swept wings with control surfaces, jet intakes/nozzles, and detailed liquid rocket engine bell + turbopump/plumbing assembly.
- **Two Reference Craft (`src/data/craft/`):**
  - `xplane-0`: Sleek swept-wing supersonic research jet (retractable landing gear, cockpit canopy glass, afterburning turbojet, realistic mass/fuel/wing loading).
  - `sounding-0`: Tall two-stage or single-stage high-altitude sounding rocket (aerospace white + black tracking roll stripes, bare aluminum interstage, orange cryo tank section, detailed kerolox nozzle, fins) capable of crossing the 100 km Kármán line cleanly.

### E. `src/experience/` (`Experience` — Tactile HUD, Camera & Web Audio)
- **Clean Mission-Control Flight HUD (HTML/CSS/SVG):** Minimal, warm charcoal/slate aerospace aesthetic keeping 85%+ of the viewport clear:
  - Crisp **Navball** (prograde/retrograde/horizon/heading/pitch ladder)
  - Primary telemetry strip (Altitude, Vertical Speed, Mach, Surface/Orbital Velocity, Dynamic Pressure Q, G-load, Remaining Propellant, Active Stage)
  - Throttle bar + quick-jump scene bar (Gallery / Desert X-Plane / Cape Sounding Rocket / Day-Twilight toggle) + controls hint.
- **Smooth Chase & Orbit Camera:** Mouse-drag orbit, scroll zoom, automatic horizon alignment near ground transitioning smoothly to inertial space framing above 40 km.
- **Web Audio Engine v1:** Procedural jet turbine whine + afterburner roar, rocket ignition transient + low-frequency rumble attenuating smoothly with ambient atmospheric pressure toward vacuum silence, subtle pad wind.

---

## 4. Binary Exit Gates (Definition of Done)

Slice 0 is **DONE** when all four gates pass cleanly:

1. **Gate 1 — Headless CI (`npm run check`):**
   - Zero TypeScript errors (`tsc --noEmit`).
   - Boundary lint test passes: **zero** `three` or `window`/`document` imports anywhere in `src/sim/` or `src/program/`.
   - Vitest physics suites pass:
     - N-body LEO orbit conserves specific mechanical energy within tolerance over 10 orbits; Earth J2 produces measurable nodal precession matching analytical Sun-Synchronous rate within 2%.
     - FAR aero solver exhibits subsonic lift curve, stall drop past critical AoA, clear transonic wave-drag peak across Mach 0.9-1.2, and supersonic CoP aft shift.
     - Rocket propulsion matches ideal rocket equation delta-V within 1% in vacuum and accurate ambient-pressure thrust loss at sea level.
2. **Gate 2 — Automated Playwright Visual & Behavioral Suite (`npm run playtest`):**
   - Zero uncaught `pageerror` or console errors across all routes.
   - `?scene=gallery&time=day` and `?scene=gallery&time=twilight`: renders all PBR materials cleanly; captures verified screenshots.
   - `?scene=flight&site=desert&craft=xplane-0&autostart=1`: applies throttle, rolls smoothly down runway without ground-clipping, rotates, climbs > 500 m under positive aerodynamic lift; captures in-flight screenshot.
   - `?scene=flight&site=cape&craft=sounding-0&autostart=1`: ignites engine with visible volumetric plume, releases clamps, climbs cleanly through atmosphere (> 50 km test burn / verified > 100 km Kármán trajectory apogee); captures liftoff + high-altitude curved-Earth screenshots.
   - Sustained smooth frame pacing in GPU Playwright run (documented in test report).
3. **Gate 3 — Independent First-Principles Code Review:**
   - Fresh read-only reviewer confirms adherence to `VISION.md`, `SOUL_AND_CRAFT.md`, `<400`-line module hygiene, zero band-aid hacks, and clean contracts.
4. **Gate 4 — Design Review:**
   - Execution Thread posts concise Slice 0 report with screenshots and raw CI numbers for Sean & Design Thread sign-off before drafting `docs/slices/SLICE-1.md`.
