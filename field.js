window.signalField = (() => {
  // GPS L1 carrier in hertz and speed of light in kilometers per second.
  const c = 299792.458;
  const carrier = 1575420000;
  // Milstein Center building reference point, above Barnard's Movement Lab (LL020).
  const site = { latitude: 40.80969 * Math.PI / 180, longitude: -73.96365 * Math.PI / 180, height: 0 };
  const receiverY = -.72;
  const receiverZ = Math.sqrt(1 - receiverY ** 2);
  const tau = Math.PI * 2;
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (value) => {
    const t = clamp(value);
    return t * t * (3 - 2 * t);
  };

  // Hash integer seeds so particle positions and audio noise are repeatable.
  function random(n) {
    let hash = Math.imul(n ^ 214013, 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 15), 0xc2b2ae35);
    return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
  }

  // Build a local east, north, and up basis at the receiver.
  const east = [-Math.sin(site.longitude), Math.cos(site.longitude), 0];
  const north = [-Math.sin(site.latitude) * Math.cos(site.longitude),
    -Math.sin(site.latitude) * Math.sin(site.longitude), Math.cos(site.latitude)];
  const up = [Math.cos(site.latitude) * Math.cos(site.longitude),
    Math.cos(site.latitude) * Math.sin(site.longitude), Math.sin(site.latitude)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // Rotate Earth-fixed coordinates into the local scene and apply the display radius.
  function worldPosition(ecf, radius) {
    const vector = [ecf.x, ecf.y, ecf.z];
    const scale = radius / Math.hypot(...vector);
    const n = dot(vector, north);
    const u = dot(vector, up);
    return [dot(vector, east) * scale, (-n * receiverZ + u * receiverY) * scale,
      (n * receiverY + u * receiverZ) * scale];
  }

  const stationEcf = window.satellite.geodeticToEcf(site);
  const receiver = worldPosition(stationEcf, 1);

  // Derive look angles, travel delay, and geometric Doppler from an orbital sample.
  function signal(satellite, orbit) {
    const { ecf, velocity } = satellite.position;
    const look = orbit.ecfToLookAngles(site, ecf);
    const rangeRate = ((ecf.x - stationEcf.x) * velocity.x + (ecf.y - stationEcf.y) * velocity.y
      + (ecf.z - stationEcf.z) * velocity.z) / look.rangeSat;
    return {
      id: satellite.catalogId,
      azimuth: look.azimuth,
      elevation: look.elevation,
      range: look.rangeSat,
      world: satellite.position.world,
      delay: look.rangeSat / c,
      doppler: -carrier * rangeRate / c,
    };
  }

  // Read the bit-packed Natural Earth grid in the original geographic frame.
  const landBits = atob(window.naturalEarthLandBits || "");

  function isContinental(x, y, z) {
    const n = -y * receiverZ + z * receiverY;
    const u = y * receiverY + z * receiverZ;
    const ecfX = x * east[0] + n * north[0] + u * up[0];
    const ecfY = x * east[1] + n * north[1] + u * up[1];
    const ecfZ = n * north[2] + u * up[2];
    const column = Math.min(719, Math.floor((Math.atan2(ecfY, ecfX) / tau + .5) * 720));
    const row = Math.min(359, Math.floor((Math.asin(Math.max(-1, Math.min(1, ecfZ))) / Math.PI + .5) * 360));
    const bit = row * 720 + column;
    return (landBits.charCodeAt(bit >> 3) & (1 << (bit & 7))) !== 0;
  }

  // Generate persistent atmosphere samples and group them by visual intensity.
  const groups = Array.from({ length: 8 }, () => []);
  const globalCount = 68000;
  const localCount = 56000;
  for (let i = 0; i < globalCount + localCount; i++) {
    const seed = i * 6;
    const local = i >= globalCount;
    const altitudeSample = random(seed + 2);
    const height = .34 * altitudeSample ** (local ? 1.93 : 1.43);
    // A second pass concentrates samples in the volume the camera enters.
    const azimuth = tau * random(seed + 1);
    const vertical = local ? Math.cos(.78 * Math.sqrt(random(seed))) : 2 * random(seed) - 1;
    const horizontal = Math.sqrt(1 - vertical * vertical);
    const a = Math.sin(azimuth) * horizontal;
    const b = Math.cos(azimuth) * horizontal;
    const x = a;
    const y = local ? -b * receiverZ + vertical * receiverY : vertical;
    const z = local ? b * receiverY + vertical * receiverZ : b;
    const ink = random(seed + 3);
    const radius = 1 + height;
    const envelope = smooth(height / .026) * (1 - .97 * smooth((height - .030) / .30));
    const texture = .67 + .33 * Math.sin(x * 17 - y * 11 + height * 65 + Math.sin(z * 14));
    const band = Math.min(7, Math.floor((.15 + .58 * envelope + .26 * texture) * (4.6 + 3.5 * ink)));
    const land = !local && isContinental(x, y, z);
    groups[band].push([x * radius, y * radius, z * radius, ink, height, local, random(seed + 4), land]);
  }

  // Build the projection and occlusion tests for the current camera position.
  function camera(w, h, radius, ingress, verticalOffset = 0, zoom = 1, rotation = null) {
    const depth = mix(4.55, 1.10, ingress);
    const eyeY = -.86 * ingress;
    const focal = zoom * mix(radius * Math.sqrt(4.55 ** 2 - 1), w * .47, ingress ** 1.65);
    const centerY = h * (mix(.5, .51, ingress) + verticalOffset);
    const wide = ingress * .34;
    const eyeSquared = depth * depth + eyeY * eyeY;
    const settling = smooth(ingress / .85);
    // Start with a north-up view of the Americas, then align with the local view.
    const latitude = mix(0, site.latitude + Math.asin(receiverY), settling);
    const longitude = rotation === null ? mix(-104 * Math.PI / 180, site.longitude, settling) : site.longitude + rotation;
    const sLat = Math.sin(latitude);
    const cLat = Math.cos(latitude);
    const sLon = Math.sin(longitude);
    const cLon = Math.cos(longitude);
    const right = worldPosition({ x: -sLon, y: cLon, z: 0 }, 1);
    const down = worldPosition({ x: sLat * cLon, y: sLat * sLon, z: -cLat }, 1);
    const front = worldPosition({ x: cLat * cLon, y: cLat * sLon, z: sLat }, 1);

    return {
      depth, eyeY, focal, centerY, wide, width: w, height: h, right, down, front,
      project(x, y, z) {
        const distance = depth - (front[0] * x + front[1] * y + front[2] * z);
        if (distance < .025) return null;
        const horizontal = right[0] * x + right[1] * y + right[2] * z;
        const vertical = down[0] * x + down[1] * y + down[2] * z - eyeY;
        const scale = focal / (distance + wide * Math.hypot(horizontal, vertical));
        return [w / 2 + horizontal * scale, centerY + vertical * scale, scale];
      },
      occulted(x, y, z) {
        // Test the open segment from the camera to the point against the unit globe.
        const vertical = down[0] * x + down[1] * y + down[2] * z;
        const forward = front[0] * x + front[1] * y + front[2] * z;
        const along = eyeSquared - eyeY * vertical - depth * forward;
        const lengthSquared = eyeSquared + x*x + y*y + z*z - 2 * (eyeY * vertical + depth * forward);
        return along > 0 && along < lengthSquared && eyeSquared - along * along / lengthSquared < 1;
      }
    };
  }

  const outerAltitude = .34;
  const surfaceSpeed = .53;
  const radialDelay = 2.3;
  const responseDuration = .80;
  const voiceCount = 6;

  // Shape the leading impulse and trailing decay of each wave.
  function envelope(age) {
    return smooth(age / .17) * (1 - smooth((age - .17) / .40));
  }

  // Assign the signal a voice and offset its onset by the geometric delay.
  function makeWave(reading, time, voice) {
    const length = Math.hypot(...reading.world);
    const origin = reading.world.map((value) => value / length);
    const start = time + reading.delay;
    return { ...reading, origin, start, end: start + travelTime(2, 0) + responseDuration, voice,
      strength: mix(.38, 1, Math.sin(reading.elevation)) * Math.min(1, (20200 / reading.range) ** 2) };
  }

  // Combine chord distance and altitude into a visual propagation delay.
  function travelTime(chord, altitude) {
    // A chord fixes an angular front on every concentric shell; altitude adds an inward transit time.
    return chord / surfaceSpeed + (outerAltitude - altitude) * radialDelay;
  }

  // Displace and project the shared particle field as GPS waves pass through it.
  function drawVolume(ctx, view, t, alpha, ingress, active, config, continents = 0, atmosphereOpacity = 1) {
    const entry = smooth((ingress - .08) / .92);
    const orbitAngle = (t - 7) * tau / 18;
    const cos = Math.cos(orbitAngle);
    const sin = Math.sin(orbitAngle);
    const { width, height, centerY, depth, eyeY, focal, wide, right, down, front } = view;
    const disturbance = (.021 + config.ionosphere * .00055) * (1 - continents * .86);
    const landInk = continents > 0 ? new Path2D() : null;
    const bright = active.length ? [new Path2D(), new Path2D(), new Path2D()] : [];
    ctx.save();
    ctx.globalAlpha *= alpha;
    for (let band = 0; band < groups.length; band++) {
      ctx.fillStyle = `rgba(238,238,240,${atmosphereOpacity * (.09 + band * .075 + entry * .08)})`;
      for (const point of groups[band]) {
        let [x, y, z, grain, altitude, local, rank, land] = point;
        let surfacePoint = false;
        if (local && rank > entry * .96) continue;
        if (!local) {
          const rotatedX = x * cos + z * sin;
          const rotatedZ = z * cos - x * sin;
          if (land && continents > 0) {
            // The original grain settles independently onto its geographic surface site.
            const settle = smooth((continents - rank * .34) / .66);
            const scale = (1.012 + grain * .022) / (1 + altitude);
            x = mix(rotatedX, x * scale, settle);
            y = mix(y, y * scale, settle);
            z = mix(rotatedZ, z * scale, settle);
            surfacePoint = settle > rank * .54;
          } else {
            x = rotatedX;
            z = rotatedZ;
          }
          const facing = (front[0] * x + front[1] * y + front[2] * z) / (1 + altitude);
          if (surfacePoint && view.occulted(x, y, z)) continue;
          const visibility = mix(.24 + .76 * (1 - Math.abs(facing)), .97, entry);
          if (!surfacePoint && rank > visibility * (1 - continents * .82)) continue;
        }

        let ripple = 0;
        if (active.length) {
          const radius = 1 + altitude;
          const nx = x / radius;
          const ny = y / radius;
          const nz = z / radius;
          const dense = 1 - smooth((altitude - .035) / .105);
          const rare = smooth((altitude - .16) / .16);
          const middle = (1 - dense) * (1 - rare);
          for (const wave of active) {
            const [ox, oy, oz] = wave.origin;
            const directional = clamp((1 + nx*ox + ny*oy + nz*oz) / 2) * 2 - 1;
            const chord = Math.sqrt(2 * (1 - directional));
            const age = t - wave.start - travelTime(chord, altitude);
            if (age <= 0 || age > responseDuration) continue;
            const packet = envelope(age);
            const release = envelope(age - .23);
            const spread = mix(1, .25, smooth((chord - .65) / 1.35));
            const strength = wave.strength * spread;
            const load = disturbance * strength * (1 - config.noise * grain * .003);
            const tangent = load * (middle * (.89 * packet - .25 * release) + rare * .24 * packet);
            const pressure = load * dense * (packet - .71 * release) * (1.8 + config.troposphere * .008);
            x += (directional * nx - ox) * tangent - nx * pressure;
            y += (directional * ny - oy) * tangent - ny * pressure;
            z += (directional * nz - oz) * tangent - nz * pressure;
            ripple += strength * packet * (.50 * dense + .56 * middle + .21 * rare);
          }
        }

        const distance = depth - (front[0] * x + front[1] * y + front[2] * z);
        if (distance < .025) continue;
        const horizontal = right[0] * x + right[1] * y + right[2] * z;
        const vertical = down[0] * x + down[1] * y + down[2] * z - eyeY;
        const scale = focal / (distance + wide * Math.hypot(horizontal, vertical));
        const px = width / 2 + horizontal * scale;
        const py = centerY + vertical * scale;
        if (px < -2 || py < -2 || px > width || py > height) continue;
        const size = Math.min(1.35, (.29 + grain ** 4 * .64) * (.56 + Math.sqrt(scale / 125) * .48));
        if (surfacePoint) {
          landInk.rect(px, py, size * 1.51, size * 1.51);
        } else {
          ctx.fillRect(px, py, size, size);
        }
        if (ripple > .095 && grain > .22) {
          const weight = Math.min(2, Math.floor(ripple * 5));
          bright[weight].rect(px, py, size * 1.52, size * 1.52);
        }
      }
    }
    if (landInk) {
      ctx.fillStyle = `rgba(230,230,234,${.38 + continents * .51})`;
      ctx.fill(landInk);
    }
    bright.forEach((path, band) => {
      ctx.fillStyle = `rgba(248,248,250,${atmosphereOpacity * (.28 + band * .25)})`;
      ctx.fill(path);
    });

    drawReceiver(ctx, view, smooth((t - 9.1) / 1.5), mix(1.3, 1.75, entry));
    ctx.restore();
  }

  // Place the blue marker at the projected receiver position.
  function drawReceiver(ctx, view, opacity, radius) {
    const position = view.project(...receiver);
    if (position && opacity > 0 && !view.occulted(...receiver)) {
      ctx.save();
      ctx.globalAlpha *= opacity;
      ctx.fillStyle = "#69b7ff";
      ctx.beginPath();
      ctx.arc(position[0], position[1], radius, 0, tau);
      ctx.fill();
      ctx.restore();
    }
  }

  let audio;
  let muted = true;
  let recordingOutput;

  // Build the voice, score, and wind nodes once and route them to the monitor.
  function enableAudio() {
    if (!audio) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      const context = new Audio();
      const master = context.createGain();
      master.gain.value = .22;
      const monitor = context.createGain();
      monitor.gain.value = muted ? 0 : 1;
      master.connect(monitor).connect(context.destination);
      const voices = Array.from({ length: voiceCount }, () => {
        const oscillator = context.createOscillator();
        const filter = context.createBiquadFilter();
        const level = context.createGain();
        const pan = context.createStereoPanner();
        oscillator.type = "triangle";
        filter.type = "lowpass";
        level.gain.value = 0;
        oscillator.connect(filter).connect(level).connect(pan).connect(master);
        oscillator.start();
        return { oscillator, level, filter, pan };
      });
      const score = ["sine", "triangle", "sine"].map((type) => {
        const oscillator = context.createOscillator();
        const level = context.createGain();
        const pan = context.createStereoPanner();
        oscillator.type = type;
        level.gain.value = 0;
        oscillator.connect(level).connect(pan).connect(master);
        oscillator.start();
        return { oscillator, level, pan };
      });
      const wind = context.createBufferSource();
      wind.buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
      const windSamples = wind.buffer.getChannelData(0);
      for (let i = 0; i < windSamples.length; i++) windSamples[i] = random(i + 41237) * 2 - 1;
      wind.loop = true;
      const windFilter = context.createBiquadFilter();
      windFilter.type = "bandpass";
      windFilter.Q.value = .7;
      const windLevel = context.createGain();
      windLevel.gain.value = 0;
      wind.connect(windFilter).connect(windLevel).connect(master);
      wind.start();
      audio = { context, master, monitor, voices, score, windFilter, windLevel,
        keyClicks: [], beepBuffers: new Map(), beeps: new Set(), permissionTone: null };
      const bytes = Uint8Array.from(atob(window.permissionNotificationAudio), (character) => character.charCodeAt(0));
      audio.notificationReady = context.decodeAudioData(bytes.buffer).then((buffer) => {
        audio.permissionTone = buffer;
        return buffer;
      }).catch((error) => {
        console.error(error);
        return null;
      });
    }
    return audio.context.state === "running" ? Promise.resolve() : audio.context.resume();
  }

  // Capture the master mix before the preview speaker’s mute control.
  async function startRecordingAudio() {
    const resumed = enableAudio();
    if (!audio) throw new Error("Web Audio non disponibile.");
    await resumed;
    if (!await audio.notificationReady) throw new Error("Il tono di notifica non è stato caricato.");
    recordingOutput = audio.context.createMediaStreamDestination();
    audio.master.connect(recordingOutput);
    return recordingOutput.stream;
  }

  // Disconnect the capture destination and stop its tracks.
  function stopRecordingAudio() {
    if (recordingOutput) {
      audio.master.disconnect(recordingOutput);
      recordingOutput.stream.getTracks().forEach((track) => track.stop());
      recordingOutput = null;
    }
  }

  // Keep the mix active whenever preview or recording needs it.
  function audioActive() {
    return !muted || !!recordingOutput;
  }

  // Apply mute to the speaker output and resume Web Audio when needed.
  function toggleMute() {
    muted = !muted;
    if (!muted) enableAudio()?.catch(console.error);
    if (audio) {
      audio.monitor.gain.setTargetAtTime(muted ? 0 : 1, audio.context.currentTime, .018);
      if (!audioActive()) stopBeeps();
    }
    return muted;
  }

  // Map GPS wave envelopes, image samples, and score values to the audio nodes.
  function sonify(waves, t, active, imageReading, scoreReading) {
    if (!audio) return;
    if (!active) stopBeeps();
    const now = audio.context.currentTime;
    const score = active && audioActive() ? scoreReading : null;
    audio.score.forEach(({ oscillator, level, pan }, index) => {
      const [frequency, gain] = score?.[["bass", "glass", "tick"][index]] || [100, 0];
      oscillator.frequency.setTargetAtTime(frequency, now, index === 2 ? .012 : .08);
      pan.pan.setTargetAtTime(index === 1 ? (score?.pan ?? 0) : 0, now, .06);
      level.gain.setTargetAtTime(gain, now, index === 2 ? .009 : .06);
    });
    const [windFrequency, windGain] = score?.noise || [370, 0];
    audio.windFilter.frequency.setTargetAtTime(windFrequency, now, .05);
    audio.windLevel.gain.setTargetAtTime(windGain, now, .025);
    audio.voices.forEach((voice, index) => {
      const reading = waves.find((wave) => wave.voice === index);
      const receiverDistance = reading ? Math.hypot(...reading.origin.map((value, axis) => value - receiver[axis])) : 0;
      const pulse = reading && active && audioActive()
        ? envelope(t - reading.start - travelTime(receiverDistance, 0)) : 0;
      if (pulse > 0) {
        const elevation = Math.sin(reading.elevation);
        voice.level.gain.setTargetAtTime(pulse * .14 * reading.strength * mix(1, .25, smooth((receiverDistance - .65) / 1.35)), now, .055);
        voice.oscillator.frequency.setTargetAtTime(carrier / 2 ** 23 - 27 + reading.doppler / 86, now, .1);
        voice.filter.frequency.setTargetAtTime(240 + 880 * elevation, now, .11);
        voice.pan.pan.setTargetAtTime(.75 * Math.sin(reading.azimuth), now, .11);
      } else if (active && audioActive() && imageReading && index === 0) {
        voice.level.gain.setTargetAtTime(.093 * imageReading.envelope * imageReading.density, now, .07);
        voice.oscillator.frequency.setTargetAtTime(85 + imageReading.luma * 2.2, now, .12);
        voice.filter.frequency.setTargetAtTime(190 + imageReading.luma * 3.4, now, .11);
        voice.pan.pan.setTargetAtTime(imageReading.pan, now, .11);
      } else {
        voice.level.gain.setTargetAtTime(0, now, .07);
      }
    });
  }

  // Cancel queued interface sounds when playback stops or seeks.
  function stopBeeps() {
    const now = audio.context.currentTime;
    for (const { source, level } of audio.beeps) {
      level.gain.cancelScheduledValues(now);
      level.gain.setTargetAtTime(0, now, .003);
      source.stop(now + .012);
    }
    audio.beeps.clear();
  }

  // Synthesize one deterministic notification chirp per satellite.
  function clickBuffer(context, id) {
    const rate = context.sampleRate;
    const spacing = .008 + (id % 5) * .00085;
    const buffer = context.createBuffer(1, Math.ceil((spacing + .009) * rate), rate);
    const samples = buffer.getChannelData(0);
    const resonance = 2600 + (id % 11) * 145;
    let previousNoise = 0;

    for (let i = 0; i < samples.length; i++) {
      const time = i / rate;
      const afterSecondClick = time >= spacing;
      const age = afterSecondClick ? time - spacing : time;
      if (age >= .006) continue;
      if (afterSecondClick && time - 1 / rate < spacing) previousNoise = 0;
      const noise = random(i + id * 47) * 2 - 1;
      const edge = (noise - previousNoise) * .43;
      previousNoise = noise;
      const ring = Math.sin(tau * resonance * (afterSecondClick ? 1.24 : 1) * age) * .27;
      const envelope = smooth(age / .00035) * (1 - smooth((age - .001) / .005));
      samples[i] = (edge + ring) * envelope * (afterSecondClick ? .66 : 1);
    }
    return buffer;
  }

  // Route one scheduled sound through gain and stereo pan to the master.
  function playInterfaceSound(buffer, offset, volume, stereo) {
    if (!buffer || !audioActive() || !audio || audio.context.state !== "running") return false;
    const { context, master } = audio;
    const at = context.currentTime + offset;
    const source = context.createBufferSource();
    const level = context.createGain();
    const pan = context.createStereoPanner();
    source.buffer = buffer;
    pan.pan.value = stereo;
    level.gain.value = volume;
    source.connect(level).connect(pan).connect(master);
    const beep = { source, level };
    audio.beeps.add(beep);
    source.start(at);
    source.onended = () => {
      audio.beeps.delete(beep);
      source.disconnect();
      level.disconnect();
      pan.disconnect();
    };
    return true;
  }

  // Cache chirps by catalog identifier for successive plays.
  function appearanceBeep(id, offset) {
    if (!audioActive() || !audio || audio.context.state !== "running") return false;
    const { context, beepBuffers } = audio;
    if (!beepBuffers.has(id)) beepBuffers.set(id, clickBuffer(context, id));
    return playInterfaceSound(beepBuffers.get(id), offset, .29, (id % 11 - 5) * .09);
  }

  // Play the decoded sample with the staged permission prompt.
  function permissionNotification(offset) {
    return playInterfaceSound(audio?.permissionTone, offset, .70, 0);
  }

  // Reuse five short click variants for the closing caption.
  function typingClick(index, offset) {
    if (!audioActive() || !audio || audio.context.state !== "running") return false;
    const { context, keyClicks } = audio;
    const variant = index % 5;
    if (!keyClicks[variant]) {
      const rate = context.sampleRate;
      const buffer = context.createBuffer(1, Math.ceil(rate * .024), rate);
      const samples = buffer.getChannelData(0);
      let filteredNoise = 0;
      for (let i = 0; i < samples.length; i++) {
        const age = i / rate;
        const noise = random(i + 257 * variant) * 2 - 1;
        filteredNoise += .23 * (noise - filteredNoise);
        const tap = Math.sin(tau * (1080 + 34 * variant) * age) * .65
          + Math.sin(tau * 2150 * age) * .15 + filteredNoise * .48;
        samples[i] = tap * smooth(age / .0009) * Math.exp(-age / .0043) * (1 - smooth((age - .016) / .008));
      }
      keyClicks[variant] = buffer;
    }
    return playInterfaceSound(keyClicks[variant], offset, .63, (variant - 2) * .035);
  }

  return { voiceCount, camera, drawVolume, drawReceiver, worldPosition, signal, makeWave, toggleMute, sonify, appearanceBeep, permissionNotification, typingClick, startRecordingAudio, stopRecordingAudio };
})();
