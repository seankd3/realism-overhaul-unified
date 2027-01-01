# One hardware catalog for Realism Overhaul Unified

**The goal**
A player should be able to select a tank, engine, decoupler, fairing and capsule from five authors and end up with a vehicle that looks deliberately engineered. It should be possible to match paint across the stage without learning five editors. It should also be possible to tell a pressurized service tank from a cryogenic booster tank, a single thrust chamber from a complete assembly, and an early flight article from a later upgrade.

**Keep the differences a vehicle designer would care about. Remove the differences caused by who made the mod.** A white painted stage from one pack and a white painted fairing from another should read as the same paint under the same sunlight. An insulated tank, a bare aluminum stage and a charred heat shield should remain visibly different.

The [0.2 build](../README.md) applies the first naming and attribution pass. The rest of this document describes proposed changes. The build keeps every part ID, model, purchase and vessel intact. Consolidating catalog tiles and standardizing paint across authors are separate tasks.

## What the reference installation actually contains

The [RP-1 Express profile](../evidence/career-list.txt) produced 1,277 part records after ModuleManager. The [audit](../evidence/catalog.txt) selects 984 categorized candidates. Of these, 38 share 19 identical title pairs and 21 titles contain “deprecated.” Among the 984 descriptions, 983 match a colored source-mod credit pattern. That is a remarkably consistent opportunity to clean up part cards while keeping credits available.

The same pool contains 176 parts with B9 switching, 172 with stock variants, 93 with the SSTU recoloring interface, 31 with TU variants and 20 with KSP texture switching. These sets overlap. Some switches change physical hardware. They are not all paint selectors.

The candidate filter removes absent, none, hidden and negative categories and explicit TechHidden or RODeprecated flags. It deliberately retains titles that only say “deprecated.” RP-1 filters, search, unlock state and the active game can change what is visible. These are **review candidates**, not a measurement of duplicate icons seen by a player. Model paths alone cannot establish visual quality. Confirm with a loaded game and identical lighting.

### What the first pass addresses

The compiled catalog rules distinguish all 19 repeated title pairs on the RP-1 snapshot and all six on the smaller Retooled snapshot. Compare the [50 changes in the career catalog](../evidence/retooled-0.2/career.csv) with the [16 changes on Retooled](../evidence/retooled-0.2/retooled.csv). Several names describe the model because functional equivalence remains uncertain. The credit pass preserves attribution and removes repeated identical markup on one service bay.

The original loader log shows eight failed attempts to replace the same small-engine diffuse texture. The affected model is KVDvernStock. Four copies on the KTDU-5A and two each on the KTDU-417 and KVD-1 used a 16 × 16 placeholder. The loader can now resolve the old path using the player's 256 × 256 stock image. Neutral-light inspection of seams and UVs remains necessary. The separate Making History monopropellant tank error still needs investigation.

The first editor capture shows two setup dialogs and the RealFuels configuration table overlapping. After dismissing them manually, the old engine menu still showed a nominal operating condition next to an empty supply. The new labels separate **Tank feed** from **Pressure and settling**. The stock right-click menu should have enough room for both.

## 1. Decide what deserves its own tile

| Difference | Default treatment | Example |
|---|---|---|
| Same role, same hardware and behavior, different mesh or pack | One recommended representation after equivalence tests. Alternate appearance where safe. | Two representations of the same booster |
| Same basic design, different mounting or envelope | Family with visibly distinct mount choices and thumbnails. Choose before hovering over the craft. | Radial versus inline solid motor |
| Different number of working engines or different separation sequence | Distinct assembly choice with a clear count or action. | LR87 twin versus single, probe with a decoupler |
| Upgrade with the same physical interfaces | Revision selector, timeline and comparison within the family. | A new pump or propellant configuration |
| Same dimensions, different construction, pressure class, material or tooling | Engineering choice with an explicit consequence preview. | Isogrid versus balloon construction |
| Paint, markings, insulation color or surface finish only | Appearance option with zero gameplay effect. | White, black roll pattern or exposed metal |
| Superseded part | Retire it. Move genuinely distinct behavior onto the new family. | Old LR101 or APAS part |
| Unique capability, interface, historically significant geometry or failure mode | Keep it findable even if it is the only part of its kind. | A staged separation mechanism or an unusual vernier |

