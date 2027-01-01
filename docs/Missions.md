# From the Cape to the lunar surface

**Career design proposal.** The [optional barometer sampler](../README.md) implements the pressure measurement and first-return report for the sounding objective. These four flights are acceptance scenarios for a fresh Retooled campaign. No contracts, flyable craft, payouts or flight results ship with this document. The targets are proposed tuning values. Prove them with the selected profile before publishing starter vehicles. See the [build notes](../README.md) for current behavior.

## One program, four flights

Mission Control offers a question for each flight. Pin one accepted objective to the VAB, or build freely. The contract measures the outcome. The reference vehicle, flight plan and mistakes below are ways to test it. A different design that delivers the same result qualifies. Skip the hints at any time and reopen the worked examples in KSPedia.

### Sounding | Bring the air back

*How high can we measure and still get the instrument back?* Start at the Cape with an empty hangar or the same five assemblies already stacked. Fit a recording nose, battery and avionics section, pressurized tank, single-start pressure-fed engine and recovery parachute. Use passive stabilization on the engine mount. Recover the whole vehicle.

- **Finish** when the instrument records an atmospheric sample at or above 30 km above Earth sea level and the player recovers that recorder with the sample. An empty rocket reaching the altitude earns no sample credit.
- **Decide** between more instrument time and more propellant. Check loaded mass and recovery limits before lengthening the tank. In the tank menu try a matching fill, cancel, then commit and undo it. A closed feed valve still needs its own correction. Let the report point to the valve only when the flow path proves the cause.
- **Carry forward** the recovered science to guidance research and the program payment toward construction. Show the cost of retaining this tank diameter alongside a larger tool. If the recorder is lost, retain only independently earned credit. Quote a replacement and the next available pad date.

### Orbit | Hear it on the next pass

*Can the probe call home after we lose sight of it?* Fly a kerosene booster, separable interstage and restartable upper stage with its own avionics, settling thrusters and power. Release a battery and solar powered radio beacon with a recorder and antenna.

- **Finish** with the separated beacon in Earth orbit at a periapsis of at least 200 km and apoapsis no higher than 400 km. Receive a complete telemetry packet from it after one full revolution following separation. Track the payload through staging. A spent upper stage in the target orbit cannot qualify.
- **Decide** between a direct insertion on the cheaper one-start revision and two burns separated by a coast. Simulate both. For the second plan, leave the single-start engine installed once. Compare its actual remaining starts with the maneuver requirement. Change the revision, keep guidance on the upper stage and settle propellants before relight. Clear the plan and check that the two-start advisory disappears.
- **Carry forward** the observed eclipse load and contact gaps into return planning. Let the player keep the beacon active while flying a second vehicle. Its continued operation costs power. Do not assume its radio can relay lunar traffic.

### Return | A seat by the window

*What keeps the pilot alive after the booster is gone?* Reuse the orbital launcher where capacity permits. Fit a one-seat capsule with life support, heat shield and parachutes, plus a detachable service module with batteries, attitude control and a deorbit engine.

- **Finish** after one complete Earth orbit and live recovery of the launched pilot. A stable orbit alone leaves the return objective open.
- **Decide** whether to return on the first suitable pass or spend consumables waiting for a better recovery area. Compare reserves at landing. Burn before jettisoning the service module. Follow shield heating, blackout and chute deployment through splashdown.
- **Rehearse** an unsafe chute setting without risking the career crew. Trace the first missed deployment condition in F3, correct the setting and repeat entry. A real loss stays in the roster and program record under the active difficulty rules. Never roll it back as a rehearsal.
- **Carry forward** the demonstrated power budget and separation sequence. Offer the lunar survey as a separate commitment. Crewed qualification is optional for an uncrewed program.

### Lunar | A shadow with a scale

*Can a lander send a surface measurement before its site goes dark?* Launch a wider booster with a cryogenic departure stage, then separate a probe with storable capture and descent propulsion, throttle control, landing legs, solar array, battery, surface instrument and direct Earth antenna.

