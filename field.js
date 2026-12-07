window.signalField = (() => {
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

  function random(n) {
    let hash = Math.imul(n ^ 214013, 0x85ebca6b);
    hash = Math.imul(hash ^ (hash >>> 15), 0xc2b2ae35);
    return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
  }

  const east = [-Math.sin(site.longitude), Math.cos(site.longitude), 0];
  const north = [-Math.sin(site.latitude) * Math.cos(site.longitude),
    -Math.sin(site.latitude) * Math.sin(site.longitude), Math.cos(site.latitude)];
  const up = [Math.cos(site.latitude) * Math.cos(site.longitude),
    Math.cos(site.latitude) * Math.sin(site.longitude), Math.sin(site.latitude)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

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
    groups[band].push([x * radius, y * radius, z * radius, ink, height, local, random(seed + 4)]);
  }

  function camera(w, h, radius, ingress) {
    const depth = mix(4.55, 1.10, ingress);
    const eyeY = -.86 * ingress;
    const focal = mix(radius * Math.sqrt(4.55 ** 2 - 1), w * .47, ingress ** 1.65);
    const centerY = h * mix(.5, .51, ingress);
    const wide = ingress * .34;
    const eyeSquared = depth * depth + eyeY * eyeY;
    const settling = smooth(ingress / .85);
    // Start with a north-up view of the Americas, then align with the local view.
    const latitude = mix(0, site.latitude + Math.asin(receiverY), settling);
    const longitude = mix(-104 * Math.PI / 180, site.longitude, settling);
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

  function envelope(age) {
    return smooth(age / .17) * (1 - smooth((age - .17) / .40));
  }

  function makeWave(reading, time, voice) {
    const length = Math.hypot(...reading.world);
    const origin = reading.world.map((value) => value / length);
    const start = time + reading.delay;
    return { ...reading, origin, start, end: start + travelTime(2, 0) + responseDuration, voice,
      strength: mix(.38, 1, Math.sin(reading.elevation)) * Math.min(1, (20200 / reading.range) ** 2) };
  }

  function travelTime(chord, altitude) {
    // A chord fixes an angular front on every concentric shell; altitude adds an inward transit time.
    return chord / surfaceSpeed + (outerAltitude - altitude) * radialDelay;
  }

  function drawVolume(ctx, view, t, alpha, ingress, active, config) {
    const entry = smooth((ingress - .08) / .92);
    const orbitAngle = (t - 7) * tau / 18;
    const cos = Math.cos(orbitAngle);
    const sin = Math.sin(orbitAngle);
    const { width, height, centerY, depth, eyeY, focal, wide, right, down, front } = view;
    const disturbance = .021 + config.ionosphere * .00055;
    const bright = active.length ? [new Path2D(), new Path2D(), new Path2D()] : [];
    ctx.save();
    ctx.globalAlpha *= alpha;
    for (let band = 0; band < groups.length; band++) {
      ctx.fillStyle = `rgba(238,238,240,${.09 + band * .075 + entry * .08})`;
      for (const point of groups[band]) {
        let [x, y, z, grain, altitude, local, rank] = point;
        if (local && rank > entry * .96) continue;
        if (!local) {
          // The thin shell drifts past the viewer, with less foreground grain toward the centre.
          const rotatedX = x * cos + z * sin;
          z = z * cos - x * sin;
          x = rotatedX;
          const facing = Math.abs(front[0] * x + front[1] * y + front[2] * z) / (1 + altitude);
          const visibility = mix(.24 + .76 * (1 - facing), .97, entry);
          if (rank > visibility) continue;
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
        ctx.fillRect(px, py, size, size);
        if (ripple > .095 && grain > .22) {
          const weight = Math.min(2, Math.floor(ripple * 5));
          bright[weight].rect(px, py, size * 1.52, size * 1.52);
        }
      }
    }
    bright.forEach((path, band) => {
      ctx.fillStyle = `rgba(248,248,250,${.28 + band * .25})`;
      ctx.fill(path);
    });

    const locationVisibility = smooth((t - 9.1) / 1.5);
    const position = view.project(...receiver);
    if (position && locationVisibility > 0) {
      ctx.globalAlpha *= locationVisibility;
      ctx.fillStyle = "#69b7ff";
      ctx.beginPath();
      ctx.arc(position[0], position[1], mix(1.3, 1.75, entry), 0, tau);
      ctx.fill();
    }
    ctx.restore();
  }

  let audio;
  let muted = true;
  let recordingOutput;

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
      audio = { context, master, monitor, voices, beepBuffers: new Map(), beeps: new Set(), permissionTone: null };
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

  async function startRecordingAudio() {
    const resumed = enableAudio();
    if (!audio) throw new Error("Web Audio non disponibile.");
    await resumed;
    if (!await audio.notificationReady) throw new Error("Il tono di notifica non è stato caricato.");
    recordingOutput = audio.context.createMediaStreamDestination();
    audio.master.connect(recordingOutput);
    return recordingOutput.stream;
  }

  function stopRecordingAudio() {
    if (recordingOutput) {
      audio.master.disconnect(recordingOutput);
      recordingOutput.stream.getTracks().forEach((track) => track.stop());
      recordingOutput = null;
    }
  }

  function audioActive() {
    return !muted || !!recordingOutput;
  }

  function toggleMute() {
    muted = !muted;
    if (!muted) enableAudio()?.catch(console.error);
    if (audio) {
      audio.monitor.gain.setTargetAtTime(muted ? 0 : 1, audio.context.currentTime, .018);
      if (!audioActive()) stopBeeps();
    }
    return muted;
  }

  function sonify(waves, t, active, imageReading) {
    if (!audio) return;
    if (!active) stopBeeps();
    const now = audio.context.currentTime;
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
        const imageEnvelope = smooth((t - 80) / 2) * (1 - smooth((t - 137) / 8));
        voice.level.gain.setTargetAtTime(.093 * imageEnvelope * imageReading.density, now, .07);
        voice.oscillator.frequency.setTargetAtTime(85 + imageReading.luma * 2.2, now, .12);
        voice.filter.frequency.setTargetAtTime(190 + imageReading.luma * 3.4, now, .11);
        voice.pan.pan.setTargetAtTime(imageReading.pan, now, .11);
      } else {
        voice.level.gain.setTargetAtTime(0, now, .07);
      }
    });
  }

  function stopBeeps() {
    const now = audio.context.currentTime;
    for (const { source, level } of audio.beeps) {
      level.gain.cancelScheduledValues(now);
      level.gain.setTargetAtTime(0, now, .003);
      source.stop(now + .012);
    }
    audio.beeps.clear();
  }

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

  function appearanceBeep(id, offset) {
    if (!audioActive() || !audio || audio.context.state !== "running") return false;
    const { context, beepBuffers } = audio;
    if (!beepBuffers.has(id)) beepBuffers.set(id, clickBuffer(context, id));
    return playInterfaceSound(beepBuffers.get(id), offset, .29, (id % 11 - 5) * .09);
  }

  function permissionNotification(offset) {
    return playInterfaceSound(audio?.permissionTone, offset, .70, 0);
  }

  return { voiceCount, camera, drawVolume, worldPosition, signal, makeWave, toggleMute, sonify, appearanceBeep, permissionNotification, startRecordingAudio, stopRecordingAudio };
})();
