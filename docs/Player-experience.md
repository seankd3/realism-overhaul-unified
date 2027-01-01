# What it should feel like to play RO Unified

**Design proposal for KSP Retooled 1.13 and Unity 6**
The visual reference is the game already on screen. Keep its familiar parts tray, staging stack, portraits, navball, map, space center and slightly ridiculous aerospace bureaucracy. Give the player the precision of a real engineering simulation and the pleasure of discovering it by building something. A player coming from stock should recognize what to do before reading a manual.

The interaction examples below describe intended behavior. Mission values are illustrative, not measured vehicle data. The [roadmap](Expansion.md) separates this work into playable releases. The [build notes](../README.md) describe the prototype.

See the [hardware catalog and finishes proposal](Parts.md) for actual repeated titles and cross-pack material rules.

## 1. The first ten minutes

**Before launch.** Install one tested profile. Detect the runtime, game build, rendering API, DLC, existing saves and conflicting providers. A Retooled install can supply assemblies that classic KSP needs as mods. Resolve those dependencies before KSP starts. Offer to create a new instance, list what will change and leave the original intact. A failed dependency check should say what feature is affected, what was found, and exactly which package or version resolves it.

**First boot.** Preserve the loading screen. Show the actual step, such as compiling parts or building the texture cache, and distinguish a slow operation from a prompt awaiting input. Move optional cache, telemetry and visual choices to their appropriate settings with explicit consent. Combine compatible update notes into a single “What’s new” entry. A clean second start should go straight to the title screen. Reproduce the texture-cache interruption and FAR dependency failure as regression cases.

**New Game.** Keep the save name, flag, difficulty button and familiar mode cards. Explain what a program adds in terms of player decisions. Sandbox remains a place to experiment. Offer an introductory flight with a prebuilt rocket and an empty-hangar start. Put settings that affect the simulation in the save, graphics and UI preferences on the machine. Explain changes that are unsafe in an existing career.

**At the Cape.** Begin with a view of the real site, not a stack of dialogs. An optional Gene Kerman message offers a goal, a budget and a button to open the VAB. Wernher can explain a design tradeoff at the first relevant part. Mortimer explains the first meaningful purchase. Use original dialogue. Give each hint a clear dismissal, a way to return through KSPedia and a “skip guidance” choice. Never teach a menu the player has not encountered yet.

## 2. The VAB is the centerpiece

### Finding the right hardware

A catalog tile represents a physical family when its configurations share compatible geometry and attachment behavior. Distinct mounts, gimbals or models with materially different clearances remain identifiable. New parts use a single curated identity per design. Search aliases can include family, exact revision, commonly written designation, vehicle, manufacturer and propellant. A query for a variant must reveal the matching variant on its parent, including whether it is available in this save.

The normal tooltip answers four questions in order. What job is this for? Will it fit? Can I operate it? Can I afford and obtain it? For engines, compare sea-level and vacuum thrust and efficiency in the same order across parts. Give a vacuum-only engine a plain-language warning when considered for liftoff. Keep performance curves, qualification history, manufacturer notes, dimensions and full specifications in extended information.

Selecting an unavailable revision offers “Show in R&D.” The relevant node, requirements and alternatives open with a clear return to the original engine. Preserve search text, scroll position, camera, symmetry and held part. Never substitute a different revision silently.

### What right-click should look like

Use the stock right-click window, its native group arrows, value alignments, sliders, buttons and pin behavior. These tables specify information order, not a new visual skin.

| Engine menu at rest | Tank menu at rest |
|---|---|
| Current configuration and change action | Current construction type and change action |
| Propellant supply or a specific problem | Current contents and usable volume |
| Ignition limit and throttle range | Diameter and length with normal step controls |
| Feed requirement when applicable | Pressure class and compatible fill action |
| Gimbal control when present | Insulation and estimated storage loss when relevant |
| Collapsed performance and advanced controls | Collapsed structure, thermal, finish and advanced controls |