**Clean-slate catalog**
Retire duplicate records and obsolete IDs from the curated profile. Update any current recipes, tech nodes, contracts, tooling and test craft that reference them. Preserve unique engineering behavior and attribution. Same-build save and reload must work. There is no support requirement for older vehicles.

## 2. Decisions for the first 19 repeated titles

The [review list](../evidence/same-title.csv) records the actual part IDs, sources, models, attach rules, configurations and modules. These are recommended dispositions, subject to the tests in section 7.

| Matched titles | Proposed catalog treatment | Reason or decisive test |
|---|---|---|
| Algol IB, Algol II, Algol III | One **Algol** family. Choose generation and **Inline** or **Radial**. | Mount models and available controls differ. Illustrate the attachment and compare gimbal, staging and price. |
| Antares I X-254, Antares IIA X-259, Antares III (STAR 31) | One **Antares** family. Preserve all three designations as search terms and present the actual hardware choices for each. | An inline vehicle and a strap-on cluster need different geometry. Verify nozzle alignment and the separation envelope. |
| Castor 1, Castor 2 | One **Castor** family with revision and attachment choices. | Different top nodes and pricing make blind substitution unsafe. Preserve load paths and costs. |
| LR101 | **LR101 Vernier** with a radial and inline thumbnail. | Show pivot, permitted attachment and plume clearance before placement. |
| LR101 (DEPRECATED) | Retire both records. | Route new unlocks and tooling to the correct modern mount. |
| LR87 | **LR87 Twin Assembly** and **LR87 Single Chamber** under the same family. | Current IDs share a title and revision names, but differ in model, mass parameters and price. Show the totals for the selection. |
| Lunar Module Ascent Engine (LMAE), Lunar Module Descent Engine (LMDE) | Two separate families, each with an Apollo integration and a general mount if mechanically distinct. | Test ROCapsules and ROEngines against the actual ascent and descent frames. Preserve clearance, throttle and gimbal. |
| NASA Docking System | **NASA Docking System, End Port** and **NASA Docking System, Side Port**. | Both specify NASADock. One adds animation and different geometry. Test docking direction, hatch access and undocking impulse. |
| Sputnik PS-1 | One **Sputnik PS-1** family with explicit **Satellite** and **Satellite with separation hardware** choices if verified in flight. | The SXT record adds jettison and decouple modules. Verify what separates and what remains attached. |
| Biological Sample Capsule | One experiment with **Radial canister** and **Stack mount** choices. | The two attach rules differ. Verify storage, sample return, power, animation and experiment credit. |
| 1.1/1.78kN Thruster | Display the actual active thrust and mounting envelope. Retain the old title as an alias. | Compare the configurations and physical models. Resolve the disagreement between generic title and nominal descriptions with the effective simulation. |
| RSRM | First candidate for a single production model. | Shared early configuration names and nominal motor mass justify comparison. Check every segment, radial joint, thrust curve, propellant load, thrust transform, gimbal, aero and recovery. |
| RD-0410 | Second candidate for one recommended model. Present propellant configurations inside it. | The two records share several configurations but differ in geometry and jettison modules. Confirm shroud behavior and tank integration first. |

### Beyond identical titles

The [second audit](../evidence/related-parts.csv) found 101 groups with different titles and matching model paths. It also found 15 groups of RealFuels engines with different titles and matching configuration names. A part may appear in both lists. These are leads for review. A shared mesh can be a placeholder, and a shared revision can power very different assemblies.

