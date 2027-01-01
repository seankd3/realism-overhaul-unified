# Realism Overhaul Unified

A community expansion for Kerbal Space Program Retooled. Build a launch vehicle from one coherent parts catalog, fly it with familiar Kerbal controls and learn from the engineering decisions that shaped the mission.

Realism Overhaul and RP-1 are the starting point for the simulation and the career. Unified is an independent project in early development. It has no affiliation with the game publisher or official status with those teams.

## Design commitments

- **Start fresh.** Target Retooled on Unity 6 and new campaigns. Retire obsolete part identities and conflicting controls. Previous saves, craft, patches and classic KSP are outside the support target.
- **Keep the rocket in view.** Use the stock part list, right-click menus, staging stack, Engineer’s Report, flight instruments and facilities. Give each operation a single home.
- **Build a collection with a common art direction.** Choose parts by function, compare meaningful variants and carry a finish through a stage. Preserve differences in construction, age and materials.
- **Keep the simulation honest.** The engine, tank and career systems remain authoritative. A player should be able to trace a warning back to the affected hardware.
- **Ship complete missions.** Prove a design in a running game from the first part placed to the recovery report.

The first milestone is a sounding rocket designed, built, flown and recovered in a new game. Development builds are for isolated installations only. Game files and third-party content are supplied separately.

## Development build 0.3

**Bring the air back.** Place a barometer on the section you plan to recover. Switch **Air sampler** to **Armed** in the editor. During atmospheric flight the instrument seals its first sample at or above 30 km above sea level. Bring the same barometer home. The first successful return gets a report in the stock message system with the measured altitude and pressure. Losing the instrument loses its sample.

Start a new game for the report. The target is Earth. A Kerbin sandbox offers a separate practice run. The optional sampler is a passive instrument. It defaults to off, requires an active physics simulation and never pays science or funds. Existing barometer experiments work independently.

The native plugin works inside KSP. Search for an engine by configuration, open its stock right-click menu and compare **Tank feed** with **Pressure and settling**. The first checks connected resources. The second comes from RealFuels. **Engine setup** opens the configuration table on request. **Engine details** folds secondary readings away. The Engineer’s Report identifies empty and disconnected feeds.

A feed check covers the connected craft in the editor. It cannot guarantee ignition, predict sharing after staging, subtract residuals or certify a restart. Pressurants with positive density are checked for availability separately from the main mixture. Intake and alternate supply modes require manual checks. Mixture differences over 2% are advisory.

On standard presets new games default to manual engine setup and skip two redundant mod introductions where supported. Set `quietNewGames = false` in `GameData/ROUnified/Propellant.cfg` before startup to opt out. Custom presets retain their preferences.

The catalog pass distinguishes mounting, chamber count, separation and crew capacity on known English records. It also preserves author credit in quieter part descriptions. Three RO engines can use a missing diffuse map from the player's own stock installation. The plugin adds no texture files.

## Follow the expansion

| Player goal | Design and verification |
|---|---|
| Fly a complete mission | [Four flights from the Cape to the Moon](docs/Missions.md) and [planned acceptance cases](missions/acceptance.csv) |
| Build a vehicle with consistent hardware | [Catalog and materials](docs/Parts.md), [family and finish mappings](catalog/README.md) and [reference title audit](evidence/retooled-0.2/career.csv) |
| Visit real worlds | [Planet art direction](docs/Worlds.md), [body coverage](worlds/coverage.csv) and [measured texture sizes](evidence/world-maps.csv) |
| Fly without a wall of windows | [Stock controls and interaction design](docs/Player-experience.md) |
| Help build Unified | [Roadmap](docs/Expansion.md), [integration map](docs/Integration.md) and [build and test instructions](CONTRIBUTING.md) |

The family mappings, four missions and world rendering plan are design targets. The current build does not include an RSS installation, replacement career, new planetary artwork or a complete vehicle paint system.

[First flight engineering tests](docs/First-flights.md) connect the mixture preview and warning logic to synthetic recovery and orbital scenarios. The same guide covers the offline fairing picker, material capture, planetary tile cache and eclipse model.

[Retooled 0.2.0 test results](evidence/retooled-0.2/README.md) include the observed engine, part and texture checks, and what remains untested.
