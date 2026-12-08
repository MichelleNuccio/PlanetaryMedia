(() => {
  // Preview and recording share a logical 400 × 800 drawing area.
  const canvas = document.querySelector("#signal-canvas");
  const ctx = canvas.getContext("2d");
  const recordingCanvas = document.querySelector("#recording-canvas");
  const recordingContext = recordingCanvas.getContext("2d");
  const recordingWidth = 400;
  const recordingHeight = 800;
  recordingContext.scale(recordingCanvas.width / recordingWidth, recordingCanvas.height / recordingHeight);
  // These controls also define the parameters accepted in shared URLs.
  const fields = {
    constellation: document.querySelector("#constellation"),
    ionosphere: document.querySelector("#ionosphere"),
    troposphere: document.querySelector("#troposphere"),
    noise: document.querySelector("#noise"),
    duration: document.querySelector("#duration")
  };
  const message = document.querySelector("#message");
  const playButton = document.querySelector("#play-button");
  const recordButton = document.querySelector("#record-button");
  const timelineSlider = document.querySelector("#timeline-slider");
  const timelineTime = document.querySelector("#timeline-time");
  const previewToggle = document.querySelector("#preview-toggle");
  const sequence = window.performanceSequence;
  const field = window.signalField;
  const soundToggle = document.querySelector("#sound-toggle");
  // Scene cues are in playback seconds; the orbital clock runs faster.
  const orbitalMillisecondsPerSecond = 120 * 60 * 1000;
  const closeupOrbitalMillisecondsPerSecond = 90 * 60 * 1000;
  const satelliteOrbitStart = 6;
  const sectionExitStart = 31;
  const sectionExitDuration = 6;
  const earthObservationStart = sectionExitStart + 4;
  const earthObservationRevealDuration = 7;
  const earthObservationFade = .18;
  const continentRevealStart = earthObservationStart + earthObservationRevealDuration + earthObservationFade;
  const continentRevealDuration = 6;
  const closeupStart = continentRevealStart + continentRevealDuration;
  const closeupDuration = 6;
  const binarySectionStart = 57;
  const binaryTransitionEnd = 62;
  const binaryRainStart = binaryTransitionEnd + .6;
  const binarySectionEnd = 73;
  const pullbackDuration = 6;
  const orbitalDecelerationDuration = 1.6;
  const permissionStart = 5;
  const allowTap = 6.65;
  const globeStart = 7;
  const globeZoomStart = globeStart + .7;
  const globeZoomDuration = 3.7;
  const globeZoomEnd = globeZoomStart + globeZoomDuration;
  const initialGlobeRadiusRatio = .117;
  const finalGlobeRadiusRatio = .215;
  const closeupGlobeRadiusRatio = .37;
  const satelliteRevealDuration = 2.8;
  const gnssAltitudeScale = .0017;
  const earthObservationAltitudeScale = .02;
  // Validate the local snapshots before converting their OMM records for SGP4.
  const orbitEngine = window.satellite;
  if (!orbitEngine || typeof orbitEngine.json2satrec !== "function") {
    message.textContent = "Propagatore orbitale SGP4 non caricato: controlla vendor/satellite.min.js.";
    throw new Error(message.textContent);
  }
  const satelliteData = window.gnssSatelliteData;
  if (!Array.isArray(satelliteData) || satelliteData.length === 0) {
    message.textContent = "Dataset GNSS non caricato: controlla data/gnss_satellites.js.";
    throw new Error(message.textContent);
  }
  const knownOperationalStatuses = new Set(["+", "B", "P", "S"]);
  const unknownStatusRecord = satelliteData.find((record) => !knownOperationalStatuses.has(record.OPS_STATUS));
  if (unknownStatusRecord) {
    message.textContent = `Stato operativo non riconosciuto per il satellite NORAD ${unknownStatusRecord.NORAD_CAT_ID}.`;
    throw new Error(message.textContent);
  }
  const satellites = satelliteData.map((record) => {
    const launchYear = Number(String(record.OBJECT_ID).slice(0, 4));
    const catalogId = Number(record.NORAD_CAT_ID);
    if (!Number.isInteger(launchYear) || !Number.isInteger(catalogId) || !record.EPOCH) {
      message.textContent = `Record GNSS non valido per il catalogo NORAD ${record.NORAD_CAT_ID}.`;
      throw new Error(message.textContent);
    }
    const epoch = record.EPOCH.endsWith("Z") ? record.EPOCH : `${record.EPOCH}Z`;
    const { OPS_STATUS: operationalStatus, OBJECT_NAME: name, ...ommRecord } = record;
    const constellation = name.startsWith("GPS") ? "GPS"
      : name.startsWith("GSAT") ? "Galileo"
      : name.startsWith("COSMOS") ? "GLONASS"
      : name.startsWith("BEIDOU") ? "BeiDou" : "";
    const satrec = orbitEngine.json2satrec({ ...ommRecord, EPOCH: epoch });
    return { launchYear, catalogId, operationalStatus, constellation, satrec, identifier: name.match(/PRN \d+/)?.[0] || String(catalogId) };
  });
  const earthObservationData = window.earthObservationSatelliteData;
  if (!Array.isArray(earthObservationData) || earthObservationData.length === 0) {
    message.textContent = "Dataset di osservazione terrestre non caricato: controlla data/earth_observation_satellites.js.";
    throw new Error(message.textContent);
  }
  const earthObservationSatellites = earthObservationData.map((record) => {
    const catalogId = Number(record.NORAD_CAT_ID);
    const launchYear = Number(String(record.OBJECT_ID).slice(0, 4));
    const { OBJECT_NAME: name, ...ommRecord } = record;
    if (!Number.isInteger(catalogId) || !Number.isInteger(launchYear) || !record.EPOCH || !name) {
      message.textContent = `Record di osservazione terrestre non valido per il catalogo NORAD ${record.NORAD_CAT_ID}.`;
      throw new Error(message.textContent);
    }
    const epoch = record.EPOCH.endsWith("Z") ? record.EPOCH : `${record.EPOCH}Z`;
    const satrec = orbitEngine.json2satrec({ ...ommRecord, EPOCH: epoch });
    return { launchYear, catalogId, satrec };
  });
  earthObservationSatellites.sort((a, b) => a.launchYear - b.launchYear || a.catalogId - b.catalogId);
  // Anchor playback to the newest GNSS element epoch for repeatable renders.
  const orbitalEpoch = new Date(Math.max(...satelliteData.map(({ EPOCH }) => Date.parse(`${EPOCH.replace(/Z$/, "")}Z`))));
  const gpsSatellites = satellites.filter(({ constellation, operationalStatus }) =>
    constellation === "GPS" && operationalStatus === "+"
  );
  // Reuse propagation results when both canvases render the same instant.
  const satellitePositionEpochs = new WeakMap();
  const state = {
    startedAt: null,
    progress: 0,
    recording: false,
    recordingCancelled: false,
    recorder: null,
    previewAudioChosen: false,
    waves: [],
    beepThrough: 0
  };
  function currentConfig() {
    return {
      constellation: fields.constellation.value,
      ionosphere: Number(fields.ionosphere.value),
      troposphere: Number(fields.troposphere.value),
      noise: Number(fields.noise.value),
      duration: Number(fields.duration.value)
    };
  }

  // Convert SGP4 positions and velocities to the rotating Earth frame.
  function updateSatellitePositions(satelliteSet, date, altitudeScale = gnssAltitudeScale) {
    const timestamp = date.getTime();
    if (satellitePositionEpochs.get(satelliteSet) === timestamp) return;

    const gmst = orbitEngine.gstime(date);

    satelliteSet.forEach((satellite) => {
      const propagated = orbitEngine.propagate(satellite.satrec, date);
      const positionEci = propagated?.position;
      if (!positionEci || !Number.isFinite(positionEci.x) || !Number.isFinite(positionEci.y) || !Number.isFinite(positionEci.z)) {
        message.textContent = `SGP4 non riesce a propagare il satellite NORAD ${satellite.catalogId}.`;
        throw new Error(message.textContent);
      }

      const positionEcf = orbitEngine.eciToEcf(positionEci, gmst);
      const geodetic = orbitEngine.eciToGeodetic(positionEci, gmst);
      const velocity = orbitEngine.eciToEcf(propagated.velocity, gmst);
      // Account for Earth rotation when converting velocity for the Doppler calculation.
      const earthRate = 7.292115e-5;
      velocity.x += earthRate * positionEcf.y;
      velocity.y -= earthRate * positionEcf.x;
      const radius = 1 + Math.max(0, geodetic.height) * altitudeScale / 30;
      satellite.position = { ecf: positionEcf, velocity, world: field.worldPosition(positionEcf, radius) };
    });

    satellitePositionEpochs.set(satelliteSet, timestamp);
  }

  // Refresh the parameter readouts and redraw a paused scene.
  function updateLabels() {
    ["ionosphere", "troposphere", "noise"].forEach((key) => {
      document.querySelector(`#${key}-value`).value = `${fields[key].value}%`;
    });
    document.querySelector("#duration-value").value = `${fields.duration.value} s`;
    draw();
  }

  // Scale the preview backing buffer for the display pixel density.
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(rect.width * scale);
    canvas.height = Math.round(rect.height * scale);
    ctx.setTransform(canvas.width / recordingWidth, 0, 0, canvas.height / recordingHeight, 0, 0);
    draw();
  }

  // Draw the location marker in the canvas so it also appears in exports.
  function drawLocationMarker(drawCtx, x, y, alpha, scale = 1) {
    drawCtx.save();
    drawCtx.globalAlpha = alpha;
    drawCtx.fillStyle = "rgba(10, 132, 255, .18)";
    drawCtx.beginPath();
    drawCtx.arc(x, y, 27 * scale, 0, Math.PI * 2);
    drawCtx.fill();

    drawCtx.fillStyle = "#fff";
    drawCtx.beginPath();
    drawCtx.arc(x, y, 13 * scale, 0, Math.PI * 2);
    drawCtx.fill();
    drawCtx.fillStyle = "#0A84FF";
    drawCtx.beginPath();
    drawCtx.arc(x, y, 10.5 * scale, 0, Math.PI * 2);
    drawCtx.fill();
    drawCtx.restore();
  }

  // Integrate the change in orbital playback speed through the close-up.
  function orbitalDate(elapsed) {
    const before = Math.min(elapsed, closeupStart);
    const closeupElapsed = Math.max(0, elapsed - closeupStart);
    const ramp = Math.min(closeupElapsed / orbitalDecelerationDuration, 1);
    // The integral of smoothstep keeps the propagated date continuous while the rate falls.
    const deceleration = orbitalDecelerationDuration * (ramp ** 3 - .5 * ramp ** 4);
    const afterRamp = Math.max(0, closeupElapsed - orbitalDecelerationDuration);
    const rateDifference = orbitalMillisecondsPerSecond - closeupOrbitalMillisecondsPerSecond;
    return new Date(orbitalEpoch.getTime()
      + (before + ramp * orbitalDecelerationDuration) * orbitalMillisecondsPerSecond
      - deceleration * rateDifference + afterRamp * closeupOrbitalMillisecondsPerSecond);
  }

  // Interpolate the apparent globe size across both camera moves.
  function globeRadiusRatio(elapsed) {
    const opening = sequence.ease((elapsed - globeZoomStart) / globeZoomDuration);
    const closeup = sequence.ease((elapsed - closeupStart) / closeupDuration);
    return initialGlobeRadiusRatio + (finalGlobeRadiusRatio - initialGlobeRadiusRatio) * opening
      + (closeupGlobeRadiusRatio - finalGlobeRadiusRatio) * closeup;
  }

  // Compute camera entry and exit from absolute playback time.
  function ingressAt(elapsed) {
    const firstSection = sequence.ease((elapsed - 16) / 11)
      * (1 - sequence.ease((elapsed - sectionExitStart) / sectionExitDuration));
    const binarySection = .92 * binaryEntryAt(elapsed);
    return Math.max(firstSection, binarySection);
  }

  // Blend into the framing used for the binary stream.
  function binaryEntryAt(elapsed) {
    return sequence.ease((elapsed - binarySectionStart) / (binaryTransitionEnd - binarySectionStart))
      * (1 - pullbackAt(elapsed));
  }

  // Ease the camera back out after the binary stream.
  function pullbackAt(elapsed) {
    return sequence.ease((elapsed - binarySectionEnd) / pullbackDuration);
  }

  const globeTurnDuration = sequence.scanStart - binarySectionEnd - 1;
  const secondTurnEnd = sequence.scanStart + globeTurnDuration;

  // Map the final globe sequence to two complete rotations.
  function globeTurnsAt(elapsed) {
    const time = Math.max(0, elapsed - binarySectionEnd);
    const accelerationTime = Math.min(time, 2);
    return (time - accelerationTime + accelerationTime ** 2 / 4) / globeTurnDuration;
  }

  // Derive the ambient score controls from the current scene.
  function scoreAt(t) {
    const ease = sequence.ease;
    const interval = (start, end, attack, release) => ease((t - start) / attack) * (1 - ease((t - end + release) / release));
    const opening = interval(0, 5, 1, .8);
    const emergence = interval(globeStart, 16, 2, 2);
    const atmosphere = interval(16, sectionExitStart, 3, 2);
    const constellation = interval(sectionExitStart, binaryRainStart, 3, 2);
    const transfer = interval(binaryRainStart, binarySectionEnd, 1.8, 1.35);
    const rotating = interval(binarySectionEnd, secondTurnEnd, 2.2, 2);
    const collapse = interval(secondTurnEnd, secondTurnEnd + 6, 1, 1.25);
    const map = interval(sequence.mapStart, sequence.captionStart, .55, 1);
    const { index, gathering, tick } = sequence.mapSound(t);
    const dataTick = transfer ? sequence.binarySound(t - binaryRainStart) : 0;
    const orbitPhase = .5 + .5 * Math.sin(globeTurnsAt(t) * 2 * Math.PI);
    return {
      bass: [52 + 15 * emergence + 13 * atmosphere + 19 * rotating - 17 * collapse + 4 * index * map,
        .08 * opening + .15 * emergence + .065 * atmosphere + .105 * constellation + .035 * transfer
          + rotating * (.07 + .045 * orbitPhase) + .12 * collapse + .065 * map],
      glass: [218 + 52 * constellation + 96 * orbitPhase * rotating + 210 * collapse,
        .045 * emergence + .045 * constellation + .09 * rotating + .055 * collapse],
      tick: [740 + 280 * transfer + 82 * index * map, .16 * dataTick + .15 * tick * map],
      noise: [370 + 850 * atmosphere + 1500 * transfer + 900 * gathering * map,
        .16 * atmosphere + transfer * (.17 + .19 * dataTick) + .25 * gathering * map],
      pan: rotating * (orbitPhase * 2 - 1) * .57
    };
  }

  const appearanceSchedules = new Map();
  // Schedule orbit reveals in launch-year and catalog order.
  function appearances(constellation) {
    if (appearanceSchedules.has(constellation)) return appearanceSchedules.get(constellation);
    const gnss = satellites.filter((satellite) => satellite.constellation === constellation)
      .sort((a, b) => a.launchYear - b.launchYear || a.catalogId - b.catalogId);
    const schedule = [
      ...gnss.map((satellite, index) => ({
        satellite, time: globeZoomEnd + satelliteRevealDuration * index / gnss.length, altitude: gnssAltitudeScale
      })),
      ...earthObservationSatellites.map((satellite, index) => ({
        satellite, time: earthObservationStart + earthObservationRevealDuration * index / earthObservationSatellites.length,
        altitude: earthObservationAltitudeScale
      }))
    ];
    appearanceSchedules.set(constellation, schedule);
    return schedule;
  }

  let passageSchedule;
  // Build the GPS wave schedule from propagated passes.
  function passages() {
    if (passageSchedule) return passageSchedule;
    passageSchedule = [];
    const prior = new Set();
    let last = -Infinity;
    const nextAllowed = new Map();
    for (let step = 0; step <= 540; step++) {
      const t = 15 + step / 10;
      updateSatellitePositions(gpsSatellites, orbitalDate(t));
      const entry = binaryEntryAt(t);
      const view = field.camera(recordingWidth, recordingHeight, recordingWidth * globeRadiusRatio(t), ingressAt(t), .06 * entry, 1 + .6 * entry);
      const candidates = [];
      const visible = new Set();
      for (const satellite of gpsSatellites) {
        const reading = field.signal(satellite, orbitEngine);
        if (reading.elevation < .32) continue;
        const point = view.project(...reading.world);
        if (!point || point[0] < 0 || point[0] > view.width || point[1] < 0 || point[1] > view.height
          || view.occulted(...reading.world)) continue;
        visible.add(reading.id);
        if (!prior.has(reading.id) && t >= (nextAllowed.get(reading.id) ?? 0)) candidates.push(reading);
      }
      candidates.sort((a, b) => b.elevation - a.elevation);
      if (candidates.length && t - last >= 1.05) {
        const reading = candidates[0];
        passageSchedule.push(field.makeWave(reading, t, passageSchedule.length % field.voiceCount));
        nextAllowed.set(reading.id, t + 2.8);
        last = t;
      }
      prior.clear();
      visible.forEach((id) => prior.add(id));
    }
    return passageSchedule;
  }

  // Cache sampled orbit positions for the trailing paths.
  function orbitHistory(satellite, date, altitudeScale) {
    const interval = 6 * 60 * 1000;
    const timestamp = Math.floor(date.getTime() / interval) * interval;
    if (satellite.history?.timestamp === timestamp) return satellite.history.samples;
    const samples = [];
    for (let offset = 21; offset >= 0; offset--) {
      const sampleDate = new Date(timestamp - offset * interval);
      const result = orbitEngine.propagate(satellite.satrec, sampleDate);
      if (!result?.position) continue;
      const angle = orbitEngine.gstime(sampleDate);
      const position = orbitEngine.eciToEcf(result.position, angle);
      const altitude = orbitEngine.eciToGeodetic(result.position, angle).height;
      samples.push(field.worldPosition(position, 1 + Math.max(0, altitude) * altitudeScale / 30));
    }
    satellite.history = { timestamp, samples };
    return samples;
  }

  // Layer the visible trails and satellite identifiers over the particle field.
  function drawOrbits(ctx, view, elapsed, ingress, date) {
    if (elapsed <= globeZoomEnd) return;
    const visible = appearances(fields.constellation.value).filter(({ time }) => elapsed >= time);

    const labels = [];
    const opacity = 1 - .16 * ingress;
    const lowOrbitFocus = binaryEntryAt(elapsed);
    const voices = new Set(state.waves.map(({ id }) => id));
    ctx.save();
    ctx.font = '6.5px ui-monospace, monospace';
    for (const { satellite, time, altitude } of visible) {
      const isGnss = altitude === gnssAltitudeScale;
      const focus = isGnss ? 1 - .68 * lowOrbitFocus : 1 + .24 * lowOrbitFocus;
      const reveal = sequence.ease((elapsed - time) / (isGnss ? .65 : earthObservationFade)) * focus;
      const history = orbitHistory(satellite, date, altitude);
      const world = satellite.position.world;
      const head = view.occulted(...world) ? null : view.project(...world);
      const emphasized = voices.has(satellite.catalogId);
      for (let i = 1; i <= history.length; i++) {
        const from = history[i - 1];
        const to = i === history.length ? world : history[i];
        const age = i / history.length;
        ctx.lineWidth = .28 + .22 * age + .05 * lowOrbitFocus;
        const trailOpacity = (emphasized ? .42 : .31) + .06 * lowOrbitFocus;
        ctx.strokeStyle = `rgba(226,226,231,${opacity * reveal * trailOpacity * age ** 2.8})`;
        // Subdivide for the globe and near plane so hidden sections cannot bridge the limb.
        ctx.beginPath();
        let penDown = false;
        for (let step = 0; step <= 4; step++) {
          const fraction = step / 4;
          const sample = from.map((value, axis) => value + (to[axis] - value) * fraction);
          const point = view.occulted(...sample) ? null : view.project(...sample);
          if (!point) {
            penDown = false;
          } else {
            if (penDown) ctx.lineTo(point[0], point[1]);
            else ctx.moveTo(point[0], point[1]);
            penDown = true;
          }
        }
        ctx.stroke();
      }
      if (!head) continue;
      const [x, y] = head;
      if (x < 3 || x > view.width - 3 || y < 3 || y > view.height - 27) continue;
      ctx.lineWidth = emphasized ? .76 : .53;
      ctx.strokeStyle = `rgba(244,244,247,${Math.min(1, opacity * reveal * .88)})`;
      ctx.beginPath();
      ctx.moveTo(x - 2, y);
      ctx.lineTo(x + 2, y);
      ctx.moveTo(x, y - 2);
      ctx.lineTo(x, y + 2);
      ctx.stroke();
      if (x > view.width - 49 || y < 13 || labels.some(([lx, ly]) => Math.abs(x - lx) < 45 && Math.abs(y - ly) < 14)) continue;
      labels.push([x, y]);
      ctx.fillStyle = `rgba(234,234,239,${opacity * reveal * (emphasized ? .54 : .36)})`;
      ctx.fillText(satellite.identifier || satellite.catalogId, x + 6, y - 4);
    }
    ctx.restore();
  }

  // Paint the staged permission request directly into the frame.
  function drawPermissionPrompt(ctx, width, height, elapsed) {
    const cardWidth = Math.min(338, width - 32);
    const cardHeight = 130;
    const left = (width - cardWidth) / 2;
    const top = Math.max(12, Math.min(height * .59, height - cardHeight - 62));
    const buttons = top + 82;
    const center = width / 2;
    const allowX = center + cardWidth / 4;
    const click = elapsed - allowTap;
    const fade = sequence.ease((elapsed - permissionStart) / .18)
      * (1 - sequence.ease((elapsed - (globeStart - .15)) / .15));

    ctx.save();
    ctx.globalAlpha *= fade;
    ctx.beginPath();
    ctx.roundRect(left, top, cardWidth, cardHeight, 14);
    ctx.fillStyle = "#17181e";
    ctx.fill();
    ctx.strokeStyle = "#ffffff36";
    ctx.stroke();
    ctx.clip();

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#f5f5f8";
    ctx.font = "600 15px system-ui, sans-serif";
    ctx.fillText("Allow access to your location?", center, top + 40, cardWidth - 20);
    ctx.fillStyle = "#ffffff24";
    ctx.fillRect(left, buttons, cardWidth, 1);
    ctx.fillRect(center, buttons, 1, cardHeight - 82);

    if (click >= 0) {
      ctx.fillStyle = "#ffffff24";
      ctx.fillRect(center, buttons + 1, cardWidth / 2, cardHeight - 83);
    }

    ctx.font = "14px system-ui, sans-serif";
    ctx.fillStyle = "#c1c2cc";
    ctx.fillText("Don’t Allow", center - cardWidth / 4, buttons + 24);
    ctx.font = "600 14px system-ui, sans-serif";
    ctx.fillStyle = "#efeff2";
    ctx.fillText("Allow", allowX, buttons + 24);

    if (click >= 0 && click < .28) {
      const tap = sequence.ease(click / .28);
      ctx.beginPath();
      ctx.arc(allowX, buttons + 24, 7 + tap * 21, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(235,235,240,${(1 - tap) * .86})`;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();
  }

  // Render the scene at the current playhead using either canvas context.
  function draw(drawCtx = ctx) {
    const width = recordingWidth;
    const height = recordingHeight;
    const elapsed = state.progress * currentConfig().duration;

    let orbitDate;
    if (elapsed >= satelliteOrbitStart && elapsed < sequence.scanStart + 2.7) {
      const scheduled = elapsed >= 15 ? passages() : [];
      state.waves = scheduled.filter((wave) => elapsed >= wave.start && elapsed < wave.end);
      orbitDate = orbitalDate(elapsed);
      updateSatellitePositions(satellites, orbitDate);
      if (elapsed >= earthObservationStart) updateSatellitePositions(earthObservationSatellites, orbitDate, earthObservationAltitudeScale);
    }

    drawCtx.clearRect(0, 0, width, height);
    drawCtx.fillStyle = "#000";
    drawCtx.fillRect(0, 0, width, height);

    const globeMorph = sequence.ease((elapsed - globeStart) / 1.75);
    const ingress = ingressAt(elapsed);
    const radius = 13 + (width * globeRadiusRatio(elapsed) - 13) * globeMorph;
    if (globeMorph < 1) {
      const dotOpacity = 1 - sequence.ease(globeMorph / .67);
      drawLocationMarker(drawCtx, width / 2, height / 2, dotOpacity, radius / 13);
    }

    if (globeMorph > 0 && elapsed < sequence.mapStart) {
      const binaryEntry = binaryEntryAt(elapsed);
      const returnToDot = sequence.ease((elapsed - secondTurnEnd) / 6);
      const turnProgress = globeTurnsAt(elapsed);
      const rotation = elapsed < binarySectionEnd ? null : -2 * Math.PI * turnProgress;
      const view = field.camera(width, height, radius, ingress, .06 * binaryEntry, 1 + .6 * binaryEntry, rotation);
      const continents = sequence.ease((elapsed - continentRevealStart) / continentRevealDuration);
      const atmosphereOpacity = 1 - .52 * binaryEntry;
      const particleOpacity = 1 - sequence.ease((elapsed - sequence.scanStart) / 2.7);
      if (particleOpacity > 0) {
        drawCtx.save();
        drawCtx.globalAlpha *= particleOpacity;
        field.drawVolume(drawCtx, view, elapsed, sequence.ease(globeMorph / .64), ingress, state.waves, currentConfig(), continents, atmosphereOpacity);
        if (elapsed >= binaryRainStart && elapsed < binarySectionEnd) {
          sequence.drawBinaryRain(drawCtx, view, elapsed - binaryRainStart, binarySectionEnd - binaryRainStart, ingress);
        }
        drawOrbits(drawCtx, view, elapsed, ingress, orbitDate);
        drawCtx.restore();
      }
      const dotBlend = sequence.ease((returnToDot - .55) / .45);
      if (elapsed >= sequence.scanStart && dotBlend < 1) {
        const globeScale = .045 ** returnToDot;
        drawCtx.save();
        drawCtx.translate(width / 2, height / 2);
        drawCtx.scale(globeScale, globeScale);
        drawCtx.translate(-width / 2, -height / 2);
        drawCtx.globalAlpha *= 1 - dotBlend;
        sequence.drawFragmentGlobe(drawCtx, view, elapsed, field);
        drawCtx.restore();
      }
      if (dotBlend > 0) {
        const dotOpacity = dotBlend;
        drawLocationMarker(drawCtx, width / 2, height / 2, dotOpacity, .4 + .6 * dotBlend);
      }
    }
    if (elapsed >= sequence.mapStart) {
      sequence.drawMap(drawCtx, width, height, elapsed);
      drawLocationMarker(drawCtx, width / 2, height / 2, 1);
      sequence.drawLocationCaption(drawCtx, width, height, elapsed);
    }
    if (elapsed >= permissionStart && elapsed < globeStart) drawPermissionPrompt(drawCtx, width, height, elapsed);
  }

  // Keep the interface status, clock, and playback controls in sync.
  function setStatus(status) {
    document.querySelector("#scene-status").textContent = status;
  }

  function updateClock() {
    const { duration } = currentConfig();
    // Allow for floating-point error when normalized slider values round-trip to seconds.
    const seconds = Math.floor(state.progress * duration + Number.EPSILON * duration);
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    const timecode = `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
    const readout = `${timecode} / 02:30`;
    if (timelineTime.textContent !== readout) timelineTime.textContent = readout;
    document.querySelector("#scene-time").textContent = timecode;
    timelineSlider.setAttribute("aria-valuetext", `${timecode} di 02:30`);
  }

  function updatePreviewToggle() {
    const paused = state.startedAt === null;
    previewToggle.classList.toggle("is-paused", paused);
    previewToggle.setAttribute("aria-label", paused ? "Riproduci" : "Metti in pausa");
    previewToggle.disabled = state.recording;
  }

  function updateTimeline() {
    const seconds = Math.max(0, Math.min(currentConfig().duration, state.progress * currentConfig().duration));
    timelineSlider.value = seconds.toFixed(1);
  }

  // Schedule short audio cues ahead of each frame on the Web Audio clock.
  function scheduleBeeps(elapsed) {
    const horizon = elapsed + .30;
    let nextOffset = 0;
    if (state.beepThrough < permissionStart && permissionStart <= horizon) {
      if (elapsed < permissionStart + .18 && !field.permissionNotification(Math.max(0, permissionStart - elapsed))) return;
      state.beepThrough = permissionStart;
    }
    for (const event of appearances(fields.constellation.value)) {
      if (event.time <= state.beepThrough) continue;
      if (event.time > horizon) break;
      const offset = Math.max(event.time - elapsed, nextOffset);
      if (!field.appearanceBeep(event.satellite.catalogId, offset)) return;
      nextOffset = offset + .024;
    }
    for (const [index, time] of sequence.typingTimes.entries()) {
      if (time <= state.beepThrough || time < elapsed - .09) continue;
      if (time > horizon) break;
      if (!field.typingClick(index, Math.max(0, time - elapsed))) return;
    }
    state.beepThrough = horizon;
  }

  // Advance playback, update the mix, and render the recording when active.
  function animate(now) {
    if (state.startedAt !== null) {
      const duration = currentConfig().duration;
      state.progress = Math.min(1, (now - state.startedAt) / (duration * 1000));
      if (state.progress >= 1) {
        state.startedAt = null;
        updatePreviewToggle();
        setStatus("Posizione risolta");
        playButton.textContent = "Ripeti la performance";
      }
      draw();
      const elapsed = state.progress * duration;
      field.sonify(state.waves, elapsed, state.startedAt !== null, sequence.imageReading(elapsed), scoreAt(elapsed));
      if (state.startedAt !== null) scheduleBeeps(elapsed);
      if (state.recording) {
        draw(recordingContext);
        if (state.progress >= 1 && state.recorder?.state === "recording") state.recorder.stop();
      }
      updateClock();
      updateTimeline();
    }
    requestAnimationFrame(animate);
  }

  // Set the playback clock from the requested seek position.
  function startPerformance(startAtSeconds = 0) {
    field.sonify([], 0, false);
    state.progress = startAtSeconds / currentConfig().duration;
    state.beepThrough = startAtSeconds;
    state.startedAt = performance.now() - startAtSeconds * 1000;
    scheduleBeeps(startAtSeconds);
    updatePreviewToggle();
    setStatus("Segnale in arrivo");
    playButton.textContent = "Riavvia la performance";
    updateClock();
    updateTimeline();
    draw();
    if (state.recording) draw(recordingContext);
  }

  // Restore supported parameters and clear legacy location parameters.
  function loadFromUrl() {
    const url = new URL(location.href);
    const params = url.searchParams;
    const hadCoordinates = params.has("latitude") || params.has("longitude");
    params.delete("latitude");
    params.delete("longitude");
    if (hadCoordinates) history.replaceState(null, "", url);
    Object.entries(fields).forEach(([key, input]) => {
      const value = params.get(key);
      if (value === null) return;
      if (input.tagName === "SELECT") {
        if ([...input.options].some((option) => option.value === value)) input.value = value;
        return;
      }
      const n = Number(value);
      const min = Number(input.min);
      const max = Number(input.max);
      if (Number.isFinite(n) && n >= min && n <= max) input.value = String(n);
    });
  }

  // Track the user’s audio choice so playback respects an explicit mute.
  function togglePreviewSound() {
    state.previewAudioChosen = true;
    const muted = field.toggleMute();
    soundToggle.setAttribute("aria-pressed", String(!muted));
    soundToggle.setAttribute("aria-label", muted ? "Attiva audio" : "Disattiva audio");
    soundToggle.classList.toggle("is-muted", muted);
    return muted;
  }

  function enableSoundOnFirstPlay() {
    if (!state.previewAudioChosen) togglePreviewSound();
  }

  // Pause in place or resume from the current slider position.
  function togglePreview() {
    if (state.recording) return;
    if (state.startedAt === null) {
      enableSoundOnFirstPlay();
      startPerformance(state.progress < 1 ? state.progress * currentConfig().duration : 0);
    } else {
      state.startedAt = null;
      field.sonify([], 0, false);
      updatePreviewToggle();
    }
  }

  // Bind parameter, playback, and keyboard controls.
  Object.values(fields).forEach((input) => input.addEventListener("input", updateLabels));
  window.addEventListener("resize", resizeCanvas);
  playButton.addEventListener("click", () => {
    if (state.recording) return;
    enableSoundOnFirstPlay();
    startPerformance();
  });
  soundToggle.addEventListener("click", () => {
    const muted = togglePreviewSound();
    if (state.recording) return;
    const elapsed = state.progress * currentConfig().duration;
    field.sonify(state.waves, elapsed, state.startedAt !== null, sequence.imageReading(elapsed), scoreAt(elapsed));
    if (!muted && state.startedAt !== null) {
      state.beepThrough = elapsed;
      scheduleBeeps(elapsed);
    }
  });
  previewToggle.addEventListener("click", togglePreview);
  canvas.addEventListener("click", togglePreview);
  document.addEventListener("keydown", (event) => {
    if (event.code === "Space" && document.activeElement !== previewToggle && document.activeElement !== soundToggle) {
      event.preventDefault();
      if (!event.repeat) togglePreview();
    } else if (event.key.toLowerCase() === "r") {
      event.preventDefault();
      recordButton.click();
    } else if (event.key === "Escape") {
      document.querySelector("#reset-button").click();
    }
  });
  // Seeking pauses the preview and refreshes the frame immediately.
  timelineSlider.addEventListener("input", () => {
    if (state.recording) {
      updateTimeline();
      return;
    }
    state.startedAt = null;
    field.sonify([], 0, false);
    state.progress = Number(timelineSlider.value) / currentConfig().duration;
    updatePreviewToggle();
    draw();
    updateClock();
    updateTimeline();
  });
  document.querySelector("#reset-button").addEventListener("click", () => {
    state.startedAt = null;
    field.sonify([], 0, false);
    state.progress = 0;
    const cancelRecording = state.recording;
    if (cancelRecording && state.recorder?.state === "recording") {
      state.recordingCancelled = true;
      state.recorder.stop();
    }
    updatePreviewToggle();
    setStatus("In attesa del segnale");
    playButton.textContent = "Avvia la performance";
    updateClock();
    updateTimeline();
    draw();
  });

  // Serialize the current parameters into a shareable URL.
  document.querySelector("#share-button").addEventListener("click", async () => {
    const url = new URL(location.href);
    Object.entries(currentConfig()).forEach(([key, value]) => url.searchParams.set(key, String(value)));
    try {
      await navigator.clipboard.writeText(url.href);
      message.textContent = "Link copiato: apre la piattaforma con questi parametri.";
    } catch (error) {
      message.textContent = `Non riesco a copiare il link. Puoi copiare questo indirizzo: ${url.href}`;
    }
  });

  // Combine the high-resolution canvas stream with the Web Audio mix.
  recordButton.addEventListener("click", async () => {
    if (state.recording || recordButton.disabled) return;
    if (!("MediaRecorder" in window) || !recordingCanvas.captureStream) {
      message.textContent = "La registrazione non è supportata da questo browser. Prova con una versione aggiornata di Chrome, Firefox o Edge.";
      console.error(message.textContent);
      return;
    }
    const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      message.textContent = "Questo browser non offre un formato WebM compatibile per la registrazione.";
      console.error(message.textContent);
      return;
    }
    const chunks = [];
    let stream;
    recordButton.disabled = true;
    try {
      const soundtrack = await field.startRecordingAudio();
      stream = recordingCanvas.captureStream(30);
      soundtrack.getAudioTracks().forEach((track) => stream.addTrack(track));
      state.recorder = new MediaRecorder(stream, { mimeType });
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      field.stopRecordingAudio();
      recordButton.disabled = false;
      message.textContent = `Impossibile avviare la registrazione: ${error.message}`;
      console.error(message.textContent, error);
      return;
    }
    state.recording = true;
    state.recordingCancelled = false;
    state.recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) chunks.push(event.data);
    });
    // Release capture resources before handling cancellation or saving the WebM.
    state.recorder.addEventListener("stop", () => {
      stream.getTracks().forEach((track) => track.stop());
      field.stopRecordingAudio();
      recordButton.disabled = false;
      state.recording = false;
      updatePreviewToggle();
      if (state.recordingCancelled) {
        recordButton.textContent = "Registra video";
        message.textContent = "Registrazione annullata.";
        return;
      }
      if (!chunks.length) {
        message.textContent = "Registrazione terminata senza dati video. Riprova.";
        console.error(message.textContent);
        return;
      }
      const blob = new Blob(chunks, { type: mimeType });
      const downloadUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = downloadUrl;
      link.download = "looking-up-searching-for-a-signal-con-audio.webm";
      link.click();
      URL.revokeObjectURL(downloadUrl);
      message.textContent = "Video WebM 2000 × 4000 px pronto e scaricato. La registrazione contiene la visualizzazione e il mix audio.";
      recordButton.textContent = "Registra di nuovo";
    }, { once: true });
    state.recorder.start(250);
    recordButton.textContent = "Registrazione in corso…";
    message.textContent = "Performance in registrazione. Il file verrà scaricato al termine.";
    startPerformance();
  });

  // Initialize the first frame and start the animation loop.
  loadFromUrl();
  updateLabels();
  resizeCanvas();
  updateTimeline();
  passages();
  updatePreviewToggle();
  requestAnimationFrame(animate);
})();
