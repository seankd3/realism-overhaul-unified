"""Check the generated KSP fixture offline. Optionally verify installed modules.

    python3 tests/check-sounding-vehicle.py
    python3 tests/check-sounding-vehicle.py --cache path/to/GameData/ModuleManager.ConfigCache

Use --cache - to read a cache over stdin. No launch or flight results are inferred.
"""
import argparse
import math
from pathlib import Path
import re
import runpy
import subprocess
import sys


def require(ok, message):
    if not ok:
        raise ValueError(message)


def check(text):
    header, *parts = text.split("\nPART\n")
    require("type = VAB\n" in header and "vesselType = Probe" in header, "Expected a VAB probe")
    require(len(parts) == 9 and all(p.startswith("{\n") and p.strip().endswith("}") and
                                    p.count("{") == p.count("}") for p in parts), "Expected 9 parts")

    def fields(i, key):
        return re.findall(r"^\t" + key + r" = (.+)$", parts[i], re.M)

    def field(i, key):
        values = fields(i, key)
        require(len(values) == 1, f"Expected one {key} on part {i}")
        return values[0]

    def vector(i, key):
        return tuple(map(float, field(i, key).split(",")))

    ids = [field(i, "part") for i in range(9)]
    require(len(set(ids)) == len({field(i, "persistentId") for i in range(9)}) == 9,
            "Duplicate part identity")
    require([p.split("_")[0] for p in ids] ==
            ["probeCoreHex.v2", "parachuteSingle", "sensorBarometer", "Decoupler.0",
             "solidBooster1-1Small"] + ["basicFin"] * 4, "Wrong craft parts or root")
    sampler = "\tMODULE\n\t{\n\t\tname = ROUAirSampler\n\t\tarmed = True\n\t}"
    require(text.count("\tMODULE\n") == 1 and sampler in parts[2] and "sealedSample" not in text,
            "Expected only the armed, empty barometer module")
    parents = [None, 0, 0, 0, 3, 4, 4, 4, 4]
    positions = [vector(i, "pos") for i in range(9)]
    for i, parent in enumerate(parents):
        children = [ids[j] for j, p in enumerate(parents) if p == i]
        require(sorted(fields(i, "link")) == sorted(children), f"Broken links on {ids[i]}")
        stage = {1: 0, 3: 1, 4: 2}.get(i, -1)
        require(int(field(i, "istg")) == stage and int(field(i, "sqor")) == stage and
                int(field(i, "sidx")) == (0 if stage >= 0 else -1), f"Bad staging on {ids[i]}")
        require(field(i, "attRot0") == field(i, "rot"), f"Bad attachment rotation on {ids[i]}")
        if parent is not None:
            offset = [a - b for a, b in zip(positions[i], positions[parent])]
            require(math.dist(offset, vector(i, "attPos0")) < 1e-6, f"Bad offset on {ids[i]}")
        if i == 2 or i >= 5:
            require(field(i, "attm") == "1" and field(i, "srfN") == "srfAttach," + ids[parent],
                    f"Detached surface part {ids[i]}")
        else:
            require(field(i, "attm") == "0" and positions[i][0::2] == (0, 0) and
                    vector(i, "rot") == (0, 0, 0, 1),
                    f"Off-axis part {ids[i]}")

    def joint(i, node, other):
        prefix = node + "," + ids[other] + "_0|"
        matches = [s for s in fields(i, "attN") if s.startswith(prefix)]
        require(len(matches) == 1, f"Missing {node} joint on {ids[i]}")
        return positions[i][1] + float(matches[0].split("|")[1])

    for upper, lower in ((1, 0), (0, 3), (3, 4)):
        require(positions[upper][1] > positions[lower][1] and
                abs(joint(upper, "bottom", lower) - joint(lower, "top", upper)) < 1e-6,
                f"Misaligned joint below {ids[upper]}")
    require(vector(2, "attPos0") == (0, 0, -0.41) and vector(2, "rot") == (0, 0, 0, 1),
            "Barometer must face out from the probe")
    directions = set()
    for i in range(5, 9):
        x, y, z = positions[i]
        a, b, c, d = vector(i, "rot")
        require(a == c == 0 and math.isclose(b*b + d*d, 1, abs_tol=1e-7) and
                math.dist((x, z), (0.40132 * (b*b - d*d), 0.40132 * 2*b*d)) < 1e-6 and
                y == positions[5][1] < positions[4][1], f"Misplaced or reversed fin {ids[i]}")
        directions.add((x, z))
        require(set(fields(i, "sym")) == set(ids[5:]) - {ids[i]}, "Broken fin symmetry")
    require(len(directions) == 4 and all((-z, x) in directions for x, z in directions),
            "Expected four evenly spaced fins")


def check_cache(cache):
    records = runpy.run_path(str(Path(__file__).with_name("check-patches.py")))["records"]
    installed = dict(records(cache.replace("\r\n", "\n")))
    required = {
        "probeCoreHex_v2": ["ModuleCommand", "ModuleDataTransmitter", "ModuleFuelTanks"],
        "parachuteSingle": ["RealChuteModule"],
        "Decoupler_0": ["ModuleDecouple"],
        "solidBooster1-1Small": ["ModuleEnginesRF", "ModuleEngineConfigs", "ModuleFuelTanks"],
        "basicFin": ["FARWingAerodynamicModel"],
        "sensorBarometer": ["ModuleEnviroSensor", "ROUAirSampler"],
    }
    for part, modules in required.items():
        for module in modules:
            require(installed.get(part, []).count(module) == 1, f"Expected one {module} on {part}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", help="ModuleManager.ConfigCache file or - for stdin")
    args = parser.parse_args()
    generator = Path(__file__).with_name("make-sounding-vehicle.py")
    try:
        check(subprocess.check_output([sys.executable, str(generator)], text=True))
        print("9-part fixture passed. Stages 2/1/0, attachments, fins and empty armed sampler checked.")
        if args.cache:
            cache = sys.stdin.read() if args.cache == "-" else Path(args.cache).read_text(encoding="utf-8-sig")
            check_cache(cache)
            print("Required part modules found in cache.")
    except (OSError, ValueError) as error:
        raise SystemExit(str(error))
