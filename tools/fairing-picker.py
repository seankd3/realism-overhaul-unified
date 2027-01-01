"""Preview one fairing offline. Assume all catalog controls and materials unless excluded."""
import argparse
import json
from pathlib import Path

CATALOG = Path(__file__).resolve().parents[1] / "catalog" / "fairing.json"


def unique(pairs):
    result = {}
    for key, value in pairs:
        if not key or key in result:
            raise ValueError(f"Empty or duplicate catalog key {key!r}")
        result[key] = value
    return result


def choices(catalog, missing_controls, missing_sets):
    targets = set()
    available = {}
    for pattern, row in catalog["patterns"].items():
        for mode, spec in catalog["modes"].items():
            if mode not in row:
                continue
            target = spec["source"], row[mode]
            if not all(target) or target in targets:
                raise ValueError(f"Empty or ambiguous part and variant {target}")
            targets.add(target)
            if missing_controls.intersection(spec["requires"]):
                continue
            material = None
            if mode == "custom":
                texture = row.get("textureSet")
                binding = {key: spec.get(key) for key in ("shader", "mesh", "mask")}
                if not texture or texture in missing_sets or not all(binding.values()):
                    continue
                material = {**binding, "textureSet": texture, "verifiedZones": spec["verifiedZones"]}
            available[pattern, mode] = {
                "source": spec["source"], "variant": row[mode],
                "requires": spec["requires"], "material": material,
            }
    return available


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    try:
        catalog = json.loads(CATALOG.read_text(encoding="utf-8"), object_pairs_hook=unique)
        modes = catalog["modes"]
        patterns = catalog["patterns"]
        controls = {name for spec in modes.values() for name in spec["requires"]}
        textures = {row["textureSet"] for row in patterns.values() if row.get("textureSet")}
        parser.add_argument("--without-control", action="append", default=[], choices=sorted(controls),
                            help="exclude a missing control (repeatable)")
        parser.add_argument("--without-texture-set", action="append", default=[], choices=sorted(textures),
                            metavar="NAME", help="exclude a missing texture set (repeatable)")
        commands = parser.add_subparsers(dest="command", required=True)
        commands.add_parser("list", help="list legal modes grouped by pattern")
        resolve = commands.add_parser("resolve", help="resolve an exact pattern and mode ID")
        resolve.add_argument("pattern", choices=patterns)
        resolve.add_argument("mode", choices=modes)
        args = parser.parse_args()
        legal = choices(catalog, set(args.without_control), set(args.without_texture_set))
        result = {key: catalog[key] for key in ("family", "label", "status")}
        if args.command == "list":
            rows = {}
            for pattern, mode in legal:
                row = rows.setdefault(pattern, {"label": patterns[pattern]["label"], "modes": {}})
                row["modes"][mode] = modes[mode]["label"]
            result["patterns"] = rows
        else:
            key = args.pattern, args.mode
            if key not in legal:
                parser.error(f"Unavailable finish: {args.pattern} / {args.mode}")
            result.update(pattern=args.pattern, mode=args.mode, **legal[key])
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.error(f"Invalid fairing catalog: {error}")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
