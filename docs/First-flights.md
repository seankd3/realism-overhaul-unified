# From a launch decision to a flight result

The [native plugin](../README.md) includes the editor, catalog changes and an optional [barometer sampler](../plugin/Sounding.cs). The remaining components are development tools and standalone logic. The tests here use supplied observations. No flight or career reward is simulated by the checks themselves.

## Reproduce the first two mission scenarios

Run `./tests/run.sh` and `./tests/check.sh` from the project root. [FirstFlightsTests.cs](../tests/FirstFlightsTests.cs) exercises two player journeys across the same compiled library.

**Bring the recorder back.** A [tank preview](../engineering/FillPreview.cs) computes one compatible mixture in the available space after reserving other resources. In the test vehicle, the gas allocation is empty. The [feed check](../plugin/Supply.cs) still reports the nitrogen fault, even though the main fuel and oxidizer match. Refill the gas. Fly, capture a qualifying atmospheric sample over Earth and recover it on the same recorder. The [objective](../missions/SoundingObjective.cs) reports success only on the first qualifying recovery. A rehearsal or an altitude reading alone cannot earn credit.

**Hear the beacon.** Plan two burns on one upper stage. The [restart check](../engineering/RestartPlan.cs) identifies insertion as the unsupported burn and ascent as the earlier use of the last start. Try a revision with two starts. On separation, follow the payload by identity. The [beacon objective](../missions/BeaconObjective.cs) ignores a packet received too soon and accepts a complete one after a full revolution since separation, provided the orbit is in band at reception.

RealFuels must supply compatible mixtures, tank utilization and actual ignition semantics. The mission provider must deliver verified flight events, a persistent recorder or payload identity, sample manifests, a consistent body ID and the completed revolution count. Only the program owner can commit funding and research. The next game test must repeat the [acceptance cases](../missions/acceptance.csv) using provider events.

## Inspect a fairing finish

Try a single pattern with its original paint and with editable colors. Remove the recoloring control to see which choices remain.

```sh
python3 tools/fairing-picker.py resolve atlas original
python3 tools/fairing-picker.py resolve atlas custom
python3 tools/fairing-picker.py --without-control SSTURecolorGUI list
```

The [picker](../tools/fairing-picker.py) assumes support unless explicitly excluded. It consumes the [family map](../catalog/fairing.json) and resolves a combination to its part, variant and material set. It cannot validate the appearance of an Atlas stripe.

In the disposable Retooled sandbox, run [materials.csx](../tests/materials.csx) inside the editor. From the project root run `python3 tools/check-materials.py run/retooled/materials.csv`. The capture records prefab shader and texture bindings, including inactive renderers. Missing part records and prefabs are reported separately. A small image might be an intentional constant mask. Confirm suspicious readings on a placed vehicle with the actual active variant before changing artwork.

## Follow the coast under moving light

The [tile cache](../terrain/TileCache.cs) resolves a requested [sample](../terrain/README.md) against the nearest available ancestor on the same body and layer. Preserve root coverage under memory pressure. The budget counts raw payload bytes only. It excludes GPU resources and bookkeeping. Entries are shared read-only by convention. Integrate storage and uploads on a single owner thread.

The [visibility model](../terrain/SunVisibility.cs) computes a continuous solar fraction for a single foreground disc with a uniformly bright Sun. Supply apparent angular radii and separation in radians. It is a small-angle reference. Foreground ordering, additional occluders, atmosphere, lighting integration and actual streaming belong to the [world renderer](Worlds.md).
