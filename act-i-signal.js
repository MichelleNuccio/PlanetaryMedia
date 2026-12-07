window.actISignal = (() => {
  const orbit = window.satellite;
  const THREE = window.THREE;
  const c = 299792.458;
  const carrier = 1575420000;
  const earthRate = 7.292115e-5;
  const site = { latitude: 40.8098 * Math.PI / 180, longitude: -73.9619 * Math.PI / 180, height: 0 };
  const station = orbit.geodeticToEcf(site);
  const up = new THREE.Vector3(station.x, station.y, station.z).normalize();
  const east = new THREE.Vector3(-Math.sin(site.longitude), Math.cos(site.longitude), 0);
  const north = new THREE.Vector3().crossVectors(up, east);
  const receiver = new THREE.Vector3(0, 1.07, .40).normalize();
  const records = window.gnssSatelliteData.filter(({ OBJECT_NAME, OPS_STATUS }) => OBJECT_NAME.startsWith("GPS ") && OPS_STATUS === "+");
  const withZone = (epoch) => epoch.endsWith("Z") ? epoch : epoch + "Z";
  const epoch = Math.max(...records.map(({ EPOCH }) => Date.parse(withZone(EPOCH))));
  // One cinematic second advances the orbital simulation by seven minutes.
  const orbitSecondsPerSecond = 420;
  const ease = (x) => THREE.MathUtils.smoothstep(x, 0, 1);

  function toScene(ecf) {
    const vector = new THREE.Vector3(ecf.x, ecf.y, ecf.z);
    const r = vector.length() / Math.hypot(station.x, station.y, station.z);
    // Logarithmic radial compression keeps the station on the unit sphere.
    const scale = (1 + .88 * Math.log(r)) / vector.length();
    const alongNorth = vector.dot(north);
    const alongUp = vector.dot(up);
    return new THREE.Vector3(vector.dot(east), alongUp * receiver.y + alongNorth * receiver.z,
      alongUp * receiver.z - alongNorth * receiver.y).multiplyScalar(scale);
  }

  function sample(satrec, t) {
    const date = new Date(epoch + (t - 25) * orbitSecondsPerSecond * 1000);
    const result = orbit.propagate(satrec, date);
    if (!result?.position || !result.velocity) return null;
    const angle = orbit.gstime(date);
    const ecf = orbit.eciToEcf(result.position, angle);
    const velocity = orbit.eciToEcf(result.velocity, angle);
    velocity.x += earthRate * ecf.y;
    velocity.y -= earthRate * ecf.x;
    const { azimuth, elevation, rangeSat: range } = orbit.ecfToLookAngles(site, ecf);
    const rate = ((ecf.x - station.x) * velocity.x + (ecf.y - station.y) * velocity.y
      + (ecf.z - station.z) * velocity.z) / range;
    return { position: toScene(ecf), azimuth, elevation, range, delay: range / c, doppler: -carrier * rate / c };
  }

  const candidates = records.map((record) => {
    const satrec = orbit.json2satrec({ ...record, EPOCH: withZone(record.EPOCH) });
    return { satrec, name: record.OBJECT_NAME, id: record.NORAD_CAT_ID, selection: sample(satrec, 33) };
  }).filter(({ selection }) => selection?.elevation > 5 * Math.PI / 180)
    .sort((a, b) => b.selection.elevation - a.selection.elevation);

  const selected = [];
  for (let quadrant = 0; quadrant < 4; quadrant++) {
    const best = candidates.find(({ selection }) => Math.floor(selection.azimuth / (Math.PI / 2)) === quadrant);
    if (best) selected.push(best);
  }
  for (const candidate of candidates) {
    if (selected.length === 4) break;
    if (!selected.includes(candidate)) selected.push(candidate);
  }

  // Precompute the trailing window; only the live satellite head is propagated per frame.
  const sampleStart = 22;
  const sampleStep = .1;
  const trailingSamples = 23;
  selected.forEach((satellite) => {
    satellite.history = Array.from({ length: 181 }, (_, i) => sample(satellite.satrec, sampleStart + i * sampleStep)?.position);
  });

  function createOrbits(scene) {
    const entries = selected.map((satellite) => {
      const trailGeometry = new THREE.BufferGeometry();
      const vertices = new Float32Array((trailingSamples + 1) * 3);
      const strength = Float32Array.from({ length: trailingSamples + 1 }, (_, i) => (i / trailingSamples) ** 1.6);
      trailGeometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3).setUsage(THREE.DynamicDrawUsage));
      trailGeometry.setAttribute("aStrength", new THREE.BufferAttribute(strength, 1));
      const trail = new THREE.Line(trailGeometry, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { uAlpha: { value: 0 } },
        vertexShader: `attribute float aStrength; varying float vStrength;
          void main() { vStrength = aStrength; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform float uAlpha; varying float vStrength;
          void main() { gl_FragColor = vec4(vec3(1.0), uAlpha * vStrength); }`
      }));
      trail.frustumCulled = false;
      const pointGeometry = new THREE.BufferGeometry();
      pointGeometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0], 3));
      const point = new THREE.Points(pointGeometry, new THREE.ShaderMaterial({
        transparent: true, depthWrite: false,
        uniforms: { uAlpha: { value: 0 }, uPixelScale: { value: 1 } },
        vertexShader: `uniform float uPixelScale;
          void main() { gl_PointSize = max(1.4, 2.9 * uPixelScale); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform float uAlpha;
          void main() { gl_FragColor = vec4(vec3(1.0), uAlpha * (1.0 - smoothstep(.12, .50, length(gl_PointCoord - .5)))); }`
      }));
      point.frustumCulled = false;
      scene.add(trail, point);
      return { satellite, trail, point, vertices };
    });

    return function update(t, pixelScale) {
      return entries.map(({ satellite, trail, point, vertices }, i) => {
        const reading = t >= 25 ? sample(satellite.satrec, t) : null;
        point.visible = trail.visible = !!reading;
        if (!reading) return null;
        const fadeIn = ease((t - 25 - i * .83) / 1.3);
        const fadeOut = 1 - ease((t - 33) / 3);
        point.position.copy(reading.position);
        point.material.uniforms.uPixelScale.value = pixelScale;
        point.material.uniforms.uAlpha.value = fadeIn * fadeOut * .94;
        trail.material.uniforms.uAlpha.value = fadeIn * fadeOut * .25;
        if (fadeIn * fadeOut > 0) {
          const headIndex = Math.floor((t - sampleStart) / sampleStep);
          let count = 0;
          for (let j = headIndex - trailingSamples + 1; j <= headIndex; j++) {
            const position = satellite.history[j];
            if (position) position.toArray(vertices, count++ * 3);
          }
          reading.position.toArray(vertices, count++ * 3);
          trail.geometry.setDrawRange(0, count);
          trail.geometry.attributes.position.needsUpdate = true;
        }
        return reading;
      });
    };
  }

  function passage(readings, t) {
    const span = 6.8 / Math.max(1, selected.length);
    const index = Math.floor((t - 33) / span);
    const reading = readings[index];
    if (t < 33 || !reading || reading.elevation <= 0) return null;
    const progress = (t - 33 - index * span) / span;
    const propagation = ease((progress - reading.delay * 1.4) / .70);
    const strength = ease(progress / .24) * (1 - ease((progress - .68) / .32));
    return { ...reading, propagation, strength, direction: reading.position.clone().sub(receiver).normalize() };
  }

  function createAudio() {
    let audio;
    function silence() {
      if (!audio) return;
      const now = audio.context.currentTime;
      audio.level.gain.cancelScheduledValues(now);
      audio.level.gain.setTargetAtTime(0, now, .055);
    }
    async function enable() {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error("Web Audio non disponibile.");
      if (!audio) {
        const context = new Audio();
        const oscillator = context.createOscillator();
        const filter = context.createBiquadFilter();
        const level = context.createGain();
        const pan = context.createStereoPanner();
        oscillator.type = "triangle";
        filter.type = "lowpass";
        level.gain.value = 0;
        oscillator.connect(filter).connect(level).connect(pan).connect(context.destination);
        oscillator.start();
        audio = { context, oscillator, filter, level, pan };
      }
      await audio.context.resume();
    }
    function update(event, t) {
      if (!audio || !event || event.strength <= 0) {
        silence();
        return;
      }
      const { context, oscillator, filter, level, pan } = audio;
      const now = context.currentTime;
      const lift = Math.sin(event.elevation);
      const falloff = Math.min(1, (20200 / event.range) ** 2);
      const grain = .48 + .52 * Math.sin(t * 2.6 + event.delay * 55) ** 2;
      oscillator.frequency.setTargetAtTime(carrier / 2 ** 23 - 27 + event.doppler / 86, now, .09);
      filter.frequency.setTargetAtTime(240 + 880 * lift, now, .09);
      pan.pan.setTargetAtTime(.75 * Math.sin(event.azimuth), now, .09);
      level.gain.setTargetAtTime(.075 * event.strength * lift * falloff * grain, now, .065);
    }
    return { enable, update, silence };
  }

  return { receiver: toScene(station), createOrbits, passage, createAudio, identifiers: selected.map(({ name, id }) => ({ name, id })) };
})();
