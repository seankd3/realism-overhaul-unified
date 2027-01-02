# Agent Instructions: Karman

Before planning, writing code, or reviewing PRs in `seankd3/karman`, read the binding Design Canon in full:
1. [VISION.md](VISION.md) (North Star Constitution, 4 Unifying Engines, Scope Guardrails, Locked Tech Stack)
2. [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md) (Anti-"Temu KSP" Craft, Materiality, Audio & Character Standard)
3. [SYSTEMS.md](SYSTEMS.md) (First-Principles Design of All 16 Systems)
4. [PARTS_AND_ART.md](PARTS_AND_ART.md) (Cohesive Part Set, Component Workbench & WebGPU PBR Art Bible)
5. [ROADMAP_AND_PIPELINE.md](ROADMAP_AND_PIPELINE.md) (Incremental Playable Slices 0-5 & Design-vs-Execution Pipeline)

## Binding Engineering Rules

1. **Standalone WebGPU + TypeScript stack.** Karman is a standalone game (TypeScript + Vite + Three.js WebGPU/WGSL/TSL + HTML/CSS UI + `Float64Array` Web Worker `SimCore` + `@dimforge/rapier3d` WASM, packaged via Tauri/Electron). Never add KSP mod hooks, Unity code, or legacy wrapper artifacts.
2. **Respect the 6-module boundaries and frozen contracts.** All cross-module communication goes through `src/contracts/`. `src/sim/` (`SimCore`) and `src/program/` (`Program`) must have **zero Three.js or DOM imports** so they run deterministically headless in Vitest and inside Web Workers.
3. **Stay small and token-efficient.** Keep files focused and under 400 lines whenever practical. Put content (materials, propellants, tech nodes, planets, customer payloads, facilities, reference blueprints) in strongly typed declarative data tables, not imperative code.
4. **Support direct `?scene=` jump URLs.** Every screen, workspace, and flight test scenario must boot directly via URL query parameters so Playwright visual verification runs in seconds without clicking through menus.
5. **Preserve the 4 Unifying Engines & Anti-"Temu KSP" craft.**
   - True 64-bit N-body orbital mechanics and FAR-grade voxel aerodynamics live natively in `src/sim/`.
   - Engines (Test Stand), custom pods/capsules/buses/IVA (Component Workbench), and detailed parametric airframes share one component, qualification, and WebGPU PBR pipeline.
   - Buildable Earth Spaceports (ground fuel farms, pipelines, crawlerways, blast zones), off-world bases, and **Prove-It-Once Automated Fleet Logistics** share one unified site and logistics engine.
   - Engineering & Materials Mastery advances from Test Stand data, flight telemetry, anomaly investigation, and hardware-accelerated lab R&D (never science clicks); Scientific Discovery drives prestige, funding, planetary intel, mapping, and ISRU.
   - Never ship blank plastic cylinders or sterile slider walls; honor `SOUL_AND_CRAFT.md`.
6. **Build strictly in player-experience order.** Never write invisible late-game backend mechanics ahead of what the player can actually click, see, and play. Every wave advances the live playable game one step further from Minute 1.
7. **Execute deterministically by Slice.** Build strictly against the active `docs/slices/SLICE-N.md` spec. Pass `npm run check` (TypeScript + Vitest headless physics CI), independent first-principles code review, and the Playwright WebGPU visual & behavioral gate before merging. Escalate missing product tradeoffs back to the Design Thread rather than guessing or hacking.
