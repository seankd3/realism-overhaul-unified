#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for suite in plan missions catalog worlds maps picker materials attachments sounding-vehicle; do
    python3 "tests/check-$suite.py"
done
python3 -m compileall -q tests tools
for script in *.sh tests/*.sh; do bash -n "$script"; done
