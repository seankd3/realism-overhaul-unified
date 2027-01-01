#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "${1:?Pass the compiled ROUnified.dll}" "$work/ROUnified.dll"
mcs -r:"$work/ROUnified.dll" -out:"$work/catalog.exe" tests/HardwareAudit.cs
python3 tests/verify-catalog.py "${2:?Pass ModuleManager.ConfigCache}" "$work/catalog.exe" "${3:?Provide the output CSV path}"
