# Slice 1 Specification: The Playable First Hour (Space Center, Test Stand, Hangar/VAB & Tech Unlocks)

> **Status: Ready for Wave 3 Execution (immediately after Slice 0 merges to `main`).**
> Read [VISION.md](../../VISION.md), [SOUL_AND_CRAFT.md](../../SOUL_AND_CRAFT.md), [SYSTEMS.md](../../SYSTEMS.md), [PARTS_AND_ART.md](../../PARTS_AND_ART.md), and [AGENTS.md](../../AGENTS.md) before writing code.
> **Player-Order Rule:** Every line of code in Slice 1 must directly serve the live playable Minute-1-to-Hour-1 player journey. Do not build invisible Slice 2-5 backend mechanics.

---

## 1. The Player Journey (Minute 1 to Hour 1)

A player opens **Karman** and plays through one complete, deeply satisfying aerospace loop without leaving the game:

1. **Minute 1 (`?scene=spacecenter`) — Your Living 1950s Space Center:**
   - Land on a sunlit 3D Space Center overlooking the desert lakebed and coastal horizon.
   - Four clickable 3D buildings (with crisp hover outlines/tooltips plus a quiet top navigation strip): **Test Stand**, **Hangar / VAB**, **Engineering Lab**, and **Launchpad / Runway**.
   - Top agency header shows Program Name, Calendar Date (starting `1951-01-01`), Budget, Prestige, and quick-status pills for certified engines and active craft.
2. **Minute 5 (`?scene=teststand`) — The Playable 3D Test Stand:**
   - Engineer or customize a jet or early rocket engine (Propellant, Cycle, Chamber Pressure, Thrust Scale, Nozzle Expansion Ratio, Cooling/Alloy) bounded honestly by your unlocked capabilities.
   - Watch the **live 3D PBR engine** (`buildProceduralEngineMesh`) bolted inside the concrete flame trench reshape in real time as you adjust parameters.
   - Click **IGNITE** to run a live static fire: real volumetric exhaust plume lights up the flame trench, Web Audio roars, and live telemetry gauges/strip-charts track **Chamber Pressure**, **Throat Temp (vs. Alloy Limit)**, **Thrust**, **ISP**, and **Burn Time**.
   - Use the interactive **Throttle Slider** and a tactile **Red ABORT / CUTOFF** switch to pull the plug if throat temperature enters the crimson danger zone (saving the test article and capturing anomaly data) or push through a full endurance burn.
   - Earn real **Propulsion & Metallurgy Mastery** from every test, then click **CERTIFY ENGINE** to register it into your Hangar/VAB catalog.
3. **Minute 15 (`?scene=vab`) — Tactile Hangar / VAB & Visual Wind Tunnel:**
   - Open a sunlit 3D assembly hall supporting both **Horizontal Hangar** (aircraft) and **Vertical VAB** (rockets).
   - Start from an editable Reference Blueprint (`xplane-0` / `sounding-0`) or assemble from scratch: add/remove/resize nose cones, cockpits, parametric tanks (continuous diameter, length, unlocked alloy material, 1-click engine fuel matching), wings/fins/tailplanes (span, chord, sweep, axial position), landing gear, and **any engine you certified on the Test Stand**.
   - Apply **Stage-Wide Paint & Stripes** (aerospace white, black tracking roll patterns, bare aluminum, orange cryo foam, stainless) with live preview and undo.
   - Open the **Visual Wind Tunnel** right inside the Hangar/VAB: scrub a **Mach slider (0.2 -> 3.0)** and watch **3D Center of Mass (gold/black marker)** and **3D Center of Pressure (cyan marker)** move live on your craft using our real compiled FAR aero solver (`src/sim/aero.ts`), with plain-English green/amber/red static stability readouts.
   - Click **LAUNCH** to send your exact custom `VesselBlueprint` straight to the Desert Runway or Cape Launchpad.
4. **Hour 1 (`?scene=flight` -> Post-Flight Debrief -> `?scene=lab`):**
   - Fly **your own custom craft and engine** past Mach 1 or across the 100 km Karman line (or survive/learn from an in-flight failure).
   - Click **Recover / End Flight** (or land safely / trigger an anomaly) to open a crisp **Post-Flight Debrief** showing peak Mach, peak altitude, milestones achieved (Mach 1, Mach 2, Karman Line), hardware regimes recorded, and exact **Engineering Mastery** earned.
   - Enter the **Engineering Lab (`?scene=lab`)** to inspect the 6-discipline **Engineering & Materials Tree** and unlock a cross-cutting breakthrough (such as *2000-Series Aerospace Aluminum* or *Regenerative Cooling*).
   - Return immediately to the **Test Stand** and **Hangar/VAB** and see the cross-cutting upgrade take effect across your entire catalog (lighter tanks and higher allowable chamber pressure!).

---

## 2. Clean Cross-Module Contracts (`src/contracts/`)