Per engine, keep one authoritative configuration selector. If the user changes the revision, update mass, thrust, mixture, cost and compatibility from the same revision in one refresh. No reset of the camera or scroll position. Cells should retain their width as values change. A one-start engine says “One start” wherever it appears. Show special ground-start rules using their actual ignition source. A rocket without a gimbal has no gimbal section.

Per tank, replace the list of near-identical fill buttons with one context-sensitive action when the target is unambiguous. If two incompatible engines can use it, list them by stage, family and quantity. Offer the existing manual editor for unusual mixes. “Match engine mixture” preserves capacity reservations, service fluids and intentional residuals unless the preview explicitly includes them. Filling a tank must never unlock, tool or purchase it.

### A transaction the player can trust

Consider an engine change from a kerosene mixture to a different fuel pair. First, temporarily highlight the associated tanks and the shared consumers. Show one compact stock confirmation with each change and its consequence.

| Preview item | Required behavior |
|---|---|
| Propellants | List what is removed, added and left reserved. Mark a shared supply. |
| Vehicle | Show changes to mass, volume, thrust, stage performance and balance only when available. |
| Geometry | Outline the affected joints, symmetry copies and any loss of clearance. |
| Career | Separate construction cost, tooling, entry purchase and build time. Never combine a quote with an irreversible purchase. |
| Commit | “Apply to stage” and “Cancel” identify the scope. Second click, escape and partial failure cannot leave a half-changed stack. |

A local tweak should not demand a confirmation dialog. Reserve it for a grouped edit with consequences outside the selected part. Preview the others inline. Keep paid actions in RP-1’s transaction flow. Undo of an editor operation must never imply a refund the owner cannot provide.

### Fewer tedious adjustments

- Offer a diameter snap when two procedural joints are close. Show proposed geometry as a ghost until accepted. Keep inner diameter, outer diameter and attachment rings distinct.
- Let a player type a measurement with units, use small steps or drag the familiar slider. Preserve the last valid value during incomplete entry. Keep camera and hotkeys quiet while typing.
- Refit fairings around the payload with a visible clearance margin. Make interstage separation direction, trapped hardware and tower clearance apparent. Never resize an entire vehicle because a part was attached.
- Use the same finish names for compatible surfaces across a stage. Preview a stripe or paint change on symmetry partners. Preserve custom markings, material restrictions and decals when changing diameter.
- Let the player copy a compatible setup between parts. List skipped values and the reason. Never copy per-part wear, failure history, funds or career progression.

## 3. One Engineer’s Report

Keep stock severity, highlighting and click behavior. Group problems by cause and affected stage. If a shared valve starves four engines, show one row, allow cycling the engines and highlight the valve when proven. Let an expanded row show the source calculation and the next useful action. Never clear a genuine fault simply because the player dismissed a hint.

| Example | Default message | On expansion |
|---|---|---|
| Feed | “Stage 2 has no oxygen feed.” | Highlight the path. Distinguish empty, closed and incompatible tanks only when the flow graph proves it. |
| Guidance | “This stage loses control after separation.” | Show controlled mass versus available avionics, power and separation assumptions. |
| Propulsion | “The planned burn needs another start.” | Show which earlier event used the available ignition, the engine rules and viable revisions. |
| Electrical | “Battery runs out before sunlight returns.” | Show loads, generation assumptions, eclipse window, estimated depletion and uncertainty. |
| Recovery | “The chute will still be stowed at landing.” | Show arming, pressure and altitude conditions with the trajectory assumption. |
| Launch | “Vehicle exceeds the selected pad limit.” | Show current versus allowed value, suitable pads and the consequence of switching. |

Some designs are intentionally odd. A payload can be inert, a reserve can be deliberate, a dropped stage can be uncontrolled. Let the player acknowledge a design-specific advisory. Invalidate the acknowledgement when the controlling inputs change. Never offer “ignore all” for a hard requirement enforced by another system.

