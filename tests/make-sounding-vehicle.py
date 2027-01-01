"""Print a disposable Retooled sandbox VAB craft. No game files are read or written.

    python3 tests/make-sounding-vehicle.py > /tmp/Sounding.craft
    python3 tests/check-sounding-vehicle.py

Use the LaunchPad and normal staging. Stage 2 ignites the booster, 1 releases
the probe after burnout, and 0 activates RealChute on descent. No autopilot,
flight state or sample is supplied. The installed parts provide their own
RealFuels tanks, engine configuration, command module and parachute settings.
"""
import math
import sys


IDENTITY = (0, 0, 0, 1)


def vector(values):
    return ",".join(f"{value:.9g}" for value in values)


def craft():
    lines = ["ship = Sounding", "version = 1.13.0", "type = VAB", "size = 2,7,2",
             "rot = 0,0,0,1", "missionFlag = Squad/Flags/default", "vesselType = Probe"]
    parts = []
    positions = []
    names = []

    def add(name, offset, parent=None, *, stage=-1, depth=0, rotation=IDENTITY, surface=False):
        # KSP saves dots in place of underscores before the instance suffix.
        index = len(parts)
        names.append(f"{name.replace('_', '.')}_{188200000 + index}")
        origin = positions[parent] if parent is not None else (0, 0, 0)
        positions.append(tuple(a + b for a, b in zip(origin, offset)))
        if parent is not None:
            parts[parent].append("link = " + names[index])
        part = [
            "part = " + names[index], "partName = Part", f"persistentId = {188201000 + index}",
            "pos = " + vector(positions[index]), "attPos = 0,0,0", "attPos0 = " + vector(offset),
            "rot = " + vector(rotation), "attRot = 0,0,0,1", "attRot0 = " + vector(rotation),
            "mir = 1,1,1", "symMethod = Radial",
            f"istg = {stage}", f"dstg = {depth}", f"sidx = {0 if stage >= 0 else -1}",
            f"sqor = {stage}", f"sepI = {1 if depth else -1}", f"attm = {int(surface)}",
        ]
        if surface:
            part.append("srfN = srfAttach," + names[parent])
        parts.append(part)
        return index

    def stack(name, parent, parent_y, child_y, stage, depth):
        child = add(name, (0, parent_y - child_y, 0), parent, stage=stage, depth=depth)
        for here, other, y in ((parent, child, parent_y), (child, parent, child_y)):
            node = "top" if y > 0 else "bottom"
            parts[here].append(f"attN = {node},{names[other]}_0|{y:.9g}|0")
        return child

    # Scaled attach nodes from the Retooled ModuleManager cache. The Mk16
    # mesh uses both scale (0.1) and rescaleFactor (1.6). The hex core's
    # flat face is at -Z, with the sensor's local -Z pointing outwards.
    core = add("probeCoreHex_v2", (0, 15, 0))
    half_core = 0.1875 * 1.2
    stack("parachuteSingle", core, half_core, -0.120649 * 0.1 * 1.6, 0, 0)
    sensor = add("sensorBarometer", (0, 0, -0.41), core, surface=True)
    parts[sensor] += ["MODULE", "{", "\tname = ROUAirSampler", "\tarmed = True", "}"]
    ring = stack("Decoupler_0", core, -half_core, 0.0325, 1, 1)
    booster = stack("solidBooster1-1Small", ring, -0.0325, 2.961952, 2, 2)

    # As in the VAB's Jumping Flea, basicFin extends along local -X.
    fins = []
    for i, (x, z) in enumerate(((-1, 0), (0, 1), (1, 0), (0, -1))):
        half_angle = i * math.pi / 4
        rotation = (0, math.sin(half_angle), 0, math.cos(half_angle))
        fins.append(add("basicFin", (0.40132 * x, -1.95, 0.40132 * z), booster,
                        depth=2, rotation=rotation, surface=True))
    for fin in fins:
        parts[fin].extend("sym = " + names[other] for other in fins if other != fin)

    for part in parts:
        lines.extend(["PART", "{", *("\t" + line for line in part), "}"])
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("Usage: python3 tests/make-sounding-vehicle.py > /tmp/Sounding.craft")
    sys.stdout.write(craft())
