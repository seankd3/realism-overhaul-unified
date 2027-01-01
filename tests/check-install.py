"""Offline smoke check of the installed RO profile. Requires Mono's monodis."""
from collections import defaultdict
from pathlib import Path
import re
import subprocess
import sys


def inspect(game):
    files = defaultdict(list)
    for folder in ("GameData", "KSP_x64_Data/Managed", "KSP_Data/Managed"):
        for file in (game / folder).rglob("*.dll"):
            if "PluginData" not in file.parts:
                files[file.stem.casefold()].append(file)
    missing = []
    managers = []
    for filename, paths in files.items():
        if filename != "modulemanager" and not re.fullmatch(r"modulemanager(?:\.\d+)+",filename):
            continue
        for path in paths:
            output = subprocess.check_output(["monodis","--assembly",str(path)],text=True)
            if re.search(r"^Name:\s+ModuleManager\s*$",output,re.M):
                managers.append(path)
    if len(managers) != 1:
        missing.append(f"Expected one ModuleManager assembly, found {len(managers)}. "
                       "The editor readout patch and vernier callback require it.")
    for name in ("ROUnified", "RealismOverhaul", "RealFuels", "FerramAerospaceResearch.Base"):
        matches = files.get(name.casefold(), [])
        if len(matches) != 1:
            missing.append(f"Expected one {name}.dll, found {len(matches)}")
            continue
        args = ["monodis", "--assemblyref", str(matches[0])]
        refs = subprocess.check_output(args, text=True)
        for dep in re.findall(r"^\s*Name=(.+)$", refs, re.M):
            if dep.strip().casefold() not in files:
                missing.append(f"{name} references {dep.strip()}.dll, missing from this install")
    return missing


if __name__ == '__main__':
    errors = inspect(Path(sys.argv[1]))
    if errors:
        raise SystemExit("\n".join(errors))
    print("Core RO profile and direct reference filenames present. Runtime loading still needs a game test.")
