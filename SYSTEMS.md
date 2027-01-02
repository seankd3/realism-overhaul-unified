# Karman: Authoritative Systems Design

> **Status: Binding Systems Specification.**
> Companion to [VISION.md](VISION.md), [SOUL_AND_CRAFT.md](SOUL_AND_CRAFT.md), [PARTS_AND_ART.md](PARTS_AND_ART.md), and [ROADMAP_AND_PIPELINE.md](ROADMAP_AND_PIPELINE.md). Defines all **16 core gameplay, physics, and simulation systems** of **Karman** from first principles.

---

## System Index

| # | System | Primary Module Owner(s) |
|---|---|---|
| 1 | True 64-Bit N-Body Orbital Mechanics & Mission Planner | `SimCore`, `Experience` |
| 2 | FAR-Grade Voxel Aerodynamics, Aviation & Proven Automated Fleets | `SimCore`, `Hardware`, `Facilities`, `Program` |
| 3 | Procedural Engine Engineering & The Test Stand | `Facilities`, `Hardware`, `SimCore`, `World` |
| 4 | Component Workbench (Custom Pods, Capsules, Probes & IVA) | `Facilities`, `Hardware`, `Program` |
| 5 | Propellants, Cryogenics, Boiloff & Parametric Tanks | `SimCore`, `Hardware`, `Facilities` |
| 6 | Ullage, Ignitions, Spool-Up, Throttle & Residuals | `SimCore`, `Experience` |
| 7 | Physical Reliability, Failure Modes, Engine-Out & Aborts | `SimCore`, `Program`, `Experience` |
| 8 | Avionics, Computers, Telemetry & Tech-Earned Flight Computer | `SimCore`, `Facilities`, `Experience` |
| 9 | Hypersonic Reentry Thermal & Recovery Systems | `SimCore`, `Hardware`, `Facilities` |
| 10 | Communications, DSN Ground Network, Relays & Signal Delay | `SimCore`, `Program`, `Experience` |
| 11 | Life Support, Radiation Shielding, Crew & Space Stations | `SimCore`, `Program`, `Facilities` |
| 12 | Sealed 3D Customer Payloads & Commercial Launch Market | `Program`, `Hardware`, `Facilities` |
| 13 | Two-Axis Progression: Engineering Mastery & Scientific Discovery | `Program`, `Facilities` |
| 14 | Living Buildable Space Complex & Ground Propellant Infrastructure | `World`, `Program`, `Facilities` |
| 15 | Robotics, Winches, Umbilical Hoses, Off-World Bases & ISRU | `Hardware`, `SimCore`, `World`, `Program` |
| 16 | Calendar Construction, Standardization & Multi-Bubble Reusability | `Program`, `SimCore`, `Facilities` |

---

## 1. True 64-Bit N-Body Orbital Mechanics & Mission Planner

- **Native 64-Bit Physics:** All celestial and orbital state runs in native `Float64Array` double precision inside `SimCore`, with camera-relative origin subtraction immediately before WebGPU rendering (zero floating-origin jitter).
- **Real Astrodynamics:** Earth J2 oblateness (real precessing **Sun-Synchronous Orbits** for commercial Earth-observation payloads), true multi-body **Lagrange points (L1/L2 halos)** for telescopes and Lunar Gateways, low-energy ballistic lunar transfers, multi-body gravity assists, and real LEO atmospheric drag decay.
- **Intuitive Mission Planner:**
  - One-click reference frame switching (Body-Centered Inertial, Rotating Two-Body Earth-Moon/Sun-Earth, Target-Centered Rendezvous).
  - Visual drag handles paired with numeric precision editing (0.01 m/s delta-V, 0.1 s timing), eclipse bands, and ground-track previews.
  - **Pad-to-Plane Launch Window Calculator** tied directly to your Manufacturing Queue so you know whether a launcher will finish before a Mars or SSO window closes.
  - Native continuous low-thrust (ion/Hall/nuclear) and multi-perigee kick planning, uploading directly into the vehicle's Flight Computer.

---

## 2. FAR-Grade Voxel Aerodynamics, Aviation & Proven Automated Fleets

