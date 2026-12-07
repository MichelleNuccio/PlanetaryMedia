window.performanceSequence = (() => {
  const blue = "#63b8ff";
  const white = "#eeedf3";
  const accent = "#f7f7f7";
  const turn = Math.PI * 2;
  const landsatImage = new Image();
  landsatImage.src = window.landsatNewYorkImage;
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const ease = (value) => {
    const t = clamp(value);
    return t * t * (3 - 2 * t);
  };
  const mix = (a, b, t) => a + (b - a) * t;

  function noise(index) {
    let hash = Math.imul(index ^ 0x632be59b, 0x9e3779b1);
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
    return ((hash ^ (hash >>> 13)) >>> 0) / 4294967296;
  }

  function dot(ctx, x, y, radius, color) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, turn);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function texture(size) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    return canvas;
  }

  const dust = texture(768);
  const dustInk = dust.getContext("2d");
  for (let i = 0; i < 10800; i++) {
    const opacity = .028 + Math.pow(noise(4 * i + 2), 5) * .35;
    dustInk.fillStyle = `rgba(212,211,224,${opacity})`;
    const size = .55 + noise(4 * i + 3) * 1.75;
    dustInk.fillRect(noise(4 * i) * 768, noise(4 * i + 1) * 768, size, size);
  }

  function drawDust(ctx, w, h, opacity) {
    const zoom = Math.max(w, h);
    ctx.save();
    ctx.globalAlpha *= opacity;
    ctx.drawImage(dust, (w - zoom) / 2, (h - zoom) / 2, zoom, zoom);
    ctx.restore();
  }

  let raster;
  const columns = 96;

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

  function imageReading(t) {
    if (t < 80 || t >= 145) return null;
    const samples = imageData();
    if (!samples) return null;
    const offset = Math.min(samples.length - columns, Math.floor((t - 80) * 141));
    let density = 0;
    let weight = 0;
    let luma = 0;
    for (let column = 0; column < columns; column++) {
      const value = samples[offset + column];
      luma += value;
      weight += value * (column / (columns - 1) * 2 - 1);
      for (let bit = 0; bit < 8; bit++) density += (value >> bit) & 1;
    }
    return { luma: luma / columns, density: density / (8 * columns), pan: luma ? weight / luma : 0 };
  }

  function particleArc(ctx, x, y, radius, count, seed, angle, u) {
    for (let i = 0; i < count; i++) {
      const index = seed + i * 3;
      const a = noise(index) * angle;
      const distance = radius + (noise(index + 1) - .5) * u * 12;
      const intensity = noise(index + 2);
      ctx.fillStyle = intensity > .991 ? accent : `rgba(228,227,240,${.08 + intensity * .50})`;
      const mark = (.68 + intensity * 1.26) * u;
      ctx.fillRect(x + Math.cos(a) * distance, y + Math.sin(a) * distance, mark, mark);
    }
  }

  function imageSquare(ctx, w, h, t, mode) {
    if (!landsatImage.complete || !landsatImage.naturalWidth) return;
    const diameter = Math.min(h * .77, w * .81);
    const centerX = w / 2;
    const centerY = h / 2;
    const src = Math.min(landsatImage.naturalWidth, landsatImage.naturalHeight);
    const sourceOffset = (landsatImage.naturalWidth - src) / 2;
    const rowCount = mode === "scan" ? 54 : 46;
    const step = diameter / rowCount;
    const sourceStep = src / rowCount;
    const scan = ease((t - 80) / 10);
    const assembly = ease((t - 107) / 5.5);
    const release = ease((t - 92.5) / 2.5);
    ctx.save();
    ctx.filter = mode === "scan" ? "grayscale(1) brightness(.86) contrast(1.25)" : "grayscale(1) contrast(1.12)";
    for (let row = 0; row < rowCount; row++) {
      for (let col = 0; col < rowCount;) {
        const id = row * rowCount + col;
        const segment = Math.min(rowCount - col, 1 + Math.floor(noise(id + 900) * 5));
        const dx = (col + segment / 2) / rowCount * 2 - 1;
        const dy = (row + .5) / rowCount * 2 - 1;
        const jitter = noise(id + 2482);
        const inside = dx * dx + dy * dy < .91 + jitter * .2;
        const visible = mode === "scan" ? row / rowCount < scan : assembly > noise(id + 805) * .59;
        if (inside && visible) {
          const scatter = (1 - assembly) ** 2 * diameter;
          const shift = mode === "scan"
            ? (jitter - .5) * step * (1.5 + 10 * Math.exp(-Math.abs(row / rowCount - scan) * 24) + 36 * release)
            : (jitter - .5) * (step * 2.1 + scatter * .26);
          const dropout = noise(id + 1832) < (mode === "scan" ? .13 : .034);
          if (!dropout) {
            ctx.drawImage(landsatImage, sourceOffset + sourceStep * col, sourceStep * row, sourceStep * segment, sourceStep,
              centerX - diameter / 2 + col * step + shift, centerY - diameter / 2 + row * step + (mode === "scan" ? release * dy * diameter * .16 : 0), segment * step + .15, step + .15);
          }
        }
        col += segment;
      }
    }
    ctx.restore();
    ctx.save();
    ctx.globalAlpha *= mode === "scan" ? scan * .58 : assembly * .42;
    particleArc(ctx, centerX, centerY, diameter * .495, 2200, 4276, turn, Math.max(.67, diameter / 470));
    ctx.restore();
  }

  function drawDownlink(ctx, w, h, t) {
    drawDust(ctx, w, h, .72);
    const unit = Math.min(w, h) / 470;
    const progress = ease((t - 95) / 12);
    const bytes = imageData();
    if (!bytes) return;
    const start = Math.floor((t - 95) * 610);
    const focusX = w * .5;
    const focusY = h * .76;
    for (let i = 0; i < 5700; i++) {
      const speed = .015 + noise(i * 5 + 1) * .06;
      const row = (noise(i * 5 + 2) + (t - 95) * speed) % 1;
      const tunnel = Math.max(.10, 1 - progress * row ** 3 * .94);
      const x = focusX + (noise(i * 5) - .5) * w * tunnel;
      const y = row * focusY;
      const intensity = noise(i * 5 + 3);
      const mark = unit * (.45 + intensity * 2.2);
      ctx.fillStyle = intensity > .990 ? accent : `rgba(225,225,236,${intensity ** 2 * (.25 + .50 * row)})`;
      const byte = bytes[(start + Math.floor(i / 8)) % bytes.length];
      if ((byte >> (7 - i % 8)) & 1) ctx.fillRect(x, y, mark, mark);
      else {
        ctx.strokeStyle = ctx.fillStyle;
        ctx.strokeRect(x, y, mark, mark);
      }
    }
    particleArc(ctx, focusX, focusY, unit * (20 + Math.sin(t * 3) * 4), 440, 41519, turn, unit);
    dot(ctx, focusX, focusY, 1.7 * unit, accent);
  }

  function drawNetwork(ctx, w, h, t) {
    const data = imageData();
    if (!data) return;
    const progress = ease((t - 114) / 10);
    const size = Math.min(w, h);
    const width = size * .90;
    const centerX = w / 2;
    const centerY = h / 2;
    for (let address = 0; address < data.length; address++) {
      const row = Math.floor(address / columns) / columns;
      const column = address % columns / columns;
      const value = data[address] / 255;
      const packet = Math.floor(row * 12) * 12 + Math.floor(column * 12);
      const phase = ease((progress - noise(packet + 414) * .62) / .38);
      const drift = (1 - phase) ** 2;
      const x = centerX + (column - .5) * width + (noise(packet + 801) - .5) * w * drift;
      const y = centerY + (row - .5) * width + (noise(packet + 390) - .5) * h * drift;
      const mark = .32 + value * 1.36;
      ctx.fillStyle = `rgba(233,234,239,${value ** 1.9 * (.31 + .42 * phase)})`;
      ctx.fillRect(x, y, mark, mark);
    }
  }

  function drawMap(ctx, w, h, t) {
    const close = ease((t - 141) / 7);
    const arrive = ease((t - 124) / 7);
    const size = Math.min(w, h);
    const unit = Math.max(.65, size / 550);
    const turnAngle = -.32;
    const cos = Math.cos(turnAngle);
    const sin = Math.sin(turnAngle);
    drawDust(ctx, w, h, (1 - close) * .47);
    ctx.save();
    ctx.globalAlpha *= 1 - close;
    for (let i = 0; i < 21500; i++) {
      const x = noise(i * 4) * w;
      const y = noise(i * 4 + 1) * h;
      const dx = (x - w / 2) * cos + (y - h / 2) * sin;
      const dy = (y - h / 2) * cos - (x - w / 2) * sin;
      const tile = Math.floor(x / (size * .155)) + Math.floor(y / (size * .155)) * 91;
      if (noise(tile + 1559) > arrive || dx < -size * .26 + Math.sin(dy / size * 9) * size * .023) continue;
      const gridX = Math.abs(Math.sin(dx / size * 36));
      const gridY = Math.abs(Math.sin(dy / size * 55));
      const street = Math.exp(-Math.min(gridX, gridY) * 8);
      const grain = noise(i * 4 + 2);
      const mark = unit * (.70 + grain ** 3 * 2.6);
      const light = (.082 + street * .82) * grain;
      ctx.fillStyle = grain > .988 && street > .6 ? accent : `rgba(218,220,232,${light})`;
      ctx.fillRect(x, y, mark, mark);
    }
    ctx.restore();

    const point = ease((t - 130) / 3);
    ctx.save();
    ctx.globalAlpha *= point;
    dot(ctx, w / 2, h / 2, mix(size * .035, 27, close), "#0a84ff30");
    dot(ctx, w / 2, h / 2, mix(size * .007, 13, close), "#fff");
    dot(ctx, w / 2, h / 2, mix(size * .005, 10.5, close), "#0a84ff");
    ctx.restore();
  }

  function draw(ctx, w, h, t) {
    if (t < 95) imageSquare(ctx, w, h, t, "scan");
    else if (t < 107) drawDownlink(ctx, w, h, t);
    else if (t < 114) imageSquare(ctx, w, h, t, "assemble");
    else if (t < 124) drawNetwork(ctx, w, h, t);
    else drawMap(ctx, w, h, t);
  }

  return { draw, ease, imageReading };
})();