## 4. A space program the player can reason about

**Mission Control** holds objectives and the evidence needed to satisfy them. An accepted mission becomes a reference the VAB can consult. If a contract requires a payload in a particular orbit, let the player select it as a design target. Unknown requirements stay blank until the player chooses them. Avoid silently assuming every contract is part of the current flight.

**R&D** explains what each new technology makes possible. For an engine family, show the first available revision, later revisions and the consequences of each, including a regression such as a lost restart capability. Distinguish “researched,” “available to purchase,” “owned,” “tooled” and “flight proven.” A technology icon should lead to the hardware, and the hardware should lead back to the icon. Give historical context in the extended description. Balance new hardware by real mission gaps and gameplay tests across early, middle and late eras.

**Administration** owns strategic choices. Explain program pacing, funding commitments, staff allocation and facility investment in terms of the next achievable objective. A time estimate should identify the bottleneck. If construction can complete before the engine research, show that a larger build team will not move the launch date.

**The Space Center clock** opens the schedule. Show the next meaningful event, its expected date and what is waiting on it. Place construction completion, rollout, experiment results, launch windows, funding and deadlines on one time convention. Filter by mission. Warp should stop for events the player chose and respect existing safety stops. Pausing, changing scenes or loading a save must not schedule duplicate alarms.

**The launch button** keeps its familiar location. In a career it brings the player to the actual available actions for that vehicle. Simulate, submit for construction, inspect an existing build, roll out or launch from the appropriate pad. State which action spends money or time. Make a queued craft a named revision. Editing a copy cannot change the built rocket still waiting at the pad.

**Simulation** uses a clear, persistent stock-style simulation indicator, the chosen starting conditions and the exact design revision. Ending it offers “Return to editor” or “Run again.” Record only the allowed simulation result and leave the real clock, reliability, inventory and crew state to RP-1. An actual launch must be impossible to mistake for a rehearsal.

## 5. Flight without the wall of gauges

Use the current phase to decide which details deserve space. Let the player pin extra telemetry. Never move a control under the pointer because the flight phase changed.

| Phase | Normal view | Reveal on demand or when something changes |
|---|---|---|
| Pad | Stock staging, navball, resources, crew | Pad hold, starting power, pressure, external ignition, clamps, range and clearance |
| Ascent | Stock speed, attitude, altitude and stage | Approaching dynamic pressure or thermal limits, throttle floor, guidance saturation, shutdown cause |
| Separation | Next stage and the existing event cue | Lost power, control, crossfeed, a retained interstage or a required settling maneuver |
| Coast | Map and next maneuver | Eclipse reserve, boiloff, time to attitude acquisition, pointing, signal, remaining starts and propellant state |
| Burn | Maneuver guidance and remaining burn | Start sequence, throttle range, command delay, cutoff reason and measured shortfall |
| Entry | Stock thermal indications, trajectory and attitude | Shield margin, expected blackout, acceleration, parachute conditions and predicted recovery area |
| Surface | Vessel state, crew and resources | Power through local night, communication opportunities, experiments and recovery options |

**Use transitions sparingly.** One short cue when an engine changes state. One notification when the last usable start is lost. Avoid announcing normal conditions every frame or after every warp step. A failed action should respond immediately with the reason near the control. A held input produces one message. Time-critical cues need shape or text as well as color and sound.

**Example of a failed restart.** Before the maneuver the node indicates the engine has one remaining start. Near ignition the propellant state becomes unsettled. The engine menu offers the correct explanation for this installation. If the player fires anyway, use the real outcome and ignition count. Log the actual failure and the preceding state separately. Only attribute the failure to ullage when the simulation confirms it. Offer a link back to the engine and its relevant guidance.

**Automated flight.** A guidance mode needs a visible owner and a familiar disengage gesture. Keep precise MechJeb and aircraft controls available. A warning should distinguish an autopilot deliberately commanding zero thrust from an engine that rejected an ignition. A disabled aid must not secretly keep steering.

