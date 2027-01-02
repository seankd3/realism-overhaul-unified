#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
root=${1:?Pass the path to KSP Retooled}
managed="$root/KSP_x64_Data/Managed"
if [[ ! -d $managed ]]; then managed="$root/KSP_Data/Managed"; fi
if [[ ! -f "$managed/KSP.Retooled.Modding.TextMeshPro.dll" ]]; then
    echo "Expected a Retooled installation" >&2
    exit 2
fi
out=build/retooled/GameData/ROUnified/Plugins
standard=netstandard.dll
extra=(-r:UnityEngine.ManagedKernelModule.dll)
mkdir -p "$out"
mcs "${extra[@]}" -sdk:4.7.2 -optimize+ -target:library -lib:"$managed" -r:Assembly-CSharp.dll -r:Assembly-CSharp-firstpass.dll -r:UnityEngine.dll -r:UnityEngine.CoreModule.dll -r:UnityEngine.UI.dll -r:"$standard" -r:"$root/GameData/RealFuels/Plugins/RealFuels.dll" -out:"$out/ROUnified.dll" plugin/*.cs missions/SoundingObjective.cs missions/AirSample.cs engineering/FillPreview.cs
