"""Validate planned RSS scene coverage without loading the game or any game assets."""
import csv
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORLDS = ROOT / "worlds"

# Independent reference from the RSS 20.2.0.0 Kopernicus Body nodes.
# Use the final home name for both the body and its children's referenceBody.
SYSTEMS = {
    "Sun": "Mercury Venus Earth Mars Ceres Vesta Jupiter Saturn Uranus Neptune Pluto",
    "Earth": "Moon",
    "Mars": "Phobos Deimos",
    "Jupiter": "Io Europa Ganymede Callisto",
    "Saturn": "Mimas Enceladus Tethys Dione Rhea Titan Iapetus",
    "Uranus": "Miranda Ariel Umbriel Titania Oberon",
    "Neptune": "Triton",
    "Pluto": "Charon",
}
PARENTS = {"Sun": "", **{child: parent for parent, children in SYSTEMS.items()
                          for child in children.split()}}
GIANTS = {"Jupiter", "Saturn", "Uranus", "Neptune"}
AIR = GIANTS | {"Earth", "Venus", "Mars", "Titan", "Triton", "Pluto"}
SPECIAL = {
    "Sun": {"disc"},
    "Earth": {"cape", "ascent", "orbit", "return", "alternate", "sea"},
    "Moon": {"earthshine"},
    "Mars": {"dust"},
    "Venus": {"veil"},
    "Saturn": {"rings"},
    "Titan": {"sea", "veil"},
    "Triton": {"trace"},
    "Pluto": {"trace"},
}


def required(body):
    scenes = {"map", "approach"} | SPECIAL.get(body, set())
    if body != "Sun":
        scenes.update({"limb", "bands" if body in GIANTS else "ground"})
    if body in AIR:
        scenes.add("air")
    return scenes


def rows(path, fields):
    result = {}
    with path.open(encoding="utf-8", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if reader.fieldnames != fields.split():
            raise ValueError(f"{path.name}: expected columns {fields}")
        for row in reader:
            if None in row or any(v is None or v != v.strip() or (not v and k != "parent")
                                  for k, v in row.items()):
                raise ValueError(f"{path.name} line {reader.line_num}: malformed or empty field")
            key = row[reader.fieldnames[0]]
            if key in result:
                raise ValueError(f"{path.name} line {reader.line_num}: duplicate {key}")
            result[key] = row
    return result


def match(label, actual, expected):
    if actual != expected:
        raise ValueError(f"{label}: missing {sorted(expected - actual)}, extra {sorted(actual - expected)}")


def validate(directory):
    scenes = rows(directory / "scenes.csv", "id route acceptance")
    bodies = rows(directory / "coverage.csv", "body parent phase scenes art_check")
    match("RSS bodies", bodies.keys(), PARENTS.keys())
    used = set()
    count = 0
    for body, row in bodies.items():
        parent = PARENTS[body]
        if row["parent"] != parent:
            raise ValueError(f"{body}: expected parent {parent!r}")
        phase = row["phase"]
        if phase not in {"1", "2", "3", "4", "5"} or (parent and bodies[parent]["phase"] > phase):
            raise ValueError(f"{body}: invalid phase {phase} or scheduled before parent")
        cases = row["scenes"].split()
        if len(set(cases)) != len(cases):
            raise ValueError(f"{body}: repeated scene")
        match(body, set(cases), required(body))
        used.update(cases)
        count += len(cases)
    match("Scene definitions", scenes.keys(), used)
    return f"{len(bodies)} RSS bodies, {len(scenes)} scene definitions, {count} planned body/scene pairs."


if __name__ == "__main__":
    try:
        if "+ RealSolarSystem v20.2.0.0" not in (ROOT / "evidence/career-list.txt").read_text().splitlines():
            raise ValueError("RSS inventory changed. Reconcile the reference body list.")
        print(validate(WORLDS))
    except (OSError, ValueError, csv.Error) as error:
        raise SystemExit(str(error))
