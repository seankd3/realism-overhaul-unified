# Unified catalog pilot

These are proposed identities for fresh campaigns. The files document import decisions and pending tests. They do not change the game or migrate old craft.

- [Fairing](fairing.json) resolves a family, pattern and mode to a source part and variant. For example, `procedural-fairing / atlas / custom` selects `AtlasTU` on the custom source with `Atlas_recolor`. Keep geometry, separation and construction independent. Offer a mode only when its key exists and its controls and material are available. Without recoloring, omit custom options and empty patterns. This leaves 17 fixed choices. The unpatterned Custom option has no fixed equivalent.
- [Families](families.json) maps family, revision and hardware choice to a source ID. Use the audited title for search. `base` groups a single title and leaves engine configuration to its owner. `keep-choices` retains distinct hardware. `compare-models` also keeps both sources pending comparison. Join source IDs to [the audit](../evidence/same-title.csv) for interfaces, configurations and provenance.
- [Retirements](retirements.csv) covers 21 deprecated sources, including the 19th repeated title, LR101 (DEPRECATED). A nonempty `compare_with` names a same-title candidate after removing deprecation markers. It never authorizes substitution. A blank leaves the successor open. Before removal, preserve unique functions and audit unlocks, tooling, recipes, contracts and test craft.

The 12 fairing pairs share key stems. Compare each in fixed lighting before combining rows. Checkers even references different normal-map names. Split pairs if the art differs. Leave all paint channels under native control until mask roles are verified. Test tooling, mass, cost, shielding, drag, hinges, ejection, symmetry and same-build reload [in game](../docs/Parts.md).

Run from the repository root with Python 3 and the standard library.

```sh
python3 tests/check-catalog.py
python3 tests/check-catalog.py --cache /path/to/ModuleManager.ConfigCache
```

The first command checks public evidence, coverage and consistency. The optional second pass uses the audited RP-1 profile to check the full retirement list, comparison titles, source variants and custom material bindings. Keep that cache local.
