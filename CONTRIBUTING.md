# Building Unified

Start with an isolated copy of KSP Retooled and a new game. The current development target is 1.13.0.11134 on Unity 6000.7.0b11, Direct3D 11. A new design can replace a part identifier or workflow. A player must be able to save, quit and resume within the same build.

## Work together on one flight

For the first flight, recover a recorder that reached 30 km above Earth sea level. See [Missions](docs/Missions.md) for the exact proposed test. A feature earns a place in the game by contributing to a playable journey. A passing data check is useful well before a feature is playable. Report those results separately.

| Workstream | First deliverable | Prove it with |
|---|---|---|
| Runtime and distribution | One Retooled profile with a repeatable fresh install | Two cold starts, dependency inventory and a successful new save |
| Parts and materials | One fairing with fixed and recolorable patterns | Change livery, compare cost and mass, reload and separate |
| Vehicle engineering | One engine configuration and tank fill workflow | Empty, locked and incompatible feed cases, then undo and redo |
| Program and research | Recovery objective, new guidance research and a second build quote | No duplicate award on reload, simulation or repeated recovery |
| Flight and recovery | One staged warning, one recovery report and return to the editor | An intentional failure followed by a corrected flight |
| Planet data | Matched elevation, land cover and coast for the Cape | Ground, low air and orbital captures at the same coordinates |
| Rendering and effects | One owner each for light, clouds, water, terrain, exhaust and entry | Moving ascent and a separate matched-camera quality comparison |
| Interfaces and learning | Stock part menus, report, staging and KSPedia | New player can locate a feed fault, fix it and launch without rearranging windows |
| Performance and verification | Reproducible mission fixtures, timings and review | A repeatable baseline, a failed case and independent reproduction of the fix |

Begin independent work in separate branches with explicit file ownership. Keep a single integrator for shared plugin lifecycle, data formats and releases. A change to an engine or part contract includes the affected editor, mission and save checks. Serialize game launches on each graphics device. Keep the previous measurement when a new run fails.

## Checks

Run `./tests/run.sh` with Mono, then `./tests/check.sh` with Python 3.10 or newer. These checks work without game files. The plugin build uses Mono’s .NET Framework 4.7.2 references and the installed game assemblies.

```sh
./package.sh "/path/to/KSP Retooled"
```

Extract the ZIP at the root of a disposable Retooled instance with ModuleManager, Realism Overhaul and RealFuels already working. The plugin provides editor integration. It does not install its dependencies. After a complete startup, verify the effective configuration.

```sh
python3 tests/check-install.py "$KSP"
python3 tests/check-patches.py "$KSP/GameData/ModuleManager.ConfigCache"
./tests/audit.sh build/retooled/GameData/ROUnified/Plugins/ROUnified.dll "$KSP/GameData/ModuleManager.ConfigCache" changes.csv
```

The install check uses monodis. The catalog audit expects a supported English RO catalog. The game harness fixtures in tests target a throwaway sandbox named `rou-sandbox`. They edit resources and flow locks. Never use them on a player save.

For the reference RP-1 and RSS analyses, use a local post-patch cache. Supply your own game and data. Keep generated comparison files outside the source tree until reviewed.

```sh
python3 tests/catalog-audit.py "$RSS/GameData/ModuleManager.ConfigCache" /tmp/rou-review
python3 tests/finish-audit.py "$RSS/GameData/ModuleManager.ConfigCache" /tmp/rou-review/fairings.csv
python3 tools/audit-worlds.py "$RSS/GameData" /tmp/rou-review/world-maps.csv
```

## A reviewable change

Describe what changes for the player and what should stay the same. Include the tested game version, profile, scene, steps and observed results. Report unsupported combinations and separate synthetic checks from live flights. For art changes include the same viewpoint, sun angle and exposure before and after. For timing runs report machine, graphics settings, game time and frame distribution.

Keep game assemblies, saved games, full logs, proprietary assets, private paths and third-party downloads out of commits. Link upstream projects and record origin, author, permissions and attribution before any redistribution. This project currently ships original plugin source, configuration, tests and design data.

