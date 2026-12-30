'use strict';

// Photos for the browser tests of Inspect. The browser draws the pictures; names,
// camera and place are made up.
const I = require('../unit/inspect/images.js');
const HF = require('../unit/inspect/heif.js');

const { J, T } = I;
const text = (tag, value) => ({ tag, type: T.ASCII, value });
const ratio = (tag, ...value) => ({ tag, type: T.RATIONAL, value });
const file = (name, data) => ({ name, mimeType: '', buffer: Buffer.from(data) });

// A JPEG file with mountains, and with a red block if there is something `more`.
async function drawn(page, width, height, more = false) {
  const base64 = await page.evaluate(([w, h, isMore]) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const context = canvas.getContext('2d');
    const fill = (color, ...points) => {
      context.fillStyle = color;
      context.beginPath();
      for (const [x, y] of points) context.lineTo(x * w, y * h);
      context.fill();
    };
    fill('#8fbbe4', [0, 0], [1, 0], [1, 0.55], [0, 0.55]);
    fill('#5b6570', [0, 0.55], [0.3, 0.15], [0.55, 0.5], [0.75, 0.25], [1, 0.55]);
    fill('#1d4a63', [0, 0.55], [1, 0.55], [1, 1], [0, 1]);
    if (isMore) fill('#c0392b', [0.7, 0.6], [0.95, 0.6], [0.95, 0.9], [0.7, 0.9]);
    return canvas.toDataURL('image/jpeg', 0.9).split(',')[1];
  }, [width, height, more]);
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

// 46° 36′ N, 7° 54′ E is in the mountains of Switzerland.
const exif = (thumbnail = null) => I.tiff({
  thumbnail,
  ifd0: [text(0x10f, 'Lumen'), text(0x110, 'X100'), text(0x131, 'Example Editor 1.0')],
  exif: [
    ratio(0x829a, [1, 250]), ratio(0x829d, [56, 10]), { tag: 0x8827, type: T.SHORT, value: 200 }, text(0x9003, '2026:06:21 18:42:10'),
    ratio(0x920a, [23, 1]), text(0xa430, 'Sam Sample'), text(0xa431, 'LX-000000'), text(0xa434, 'Lumen 23 mm F2'),
  ],
  gps: [text(1, 'N'), ratio(2, [46, 1], [36, 1], [0, 1]), text(3, 'E'), ratio(4, [7, 1], [54, 1], [0, 1]), text(0x10, 'T'), ratio(0x11, [120, 1])],
});

// With a location, and a preview from before it was cut. Has everything of the mockup.
async function lake(page, { width = 1500, height = 1000 } = {}) {
  const older = await drawn(page, 160, 140, true);
  return file('mountain-lake.jpg', I.injectJpeg(await drawn(page, width, height), [J.exif(exif(older))]));
}

const heic = () => file('phone.heic', HF.cameraHeic({ exif: exif() }));
const plain = (name = 'plain.png') => file(name, I.png({ width: 40, height: 30 }));

module.exports = { drawn, exif, file, heic, lake, plain };
