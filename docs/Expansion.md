# Realism Overhaul Unified
## A plan for a stock KSP expansion

**The promise**
Someone who has played stock KSP should be able to design, diagnose and launch a sounding rocket without knowing which mods are installed. An experienced RO player should still be able to pick a particular engine revision, control a tank's insulation, plan a coast and understand exactly why the restart failed.

**The first release worth calling an expansion**
Start a fresh program at the Cape. Fly a sounding rocket. Use what it earned to design an orbital launcher, discover a problem in simulation, fix the rocket, schedule construction and complete the mission. Stay in familiar KSP scenes from the first click to recovery. Keep every consequential choice, including the option to fly an imperfect vehicle.

This is the product plan. The [build notes](../README.md) describe what actually runs today. The [integration map](Integration.md) covers the selected install. Neither the installed set nor a working prototype implies compatibility with every RO installation.

## Runtime and design reference

Unified targets KSP Retooled 1.13.0.11134 with Unity 6000.7.0b11 and Direct3D 11. The classic RP-1 Express catalog is a reference dataset. Start a fresh game on an isolated installation. Prior saves, craft, part identifiers, patch ordering and mod interfaces do not constrain the design. A current build must reliably reopen its own saves.

Read the [screen-by-screen design](Player-experience.md) for interaction rules, a concrete VAB workflow, the controls to consolidate, flight scenarios, the engine catalog and the art and sound direction.

Read the [hardware catalog and finishes proposal](Parts.md) for the 19 repeated-title decisions, the tank library redesign and the cross-pack materials system.

## The experience we are aiming for

**One example ties it together.** You plan to put a payload in orbit, coast and fire again. You search by an engine designation. The catalog finds the family, the tooltip shows why the desired revision is locked, and clicking the prerequisite takes you to the relevant R&D node. Returning preserves the craft, camera and selected part.

Back in the VAB, you change the engine. Its card shows the new propellants, start limits and throttle range. A tank offers the matching mixture and previews the change to mass, volume and tooling. You see which symmetry partners and other engines share the supply before committing. You can cancel or undo.

The Engineer’s Report points to an upper stage that will lose control after separation. The stage has a single-start engine, but the plan requires two burns. Each finding can show the relevant stage and part. You can change the plan, change the design, or simulate it anyway. The advice always says whether it assumes the whole craft, a particular stage or a maneuver you actually planned.

On orbit, the next burn is approaching. The engine has an ignition left, but the propellants are unsettled. That fact appears with the engine and the upcoming burn. A brief settling maneuver clears the indication. If it fails, the F3 log says what happened and when. Recovery explains what the program learned, what was paid and when another vehicle could fly.

That connection between **what you chose, what you were warned about and what happened** is the defining feature.

## Where things live

| I want to… | First place to look | What stays one click deeper |
|---|---|---|
| Begin or resume | New Game, difficulty and load screens | Simulation assumptions, recommended defaults, missing content and current profile requirements |
| Understand my next objective | Mission Control, Administration and the Space Center clock | Program deadlines, contracts, staffing, facility queues and funding projections |
| Unlock a capability | R&D node and part tooltip | Revision history, alternatives, qualifying technology, entry price and purchase |
| Find a part | Existing catalog, categories and search | Historical aliases, families, pressure class, propellants, application and provenance |
| Configure a part | Its right-click menu | Detailed engineering values and infrequent overrides in stock foldouts |
| Check the vehicle | Staging stack and Engineer’s Report | Affected parts, evidence, assumption, consequence and correction |
| Schedule a launch | Existing launch and construction flow | Simulation settings, tooling, affected orders, date, cost and pad constraints |
| Fly | Navball, stage controls, part menus, resource panel and maneuver node | Per-engine telemetry, life support, signal path and guidance settings |
| Plan an encounter | Map, tracking station and maneuver tools | Body data, coordinate frames, communication windows, eclipses and transfer details |
| Understand a failure | F3 event log and recovery | Preceding conditions, failure source, design revision and reliability history |
| Learn a concept | The affected control and KSPedia | Worked missions, definitions, diagrams and advanced examples |

A new top-level button needs a player task that has no existing home. A toolbar containing shortcuts to every original mod would fail this test. Keep specialist tools reachable until their replacements cover their real workflows.