### Core Aerodynamic Physics
Real voxel/body aerodynamics in `SimCore`: subsonic lift/drag, transonic wave drag and area ruling, supersonic Mach cones, Mach tuck, stall/spin behavior, control-surface effectiveness, aeroelastic Max-Q loads, and hypersonic lifting reentry.

### Why Aviation & Other Vehicles Matter on 1:1 Scale Worlds (Zero 8-Hour Cruises)
1. **Supersonic & Hypersonic X-Planes (5-15 min sorties):** Operating from your desert dry-lakebed range, break Mach 1 -> Mach 2 -> Mach 3 -> Mach 6+ to directly advance **Aerothermodynamics**, **High-Temp Metallurgy**, **Air-Breathing Propulsion (Turbojet -> Afterburner -> Ramjet -> Scramjet)**, and **Fly-by-Wire Controls**.
2. **Air-Launch Carriers (Pegasus / WhiteKnight / B-52 style):** Build a heavy carrier plane, climb to 12-15 km in 6 minutes, drop an orbital or hypersonic rocket at altitude (gaining delta-V and unrestricted launch azimuth from any runway), and land the carrier home.
3. **Reusable Winged Spaceplanes & Lifting Bodies:** High cross-range orbital reentry vehicles gliding back to your runways.
4. **Planetary Aircraft & Rotorcraft:** Mars helicopters/drones, Titan quadcopters, and Venus solar gliders scouting craters, sampling biomes, and locating ISRU deposits far faster than rovers.
5. **Prove It Once, Automate Your Fleet (Honest Global & Orbital Logistics):**
   - Need to build and supply a remote Deep Space Network ground station across the planet, ferry rocket stages to a polar pad, or keep a Space Station and Lunar Gateway stocked?
   - Engineer **your own** cargo plane, heavy helicopter, reusable orbital shuttle, propellant tanker, or lunar LOX ferry.
   - Put it through a real **Flight Test & Route Qualification Program** (proving takeoff distance, cruise fuel burn, payload capacity, runway/pad requirements, or one real orbital/lunar run).
   - Once proven, hire pilots / assign automated ops to fly **your exact vehicle** across your network. Automated routes are never magic teleporters: they remain strictly bound to your design's real payload mass, range (short-range planes require refueling strips), speed, fuel burned out of your actual ground/orbital tank farms, turnaround wear, and reliability. Inspect flights live on the map or jump into the cockpit anytime.
6. **Purpose-Built Ground & Sea Vehicles:** Mobile launch crawlers, wheeled base cranes, pressurized planetary rovers, and offshore autonomous drone ships.

### The Visual Wind Tunnel (Replacing Cryptic Derivative Tables)
Inside the Hangar/VAB, scrub a live **Mach slider (0.2 -> 1.0 -> 3.0 -> 10.0)** and AoA sweep to watch Center of Mass, Center of Pressure, and Center of Lift shift directly on your craft across wet and dry fuel states, inspect fuselage **Area Ruling** cross-sections, and read plain-English stability diagnostics.

---

## 3. Procedural Engine Engineering & The Test Stand

- **A Playable Spaceport Facility:** Buildable heavy vertical booster stand, jet/air-breathing test cell, and altitude/vacuum test cell rendered in WebGPU with concrete flame trenches, piped feedlines from your ground tank farm, volumetric water-deluge steam clouds, acoustic modeling, and live telemetry bunker.
- **Physically Coupled Engine Architect (Rocket AND Air-Breathing):**
  - **Rocket Engines:** Propellant chemistry (Alcohol/LOX, Kerolox, Hypergolics, Hydrolox, Methalox, Composite Solids, Nuclear Thermal, Electric), cycle (Pressure-Fed -> Gas Generator -> Tap-Off -> Expander -> Staged Combustion -> Full-Flow), chamber pressure & mixture ratio (traded against chamber wall heat flux and unlocked metallurgy), throat/thrust scale, nozzle expansion ratio & geometry (sea-level, vacuum, extendable, aerospike), cooling & nozzle alloy, gimbal, throttle depth, restart hardware, and reuse margin.
  - **Air-Breathing Engines:** Turbojet, Afterburning Turbojet, High-Bypass Turbofan (heavy air-launch/cargo carriers), Ramjet, Scramjet, and Precooled Combined-Cycle (SABRE-class), trading compressor pressure ratio, turbine inlet temperature (Metallurgy), Mach envelope, thrust, and fuel burn.