| Example | What the player should see | Why |
|---|---|---|
| Procedural Fairing and Procedural Fairing (Recolorable) | One fairing with a finish picker before placement | The same job, connector, mesh and tooling definitions make this a good first trial. |
| Baby Sergeant | One family with **Single**, **3 motors** and **11 motors** | Show total thrust, wet mass and footprint. Never present a cluster as a cosmetic variant. |
| AJ-260 | Short and full-length rows, each showing angled and flared nozzle thumbnails | Compare the actual thrust direction and exhaust clearance before placement. |
| LR91 | **Single vernier** and **Four verniers** with a bottom-view inset | A side view can hide a meaningful control difference. Check each revision separately. |
| APAS 89/95 | Active and passive ends with a compatibility diagram | A shared mesh cannot tell the player which mechanism engages. |
| Fuel cell and liquifier | Separate jobs in Power and Thermal, with input and output icons | Lookalike machinery with different resource flows must stay easy to distinguish. |

### The first proposed consolidation

Search **fairing**. Pick **Procedural Fairing** once. The extended stock part card shows the last used pattern and a strip of alternatives. Selecting **Atlas** offers **Original** and **Custom colors** on the same row. **White** stays available as a fixed finish. **Custom** without a pattern remains its own option. The player never has to remember which version supports paint.

The [audited variant keys](../evidence/fairings.csv) cover 17 fixed finishes and 13 recolorable finishes. Twelve pairs share a key stem. That gives **18 pattern choices** if the pairs match visually. Compare the two Atlas variants under fixed lighting and with the seam on the camera side. Verify stripe placement, normal direction, weathering scale, specular highlights and the nose transition. Split a pair if its artwork differs meaningfully. Keep source keys in the import map for attribution and debugging.

Create one fairing identity with geometry, separation mode and finish stored independently. Map the two sources to this family when building the profile. Change finish in place while preserving the attached payload and symmetry. If the active renderer lacks recoloring, show only fixed patterns.

The [data comparison](../evidence/fairings.txt) checks 14 fields and records including the connector, model, side, hinge animation, decoupling, tooling and FAR module. Before reducing the visible tile count, build the same shroud both ways. Compare dry mass, price, tooling reuse, payload shielding, drag, hinge travel, panel ejection and persistence. Duplicate the stage, change its diameter, undo, reload and launch. A paint change must never purchase a second tool.

## 3. Give every part the same interaction grammar

Start with one selected part and its familiar context menu. Respond to capabilities, not mod names. A service module and a wing need different values, but the player should recognize the same controls for editing a length, selecting a finish and reverting a change.

| Player choice | Native behavior | Protect against |
|---|---|---|
| Configuration | One selector with the current hardware name, mount preview, availability and change summary | A paint switch that also changes mass, attach nodes or tech |
| Dimensions | Measured diameter, length and thickness with typed units, normal steps, fine steps, snap and independent end sizes where supported | Calling a model scale a measured diameter, or snapping to a neighboring cosmetic ring |
| Construction | Show structure, tank technology, pressure, insulation and material with the effects on mass, volume, heat and tooling | Describing physical insulation as free paint |
| Contents | Reserved resources, useful volume, compatible mix and a deliberate manual path | Filling an unrelated service tank or distributing twice to symmetry copies |
| Finish | Named zones, material, color, pattern, sheen, markings, scope, preview and revert | Incompatible shader inputs, mirrored text or recoloring hot metal and glass |
| Function | The controls relevant to use, including staging, action groups, deployment and failure state | Removing an expert action because it is rare |
| More information | Extended tooltip, specification sheet, model credits, original ID and pack, supported revisions | Credit banners and internal names crowding out operating limits |

**Implementation.** Write small integrations for stock variants, B9PartSwitch, ROTanks, Procedural Parts, procedural wings, Textures Unlimited, KSPTextureSwitch and Conformal Decals. Query the owner for available changes. Classify each individual option by its effects. B9 can change fuel, nodes or meshes, and a variant can change cost. A selector belongs in Finish only after proving it is cosmetic. Original controls remain available when the semantics are unknown.

**Part cards.** Give each icon a consistent orientation appropriate to the hardware, neutral lighting, background, framing and scale cue. Frame a long booster differently from a tiny valve so both silhouettes are recognizable. Use a measurement, not apparent icon size, for physical comparison. Standardize names, capitalization, engine thrust units, diameter precision, manufacturer fields and historical aliases. Keep one sentence about purpose, one about the important limitation and one optional historical note. Move pack provenance out of the main prose into a consistent credits section. Preserve authorship and license requirements.

