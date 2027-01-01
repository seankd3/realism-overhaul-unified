# Integration map

This is a coverage checklist for the [expansion plan](Expansion.md). The baseline is the actual [CKAN inventory](../evidence/career-list.txt). Each managed identifier appears in one row. A row assigns a primary integration test, not exclusive ownership of everything the mod does. The two game expansions are outside this count. Hardware, rendering and optional integrations can also participate in other tests.

| Surface | Installed identifiers | What we must verify together |
|---|---|---|
| Install and profiles | RP-1-ExpressInstall, RP-1-ExpressInstall-Graphics-Low, PatchManager, KerbalChangelog | First run, bundled defaults, changelog access, fresh campaign requirements and deliberate opt-ins. No silent edits to another install. |
| Loading and stability | ModuleManager, Harmony2, KSPCommunityFixes, KSPBurst, KSPBurst-Lite, KSPTextureLoader, SerializationFix | Cold and warm starts, dependencies, effective part data, cache decisions, save round trips and failure isolation. |
| Shared libraries | ROLib, ROUtils, CommunityResourcePack, FirespitterCore, FirespitterResourcesConfig, TweakScaleRescaled-Redist | Common units and resource identifiers, valid models, no duplicate modules after patching. |
| Stock menus | ToolbarController, ClickThroughBlocker, CommunityCategoryKit, HangerExtenderExtended | One entry per action, clean toolbars, category discoverability, mouse capture, pinning and camera controls. |
| Program | RP-1, ContractConfigurator, CustomBarnKit, KerbalRenamer, RSSDateTimeFormatter | One date, one commitment, one purchase, consistent crew names and facility limits through reload. |
| World | RealSolarSystem, RSSTextures4096, Kopernicus, KSCSwitcher | Home body, launch latitude, pad alignment, terrain height, map and near-surface continuity. |
| Engines and tanks | RealismOverhaul, ROEngines, RealFuels, ROTanks, SolverEngines, AdvancedJetEngine | Family and revision, mixture, pressure, propellant reachability, throttle and starts. Exercise air-breathing engines separately. |
| Airframes and stages | ProceduralParts, ProceduralFairings, B9-PWings-Fork, B9PartSwitch, ModularLaunchPads, RCSBuildAid | Joint alignment, dimensions, symmetry, clearance, control authority, variants and tooling after undo. |
| Hardware catalog | ReStock, ReStockPlus, SXTContinued, VenStockRevamp-Core, VenStockRevamp-NewParts | Search terms, icons, attachment nodes, obsolete parts and clean campaign availability. Never merge distinct parts solely by title. |
| Moving parts | BDAnimationModules, StagedAnimation, RetractableLiftingSurface, KSPWheel | Deploy, retract, stage and recover after time warp. Match model state, collider and action labels. |
| Guidance and forces | AtmosphereAutopilot, MechJeb2, FerramAerospaceResearchContinued, KerbalJointReinforcementContinued, ModularFlightIntegrator | One guidance owner at a time. Preserve stock controls, aerodynamic overlays, structural loading and autopilot disengage. |
| Mission health | ROCapsules, ROSolar, Kerbalism, Kerbalism-Config-RO, RealAntennas, Skopos | Crew, power, science, data rate, pointing, signal and background simulation agree across vessel switches. |
| Reliability and return | TestFlight, RealHeat, ROHeatshields, RealChute, RealChuteForStock | Ignition failure, heating, ablation, chute state, cause and recovery credit appear once. |
| Surface finish | Shabby, Resurfaced, TexturesUnlimited, TextureReplacer, DepthMask, ConformalDecals | Match part icons, paint, foil, seams, decals, depth masks, reflections and lighting across scenes. |
| Exhaust | Waterfall, SmokeScreen, RealPlume | Check each nozzle, plume ownership, smoke, sound and performance at ignition, altitude, cutoff and relight. |

## Updating the baseline

Run `python3 tests/check-plan.py` after refreshing the CKAN inventory. A new or removed module requires an explicit decision about affected gameplay and tests. Optional additions outside this profile, including Principia and a Firmament renderer experiment, need their own comparison saves. This map records intended coverage. No individual compatibility result follows from appearing here.
