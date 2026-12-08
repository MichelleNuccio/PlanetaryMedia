window.performanceSequence = (() => {
  // Load the local images used by the fragment globe and binary stream.
  const turn = Math.PI * 2;
  const landsatImage = new Image();
  landsatImage.src = window.landsatNewYorkImage;
  const worldImage = new Image();
  worldImage.src = window.blueMarbleImage;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const ease = (value) => {
    const t = clamp(value);
    return t * t * (3 - 2 * t);
  };
  const mix = (a, b, t) => a + (b - a) * t;

  // Hash a seed to keep texture and particle placement stable across seeks.
  function noise(index) {
    let hash = Math.imul(index ^ 0x632be59b, 0x9e3779b1);
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
  }

  // Create the square canvas used to sample the Landsat image.
  function texture(size) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    return canvas;
  }

  // Set scene cues and share caption timing between the text and typing sounds.
  let raster;
  const columns = 96;
  const scanStart = 84;
  const mapStart = 105;
  const captionStart = 140;
  const captionTitle = "You are here";
  const captionCoordinates = "40.80969° N, 73.96365° W";
  const titleKeyInterval = .105;
  const coordinateKeyInterval = .07;
  const coordinatesDelay = 1.5;
  const typingTimes = [
    ...Array.from(captionTitle, (_, index) => captionStart + index * titleKeyInterval),
    ...Array.from(captionCoordinates, (_, index) => captionStart + coordinatesDelay + (index + 1) * coordinateKeyInterval)
  ];

  let globeTiles;
  let collageImage;

  // Cache latitude-band tiles, then project and depth-sort them each frame.
  function drawFragmentGlobe(ctx, view, t, field) {
    if (!worldImage.naturalWidth) return;
    if (!globeTiles) {
      collageImage = document.createElement("canvas");
      collageImage.width = worldImage.naturalWidth;
      collageImage.height = worldImage.naturalHeight;
      const collageInk = collageImage.getContext("2d");
      collageInk.filter = "grayscale(100%) brightness(122%)";
      collageInk.drawImage(worldImage, 0, 0);
      globeTiles = [];
      const position = (lat, lon, radius = 1) => field.worldPosition({
        x: Math.cos(lat) * Math.cos(lon), y: Math.cos(lat) * Math.sin(lon), z: Math.sin(lat)
      }, radius);
      const rows = 30;
      const equatorialColumns = 40;
      const step = Math.PI / rows;
      for (let row = 0; row < rows; row++) {
        const lat = -Math.PI / 2 + (row + .5) * step;
        const count = Math.max(1, Math.round(equatorialColumns * Math.cos(lat)));
        const longitudeStep = turn / count;
        for (let col = 0; col < count; col++) {
          const id = row * 79 + col;
          const lon = -Math.PI + (col + .5) * longitudeStep;
          const center = position(lat, lon);
          const height = 1 + (noise(id + 341) - .5) * .12;
          const raised = center.map((coordinate) => coordinate * height);
          const displayScale = 1 + .42 * ease((height - 1) / .06);
          const halfWidth = longitudeStep * mix(.435, .49, noise(id + 24));
          const halfHeight = step * mix(.42, .49, noise(id + 39));
          const east = position(lat, lon + halfWidth, height);
          const north = position(lat + halfHeight, lon, height);
          const u = (lon + Math.PI - halfWidth) / turn;
          const v = .5 - (lat + halfHeight) / Math.PI;
          globeTiles.push({ id, center, raised, east, north, displayScale, u, v,
            du: 2 * halfWidth / turn, dv: 2 * halfHeight / Math.PI });
        }
      }
    }
    const assembly = ease((t - scanStart) / 3.2);
    const fade = 1 - ease((t - (mapStart - .8)) / .8);
    const { width: imageWidth, height: imageHeight } = collageImage;
    const visibleTiles = [];
    for (const { id, center, raised, east, north, displayScale, u, v, du, dv } of globeTiles) {
      const reveal = ease((assembly - noise(id + 58) * .72) / .28);
      if (!reveal || view.occulted(...center)) continue;
      const origin = view.project(...raised);
      const right = view.project(...east);
      const top = view.project(...north);
      if (!origin || !right || !top) continue;
      const [x, y] = origin;
      const dx = right[0] - x;
      const dy = right[1] - y;
      const ux = x - top[0];
      const uy = y - top[1];
      if (dx * uy - dy * ux < .4) continue;
      const scatter = (.30 + 1 - reveal) * 15 * (noise(id + 546) - .5);
      const limbFade = ease((dx * uy - dy * ux) / 3);
      visibleTiles.push({ depth: origin[2], opacity: fade * reveal * limbFade,
        x: x + scatter, y: y - scatter, dx: dx * displayScale, dy: dy * displayScale,
        ux: ux * displayScale, uy: uy * displayScale, u, v, du, dv });
    }
    visibleTiles.sort((a, b) => a.depth - b.depth);
    for (const { opacity, x, y, dx, dy, ux, uy, u, v, du, dv } of visibleTiles) {
      ctx.save();
      ctx.globalAlpha *= opacity;
      ctx.transform(dx, dy, ux, uy, x, y);
      ctx.drawImage(collageImage, u * imageWidth, v * imageHeight, du * imageWidth, dv * imageHeight, -1, -1, 2, 2);
      ctx.restore();
    }
    field.drawReceiver(ctx, view, fade * assembly, 1.55);
  }

  // Convert Landsat pixels into a cached 96 × 96 grid of luminance bytes.
  function imageData() {
    if (raster || !landsatImage.complete || !landsatImage.naturalWidth) return raster;
    const samplingCanvas = texture(columns);
    const ctx = samplingCanvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(landsatImage, 0, 0, columns, columns);
    const { data } = ctx.getImageData(0, 0, columns, columns);
    raster = new Uint8Array(columns * columns);
    for (let i = 0; i < raster.length; i++) {
      raster[i] = Math.round(data[i * 4] * .2126 + data[i * 4 + 1] * .7152 + data[i * 4 + 2] * .0722);
    }
    return raster;
  }

  // Read the grid in scan order and derive controls for the soundtrack.
  function imageReading(t) {
    if (t < scanStart || t >= captionStart) return null;
    const samples = imageData();
    if (!samples) return null;
    const offset = Math.min(samples.length - columns, Math.floor((t - scanStart) * 141));
    let density = 0;
    let weight = 0;
    let luma = 0;
    for (let column = 0; column < columns; column++) {
      const value = samples[offset + column];
      luma += value;
      weight += value * (column / (columns - 1) * 2 - 1);
      for (let bit = 0; bit < 8; bit++) density += (value >> bit) & 1;
    }
    const envelope = ease((t - scanStart) / 2) * (1 - ease((t - 137) / 8));
    return { luma: luma / columns, density: density / (8 * columns), pan: luma ? weight / luma : 0, envelope };
  }

  // Draw the bits of the source bytes as a falling particle stream.
  function drawBinaryRain(ctx, view, elapsed, duration, ingress) {
    const samples = imageData();
    const opacity = ease(elapsed / 1.8) * ease((duration - elapsed) / 1.35);
    if (!samples || opacity <= 0) return;

    const { width, height } = view;
    const unit = width / 470;
    ctx.save();
    const digitFont = `${7 * unit}px ui-monospace, monospace`;
    const largeDigitFont = `${11 * unit}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#dedee1';
    ctx.strokeStyle = '#dedee1';
    ctx.lineWidth = .55 * unit;
    for (let i = 0; i < 3400; i++) {
      const seed = i * 8 + 10400;
      const fraction = noise(seed);
      const x = fraction * width;
      const edge = Math.abs(2 * fraction - 1);
      const margin = view.centerY + height * (mix(-.18, -.02, ingress) + .10 * edge ** 2);
      const speed = mix(.06, .21, noise(seed + 1));
      const phase = noise(seed + 2) + elapsed * speed;
      const y = (phase % 1) * margin;
      const falloff = ease(y / 35) * ease((margin - y) / 58);
      const intensity = noise(seed + 3);
      const bitIndex = (i + Math.floor(phase) * 3400) % (samples.length * 8);
      const byte = samples[Math.floor(bitIndex / 8)];
      const bit = (byte >> (7 - bitIndex % 8)) & 1;
      if (noise(seed + 4) < .03) {
        ctx.font = noise(seed + 5) < .23 ? largeDigitFont : digitFont;
        ctx.globalAlpha = opacity * falloff * mix(.32, .84, intensity);
        ctx.fillText(bit, x, y);
      } else {
        const size = unit * mix(.65, 2.65, intensity);
        ctx.globalAlpha = opacity * falloff * (.065 + .72 * intensity ** 3);
        if (bit) ctx.fillRect(x, y, size, size);
        else ctx.strokeRect(x, y, size, size);
      }
    }
    ctx.restore();
  }

  const mapParticleWidth = 640;
  const mapParticleCount = 205000;
  const mapStepDuration = 4.25;
  const particleSettleTime = .42;
  const particleArrivalWindow = mapStepDuration - particleSettleTime;
  const mapWidths = [12000, 7600, 4400, 2450, 1350, 720, 370, 190];
  // Load the fixed map views centered on the receiver.
  const mapImages = (window.barnardOrtho || []).map((src) => {
    const image = new Image();
    image.src = src;
    return image;
  });
  const mapLevels = [];

  // Derive the sound of the binary stream from its scan position.
  function binarySound(elapsed) {
    const bytes = imageData();
    if (!bytes) return 0;
    const step = Math.floor(elapsed * 13);
    const bit = (bytes[Math.floor(step / 8) % bytes.length] >> (7 - step % 8)) & 1;
    return bit ? Math.exp(-5 * (elapsed * 13 % 1)) : 0;
  }

  // Shape the sound envelope of each map zoom step.
  function mapSound(t) {
    const elapsed = Math.max(0, t - mapStart);
    const index = Math.min(mapWidths.length - 1, Math.floor(elapsed / mapStepDuration));
    const age = elapsed - index * mapStepDuration;
    const gathering = ease(age / .35) * (1 - ease((age - 3.45) / .8));
    const rate = 4.7 + index * .47;
    const phase = age * rate;
    const grain = noise(Math.floor(phase) + index * 53);
    return { index, gathering, tick: gathering * grain * Math.exp(-7 * (phase % 1)) };
  }

  // Sample the imagery and water mask into a repeatable particle layer.
  function mapLevel(index) {
    if (mapLevels[index]) return mapLevels[index];
    const image = mapImages[index];
    if (!image?.naturalWidth) return null;

    const samples = document.createElement("canvas");
    samples.width = image.naturalWidth;
    samples.height = image.naturalHeight;
    const sampleInk = samples.getContext("2d", { willReadFrequently: true });
    sampleInk.drawImage(image, 0, 0);
    const { data } = sampleInk.getImageData(0, 0, samples.width, samples.height);
    sampleInk.clearRect(0, 0, samples.width, samples.height);
    const metersToPixels = samples.width / mapWidths[index];
    sampleInk.setTransform(metersToPixels, 0, 0, -metersToPixels, samples.width / 2, samples.height / 2);
    for (const polygon of window.barnardWater || []) {
      sampleInk.beginPath();
      for (const ring of polygon) {
        sampleInk.moveTo(...ring[0]);
        for (let i = 1; i < ring.length; i++) sampleInk.lineTo(...ring[i]);
        sampleInk.closePath();
      }
      sampleInk.fill("evenodd");
    }
    const water = sampleInk.getImageData(0, 0, samples.width, samples.height).data;
    const surface = document.createElement("canvas");
    surface.width = mapParticleWidth;
    surface.height = 2 * mapParticleWidth;
    const ink = surface.getContext("2d");
    const particles = [];
    const shadow = index < 3 ? .31 : .17;
    for (let i = 0; i < mapParticleCount; i++) {
      const seed = i * 7 + 3949;
      const u = noise(seed);
      const v = noise(seed + 1);
      const offset = 4 * (Math.floor(v * samples.height) * samples.width + Math.floor(u * samples.width));
      const imageLuminance = (data[offset] * .2126 + data[offset + 1] * .7152 + data[offset + 2] * .0722) / 255;
      const luminance = mix(imageLuminance, .06, water[offset + 3] / 255);
      const detail = clamp((luminance - shadow) / (1 - shadow)) ** .56;
      const column = u * 19;
      const row = v * 38;
      const patch = Math.floor(column) + Math.floor(row) * 20 + 8137;
      const blendX = ease(column % 1);
      const blendY = ease(row % 1);
      const patchDensity = mix(
        mix(noise(patch), noise(patch + 1), blendX),
        mix(noise(patch + 20), noise(patch + 21), blendX),
        blendY
      );
      const grain = noise(seed + 2);
      if (grain > .10 + detail * mix(.40, 1.15, patchDensity)) continue;
      particles.push({
        x: u * surface.width,
        y: v * surface.height,
        radius: mix(.42, 1.56, noise(seed + 4) ** 3),
        opacity: .02 + .92 * detail * mix(.40, 1, noise(seed + 3)),
        pulseDuration: mix(.14, particleSettleTime, noise(seed + 5)),
        pulsePeak: mix(.22, .72, noise(seed + 6)),
        originX: noise(seed + 62183) * surface.width,
        originY: noise(seed + 62189) * surface.height
      });
    }
    const level = { surface, ink, particles, drawn: 0 };
    mapLevels[index] = level;
    return level;
  }

  // Cache settled particles and rebuild the layer after backwards seeks.
  function paintMapParticles(level, count) {
    const { surface, ink, particles } = level;
    if (count < level.drawn) {
      ink.clearRect(0, 0, surface.width, surface.height);
      level.drawn = 0;
    }
    ink.fillStyle = "#ededee";
    for (let i = level.drawn; i < count; i++) {
      const { x, y, radius, opacity } = particles[i];
      ink.globalAlpha = opacity;
      ink.beginPath();
      ink.arc(x, y, radius, 0, turn);
      ink.fill();
    }
    level.drawn = count;
  }

  // Blend adjacent map scales and animate the arrival of particles.
  function drawMap(ctx, w, h, t) {
    const elapsed = t - mapStart;
    const visibility = 1 - ease((t - 148.35) / .65);
    if (visibility <= 0) return;
    const index = Math.min(mapImages.length - 1, Math.floor(elapsed / mapStepDuration));
    const current = mapLevel(index);
    if (!current) return;
    const age = elapsed - index * mapStepDuration;
    const firstLevel = index === 0;
    const formationAge = Math.max(0, age - (firstLevel ? .45 : 0));
    const arrivalWindow = particleArrivalWindow - (firstLevel ? .45 : 0);
    const progress = ease(age / mapStepDuration);
    const count = current.particles.length;
    const settled = Math.floor(count * clamp((formationAge - particleSettleTime) / arrivalWindow));
    const arriving = firstLevel ? count : Math.floor(count * clamp(formationAge / arrivalWindow));
    const previous = index > 0 && progress < 1 ? mapLevel(index - 1) : null;
    const targetWidth = mapWidths[index];
    const previousWidth = firstLevel ? targetWidth * 1.12 : mapWidths[index - 1];
    const viewWidth = previousWidth * (targetWidth / previousWidth) ** clamp(age / mapStepDuration);
    const currentScale = targetWidth / viewWidth;
    const previousScale = previousWidth / viewWidth;
    const currentX = (1 - currentScale) * w / 2;
    const currentY = (1 - currentScale) * h / 2;

    ctx.save();
    if (previous) {
      paintMapParticles(previous, previous.particles.length);
      const previousBounds = [(1 - previousScale) * w / 2, (1 - previousScale) * h / 2,
        w * previousScale, h * previousScale];
      const currentBounds = [currentX, currentY, w * currentScale, h * currentScale];
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.rect(...currentBounds);
      ctx.clip("evenodd");
      ctx.globalAlpha = visibility;
      ctx.drawImage(previous.surface, ...previousBounds);
      ctx.restore();
      ctx.save();
      ctx.beginPath();
      ctx.rect(...currentBounds);
      ctx.clip();
      ctx.globalAlpha = visibility * (1 - progress);
      ctx.drawImage(previous.surface, ...previousBounds);
      ctx.restore();
    }
    paintMapParticles(current, settled);
    ctx.globalAlpha = visibility;
    ctx.save();
    ctx.translate(currentX, currentY);
    ctx.scale(currentScale, currentScale);
    ctx.drawImage(current.surface, 0, 0, w, h);
    ctx.scale(w / current.surface.width, h / current.surface.height);
    ctx.fillStyle = "#ededee";
    for (let i = settled; i < arriving; i++) {
      const { x, y, radius, opacity, pulseDuration, pulsePeak, originX, originY } = current.particles[i];
      const arrival = (i + 1) / count * arrivalWindow;
      const phase = clamp((formationAge - arrival) / pulseDuration);
      const swell = ease(phase / pulsePeak) * (1 - ease((phase - pulsePeak) / (1 - pulsePeak)));
      const glow = ease(phase / pulsePeak) + .55 * swell;
      const motion = firstLevel ? ease((formationAge - arrival * .7) / (arrival * .3 + pulseDuration)) : ease(phase);
      const startX = firstLevel ? current.surface.width / 2 + (originX - current.surface.width / 2) / currentScale
        : x + (originX / current.surface.width - .5) * 29;
      const startY = firstLevel ? current.surface.height / 2 + (originY - current.surface.height / 2) / currentScale
        : y + (originY / current.surface.height - .5) * 29;
      const particleOpacity = firstLevel ? mix(.29 * ease(age / .23), Math.min(1, opacity * glow), motion)
        : Math.min(1, opacity * glow);
      ctx.globalAlpha = visibility * particleOpacity;
      ctx.beginPath();
      ctx.arc(mix(startX, x, motion), mix(startY, y, motion), radius * (1 + .65 * swell), 0, turn);
      ctx.fill();
    }
    ctx.restore();

    ctx.font = '6px ui-monospace, monospace';
    ctx.fillStyle = '#efeff0';
    for (let i = 0; i < 46; i++) {
      const seed = i * 7 + index * 389;
      const symbol = noise(seed + 2) >= .5 ? 1 : 0;
      const start = noise(seed + 3) * particleArrivalWindow;
      const span = mix(.15, particleSettleTime, noise(seed + 4));
      const phase = (age - start) / span;
      if (phase <= 0 || phase >= 1) continue;
      ctx.globalAlpha = visibility * Math.sin(phase * Math.PI) * mix(.12, .47, noise(seed + 5));
      ctx.fillText(symbol, noise(seed) * w, noise(seed + 1) * h);
    }
    ctx.restore();
  }

  // Reveal the final title and coordinates on the typing cue.
  function drawLocationCaption(ctx, w, h, t) {
    const typingTime = t - captionStart;
    if (typingTime < 0 || t >= 149) return;

    const headingCount = Math.min(captionTitle.length, 1 + Math.floor(typingTime / titleKeyInterval));
    const coordinateCount = Math.max(0, Math.min(captionCoordinates.length, Math.floor((typingTime - coordinatesDelay) / coordinateKeyInterval)));
    const typingCoordinates = typingTime >= coordinatesDelay;
    const cursor = Math.floor(typingTime / .34) % 2 === 0 ? "▏" : "";
    ctx.save();
    ctx.globalAlpha *= 1 - ease((t - 148.35) / .65);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#f4f4f4";
    ctx.strokeStyle = "rgba(0,0,0,.85)";
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.font = "18px ui-monospace, monospace";
    const title = captionTitle.slice(0, headingCount) + (typingCoordinates ? "" : cursor);
    ctx.strokeText(title, w / 2, h / 2 + 52);
    ctx.fillText(title, w / 2, h / 2 + 52);
    if (typingCoordinates) {
      ctx.font = "11px ui-monospace, monospace";
      const location = captionCoordinates.slice(0, coordinateCount) + (coordinateCount < captionCoordinates.length ? cursor : "");
      ctx.strokeText(location, w / 2, h / 2 + 73);
      ctx.fillText(location, w / 2, h / 2 + 73);
    }
    ctx.restore();
  }

  return { drawMap, drawLocationCaption, drawBinaryRain, drawFragmentGlobe, ease, imageReading,
    binarySound, mapSound, scanStart, mapStart, captionStart, typingTimes };
})();