- **Live Procedural 3D PBR Generator:** Procedurally assembles injector dome, chamber, turbopump/preburners, exhaust ducts, plumbing, gimbal rams, regen ribs, nozzle bell, cluster mount (or jet intake/compressor/afterburner/variable nozzle) paired with a WGSL volumetric exhaust plume (Mach diamonds at sea level blooming naturally in vacuum).
- **Playable Static-Fire & Certification Loop:** Build a cheap Test Article -> bolt to the Test Stand -> run live or accelerated endurance burns, throttle sweeps, restart trials, and over-pressure push runs consuming real tank-farm propellant -> watch live pressure/temperature/vibration telemetry -> burn down infant mortality and earn **Propulsion & Metallurgy Mastery** -> certify (**Prototype -> Flight-Certified -> Crew-Rated -> Reusable**) -> evolve Block B/C/D upgrades as new tech unlocks. Curated Reference Blueprints are always ready for fast starts.

---

## 4. Component Workbench (Custom Pods, Capsules, Probes & IVA)

Karman gives you **two seamless zoom levels**:
- **Macro (VAB & Hangar):** Fast, tactile KSP-style snap-together vehicle assembly using certified parts and parametric airframes.
- **Micro (The Component Workbench):** Stormworks-inspired micro-engineering lab where you design reusable custom parts from scratch (or customize a Reference Blueprint):
  - **Custom Crew Capsules & Cockpits:** Sculpt outer mold line (conical, biconic, spherical, lifting-body, supersonic cockpit), shell alloy, heatshield thickness, crew seats (1-7), windows/hatches/docking collar, integrated chutes/abort motors, and **internal equipment packing** (life support, redundant triple-voting flight computers, batteries/fuel cells, thermal loops, internal RCS, **radiation & Whipple shielding**, science gear, cargo lockers).
  - **Custom Cockpit / IVA Instrument Layouts:** Place analog gauges, navball, abort handles, or modern glass MFDs inside your pod so flying in first-person IVA puts you inside the exact spacecraft you engineered.
  - **Custom Probe Buses, Avionics Bays & Lander Cores:** Exact mass, star trackers, reaction wheels/CMGs, radiation hardening, thermal louvers, and instrument bays.
- **Qualify & Reuse:** Qualify custom pods via aircraft drop tests, pad abort tests, and uncrewed reentry flights before Crew Rating. Once certified, your custom part snaps cleanly into any VAB build and runs on its own production line.

---

## 5. Propellants, Cryogenics, Boiloff & Parametric Tanks

- **One Parametric Tank System:** Continuous diameter, length, dome profile, and internal layout (single, dual, or **common bulkhead**), built with unlocked **Construction Classes** (Separate Frame, Integral Orthogrid/Isogrid, Pressure-Stabilized Balloon, High-Pressure) and **Materials** (Steel, Aerospace Al, Al-Li, Stainless, Carbon Composite).
- **1-Click Engine & Pressurant Matching:** Automatically partitions fuel, oxidizer, and pressurant gas (N2/He for pressure-fed engines) in the exact ratio, previewable in a visual cutaway with single undo.
- **Live Boiloff Horizon:** Real thermal/boiloff readout across mission durations (6 hr LEO, 3 day Lunar, 30 day Orbit, 200 day Mars) updating live as you add SOFI foam, MLI layers, reflective coatings, sunshields, or active cryocoolers.

---

## 6. Ullage, Ignitions, Spool-Up, Throttle & Residuals

- **Quiet Flight HUD Cues:** Settling meter (Ullage 0-100%), remaining ignition pips, throttle-floor tick on the throttle gauge, and automatic residual propellant subtraction right beside the staging stack.
- **Automated Pad Hold-Down Sequence:** Staging spools up engines -> Ignition Verification confirms nominal chamber pressure across all booster engines -> hold-down clamps auto-release (or execute a safe **Pad Scrub** if an engine underperforms).
- **Ullage-Aware Flight Computer:** Automatically fires RCS or solid ullage motors for the exact settling window ahead of scheduled orbital burns.

---

## 7. Physical Reliability, Failure Modes, Engine-Out & Aborts