### Retooled sandbox scenario

The combined graphics and editor scenario expects Firmament 0.10.2, ClickThroughBlocker and Toolbar Controller 0.1.9.15 alongside the RO profile. These are test conditions. The standalone catalog checks do not require them. Use a private working directory with the test installation under `instances/retooled` and an empty `run/retooled` directory. `python3 tests/make-ro-fixture.py` creates two three-part fixtures from the local Kerbal X example. It writes only the two named test craft in that instance. Use the KSP harness to enter a new standard sandbox named `rou-sandbox`. Complete the stock welcome tutorial. Leave the mod dialogs alone.

Run `tests/vab.csx`, `tests/check.csx` and `tests/pressurant.csx` in that order. The first records the space center visit. The next examines an LR-89 with synthetic tank states, then the last loads a WAC-Corporal to exercise nitrogen. These fixtures test editor feedback, not vehicle fit, actual plumbing or flight. Run the checks on the resulting logs and captures.

```sh
python3 tests/verify-editor.py run/retooled instances/retooled/KSP.log
python3 tests/verify-verniers.py run/retooled instances/retooled/KSP.log
python3 tests/verify-pressurant.py run/retooled
```

The vernier test specifically expects an installation with the broken RO links and the original retired stock DDS present. A profile with an upstream fix needs a separate noninterference test.

### Sounding instrument and recovery

Use the Retooled sandbox dependencies above. Keep each test instance at `instances/<profile>` and create a private `run/03` folder next to `instances`. Install the packaged plugin before starting the game. Run the fixture generator above, or copy only the generated `Propellant test.craft` from an identical test install. Use a new English standard sandbox with a unique name beginning with `rou-flight`. Finish the stock introduction. The harness writes a two-part capsule into this save, changes the vessel position and creates `sample.sfs` and `after-return.sfs`. Keep it out of player saves.

From the space center, run these harness snippets in order.

1. [World inventory](tests/world-inventory.csx) records actual bodies, parents and home dimensions. On RSS, check the resulting CSV with `python3 tests/verify-world-inventory.py run/03/<save>-bodies.csv`.
2. [Launch](tests/sounding-flight.csx) mounts the armed barometer on a capsule and records the pad state.
3. [Sample](tests/sounding-sample.csx) moves the capsule to 27.5 km, then 32 km with the game position tool. The instrument receives live physics values. The harness saves the falling capsule and reloads it to verify the measurement survives.
4. [Return](tests/sounding-return.csx) places the capsule above water, waits for a splashdown and requests recovery through KSP. It checks for a single first-return notice and saves the result.
5. [Reload](tests/sounding-reload.csx) reopens the completed save and verifies the same receipt and a single inbox entry.

Run the checks against the same installation, save and game log. Set `body` to `Earth` for RSS or `Kerbin` for a sandbox rehearsal.

```sh
python3 tests/check-patches.py "$KSP/GameData/ModuleManager.ConfigCache"
python3 tests/verify-sounding.py run/03 "$KSP/saves/$save" "$KSP/KSP.log" "$body"
```

This isolates the sampler, save system and recovery event. A powered launch, parachute deployment, RP-1 simulation and program progression each require separate evidence.

### Powered flight trial

Use `python3 tests/check-sounding-vehicle.py --cache "$KSP/GameData/ModuleManager.ConfigCache"` after the first load. In a disposable instance generate the uncrewed vehicle with `python3 tests/make-sounding-vehicle.py > "$KSP/Ships/VAB/Sounding.craft"`. Reserve that filename for the fixture. Use a separate, new sandbox with a name beginning in `rou-flight` and ending in `-powered`. From the space center run [sounding-powered.csx](tests/sounding-powered.csx) with a timeout of at least 465 seconds. This is a separate flight using ordinary physics and staging. The harness requests ignition, separation and RealChute activation and records actual canopy state, part count, pressure sample, altitude, speed and thrust to CSV. Review the trajectory, screenshots and recovery save before drawing conclusions. The generator is a test fixture, not an approved starter craft.