## 6. Map, communications, science and recovery

A body’s normal map information should answer “Can I get there, operate there and return?” Extend existing body details with relevant atmospheric, gravity, daylight, terrain and communication information. Selecting a target reveals the right orbit, encounter or landing context. Keep the map readable until a layer is requested.

Use the active trajectory provider for predictions. Keep its time origin, units and reference frame visible. The high-precision path may need its own controls. Preserve them. Avoid simultaneous contradictory orbit lines or a stock burn estimate presented as authoritative for a different model.

Treat an antenna as an engineering decision. Show intended target, band, pointing, power, useful data rate and time to transmit an experiment together. During a scheduled blackout, show the next expected opportunity if known. Separate “cannot steer,” “cannot transmit” and “out of power.” Keep local crew capability and stored programs distinct.

During a long coast, show the first limiting consumable with the conditions behind the estimate. Split crew consumption from equipment consumption. Treat unloaded-vessel behavior as a separate test case. Never promise life-support endurance based on the currently lit face of a tumbling spacecraft.

At recovery, preserve the stock summary. Add only the useful differences from the preceding mission. Show the objectives completed, experiments returned versus transmitted, funds credited, reliability learned and the parts worth revisiting. Reopening the summary should never repeat a credit. For a loss, F3 should distinguish the first failure from the cascade it caused.

## 7. Make the world and the vehicles belong together

### Hardware that feels manufactured

Develop a reference set of a sounding rocket, an early pressure-fed stage, a kerosene booster, a cryogenic upper stage, a capsule, a probe and an aircraft. Review each at icon size, on the pad, through a fairing cutaway and from a close external camera. Set standards for physical dimensions, texel density at normal viewing distances, nozzle interiors, turbopump plumbing, attachment points, foil folds, heat tint, painted surfaces, panel lines, mounting hardware and readable markings.

Use a consistent material response for the same substance. White paint, machined aluminum and multilayer insulation should be recognizable in the VAB, at sunrise and in orbital shadow. Preserve distinctive historical forms. Make optional liveries share the same finish logic and allow clean user-designed vehicles. Check every configuration for floating nodes, duplicate interfaces, z-fighting, missing backs, collider snags, gimbal clipping, fairing penetration and variant-specific exhaust placement.

For catalog gaps, build a matrix of era, intended mission, thrust range, usable pressure environment, propellant, start capability, controllability and available technology. Prioritize a missing capability over a visually similar extra engine. A new engine is incomplete without its model, operating envelope, configuration choices, technical references, sounds, plume, tech placement, tooling implications, reliability integration, searchable names, description and a test vehicle.

### The same planet from ground to orbit

Use the exact Retooled engine first. Establish an unmodified RSS reference, then introduce one Firmament effect at a time. Check the actual geometry and units used by Kopernicus and RSS. Give each scene one owner for terrain, shadows, sky, ocean, clouds, vehicle shading, plume, reentry and post-processing. Make a separate decision for each effect. Existing visuals must stay available while a replacement is being evaluated.

| Shot to reproduce | What should sell the scale | What breaks the illusion |
|---|---|---|
| Cape at dawn | Wet surfaces, low haze, distant coastline, long tower shadows and soft bounce on the rocket | Clouds inside the vehicle, glowing shadows, floating clamps or wrong shoreline height |
| Launch through clouds | A plume tied to real nozzle position, changing expansion, smoke left behind and an intelligible horizon | A second plume, repeated particle sheets, lighting through a solid tower or abrupt cloud layers |
| First orbital sunrise | A thin limb, moving terminator, consistent exposure on metal and correct night-side visibility | A uniform neon ring, black crush, daylight city lights or two suns |
| Map to low orbit | Matching coastlines, cloud patterns, sun direction and body rotation | Terrain, water or atmosphere jumping at the scaled-space transition |
| Lunar descent | Fine relief, grazing shadows, useful scale cues, contact and restrained dust | Tiny repeated rocks, a lit night side, visible tiling, hovering gear or obscured touchdown |
| Mars and the outer system | Body-specific dust, haze, sunlight, surface detail, rings or banding where appropriate | A recolored Earth, invented atmosphere on an airless moon, wrong solar scale or broken eclipses |
| Reentry and splashdown | Flow around the actual vehicle, shield heating, blackout, chute inflation, spray and recovery | Fire through the capsule, clipping canopies, inconsistent event timing or unreadable gauges |