## Interface rules

- **Use the game’s actual widgets.** Stock skin, blue-grey panels, fonts, focus states, scroll behavior, sounds, pinning, UI scaling, input locks and keyboard handling. No always-on overlay. No web dependency. Use stock scene conventions even when the underlying feature is new.
- **Spend screen space on decisions.** At rest show the selected configuration, immediate limits and the likely next action. Put related readouts under one named foldout. Keep expert controls discoverable. Never hide a critical warning in a closed group.
- **Design for the small window first.** At 1280 × 720 and 100% scale the main action, affected part and reason for a warning must remain reachable. Test pinned menus, ultrawide, 4K, larger UI scales, long part names and translated strings. No overlapping mod windows on a fresh save.
- **One finding, one explanation.** Group symmetry partners by common cause. Let the player cycle the affected parts. Show what to do even with color disabled. E.g. “Upper stage needs two starts. This engine has one. Choose a restartable revision or plan a single burn.” Never diagnose a maneuver that has not been specified.
- **Respect uncertainty.** Distinguish missing feed, empty tank, locked valve, inadequate pressure, unsettled propellant and exhausted starts. If only a missing feed is known, give the possible checks. Never invent a diagnosis. Only the simulation or career owner may block an action.
- **Use a common vocabulary.** Full resource name on first use, standard abbreviation in tight spaces, stock units and precision appropriate to the decision. Reuse the active RSS calendar and label mission elapsed time separately. KSP humor belongs in descriptions, with plain language for hazards and purchases.
- **Preserve muscle memory.** Escape cancels the topmost operation, undo restores the whole change, switching scenes releases input locks, and reopening a window preserves useful context. Respect the user's existing toolbar and difficulty choices.

## Roadmap in playable increments

The order reflects dependencies. Milestones are complete when a player can finish their mission and correct an intentional mistake. A successful build or a beautiful still is supporting evidence.

### 0. Establish the reference game

Freeze three disposable test profiles, RealFuels on a small stock baseline, RO with its required dependencies, and the selected full RP-1 Express install. Keep a plugin-free control for comparison and use identical craft, save checkpoints, graphics settings and camera poses. Inventory every first-run popup, button, right-click row, duplicate warning and conflicting hotkey encountered on the reference missions. Record which features people actually lose when a control disappears.

Publish one tested profile with pinned versions, known issues and a repeatable test harness. Evaluate optional dynamics, planet and rendering providers in separate profiles.

### 1. Make building a sounding rocket feel effortless

Start with five parts. A payload, avionics, a tank, an engine and a recovery system. Make the stock search accept family names, historic designations and punctuation variants. Distinguish engines that are available now from later upgrades. A compact tooltip explains role, usable environment, compatible fuels, pressure, throttle, ignition limits, and the reason a revision is locked.

Use the engine menu to select a revision and the tank menu to preview a compatible fill. Preserve reserved propellants and other consumers. A proposal lists changed quantities, dry and wet mass, tooling consequences and affected symmetry partners. Commit through the owner once. Disable automated changes if a complete preview and reversal are unavailable.

**Proof**
Start empty. Find the engine by exact designation. Fix a mismatched propellant and a locked valve without opening a second settings window. Cancel the first proposal, apply the second, undo, redo, save and reload. Compare resource amounts, mass, cost and unchanged parts.

### 2. Make the entire stack understandable

Unify procedural diameter, length, attach nodes, interstages, fairing clearance, wing edges, paint, decals and launch clamps. Show a snap preview at the joint. Preserve custom geometry unless included in the edit. Group tank construction, insulation and pressurization in the appropriate native sections.

Add stage-aware checks for crossfeed, thrust, ignition, residuals, ullage, guidance mass, power duration, signal, fairing separation, recovery and pad limits. Derive the stage from the actual vessel graph and activation sequence. Label uncertainty for docking, manual crossfeed changes, drop tanks and alternative staging. Respect FAR and joint behavior in the simulation.

**Proof**
Simulate a first orbital attempt. Separate the upper stage and show that the predicted control, power and fuel warnings match telemetry. Repeat with a shared tank, a spent booster, a pressure-fed engine and an intentional asymmetric reserve. No duplicate warning from two mods.

### 3. Give career mode a single understandable timeline

