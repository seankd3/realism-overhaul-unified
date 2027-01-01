#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# Compile the game-independent code together so name and dependency conflicts
# surface here, even while the integration assemblies are unavailable in CI.
mcs -target:library -out:"$work/UnifiedCore.dll" \
    plugin/{Supply,EngineSearch,Hardware}.cs terrain/*.cs engineering/*.cs missions/*.cs
for suite in Supply Search Hardware TileSelection TileCache SunVisibility FillPreview RestartPlan SoundingObjective AirSample BeaconObjective FirstFlights; do
    mcs -r:"$work/UnifiedCore.dll" -out:"$work/$suite.exe" "tests/${suite}Tests.cs"
    mono "$work/$suite.exe"
done