- **Finish** by entering bound lunar orbit, landing intact on the Moon and delivering one complete measurement taken there after touchdown. Require the same lander throughout. An impact, orbital reading or partial transmission leaves the relevant objective open.
- **Decide** between a near-side plain with a long contact window and a crater rim with less forgiving terrain. Compare transfer timing, storage losses, starts, ground clearance, local daylight and transmission duration. Select a site in map view and follow it into descent.
- **Recover** from a missed descent window by staying in orbit if reserves permit. After landing, store the reading during a contact gap and transmit when the link returns. If battery depletion or impact ends the attempt, show the last confirmed event and price a revised flight. Keep prior orbit credit only where the contract allows it.

## How the career connects

Use the [existing facilities and controls](Player-experience.md). The reference run flies in the order above. Offer the lunar route after the beacon even if the player skips the capsule. These are introductions to capabilities. Research, entry purchase, tooling, qualification and available pad capacity each keep their own requirements.

At Administration compare the next commitment with the active deadline. At the Space Center clock show the earliest launch permitted by research, construction, rollout and pad availability, followed by the first usable flight window. Explain which dependency moves the date. Use the active RSS calendar and label elapsed flight time separately. If no window is known, leave it unconfirmed. Check that the starter budget supports one failed sounding attempt and a replacement, then tune against real quotes. Never grant invisible rescue funds.

From Launch, simulate a named revision or submit it for construction. Keep the simulation label visible through map view and time warp. On return, restore the exact design. Compare an edit to a copy against the queued vehicle before charging for rework. Keep the original order intact on cancellation. At recovery or remote completion show delivered versus stored data, losses, payments, learning and the next affordable action. Reopening a report must never issue credit again.

## Handoffs for implementation

| Flight | Stock interaction and simulation evidence | Matched moving shot for planet and vehicle art |
|---|---|---|
| Sounding | Tank menu and Engineer’s Report use RealFuels flow and pressure. Compare ascent with aerodynamic loads, recorder state and RealChute deployment. | Cape dawn through cloud exit. Track clamp clearance, one nozzle plume, shoreline height and canopy inflation. |
| Orbit | Staging and node use actual control mass and ignition state. Compare RealAntennas contact with Kerbalism power and data through eclipse. | Follow the beacon from map to orbital sunrise. Match coastlines, terminator and panel illumination. |
| Return | Stock resources, crew and thermal cues follow life support, heating, ablation and chute owners. F3 separates the first failure from later impacts. | Match IVA and external blackout timing, shield flow, canopy clearance and splashdown. |
| Lunar | Map uses the active trajectory frame. Compare RSS and Kopernicus terrain, actual leg contact, illumination and link state with the landing prediction. | Follow the same crater from orbit into grazing light. Inspect shadow direction, ground contact and dust at cutoff. |

Use the [integration map](Integration.md) for providers. RP-1 and the contract system own progression and credit. Keep unknowns visible if an observation is unavailable. A missing prediction cannot become a flight event. Repeat the shots with lightweight and enhanced visuals at the same time and camera pose. A rendering change must leave flight conditions and results unchanged.

## Acceptance protocol

[The matrix](../missions/acceptance.csv) lists independent checks under each flight. Run the success route in one fresh career. Branch mistakes from disposable same-build checkpoints. Repeat with a stock player and an experienced player, with guidance dismissed on the second run. Compare against an equivalent provider-only control where available. Keep the profile versions, difficulty, vehicle revision, selected objective, save point and elapsed time with every record.

- Capture the stock screen and the underlying owner values together. For simulation, cancellation and reload compare clock, balances, science, inventory, queues, crew, reliability and objective state before and after. Explain every delta against the owner record.
- For each fault record the first observable cause, what the player saw and the corrected attempt. Repeat an unsupported case with prediction data unavailable. Keep the expert path accessible. Check warnings at 1280 × 720 with sound off.
- For every finish, inspect the wrong-payload or incomplete outcome first. Then save, reopen the successful result and compare the ledger. Preserve raw events and captures separately from the expectations.

Run `python3 tests/check-missions.py` from the repository root. It checks the structure and coverage of the proposed cases. Only a recorded game run can establish a flight result.