## 4. Redesign the tank and structural library first

Tanks occupy much of a rocket’s visible surface and connect the largest number of other systems. Today the reference data includes titles such as “Another Modular Radial Tank” and design choices identified by a parts pack. A new builder should start with the shape and job.

**Choose a shape.** Start with straight body, transition, nose, radial, sphere, torus, service module or landing tank. A cutaway or small silhouette explains the usable space. Catalog search for an old name finds the corresponding shape. A historically specific Atlas tank remains searchable as Atlas.

**Choose how it is built.** Present the structures that fit that shape and the current technology. Show supported diameter and length, pressure requirements, insulation, usable volume, dry mass and tooling. Keep pressure-fed compatibility separate from structural style. A player can compare a conventional structure, integral structure and balloon tank without placing three competing parts.

**Choose how it connects.** Make common interface dimensions available at the joint. “Match below” previews the matching diameter, offset and any required adapter. The gizmo shows actual attachment planes, plus the ring or flange that can hide a seam. Flag a mismatched interstage or a fairing that opens through a solar panel. Never silently stretch a historic capsule or change its thermal envelope.

**Continue through the vehicle.** A procedural fairing inherits the adjacent stage’s pattern origin when requested. A decoupler previews which side retains its hardware. Show actual docking compatibility, not a diameter guess. A wing exposes root, tip, sweep, thickness, control surface and fuel through familiar units. Avionics offer controllable mass and power first. Science exposes experiment conditions, storage and return requirements. Antennas show usable band, pointing and power. Recovery equipment previews stowed and deployed envelopes.

## 5. Make the finishes work across authors

### A material library with measured references

Build a small neutral test hangar and a reference vehicle from several packs. Save the camera, exposure and lights. Start with painted warm white, dark roll-pattern paint, brushed aluminum, polished steel, titanium, orange foam, dark thermal protection, gold and silver insulation, dark rubber, glazing and solar cell glass. Keep reference swatches and a small sample assembly for each. Use the same identifiers across the editor, icons and rendering integrations.

| Material | What stays consistent | What is unique to the part |
|---|---|---|
| Painted metal | Base color under neutral light, reflectance, sheen range and normal strength | Rivets, seams, curvature, stencil and fabrication detail |
| Bare metal | Metal response, brush direction convention and highlight width | Welds, forming marks, alloy and heat exposure |
| Foam and insulation | Roughness range, physical scale of pores and folds | Wrapping pattern, actual insulation, fasteners and cut lines |
| Foil blankets | Specular behavior, crease scale and believable seams | Fastening tabs, overlap, coverage and mission-specific layout |
| Glass and solar arrays | Angle response, cell spacing reference and emissive rules | Window thickness, coating, busbars and panel deployment |
| Nozzles and shields | Cold material separate from emission, heat tint and ablation | Chamber construction, cooling channels, burn and reentry state |

**Texture authoring.** Normalize color space, surface response, normal conventions, channel packing, tint masks, decal blending, mip behavior and UV scale per shader. Convert roughness and smoothness deliberately. Keep rendered highlights and heavy ambient shading out of base color where dynamic lighting already provides them. Calibrate against one reference material in the target renderer. Matching numeric RGB across different shaders is insufficient. Test both sunlit and shadowed surfaces.

Use physically scaled tiling for large barrels. Give small functional markings enough resolution to remain legible. Keep panel widths, weld lines, fasteners and warning labels in plausible world units as a procedural tank stretches. Change repetition or panel count instead of stretching normal maps. Match texture sharpness across neighboring pieces at normal camera distance. Use appropriate mipmaps, compression, shared material sets and texture budgets for each viewing distance. A small antenna does not warrant the same unique texture budget as a capsule.

**Common paint zones.** Body, upper band, lower band, frame, trim, insulation and markings. Store a semantic role, not a raw texture slot. On an engine, body might map to a painted housing. Hot bells, transparent windows, solar cells, heat shields, foil and warning decals are protected by default. Offer “This part,” “Symmetry,” “Stage” and “Vehicle.” The preview lists skipped zones and parts. One undo restores the whole change. A model with no safe mask keeps its original appearance and says why.

