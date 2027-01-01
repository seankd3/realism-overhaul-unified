# Planetary tile selection

This standalone CPU prototype covers one surface sample in the [world plan](../docs/Worlds.md). It has no game dependencies, assets, streaming, blending or rendering. The adjacent [in-memory cache](TileCache.cs) stores available payloads. Neither component changes terrain or collision.

`TileSelection.Select` takes a spherical radius in metres, latitude and east longitude in degrees, camera-to-sample range in metres, vertical field of view in degrees, viewport height in pixels, square tile width in texels and the highest available level (0 through 29). Supply the actual radius and level limit for the body and layer at this location. All measurements must be finite. Dimensions, range and radius must be positive. Latitude includes both poles, and field of view excludes 0 and 180 degrees.

- Level zero has two columns and one row. Each level doubles both counts. X and local U increase eastward from −180°. Y and local V increase southward from the north pole. UV measures fractions from the tile edges before any padding or texture orientation adjustment.
- Longitude wraps into [−180°, 180°). Exact poles use −180° regardless of longitude. Internal edges belong to the east or south tile. The south pole stays in the final row at V = 1.
- A central perspective pixel spans `2 × range × tan(vertical FOV / 2) / viewport height` metres on a plane facing the camera. This estimate ignores obliquity, relief and off-axis distortion.
- Select the coarsest level where `π × radius / (tile size × 2^level)` fits that span, stopping at the available maximum. This north-south spacing also bounds east-west spacing, which shrinks with latitude. A capped result can remain visibly coarse.
- Call `request.Resolve(isResident)` with a predicate scoped to the same body and layer. It checks (level, X, Y) from the requested tile up through its root. It returns the nearest resident sample with local UV and spacing adjusted, or null if none is resident. Keep the original request for loading and retain the existing surface on a miss.

With 256-texel tiles, level 3 matches the 4096 × 2048 color dimensions for Earth, Moon and Mars in the [map inventory](../evidence/world-maps.csv). The tests use the recorded radii and nominal equatorial spacing. The Cape example at 28.5° N, 80.6° W uses a hypothetical finer pyramid. At 250 km range, 60° vertical field of view and 1080 pixels high it requests level 9, tile (282, 174). With only the global color level resident it samples level 3, tile (4, 2). Map dimensions alone establish neither registration nor local detail.

Run the standalone checks from the repository root with Mono.

```sh
mcs -out:/tmp/TileSelectionTests.exe terrain/TileSelection.cs tests/TileSelectionTests.cs
mono /tmp/TileSelectionTests.exe
```