Connect program commitments, experiments, R&D, tooling, facilities, construction, rollout and launch. For each intended milestone show the earliest feasible date, reason for the limiting step, marginal cost and uncertainty. Let the player navigate to the relevant existing control and return. Distinguish unlocked technology, purchased hardware, a qualified configuration and tooling.

Make simulation status unmistakable in the existing scene. Explain which vehicle revision it uses. Make “return to editor” restore the same craft. Keep a clear preview of what a revision means for a queued or partially built vehicle. Include a way to compare options before spending.

**Proof**
Accept a program, make two candidate designs, simulate both and buy one. Cancel a tooling change and reload after rollout. Verify time, funds, science, inventory, queues and reliability against the baseline. No simulation result may accidentally advance the real program.

### 4. Carry the same decisions into flight

Keep the default flight screen quiet. Give the stage stack and active engine only context that can change the next action. Surface throttle floors, start restrictions, settling, residuals, spool-up, pressure and heat when relevant. Consolidate signal, antenna pointing, consumables and control state around the stock indicators. Leave optional guidance to the chosen autopilot.

Make site latitude, launch azimuth, inclination, pad orientation and map frames agree. Use maneuver data when it exists. Support an expert trajectory provider through its own reference frames and predictions. Keep original tools available when no equivalent stock interaction exists.

**Proof**
Fly a two-burn orbital insertion with a coast. Compare a single-start variant with a restartable one. Deliberately lose signal, regain it, settle the fuel, restart and deorbit. Verify indications during time warp, quickload, vessel switching and IVA. Repeat with an unplanned burn to guard against invented advice.

### 5. Finish the story after launch

Integrate life support, background power, thermal margins, ablation, parachute deployment, wheel behavior, recovery, experiment credit and reliability. Separate prediction from recorded events. F3 gets one chronological entry per cause, its effect and the part involved. The recovery screen explains science returned, hardware loss and what changed for the next flight.

**Proof**
Fly a crewed orbital return, an uncrewed relay and a failed lunar attempt. Compare on-rails and focused resources over a long coast. Force a parachute or heat failure. The player can identify the cause, return to the affected design and verify the fix on the next flight.

### 6. Give the hardware and the Solar System a consistent art direction

Begin reference captures during milestone 0. Ship improvements by complete mission, starting with Cape launch, Earth orbit and lunar operations. Have a lightweight profile that preserves the same information and artistic intent. Keep the simulation independent from rendering quality.

| Area | Art direction and acceptance |
|---|---|
| Hardware | Consistent physical scale, nozzle depth, plumbing, mount alignment, materials, seams, wear, insulation and markings. Check catalog icon, VAB, close flight view and distant silhouette for each family. Verify collider fit and attachment nodes. |
| Engine families | Audit missing roles by era, propellant, thrust class, restart ability and technology. Prioritize gaps that prevent actual missions. Distinguish a physical model from a configuration change. Review performance data, tech placement, licensing, costs and reliability together before adding an engine. |
| Ground and launch | Coherent pad, clamps, tower, terrain, ocean, horizon, shadows, smoke, flame trench and sound. Plume, startup sequence, light and shutdown should respond to the actual propellant and engine state. Avoid layered duplicate effects. |
| Earth | Check coastline registration, terrain, atmospheric extinction, cloud scale, exposure, night side, city light visibility and the transition to scaled space. Inspect the vehicle against the planet as well as the planet alone. |
| Moon and beyond | Calibrate by body. Test lunar crater relief and grazing light, Mars dust and atmospheric depth, airless surfaces, gas giant banding and distant points of light. Inspect poles, seams, landing elevation and map continuity. |
| Audio | Balance VAB actions, pumps, ignition, stage separation, aerodynamic effects, cabin vibration, alarms and silence. Distinguish cockpit and external cameras. Keep important cues readable without sound. |

Use Firmament’s stock graphics work for its scene tests and techniques. Its Kerbin, Mun and Duna assumptions need new RSS calibration. Measure actual radius, elevation, pressure, atmospheric structure and camera scale. Test Retooled and Direct3D 11 in isolation before proposing a combined profile. Resolve ownership of atmosphere, clouds, shadows, post-processing and exhaust separately. Preserve the existing render path until comparison shots and moving-flight tests pass.