- **Transparent Physical Model:** Reliability derives from **Design Margin** (vs. current Metallurgy/Propulsion limits), **Ground Qualification** (Test Stand / drop tests), and **Flight Heritage**.
- **Actionable Failure Modes:** Startup anomalies caught by hold-down scrubs; in-flight thrust loss, gimbal lock, cooling burn-through, avionics fault, or chute reefing fault.
- **Engine-Out Capability:** Multi-engine clusters shut down failed engines and let the Flight Computer recalculate pitch and burn duration to still make orbit.
- **Automated Launch Escape System (LES):** Configurable VAB abort profiles (Pad Abort, Max-Q, High-Altitude, Abort-to-Orbit) with real trigger logic.
- **Failure Feeds Engineering:** Every test or flight failure generates a root-cause **Anomaly Investigation Report** awarding **Engineering Mastery** and unlocking a targeted hardening fix for the next revision.

---

## 8. Avionics, Computers, Telemetry & Tech-Earned Flight Computer

- **Parametric Avionics & Computers:** Auto-sized to controllable stage mass (with override for spin-stabilized or unguided stages), real power draw, radiation hardening tiers, and onboard flight recorders.
- **Live Telemetry Console:** Real-time downlink graphs (altitude, velocity, Max-Q, G-load, chamber pressures, thermal flux, RF signal strength) constrained by real ground-station visibility.
- **Tech-Earned Native Flight Computer:** Unlocked progressively via the **Avionics & Software** discipline:
  1. **Tier 1:** Mechanical staging timers & spin-stabilization cues.
  2. **Tier 2:** Analog gyros, open-loop pitch programs & basic attitude hold.
  3. **Tier 3:** Digital inertial guidance & closed-loop **PVG Orbital Ascent** (target Ap/Pe/Inc/LAN + engine-out).
  4. **Tier 4:** Precision N-body maneuver execution (auto-ullage), automated orbital rendezvous/docking, and **Atmospheric Fly-by-Wire Autopilot** for aircraft and spaceplanes.
  5. **Tier 5:** Autonomous deep-space EDL, supersonic retropropulsion, and pinpoint boostback/pad/droneship booster landing.

---

## 9. Hypersonic Reentry Thermal & Recovery Systems

- **Real Convective + Radiative Heating:** Ablator charring, thermal soak, plasma radio blackout, and lift-to-drag corridor sensitivity across LEO (7.8 km/s), Lunar (11.1 km/s), Mars, and interplanetary entries.
- **VAB Reentry Corridor Predictor:** Preview peak heat flux, G-load, ablator consumption, and TPS suitability (Heat-Sink -> Phenolic Ablative -> High-Density Carbon-Phenolic -> Reusable Ceramic Tiles -> Metallic/Transpiration TPS) before launch.
- **Target-Atmosphere Parachutes & Touchdown:** Parametric drogue/main chutes and airbags sized directly against target-body atmospheric density profiles with clear Mach/altitude deployment limits verified by the Preflight Engineer.

---

## 10. Communications, DSN Ground Network, Relays & Signal Delay

- **Real RF & Optical Physics:** VHF/UHF/S/X/Ka-band and optical links, dish gain, transmit power, inverse-square data rates, planetary occlusion, plasma blackout, and true light-speed signal delay.
- **VAB & Map Link-Budget Planner:** Pick any destination body and immediately verify data rate, power draw, required DSN dish tier, and one-way light time.
- **Signal Delay Made Fun:** Beyond Earth orbit, upload **Flight Computer Command Programs** (burns, attitude pointing, science schedules, EDL sequences), watch commands cross light-minutes, and monitor autonomous execution.
- **Global Ground Network & Relays:** Survey and build remote Earth tracking stations / Deep Space Network dishes (supplied via your automated cargo planes!) and deploy orbital relay constellations visualized cleanly in Map view.

---

## 11. Life Support, Radiation Shielding, Crew & Space Stations