Inspect continuous motion, not just still frames. Record the same path through atmosphere, scaled space and map view at multiple time-warp rates. Test reflections and shadows in IVA and external views. Separate visual weather from physics unless a validated simulation supplies it. Do not silently change winds, heating, drag, terrain elevation or available sunlight to improve a picture.

### Sound, motion and small feedback

Give an engine family a recognizable sequence from the owner’s real state transitions. Distinguish pumps or valves where appropriate, ignition, ramp, steady burn, shutdown and failed start. Clustered engines should not play one perfectly synchronized sample at multiplied volume. Mix at the vessel level, respect KSP sliders, suppress duplicates and test the difference between a camera near a pad, a distant tracking view, an interior and vacuum. Preserve vibration transmitted through the craft where plausible. Keep radio alerts readable without relying on stereo position.

Use existing staging feedback and button sounds. A successful attachment, a rejected edit, a pending quote and an irreversible purchase must feel different. Feedback should follow input immediately. Avoid animation that blocks a second action. A reduced-motion option should suppress decorative shake, flashes and camera drift while leaving the underlying physics and important cues intact.

## 8. Decide what to remove

An integration is only finished when it reduces work or makes a new decision understandable. Keep a reversible record for each change.

| Current friction to look for | Intended result | Condition before retiring the old path |
|---|---|---|
| Multiple windows at startup | One appropriate settings choice or a single actionable compatibility report | Preserve opt-in consent, severe alerts and access to release notes. |
| A second toolbar for settings | Native game settings or a contextual action | Existing actions, bindings and discoverability tested. |
| A parts list full of near duplicates | Families, meaningful filters and aliases | Show mounting choices and the upgrades a player can actually use. |
| Several tank fill commands | One suggested mix plus an explicit choice for ambiguity | Reserved resources, alternate feeds, symmetry and undo verified. |
| Long lists of permanent readouts | Frequently used values plus native foldouts | Veteran can find each moved item and pin what matters. |
| Repeated alerts | A cause, affected parts, owner and possible fix | Independent hazards remain visible. |
| Duplicate launch or simulation windows | One action flow with explicit time and cost | Exact charge, queue, crew, revision and cancellation behavior verified. |
| Conflicting flight panels | Stock primary display with a clear source and optional expert tools | No loss of control mode, prediction precision or telemetry. |

## 9. The final ten percent

Keep a small test save for each recurring failure. Every interaction needs a happy path, a mistake, a recovery and a reload. Test unselected parts, multiple pinned windows, subassemblies, mirrored and radial symmetry, detached stages, keyboard shortcuts while editing, dragging a window over the rocket, closing the game halfway through a preview, switching language and missing optional providers. Pause during a warning. Warp over a scheduled event. Revert a simulation. Switch vessels during an eclipse. Repeat the mission offline.

For every screen, capture the original and the new version at identical size and UI scale. Count visible rows, overlapping controls, clicks, context switches, occupied viewport and input latency. Ask a stock player to narrate the next action without coaching. Ask an RO veteran to accomplish a deliberately unusual design. Keep the confusing moment, the correction and the second attempt in the test record.

**Release bar**
The new player can recover from a mistake using information already on screen. The veteran can build a design the tutorial never imagined. Both get the same physical and career result as the underlying simulation, and neither needs to rearrange the interface at the start of each session.
