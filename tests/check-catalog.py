"""Check proposed catalog decisions without installing or launching the game."""
import argparse
from collections import Counter, defaultdict
import csv
import json
from pathlib import Path
import re
import runpy

ROOT = Path(__file__).resolve().parents[1]


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def rows(path):
    with (ROOT / path).open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key and key not in result, f"Empty or duplicate key: {key!r}")
        result[key] = value
    return result


def read_json(name):
    return json.loads((ROOT / "catalog" / name).read_text(encoding="utf-8"),
                      object_pairs_hook=unique)


def fairing_checks(fairing, related):
    modes = fairing["modes"]
    require(fairing["family"] == "procedural-fairing" and fairing["status"] == "candidate"
            and set(modes) == {"original", "custom"},
            "Keep both fairing modes under review")
    require(modes["custom"]["verifiedZones"] == [], "Paint zones need in-game verification")
    evidence = rows("evidence/fairings.csv")
    patterns = list(fairing["patterns"].values())
    require(fairing["patterns"].get("custom", {}).get("custom") == "TexturesUnlimited",
            "Keep the unpatterned custom finish distinct")
    expected = Counter((r["fixed ID"], r["recolor ID"], r["label"] or "Custom") for r in evidence)
    actual = Counter((p.get("original", ""), p.get("custom", ""), p["label"]) for p in patterns)
    require(actual == expected, f"Finish mapping changed: missing {expected-actual}, extra {actual-expected}")
    counts = Counter(("original" in p, "custom" in p) for p in patterns)
    require(counts == {(True, True): 12, (True, False): 5, (False, True): 1},
            f"Unexpected finish counts: {counts}")
    for p in patterns:
        require(("textureSet" in p) == ("custom" in p), f"Bad material binding: {p['label']}")
        if "custom" in p:
            stem = p.get("original", "KzProcFairingSide")
            require(p["textureSet"] == stem + "_recolor", f"Check texture set: {p['label']}")
    for mode, column in (("original", "label"), ("custom", "recolor label")):
        spec = modes[mode]
        matches = [r for r in related if r["name"] == spec["source"] and r["match"] == "models"]
        require(len(matches) == 1, f"Expected one fairing source for {mode}")
        part = matches[0]
        labels = Counter(r[column] for r in evidence if r[column])
        require(Counter(part["variants"].split(" | ")) == labels, f"Wrong source for {mode}")
        controls = {"ModulePartVariants", "TUPartVariant", "SSTURecolorGUI"}
        require(set(spec["requires"]) == controls.intersection(part["modules"].split(" | ")),
                f"Wrong finish controls for {mode}")
    print("Fairing: 12 paired, 5 original only, 1 custom only. 17 patterns without recoloring.")


def decision_checks(families, retired, related):
    pairs = defaultdict(set)
    for row in rows("evidence/same-title.csv"):
        pairs[row["title"]].add(row["name"])
    require(len(pairs) == 19 and all(len(ids) == 2 for ids in pairs.values()),
            "Expected 19 repeated title pairs")
    require(len(retired) == 21, "Expected 21 distinct retirements")
    for source, row in retired.items():
        require(row["decision"] == "retire" and "deprecated" in row["title"].lower()
                and row["verify"].strip() and row["tech"] and row["compare_with"] not in retired,
                f"Invalid retirement: {source}")
    for part in related:
        if "deprecated" in part["title"].lower() or part["name"] in retired:
            row = retired.get(part["name"])
            require(row and (row["title"], row["tech"]) == (part["title"], part["TechRequired"]),
                    f"Retirement disagrees with related parts: {part['name']}")
    require(len(families) == 13, "Check family grouping for the 18 active pairs")
    for key, family in families.items():
        require(family["decision"] in {"keep-choices", "compare-models"} and
                family["label"] and family["verify"].strip() and family["revisions"],
                f"Missing family decision: {key}")
        for revision in family["revisions"].values():
            title, choices = revision["title"], revision["choices"]
            ids = set(choices.values())
            require(len(choices) == 2 and not ids.intersection(retired) and ids == pairs.pop(title, None),
                    f"Incorrect or repeated source pair: {title}")
    require(set(pairs) == {"LR101 (DEPRECATED)"}, f"Unresolved repeated titles: {list(pairs)}")
    for title, ids in pairs.items():
        require(ids == {k for k, row in retired.items() if row["title"] == title},
                f"Missing retired pair: {title}")
    print(f"Decisions: 18 active pairs in {len(families)} families, 1 retired pair, {len(retired)} retirements.")


def cache_checks(path, retired, fairing):
    audit = runpy.run_path(str(ROOT / "tests/catalog-audit.py"))
    data = path.read_text(encoding="utf-8-sig")
    pool = unique((p["name"], p) for p in audit["catalog"](data) if audit["candidate"](p))
    old = {name: (p["title"], p["TechRequired"]) for name, p in pool.items()
           if "deprecated" in p.get("title", "").lower()}
    require(old == {k: (v["title"], v["tech"]) for k, v in retired.items()},
            "Deprecated sources, titles or tech nodes differ from the cache")
    for row in retired.values():
        target = row["compare_with"]
        if target:
            title = re.sub(r"( \(deprecated\))+$", "", row["title"], flags=re.I)
            require(target in pool and pool[target]["title"] == title, f"Check comparison: {target}")

    blocks = data.split("\nUrlConfig\n")
    for mode, spec in fairing["modes"].items():
        parts = [b for b in blocks if "\n\tPART\n" in b and f"\n\t\tname = {spec['source']}\n" in b]
        require(len(parts) == 1, f"Expected one {mode} part in cache")
        variants = re.findall(r"^\t{3}VARIANT\n\t{3}\{\n(.*?)^\t{3}\}$", parts[0], re.M | re.S)
        bindings = {}
        for variant in variants:
            key, = re.findall(r"^\t{4}name = (.+)$", variant, re.M)
            require(key not in bindings, f"Duplicate source finish: {key}")
            bindings[key] = re.findall(r"^\t{5}textureSet = (.+)$", variant, re.M)
        expected = {p[mode]: [p["textureSet"]] if mode == "custom" else []
                    for p in fairing["patterns"].values() if mode in p}
        require(bindings == expected, f"{mode} variant bindings differ from cache")
    custom = fairing["modes"]["custom"]
    sets = [b for b in blocks if "\n\tKSP_TEXTURE_SET\n" in b]
    for p in fairing["patterns"].values():
        if "custom" in p:
            hits = [b for b in sets if f"\n\t\tname = {p['textureSet']}\n" in b]
            fields = ["recolorable = true", "mesh = " + custom["mesh"], "shader = " + custom["shader"]]
            require(len(hits) == 1, f"Missing or duplicate texture set: {p['textureSet']}")
            lines = {line.strip() for line in hits[0].splitlines()}
            require(lines.issuperset(fields) and f"texture = {custom['mask']}," in hits[0],
                    f"Review custom material: {p['label']}")
    print("Cache matches retirement metadata, comparison titles, variant keys and material bindings.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, help="Also verify against the audited ModuleManager cache")
    args = parser.parse_args()
    related = rows("evidence/related-parts.csv")
    fairing = read_json("fairing.json")
    retired = unique((row["source"], row) for row in rows("catalog/retirements.csv"))
    fairing_checks(fairing, related)
    decision_checks(read_json("families.json"), retired, related)
    if args.cache:
        cache_checks(args.cache, retired, fairing)


if __name__ == "__main__":
    main()