- **Unified Crew Endurance Bar:** In the VAB, see exact crew endurance and active bottleneck at a glance (`Crew of 3 | 14.0 days | Bottleneck: CO2 Scrubbers | O2 18d | Water 21d | Food 30d | Power 16d | Living Space 21d | Radiation: LEO Safe`).
- **Shielding & Space Weather:** Trade radiation shielding mass (water walls, Whipple shields, storm shelters) against deep-space solar particle events forecast in Mission Control.
- **Meaningful Space Stations:**
  - Assembled in orbit via docking and **Canadarm robotics** (trusses, docking nodes, labs, giant radiators, CMGs with momentum desaturation, airlocks, centrifuge/hab rings, orbital propellant depots).
  - Serve three vital jobs: (1) **Long-Duration Human Qualification** required for Mars missions, (2) **Orbital Assembly & Propellant Depots** for reusable lunar/interplanetary ships, and (3) **Recurring Crew Rotation, Cargo Resupply & LEO Drag Reboosts**.
- **Expressive Crew & Streamlined Training:** Iconic astronauts with real biographies, mission patches, and platform-based training (no hiring-slider spreadsheets).

---

## 12. Sealed 3D Customer Payloads & Commercial Launch Market

- **Real Pre-Built Customer Satellites:** Commercial telecom operators, Earth-observation firms, navigation consortia, and science agencies deliver **actual finished 3D payloads** into your VAB.
- **Hard Engineering Contracts:** Each payload enforces real fairing clearance, mass & CoM offset, max G-load and acoustic limits, pad/coast electrical keep-alive, and exact target orbit (true J2 Sun-Synchronous, GTO, GEO, Polar, MEO constellation, or L1/L2 Halo).
- **Rideshare & Fleet Revenue:** Stack multiple customer payloads on rideshare adapters aboard your standardized production launcher or reusable booster to fund your deep-space exploration.

---

## 13. Two-Axis Progression: Engineering Mastery & Scientific Discovery

### Axis A: Engineering & Materials Tree (6 Interlocking Disciplines)
Every node unlocks cross-cutting physical capabilities across *all* hardware, never isolated pre-baked part boxes:

| Discipline | Progression Arc | Cross-Cutting Impact Across All Hardware |
|---|---|---|
| **1. Materials Science & Metallurgy** | Mild Steel & Riveted Al -> 2000-Series Al -> Copper Liners & Inconel -> Al-Li & Titanium -> Carbon Composites & C-C -> Refractory Alloys -> High-Temp Stainless & Reusable Ceramic TPS | Cuts tank/airframe dry mass everywhere; raises engine chamber pressure & turbine inlet temp limits; unlocks hotter nozzles and reusable heatshields |
| **2. Propulsion & Combustion** | Solids & Pressure-Fed / Turbojets -> Gas-Generator & Afterburners -> Hypergolics & Multi-Restart / High-Bypass Turbofans -> Hydrolox & Expander / Ramjets -> Staged Combustion -> Full-Flow Methalox & Scramjets -> Deep-Throttle Propulsive Landing -> Nuclear Thermal & Electric | Unlocks propellant chemistries, engine cycles, cooling methods, throttle floors, restarts, boiloff suppression, and ISP ceilings on the Test Stand |
| **3. Structures & Manufacturing** | Rolled Sheet -> Milled Orthogrid & Common Bulkheads -> Isogrid & Balloon Tanks -> Friction-Stir Welding & Filament Winding -> Additive 3D-Printed Chambers -> Automated Rapid-Refurbishment Lines | Drops structural mass fractions, widens max diameters, slashes unit build cost and lead time, speeds booster turnaround |
| **4. Avionics, Guidance & Software** | Timers & Spin -> Analog Gyros & Pitch Programs -> Digital Inertial Guidance (PVG) -> Precision Maneuver, Rendezvous & Atmospheric Fly-by-Wire -> Autonomous Deep-Space EDL & Pinpoint Propulsive Landing | Shrinks avionics mass/power, raises controllable tonnage, and **directly unlocks Native Flight Computer capabilities** |
| **5. Aerothermodynamics & Recovery** | Ballistic Blunt Bodies & Chutes -> Supersonic/Transonic Shaping & Lifting Reentry -> Lunar 11 km/s Ablatives -> Supersonic Retropropulsion (SRP) -> Reusable Hypersonic Lifting Bodies & Belly-Flop Control | Expands supersonic/hypersonic flight envelopes, heatshield efficiency, recovery accuracy, and reuse salvage |
| **6. Spacecraft Systems, Power & ISRU** | Primary Batteries & Omni Radio -> Early Solar & High-Gain Dishes -> Fuel Cells & Short-Duration ECLSS -> RTGs & Ka-Band/Optical Comms -> Closed-Loop ECLSS & Storm Shelters -> Surface Fission & Lunar/Martian ISRU | Extends endurance, bandwidth, crew safety, deep-space power, and off-world propellant production |

