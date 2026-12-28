'use strict';

// Compares the TIFF reader with Pillow, another reader. The fixtures don't change, so
// that this passes on one computer is enough.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ROOT, loadScripts } = require('../unit/helpers.js');
const { makeTiffs } = require('../../tools/make-fixtures.js');

const { TiffRead } = loadScripts(['SvgFile', 'Formats', 'TiffRead']);
const python = ['python3', 'python'].find((name) => spawnSync(name, ['-I', '-c', 'import PIL'], { encoding: 'utf8' }).status === 0);

// Writes the pixels of each fixture, and large files of its own with their pixels.
// "I;16" is gray with 16 bits, of which Pillow has no good way to 8 bits.
const SCRIPT = `
import os, random, sys
from PIL import Image
fixtures, out = sys.argv[1:]
def save(image, name):
    if image.mode.startswith('I;16'):
        raw = image.tobytes()
        order = 'big' if image.mode.endswith('B') else 'little'
        pixels = bytes(v for i in range(0, len(raw), 2) for v in [(int.from_bytes(raw[i:i+2], order) * 255 + 32767) // 65535] * 3 + [255])
    else:
        pixels = image.convert('RGBA').tobytes()
    with open(os.path.join(out, name + '.rgba'), 'wb') as f: f.write(pixels)
for name in sorted(os.listdir(fixtures)):
    if not name.startswith('tiff-'): continue
    try:
        with Image.open(os.path.join(fixtures, name)) as image:
            image.load()
            save(image, name)
    except Exception as error:
        print(name, type(error).__name__)
random.seed(4)
noise = Image.frombytes('RGB', (700, 500), random.randbytes(700 * 500 * 3))
smooth = Image.radial_gradient('L').resize((700, 500)).convert('RGB')
mixed = Image.blend(noise, smooth, 0.9)
mixed.paste((9, 9, 9), (0, 100, 700, 300))
kinds = {'RGB': mixed, 'RGBA': mixed.copy(), 'L': mixed.convert('L'), 'LA': mixed.convert('LA'), 'P': mixed.quantize(200), '1': mixed.convert('1')}
kinds['RGBA'].putalpha(smooth.convert('L'))
for mode, image in kinds.items():
    for compression in ['raw', 'packbits', 'tiff_lzw', 'tiff_adobe_deflate']:
        for predictor in [1, 2]:
            if predictor == 2 and (mode == '1' or compression in ('raw', 'packbits')): continue
            name = '%s-%s-%d.tif' % (mode, compression, predictor)
            image.save(os.path.join(out, name), compression=compression, tiffinfo={317: predictor} if predictor == 2 else {})
            with Image.open(os.path.join(out, name)) as again: save(again, name)
`;

// By 90 degrees to the right.
function turn(data, width, height) {
  const turned = [];
  for (let y = 0; y < width; y++) for (let x = 0; x < height; x++) turned.push(...data.subarray(((height - 1 - x) * width + y) * 4).subarray(0, 4));
  return turned;
}

test('reads TIFF files as Pillow does', { skip: !python && 'Pillow is not installed' }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tiff-pillow-'));
  try {
    const fixtures = path.join(ROOT, 'tests', 'fixtures');
    const { stdout, stderr, status } = spawnSync(python, ['-I', '-c', SCRIPT, fixtures, out], { encoding: 'utf8' });
    assert.equal(status, 0, stderr);
    const files = fs.readdirSync(out).filter((name) => name.endsWith('.rgba')).map((name) => name.slice(0, -5));
    assert.equal(stdout, '', 'Pillow opens all of them');
    assert.equal(files.length, Object.keys(makeTiffs()).length + 34);
    for (const name of files) {
      const { width, height, orientation, isDamaged, ...image } = TiffRead.read(new Uint8Array(fs.readFileSync(path.join(name.startsWith('tiff-') ? fixtures : out, name))));
      // Pillow turns the image upright, which here is left to the caller.
      assert.ok(orientation === 1 || orientation === 6);
      const data = orientation === 1 ? image.data : turn(image.data, width, height);
      const expected = fs.readFileSync(path.join(out, `${name}.rgba`));
      assert.deepEqual([data.length, isDamaged], [expected.length, false], name);
      // It rounds down where colors are multiplied by the opacity.
      const tolerance = name.includes('multiplied') ? 1 : 0;
      const at = data.findIndex((value, i) => Math.abs(value - expected[i]) > tolerance);
      assert.ok(at < 0, `${name}: byte ${at} is ${data[at]}, not ${expected[at]}`);
    }
  } finally {
    fs.rmSync(out, { recursive: true });
  }
});