### 7. Polish installation, learning and long saves

Publish a reproducible dependency profile with a clear optional graphics choice, profile report and fresh campaign instructions. Group actionable startup issues once. Preserve licensing and source credits. Never suppress a compatibility or data-loss warning just to make startup look cleaner.

Teach through three short missions with stock objectives, contextual help and KSPedia. Test localization, remapped controls, accessibility, scene transitions, multiple resolutions, same-build reloads, a large hangar and long campaigns. Give maintainers a reproducible way to report an incompatible part without uploading a save or private data.

## How to build it without creating another maintenance problem

1. **Inspect before replacing.** For each task, record the actual steps and screen space on the reference game. Remove duplicated information, rename inconsistent terms, regroup native fields and link to the owning action. Build a new interaction only when that still leaves a concrete player problem.
2. **Keep a single source of truth.** KSP owns parts and input, RealFuels owns mixture and tanks, RP-1 owns program state, and flight systems own telemetry. Read the effective patched part and the active configuration. Expose small optional integrations for supported versions. An absent integration must leave unrelated features usable.
3. **Share evaluations across scenes.** A finding records the affected part or stage, observed value, expected requirement, context, severity, source and a way back to the fix. The editor predicts, the simulator measures and the log records. Never carry a stale prediction into the flight log as fact.
4. **Read first, then preview, then commit.** Begin with diagnostic and navigation features. Add mutations only via supported owner APIs. Verify undo, symmetry, reloading and exact financial effects before exposing a shortcut. Keep the original expert path available.
5. **Prefer small upstream changes.** Use configuration and public extension points first. Propose missing hooks upstream where appropriate. Isolate unavoidable version-specific work, pin its supported versions and disable it safely on mismatch. Track model, texture, sound and code provenance before distribution.
6. **Protect frame time and saves.** Respond to relevant changes, coalesce editor recalculations, and update only visible dynamic values. Avoid persistent copies of other mods’ data. Test part cloning, docking, debris, warp, scene teardown, same-build saves and interrupted writes.

## Release scorecard

Compare the same scenes with and without Unified on the same machine. These are proposed release criteria, not measured results.

| Dimension | Evidence to collect | Pass condition |
|---|---|---|
| First run | Record every prompt and required decision through the first launch | No repeated setup or unknown modal. Explain optional disk use, graphics cost and restart requirements before consent. |
| Discoverability | Have a stock player and an RO veteran attempt the same three missions | A newcomer can solve the seeded failure from the game. The veteran can reach every previously available expert action. |
| Clutter | Count visible rows, independent windows, persistent buttons, clicks and covered craft area for identical tasks | No extra permanent HUD or toolbar item. Fewer visible rows on crowded reference parts. One explanation per cause. |
| Accuracy | Save expected and actual stage state for success, failure, recovery and unsupported cases | No false “ready” claim. Every hard warning agrees with its owner. Missing data remains explicitly uncertain. |
| State integrity | Compare pristine saves and selected game data before and after cancel, undo, reload, simulation and recovery | No unexplained resource, mass, research, queue, reliability or currency changes. |
| Performance | Record cold and warm startup, editor response, median and 95th percentile frame times, stalls, allocations and peak memory on matched runs | No recurring whole-vessel scan while idle. Investigate any reproducible regression over 5% in the default integration. Report graphics cost separately. |
| Visual continuity | Fixed camera captures plus moving passes at dawn, noon, dusk and orbital night, IVA, ascent, eclipse, lunar approach and reentry | No duplicate effects, clipping, terrain jumps, unreadable controls or abrupt unexplained transitions. Repeat at a site excluded from tuning. |

## Delivery priorities

**First playable build** covers catalog, engine and tank, report and one recoverable sounding rocket.
**Career preview** adds multi-stage checks, R&D, tooling, simulation and an orbital launch.
**Expansion candidate** completes the coast and restart, return, first lunar route, consistent hardware and environment, accessible defaults and tested upgrades.
**After that** extend coverage to harder missions, specialist trajectories, additional aircraft, further engine eras and the outer Solar System using the same acceptance tests.

Keep the [integration map](Integration.md), exact profile versions, reproducible fixtures, before and after captures, failures and known limits beside the implementation. A milestone stays open until the evidence covers the whole mission.
