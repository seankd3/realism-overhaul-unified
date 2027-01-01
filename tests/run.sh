#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mcs -out:"$work/test.exe" plugin/Supply.cs tests/SupplyTests.cs
mono "$work/test.exe"
mcs -out:"$work/search.exe" plugin/EngineSearch.cs tests/SearchTests.cs
mono "$work/search.exe"
mcs -out:"$work/hardware.exe" plugin/Hardware.cs tests/HardwareTests.cs
mono "$work/hardware.exe"
mcs -out:"$work/terrain.exe" terrain/TileSelection.cs tests/TileSelectionTests.cs
mono "$work/terrain.exe"
