"""Exercise the offline picker against the audited finish IDs."""
import csv
import json
from pathlib import Path
import runpy
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
PICKER = ROOT / "tools" / "fairing-picker.py"


class PickerTests(unittest.TestCase):
    def cli(self, *args, reject=False):
        run = subprocess.run([sys.executable, PICKER, *args], capture_output=True, text=True)
        self.assertEqual(run.returncode, 2 if reject else 0, run.stderr)
        if reject:
            self.assertFalse(run.stdout)
            self.assertIn("error:", run.stderr)
        else:
            return json.loads(run.stdout)

    def test_audited_choices(self):
        with (ROOT / "evidence" / "fairings.csv").open(encoding="utf-8", newline="") as stream:
            audit = {row["label"] or "Custom": row for row in csv.DictReader(stream)}
        patterns = self.cli("list")["patterns"]
        self.assertEqual(len(patterns), 18)
        self.assertCountEqual((row["label"] for row in patterns.values()), audit.keys())
        self.assertEqual(sum(len(row["modes"]) for row in patterns.values()), 30)
        for pattern, row in patterns.items():
            expected = audit[row["label"]]
            for mode, column in (("original", "fixed ID"), ("custom", "recolor ID")):
                self.assertEqual(mode in row["modes"], bool(expected[column]))
                if not expected[column]:
                    continue
                result = self.cli("resolve", pattern, mode)
                self.assertEqual((result["pattern"], result["mode"]), (pattern, mode))
                self.assertEqual(result["variant"], expected[column])
                if mode == "original":
                    self.assertEqual(result["source"], "KzProcFairingSide1")
                    self.assertIsNone(result["material"])
                else:
                    self.assertEqual(result["source"], "KzProcFairingSide1_TU")
                    stem = expected["fixed ID"] or "KzProcFairingSide"
                    self.assertEqual(result["material"], {
                        "textureSet": stem + "_recolor", "shader": "TU/Metallic",
                        "mesh": "model", "mask": "_MaskTex", "verifiedZones": [],
                    })

    def test_missing_support(self):
        for control in ("SSTURecolorGUI", "TUPartVariant"):
            flags = "--without-control", control
            patterns = self.cli(*flags, "list")["patterns"]
            self.assertEqual(len(patterns), 17)
            self.assertNotIn("custom", patterns)
            for row in patterns.values():
                self.assertEqual(set(row["modes"]), {"original"})
            self.cli(*flags, "resolve", "atlas", "custom", reject=True)
        self.assertEqual(self.cli("--without-control", "ModulePartVariants", "list")["patterns"], {})
        flags = "--without-texture-set", "Atlas_recolor"
        patterns = self.cli(*flags, "list")["patterns"]
        self.assertEqual(set(patterns["atlas"]["modes"]), {"original"})
        self.assertIn("custom", patterns["custom"]["modes"])
        self.cli(*flags, "resolve", "atlas", "custom", reject=True)

    def test_no_fallback(self):
        for args in (("white", "custom"), ("custom", "original"), ("atlas",),
                     ("at", "original"), ("atlas", "unknown")):
            self.cli("resolve", *args, reject=True)

    def test_missing_mask(self):
        picker = runpy.run_path(str(PICKER))
        catalog = json.loads(picker["CATALOG"].read_text(encoding="utf-8"))
        del catalog["modes"]["custom"]["mask"]
        legal = picker["choices"](catalog, set(), set())
        self.assertEqual(len(legal), 17)
        self.assertNotIn(("atlas", "custom"), legal)

    def test_ambiguous_catalog(self):
        picker = runpy.run_path(str(PICKER))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            json.loads('{"atlas": {}, "atlas": {}}', object_pairs_hook=picker["unique"])
        catalog = json.loads(picker["CATALOG"].read_text(encoding="utf-8"))
        catalog["patterns"]["alias"] = catalog["patterns"]["atlas"]
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            picker["choices"](catalog, set(), set())


if __name__ == "__main__":
    unittest.main()
