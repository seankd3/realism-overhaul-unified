# Retooled 0.2.0 editor verification

A fresh sandbox on KSP Retooled 1.13.0.11134, Direct3D 11 with Firmament 0.10.2, RO 18 and RealFuels 15.16.1. The plugin and configuration came from the ZIP built from the sources at `b2fd8f5`. Its SHA-256 was `381385a6bc702f9651142d01479c78d320fddfb5a5f7d9132448240408a3e6f3`. No game assemblies or textures are included here.

- [Startup log excerpt](runtime.txt) and [first visit](first-visit.txt). The focus preference is set before the first scene and both preferences after initial load. Both were false in the saved configuration and in the editor. The stock tutorial was completed by the harness. The two automatic mod introductions did not cover the editor.
- [LR-89 results](checks.txt). One stock report check, one feed row, both configuration search spellings and a negative control. A resource graph with no usable result initially reads “Check manually.” The fixture then supplies synthetic full, imbalanced, empty, locked and restored amounts. The first right-click did not expand engine setup. The harness moved the window for subsequent checks and used the setup field to open the table.
- [WAC-Corporal results](pressurant.txt). The engine required nitrogen even though its ratio was excluded from the main mixture. The supply check distinguished no feed, empty and available.
- [Material inspection](material-summary.txt). The three affected engines now have four, two and two vernier bindings respectively to the installed stock 256 × 256 diffuse map. The previous 16 × 16 placeholders are gone from those renderers. The LR-89 fairing still has two small maps worth inspecting. A small map or an empty material slot on an inactive renderer alone cannot prove an art defect.
- [Retooled naming pass](retooled.csv) and [RP-1 reference pass](career.csv). The compiled rules eliminated exact title collisions from the audited sets of 592 and 984 categorized records respectively. These counts do not measure live visible icons or functional equivalence.

The gameplay check completed and the game shut down. The outer command returned 143 during cleanup. The desktop queue recorded a zero exit for the job and all three verification scripts passed when rerun against the saved artifacts and complete game log. The log had no exception entries. See [reproduction instructions](../../CONTRIBUTING.md).

This run did not exercise a full RSS campaign, normal tank filling, physical flight, orbital telemetry, or the new terrain prototypes. The two procedural fairings and two ROTanks reference parts were absent from this smaller test profile.
