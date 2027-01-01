"""Check planned mission coverage. No KSP installation or game results required."""
import csv
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MISSIONS = ("sounding", "orbit", "return", "lunar")
PHASES = ("brief", "design", "simulate", "schedule", "flight",
          "fault", "retry", "reload", "art", "close")


def check(path):
    missing = set(product(MISSIONS, PHASES))
    with path.open(encoding="utf-8", newline="") as stream:
        rows = csv.reader(stream, strict=True)
        if next(rows, None) != ["mission", "phase", "action", "expected", "evidence"]:
            raise ValueError("Expected mission,phase,action,expected,evidence")
        for row in rows:
            if len(row) != 5 or not all(field.strip() for field in row):
                raise ValueError(f"Line {rows.line_num} requires five nonempty fields")
            key = tuple(row[:2])
            if key not in missing:
                raise ValueError(f"Line {rows.line_num} has duplicate or unknown case {key}")
            missing.remove(key)
    if missing:
        raise ValueError(f"Missing mission cases {sorted(missing)}")


if __name__ == "__main__":
    try:
        check(ROOT / "missions/acceptance.csv")
    except (ValueError, OSError, csv.Error) as error:
        raise SystemExit(str(error))
    print(f"{len(MISSIONS)} missions × {len(PHASES)} planned checks each. No flights evaluated.")