- **Advanced strictly through real hardware work:** Test Stand static fires, X-plane/rocket flight telemetry across harder regimes, failure anomaly investigations, and hardware-accelerated lab R&D (you cannot buy top tech without flying hardware, nor grind trivial tests forever).

### Axis B: Scientific Discovery & Planetary Intel
- Automated experiments (requiring real power, pointing, altitude, bandwidth) and physical sample returns drive **Prestige, Budgets, Program Authorization, Environmental Uncertainty Reduction** (true fog of discovery on atmosphere, radiation, and surface hazards), **Orbital Landing-Site Maps**, **ISRU Resource Discovery**, and targeted frontier spinoffs.

---

## 14. Living Buildable Space Complex & Ground Propellant Infrastructure

- **One Unified Aerospace City-Builder Engine (Earth & Off-World):** Place and expand real facilities on streamed WebGPU terrain: VABs, Horizontal Hangars, Engine/Airframe Factories, Cleanrooms, Launch Pads (sized by mass & flame trench), Runways, Test Stands, and DSN Tracking Dishes.
- **Ground Propellant Tank Farms & Fuel Economics:** Build real LOX spheres, LH2 cryo spheres, RP-1/Methane/Hypergolic tanks, and N2/He pressure banks piped to your pads and Test Stands. **Purchase, store, and manage real propellant reserves** (balancing cryo boiloff against building on-site air-separation/liquefaction or Sabatier plants).
- **Crawlerways & Blast Setbacks:** Connect assembly halls to pads via crawlerways/rail spurs; respect real blast and acoustic safety distances so your complex naturally grows like Cape Canaveral, Starbase, or Edwards AFB.
- **Global Expansion & Strategic Programs:** Survey and build specialized Earth sites (polar range for SSO, equatorial pad for GEO, desert lakebed for X-planes, remote DSN dishes, offshore drone ships) driven by multi-year **Strategic Programs** (zero random contract spam) and optional **Space Race Rivals**.

---

## 15. Robotics, Winches, Umbilical Hoses, Off-World Bases & ISRU

- **Mechanical & Fluid Connectors:** Precision hinges, rotors, telescoping pistons, Canadarm grapple arms, heavy winches with cables, ground anchors, hydraulic leveling legs, and **flexible power cables & cryogenic umbilical hoses**.
- **Orbital Robotics:** Grapple and berth station modules, capture visiting cargo ships, and maneuver EVA crew.
- **Surface Bases & ISRU (Exact Same Site Engine as Earth):** Scout flat, ice-rich sites via orbital mapping + rovers/planetary aircraft -> land habitats, power towers, cranes, and ISRU refineries separately -> use wheeled cranes, winches, and umbilical hoses to position modules, level them, add regolith radiation berms, sinter **leveled blast-deflecting landing pads**, and pipe lunar polar LOX/LH2 or Martian Sabatier Methalox into ground tank farms and parked landers -> unlock off-world launchpads and runways.

---

## 16. Calendar Construction, Standardization & Multi-Bubble Reusability

- **Calendar Time as Strategy:** Buildings, pads, tank farms, and vehicles take real calendar time, connecting construction queues directly to real orbital launch windows.
- **Capacity-Driven Production (No Hiring-Slider Spreadsheets):** Scale throughput by building Assembly Bays, Production Lines, and Pad Infrastructure.
- **Smart Standardization Learning Curves:** Tooling binds to **structural diameters, tank architectures, and certified component/engine families** (not brittle millimeter lengths). Serial production automatically cuts cost, build time, and defects.
- **Native Multi-Bubble Reusability:** Because Karman's `SimCore` natively supports multiple simultaneous physics bubbles, a separated booster autonomously flies boostback, entry burn, and pad/droneship landing simultaneously while your upper stage reaches orbit (with seamless camera switching!). Recovered hardware enters **Inspection & Refurbishment**, tracking per-airframe/per-engine flight cycles, soot/thermal wear, turnaround cost, and reuse learning curves.
