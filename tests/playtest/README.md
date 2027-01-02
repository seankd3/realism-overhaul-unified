# Slice 0 · Gate 2

On `sean-desktop`, from the Karman checkout with project dependencies installed,
build the integrated app and run the four routes in headless Chromium.

```sh
cd /home/sean/.t3/projects/karman
npx playwright install chromium
npm run build
npm run playtest
```

The runner serves `dist/` on an ephemeral loopback port and closes it on exit.
To use an installed Chrome, skip the browser install and run
`CHROME_PATH=/usr/bin/google-chrome npm run playtest`.
To test a running local build instead, run
`KARMAN_URL=http://127.0.0.1:5173/ npm run playtest`.
Use trusted builds only. Chromium runs with the sandbox disabled.

Inspect `artifacts/playtest/report.json` for the run status, checks, flight
milestones, observed peaks and predicted apogee. The rocket must pass 50 km
and either exceed 100 km or show a trajectory above 100 km during ascent.
The runner advances autostart via fixed simulation steps. Each route measures
120 rendered frame intervals after 10 warmup frames without manual stepping.
The default acceptance gate requires WebGPU on all four routes and p95 frame
time at or below 25 ms. Use `KARMAN_ALLOW_WEBGL_FALLBACK=1 npm run playtest`
for a labelled fallback smoke run. Both modes check Worker progress, count
contact transitions at 100 Hz and measure the lowest rendered hardware vertex
against terrain with a 5 cm tolerance for tyre compression and geometry detail.

The report lists this run's PNGs. Review the day and twilight gallery for
material detail, the jet for clearance, and the two rocket views for plume
and Earth curvature. Automated image checks measure central contrast and
lighting change. Browser errors and failed checks stop the run with a nonzero
exit code. Later scenarios stay pending.
