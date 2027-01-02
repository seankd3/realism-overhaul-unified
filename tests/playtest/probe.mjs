// Installed before the app starts. Keep observations in the page to catch short
// runway and pad phases without sending every frame through Playwright.
export function installProbe() {
  window.addEventListener('unhandledrejection', event => {
    console.error('Unhandled rejection:', event.reason?.stack ?? String(event.reason));
  });

  const events = {};
  const flight = { events, samples: 0 };
  const intervalsMs = [];
  const data = { intervalsMs, flight: null };
  let lastFrame = -1;
  let lastTime;
  let warmup;
  let target;
  let stepping = false;

  function sample(s, route) {
    if (s.craftId !== route.craft || s.siteId !== route.site) throw Error('Wrong flight snapshot');
    const { simTimeSec, altitudeM, aglM, verticalSpeedMS, surfaceSpeedMS, mach,
      thrustN, throttle, liftN, apogeeAltM, phase, onGround, clampsAttached } = s;
    const point = { simTimeSec, altitudeM, aglM, verticalSpeedMS, surfaceSpeedMS, mach,
      thrustN, throttle, liftN, apogeeAltM, phase, onGround, clampsAttached };
    if (![simTimeSec, altitudeM, aglM, verticalSpeedMS, surfaceSpeedMS, mach,
      thrustN, throttle, liftN].every(Number.isFinite)) throw Error('Invalid flight telemetry');
    if (flight.last && simTimeSec < flight.last.simTimeSec) throw Error('Simulation time went backwards');
    flight.samples++;
    flight.last = point;
    flight.peakAltitudeM = Math.max(flight.peakAltitudeM ?? altitudeM, altitudeM);
    flight.peakMach = Math.max(flight.peakMach ?? mach, mach);
    flight.minAglM = Math.min(flight.minAglM ?? aglM, aglM);
    if (Number.isFinite(apogeeAltM)) {
      flight.peakPredictedApogeeM = Math.max(flight.peakPredictedApogeeM ?? apogeeAltM, apogeeAltM);
    }

    const powered = throttle > 0 && thrustN > 0;
    const ascending = onGround === false && verticalSpeedMS > 0;
    if (route.craft === 'xplane-0') {
      // Body +Z points forward. Its ENU up component measures nose rotation
      // independently of momentary loss of wheel contact on the runway.
      const [x, y] = s.quatLocalEnu;
      const up = 1 - 2 * (x * x + y * y);
      point.pitchDeg = Math.asin(Math.max(-1, Math.min(1, up))) * 180 / Math.PI;
      if (aglM <= 0) throw Error('Jet clipped the runway');
      if (powered && phase === 'runway' && onGround && surfaceSpeedMS > 1) {
        events.roll ??= point;
      }
      if (events.roll && simTimeSec > events.roll.simTimeSec &&
          point.pitchDeg > events.roll.pitchDeg + 1 && liftN > 0) events.rotation ??= point;
      if (ascending && aglM > 500 && liftN > 0) events.climb ??= point;
    } else {
      if (clampsAttached) events.clamped ??= point;
      if (powered && aglM < 500) events.ignition ??= point;
      // Autostart can ignite and release in the very first physics step.
      if (events.ignition && clampsAttached === false && powered) events.release ??= point;
      if (ascending && powered && clampsAttached === false && aglM > 15) events.liftoff ??= point;
      if (ascending && altitudeM > 50_000) events.highAltitude ??= point;
      if (altitudeM > 100_000 || (ascending && altitudeM > 50_000 &&
          Number.isFinite(apogeeAltM) && apogeeAltM > 100_000)) events.karman ??= point;
    }
  }

  function observe(now) {
    const app = window.__karman;
    if (app && app.frameCount !== lastFrame) {
      const { frameCount, route, backend } = app;
      if (!Number.isSafeInteger(frameCount) || frameCount < lastFrame) throw Error('Invalid frameCount');
      if (frameCount > 0) {
        data.firstFrameMs ??= now;
        if (warmup > 0) warmup--;
        else if (warmup === 0 && now > lastTime) intervalsMs.push(now - lastTime);
        lastTime = now;
      }
      lastFrame = frameCount;
      Object.assign(data, { frameCount, route, backend });
      if (route.scene === 'flight') {
        const reply = app.getWorkerFrame();
        if (reply) {
          const { snapshot, ticks, groundTransitions } = reply;
          if (groundTransitions > 1) throw Error('Ground contact resumed during ascent at tick ' + ticks);
          if (!Number.isSafeInteger(ticks) || ticks < (flight.workerTicks ?? 0)) throw Error('Invalid Worker tick');
          flight.workerTicks = ticks;
          flight.groundTransitions = groundTransitions;
          const clearance = app.minimumClearanceM();
          if (!Number.isFinite(clearance) || clearance < -0.05) throw Error('Mesh clearance ' + clearance + ' m');
          flight.minClearanceM = Math.min(flight.minClearanceM ?? Infinity, clearance);
          data.flight = flight;
          sample(snapshot, route);
          if (target && !events[target] && !stepping) {
            stepping = true;
            app.stepAutostart(target === 'karman' ? 1 : 0.25).then(next => {
              if (!(next.simTimeSec > snapshot.simTimeSec)) throw Error('Worker did not advance');
              stepping = false;
            });
          }
        }
      }
      if (target && events[target]) target = undefined;
    }
    requestAnimationFrame(observe);
  }

  window.__playtest = {
    data,
    advanceTo(name) { target = name; },
    measure() { warmup = 10; },
  };
  requestAnimationFrame(observe);
}