**Liveries.** Provide a small set of coordinated recipes such as clean test article, black-and-white tracking pattern, exposed aluminum and insulated cryogenic stage. Place patterns in vehicle coordinates so a longitudinal stripe crosses a tank, interstage and fairing without flipping or restarting. Handle tapered transitions, rotating fairing halves, mirrored symmetry, resizes, separation and different UV seams. Keep vehicle markings readable on mirrored parts. Offer historically accurate finishes without forcing them onto a custom vehicle.

**Worked example.** Select a mixed-author booster tank, interstage and procedural fairing. Choose a white body with two dark tracking bands and preview it across the stage. Their whites match, the bands meet at the joint and the width stays constant after lengthening the barrel. A metal engine mount stays metal. The upper stage remains untouched. The preview names an unsupported adapter. Apply, undo, redo, save, reload and separate the fairing. Neither physics nor part identity changes.

## 6. Triage assets by the work each one needs

| Condition | Work | Sign-off |
|---|---|---|
| Good geometry, different naming or controls | Catalog metadata, aliases and a native control binding | Find it under old and new terms. Operate it with stock input and confirm persistence. |
| Good mesh, incompatible finish | Shader calibration, authored masks, material and normal corrections | Compare a mixed stack in VAB, at dawn, in direct sun, at the terminator and in shadow. |
| Good silhouette, poor fit | Adjust the mount or supply a physical adapter if appropriate. Recheck colliders and nodes. | No gap, clipping, floating ring or unintended movement of neighboring parts. |
| Distorted UVs, coarse geometry or baked lighting that cannot be corrected cleanly | Re-author the necessary maps or mesh with appropriate permissions. Preserve functional transforms. | Test animations, gimbal range, exhaust, doors, hatches, collision and every supported variant. |
| Different hardware serving a genuine niche | Retain and bring up to the common quality standard. | A player can explain the different job from the title and tooltip. |
| No safe modification or redistribution path | Use runtime metadata or configuration when permitted. Keep optional external dependencies separate. | Track author, license, required credit, source, changes and distribution status per asset. |

For each family keep one reviewed record of original IDs, aliases, mount interfaces, supported revisions, gameplay differences, visual defects, material roles and compatibility tests. Use data for the exceptions. A mesh path or common display name never decides the result automatically.

## 7. Pilot and sign-off

1. **Scout and Atlas.** Resolve the Algol, Castor, Antares and LR101 mount choices. Make the LR43/LR89 family easy to find. Build a radial cluster and an inline stack. Compare nodes, costs, symmetry, control and exhaust.
2. **Titan.** Distinguish the two LR87 assemblies. Make an RO tank, mount, interstage and fairing share one finish. Change diameter, revision and livery independently. Confirm no unexpected changes in mass or entry price.
3. **Lunar Module.** Fit both sets of ascent and descent engines to the frames they were intended for. Check panel clearances, foil boundaries, nozzles, landing gear, center of mass, throttle and ascent separation.
4. **Payload and docking.** Test both Sputnik builds, both sample containers and both NASA docking ports. Compare deployment, experiment credit, shielding, electrical load, docking standard and collision.
5. **Expand by family.** Apply the same review to solid motors, nuclear engines, service modules, RCS, antennas, solar panels, heat shields, wheels, procedural wings, crew interiors, ground equipment and launch towers.

For each pilot, compare fresh placement with a saved and reloaded Unified vehicle. Check part and variant ID, center of mass, colliders, attachment, fuel flow, decoupling, thermal and aerodynamic behavior, thrust, mixture, TestFlight history, tooling and build cost. Verify performance at icon size, normal editor distance and close inspection. Capture the selected and unselected state, multiple UI scales, and a full flight. Visual changes must not cause gameplay changes. Any deliberate balance change receives a separate explanation and test.

**Release criterion**
A new player can choose a part by its job and distinguish every meaningful alternative before placement. The same build must preserve a tuned vehicle across sessions. The vehicle should look like it came out of one workshop even when the catalog credits a dozen authors.
