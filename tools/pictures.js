'use strict';

// Draws landscapes in the page, for the README's pictures and for measuring, so that
// no real photos are needed. Runs in the browser: page.evaluate(drawPhotos, …).
// Returns JPEG files, or PNG where a name says so.
async function drawPhotos({ count = 1, width = 1600, height = 1200, names = [], grain = 10 }) {
  // The mulberry32 generator, for the same pictures every time.
  const generator = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  // [sky above, sky below, sun, far hills, near hills]
  const MOODS = [
    ['#274b7a', '#f3c9a5', '#fff1d0', '#8b87a8', '#1d2b3a'],
    ['#5b9bd0', '#e4f1f7', '#ffffff', '#8fb0b8', '#2f5a3c'],
    ['#3a2453', '#ef8a62', '#ffe2a8', '#8a4f78', '#22162f'],
    ['#7fa7b8', '#f7eccf', '#fffbe8', '#a9b79a', '#4e6130'],
    ['#0f1c38', '#54719b', '#e8eefc', '#3b5278', '#0a121f'],
  ];
  const draw = (index) => {
    const random = generator(index * 97 + 5);
    const [above, below, sun, far, near] = MOODS[index % MOODS.length];
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d');
    const sky = context.createLinearGradient(0, 0, 0, height * 0.75);
    sky.addColorStop(0, above);
    sky.addColorStop(1, below);
    context.fillStyle = sky;
    context.fillRect(0, 0, width, height);
    const [x, y, size] = [width * (0.25 + random() * 0.5), height * (0.25 + random() * 0.15), height * 0.06];
    const glow = context.createRadialGradient(x, y, size * 0.8, x, y, size * 6);
    glow.addColorStop(0, `${sun}aa`);
    glow.addColorStop(1, `${sun}00`);
    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);
    context.fillStyle = sun;
    context.beginPath();
    context.arc(x, y, size, 0, 7);
    context.fill();
    const LAYERS = 6;
    for (let layer = 0; layer < LAYERS; layer++) {
      const part = layer / (LAYERS - 1);
      context.fillStyle = `color-mix(in srgb, ${near} ${Math.round(part * 100)}%, ${far})`;
      const waves = Array.from({ length: 6 }, (_, i) => [2 ** i * (1.2 + random()), random() * 7, 0.09 / 1.75 ** i]);
      context.beginPath();
      context.moveTo(0, height);
      for (let at = 0; at <= width; at += 2) {
        const hill = waves.reduce((sum, [often, shift, tall]) => sum + tall * Math.sin((at / width) * often * 6.3 + shift), 0);
        context.lineTo(at, height * (0.5 + part * 0.36 - hill * (1.1 - part * 0.5)));
      }
      context.lineTo(width, height);
      context.fill();
    }
    // Grain as a camera has it, or the files would be far smaller than those of photos.
    const pixels = context.getImageData(0, 0, width, height);
    const { data } = pixels;
    for (let i = 0; i < data.length; i += 4) {
      const noise = (random() - 0.5) * grain;
      data[i] += noise;
      data[i + 1] += noise;
      data[i + 2] += noise;
    }
    context.putImageData(pixels, 0, 0);
    return canvas;
  };
  const files = [];
  for (let i = 0; i < count; i++) {
    const name = names[i] ?? `photo-${i + 1}.jpg`;
    const type = name.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const canvas = draw(i);
    files.push(new File([await new Promise((resolve) => canvas.toBlob(resolve, type, 0.92))], name, { type }));
  }
  return files;
}

module.exports = { drawPhotos };