Extend frozen contracts cleanly without breaking Slice 0:
- **`src/contracts/scenes.ts`:** Extend `SceneId` to `'spacecenter' | 'teststand' | 'vab' | 'lab' | 'flight' | 'gallery'` (keeping `gallery` and `flight` 100% backwards-compatible, plus `mode=hangar|vab` for `?scene=vab`, `craft=active|xplane-0|sounding-0`, and `fresh=1` for deterministic clean-save Playwright tests).
- **`src/contracts/session.ts`:** Authoritative `GameSessionState` contract uniting `ProgramState`, certified `EngineDesign[]`, saved custom `VesselBlueprint[]`, active selected craft ID, and last `FlightDebrief` summary, backed by clean serialization (`localStorage` in browser, pure in-memory store in headless tests).
- **Consolidate Hardware Engine Rendering:** Unify `vesselBuilder.ts` to use `buildProceduralEngineMesh` (`src/hardware/engineMesh.ts`) whenever a part carries an `EngineDesign` so the engine you fire on the Test Stand looks **100% identical** bolted onto the back of your rocket or X-plane!

---

## 3. Parallel Module Ownership (Wave 3 Swarm)

Strict zero-collision ownership across 5 parallel builders (every file `< 400` lines, zero `three`/DOM imports in `src/sim/` or `src/program/`):

1. **Module A (`src/program/session.ts` + `src/contracts/session.ts` + `src/contracts/scenes.ts`):**
   - Authoritative headless `GameSession` store tying together `ProgramState`, Test Stand certification, custom `VesselBlueprint` catalog, Flight Debrief computation (recording Mach/altitude/reentry regimes & anomalies into `progression.ts`), and JSON persistence.
2. **Module B (`src/facilities/spacecenter/`):**
   - Clickable 3D **1950s Space Center** scene (`spaceCenterScene.ts` + `spaceCenterHud.ts` + `spaceCenter.css`): sunlit complex with clickable Test Stand, Hangar/VAB, Engineering Lab, Runway, and Launchpad buildings, raycast hover labels, gentle ambient camera orbit, and top agency status bar.
3. **Module C (`src/facilities/teststand/`):**
   - Playable 3D **Test Stand** workspace (`testStandScene.ts` + `testStandRunner.ts` + `testStandUi.ts` + `testStand.css`): concrete flame trench + gantry + live `buildProceduralEngineMesh` + volumetric `ExhaustPlume` + water-deluge steam particles + interactive parameter deck, live throttle slider, **IGNITE**, **Red ABORT / CUTOFF**, live canvas/SVG strip-chart telemetry (chamber pressure, throat temp vs. alloy ceiling, thrust, ISP), real failure/anomaly modal, and **CERTIFY ENGINE**.
4. **Module D (`src/facilities/vab/`):**
   - Tactile **Hangar / VAB & Visual Wind Tunnel** workspace (`vabScene.ts` + `vabEditor.ts` + `windTunnel.ts` + `vabUi.ts` + `vab.css`): sunlit Horizontal Hangar / Vertical VAB bay, snap-node part list (nose, cockpit, parametric tank with alloy/length/radius & 1-click engine fuel match, swept wing/tailplane/fin, gear, and **certified engines from Test Stand**), stage-wide paint/finish switcher with undo, **Visual Wind Tunnel** Mach 0.2-3.0 scrubber rendering live 3D CoM & CoP markers computed directly by `compileAeroModel` + `FarAeroSolver`, and **LAUNCH** handoff.
5. **Module E (`src/facilities/lab/` + `src/experience/debrief.ts`):**
   - **Engineering & Materials Lab (`?scene=lab`)** displaying the 6 cross-cutting disciplines, real progress bars driven by hardware mastery (showing *which* tests/flights earned them), unlocked cross-cutting impact badges (e.g., `-14% tank dry mass`, `+35 bar chamber limit`), and 1-click research unlock; plus the crisp **Post-Flight Debrief** overlay inside `?scene=flight` with **Recover & Debrief** flow back to Space Center / Lab.

*(App integration in `src/app/main.ts` wires all five scenes cleanly through `SceneRoute` + `GameSession` with zero duplicate physics.)*

---

## 4. Binary Exit Gates (Slice 1 Definition of Done)

1. **Gate 1 — Headless CI (`npm run check` & `npm run build`):**
   - Strict `tsc --noEmit`, AST module-boundary hygiene (`< 400` lines, zero Three.js/DOM in `src/sim/` and `src/program/`), and full Vitest suites including:
     - Session end-to-end test: certify custom engine -> assemble custom craft with it -> compute Wind Tunnel CoM/CoP shift across Mach 0.2-2.0 -> fly headless past Mach 1 / 100 km -> record Debrief -> unlock Metallurgy node -> verify lower tank dry mass and higher allowable chamber pressure!
2. **Gate 2 — Independent First-Principles Code Review:**
   - Fresh read-only Astra review confirming zero duplicate physics/state owners, clean contracts, and adherence to `SOUL_AND_CRAFT.md`.
3. **Gate 3 — Live Desktop WebGPU Playwright Gate (`tests/playtest/slice1.mjs`):**
   - Real WebGPU renders on `sean-desktop` with zero browser errors and visual screenshot inspection of all five live player screens:
     - `spacecenter.png` (sunlit 3D clickable Space Center)
     - `teststand-fire.png` (live 3D engine firing in flame trench with volumetric plume & strip-chart telemetry)
     - `vab-windtunnel.png` (Hangar/VAB with custom craft + live 3D CoM/CoP wind-tunnel markers)
     - `custom-flight.png` (custom-built craft flying over curved Earth with Debrief)
     - `engineering-lab.png` (6-discipline Engineering & Materials Tree with unlocked node)
