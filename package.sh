#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
./build.sh "${1:?Pass the Retooled game path to build and package}"
version=$(sed -nE 's/^\[assembly: AssemblyVersion\("([0-9]+\.[0-9]+\.[0-9]+)\.0"\)\]/\1/p' plugin/Editor.cs)
test -n "$version"
out="dist/RO-Unified-Retooled-$version.zip"
dll=build/retooled/GameData/ROUnified/Plugins/ROUnified.dll
mkdir -p dist
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
files=(GameData/ROUnified/Plugins/ROUnified.dll GameData/ROUnified/Localization/en-us.cfg GameData/ROUnified/Propellant.cfg GameData/ROUnified/Sounding.cfg GameData/ROUnified/Tank.cfg)
for file in "$dll" "${files[@]:1}"; do test -s "$file"; done
mkdir -p "$work/GameData/ROUnified/"{Plugins,Localization}
cp "$dll" "$work/${files[0]}"
for file in "${files[@]:1}"; do cp "$file" "$work/$file"; done
(cd "$work" && zip -Xq mod.zip "${files[@]}")
unzip -t "$work/mod.zip"
mv "$work/mod.zip" "$out"
sha256sum "$out"
