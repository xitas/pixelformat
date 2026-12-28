'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { Crop } = loadScripts(['Crop']);
const { START } = Crop;
const PHOTO = { width: 4000, height: 3000 };
const SQUARE = { width: 1, height: 1 };
const WIDE = { width: 16, height: 9 };
const box = (x, y, width, height) => ({ x, y, width, height });
const HANDLES = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];

// Whether the corners lie in the picture, worked out in another way than in the engine:
// the corners of the frame are turned back around the middle.
function hasNoEmptyCorner({ width, height }, angle, frame) {
  const { width: across, height: down } = Crop.bounds({ width, height }, angle);
  const turn = (-angle * Math.PI) / 180;
  return [[0, 0], [1, 0], [0, 1], [1, 1]].every(([i, j]) => {
    const [x, y] = [frame.x + i * frame.width - across / 2, frame.y + j * frame.height - down / 2];
    const [u, v] = [x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn)];
    return Math.abs(u) <= width / 2 + 1e-5 && Math.abs(v) <= height / 2 + 1e-5;
  });
}

test('begins with the whole picture', () => {
  assert.deepEqual(Crop.frameOf(PHOTO, START), box(0, 0, 4000, 3000));
  assert.deepEqual(Crop.frameOf(PHOTO, START, 'original'), box(0, 0, 4000, 3000));
  const { size, isUntouched, matrix } = Crop.plan(PHOTO, START);
  assert.deepEqual([size.width, size.height, isUntouched, matrix], [4000, 3000, true, [1, 0, 0, 1, 0, 0]]);
});

test('moves a frame, and stops at the edges', () => {
  const frame = box(100, 100, 500, 400);
  assert.deepEqual(Crop.move(PHOTO, 0, frame, 130, 90), box(130, 90, 500, 400));
  assert.deepEqual(Crop.move(PHOTO, 0, frame, -50, 9999), box(0, 2600, 500, 400));
  assert.deepEqual(Crop.move(PHOTO, 0, frame, 10.4, 10.6), box(10, 11, 500, 400));
  assert.deepEqual(Crop.move(PHOTO, 0, box(0, 0, 4000, 3000), 5, 5), box(0, 0, 4000, 3000));
});

test('every handle moves its own sides, down to one pixel and up to the edges', () => {
  const frame = box(1000, 1000, 600, 400);
  const moved = Object.fromEntries(HANDLES.map((handle) => [handle, Crop.drag(PHOTO, 0, frame, handle, 50, 30)]));
  assert.deepEqual(moved, {
    n: box(1000, 1030, 600, 370), ne: box(1000, 1030, 650, 370), e: box(1000, 1000, 650, 400), se: box(1000, 1000, 650, 430),
    s: box(1000, 1000, 600, 430), sw: box(1050, 1000, 550, 430), w: box(1050, 1000, 550, 400), nw: box(1050, 1030, 550, 370),
  });
  // Past the side that lies opposite, and out of the picture.
  assert.deepEqual(Crop.drag(PHOTO, 0, frame, 'nw', 9999, 9999), box(1599, 1399, 1, 1));
  assert.deepEqual(Crop.drag(PHOTO, 0, frame, 'se', -9999, -9999), box(1000, 1000, 1, 1));
  assert.deepEqual(Crop.drag(PHOTO, 0, frame, 'nw', -9999, -9999), box(0, 0, 1600, 1400));
  assert.deepEqual(Crop.drag(PHOTO, 0, frame, 'se', 9999, 9999), box(1000, 1000, 3000, 2000));
  assert.deepEqual(Crop.drag(PHOTO, 0, frame, 'se', 9999, 10), box(1000, 1000, 3000, 410), 'one edge does not hold the other');
});

test('handles keep the shape, with the opposite side or the middle in its place', () => {
  const frame = box(1000, 1000, 500, 500);
  for (const [handle, expected] of Object.entries({
    se: box(1000, 1000, 600, 600), nw: box(990, 990, 510, 510), e: box(1000, 950, 600, 600), s: box(995, 1000, 510, 510), ne: box(1000, 900, 600, 600),
  })) assert.deepEqual(Crop.drag(PHOTO, 0, frame, handle, handle === 'nw' ? -10 : 100, handle === 'ne' ? 0 : handle === 'nw' ? 0 : 10, SQUARE), expected, handle);
  assert.deepEqual(Crop.drag(PHOTO, 0, frame, 'se', 9999, 0, SQUARE), box(1000, 1000, 2000, 2000));
  const wide = Crop.drag(PHOTO, 0, box(0, 0, 1600, 900), 'se', 160, 0, WIDE);
  assert.deepEqual(wide, box(0, 0, 1760, 990));
});

test('another shape keeps the middle and as much of the area as fits', () => {
  const shapes = { original: box(0, 0, 4000, 3000), '1:1': box(500, 0, 3000, 3000), '16:9': box(0, 375, 4000, 2250), '9:16': box(1156, 0, 1688, 3000), '3:2': box(0, 167, 4000, 2667) };
  for (const [name, expected] of Object.entries(shapes)) {
    const [width, height] = name.split(':').map(Number);
    assert.deepEqual(Crop.frameOf(PHOTO, START, name === 'original' ? name : { width, height }), expected, name);
  }
  assert.deepEqual(Crop.frameOf(PHOTO, START, 'swapped'), box(875, 0, 2250, 3000));
  assert.deepEqual(Crop.frameOf(PHOTO, Crop.turn(PHOTO, START, 1), 'swapped'), box(0, 875, 3000, 2250));
  // With room for all of the area.
  const edit = Crop.withFrame(PHOTO, START, null, box(1000, 1000, 900, 400));
  assert.deepEqual(Crop.frameOf(PHOTO, edit, SQUARE), box(1150, 900, 600, 600));
  // And back again to what was chosen.
  assert.deepEqual(Crop.frameOf(PHOTO, edit), box(1000, 1000, 900, 400));
  // At an edge the frame gets smaller, as its middle stays.
  const near = Crop.withFrame(PHOTO, START, null, box(0, 0, 400, 100));
  assert.deepEqual(Crop.frameOf(PHOTO, near, SQUARE), box(150, 0, 101, 101), 'to half a pixel');
});

test('straightening leaves no empty corner, and gives the frame back afterwards', () => {
  for (const picture of [PHOTO, { width: 3000, height: 4000 }, { width: 3, height: 3 }, { width: 7, height: 5 }, { width: 20_000, height: 3 }, { width: 5, height: 9001 }]) {
    for (const shape of [null, 'original', SQUARE, WIDE, { width: 9, height: 16 }, { width: 1000, height: 1 }]) {
      for (let angle = -45; angle <= 45; angle += 4.5) {
        const edit = Crop.straighten(picture, START, angle);
        const frame = Crop.frameOf(picture, edit, shape);
        const about = `${picture.width}x${picture.height} ${JSON.stringify(shape)} ${angle}: ${JSON.stringify(frame)}`;
        assert.ok(hasNoEmptyCorner(picture, edit.angle, frame), about);
        assert.ok(frame.width >= 1 && frame.height >= 1 && [frame.x, frame.y, frame.width, frame.height].every(Number.isInteger), about);
      }
    }
    assert.deepEqual(Crop.frameOf(picture, Crop.straighten(picture, Crop.straighten(picture, START, 20), 0)), Crop.frameOf(picture, START));
  }
  // As large as it can be: one pixel more on each side does not fit.
  const { x, y, width, height } = Crop.frameOf(PHOTO, Crop.straighten(PHOTO, START, 10));
  assert.ok(width > 3000 && !Crop.fits(PHOTO, 10, box(x - 2, y - 2, width + 4, height + 4)));
});

test('the angle has tenths, up to 45, and none for pictures of a pixel or two', () => {
  assert.deepEqual([12.34, -99, 45.04, -0.04].map((angle) => Crop.straighten(PHOTO, START, angle).angle), [12.3, -45, 45, 0]);
  const line = { width: 500, height: 2 };
  assert.equal(Crop.canStraighten(line), false);
  assert.deepEqual(Crop.frameOf(line, Crop.straighten(line, START, 30)), box(0, 0, 500, 2));
});

test('moves and drags inside a straightened picture', () => {
  const edit = Crop.straighten(PHOTO, START, 30);
  let frame = Crop.frameOf(PHOTO, edit, SQUARE);
  frame = Crop.resize(PHOTO, 30, frame, { width: 300 }, SQUARE);
  for (const [x, y] of [[-9999, 0], [9999, 0], [0, -9999], [0, 9999], [9999, 9999]]) {
    const moved = Crop.move(PHOTO, 30, frame, x, y);
    assert.ok(hasNoEmptyCorner(PHOTO, 30, moved));
    assert.notDeepEqual(moved, frame);
    for (const handle of HANDLES) for (const shape of [null, SQUARE]) assert.ok(hasNoEmptyCorner(PHOTO, 30, Crop.drag(PHOTO, 30, moved, handle, x / 2, y / 2, shape)));
  }
});

test('turning and mirroring take the frame along', () => {
  const edit = Crop.withFrame(PHOTO, START, null, box(100, 200, 300, 400));
  const right = Crop.turn(PHOTO, edit, 1);
  assert.deepEqual(Crop.frameOf(PHOTO, right), box(2400, 100, 400, 300));
  assert.deepEqual(Crop.turn(PHOTO, right, -1), edit);
  assert.deepEqual(Crop.turn(PHOTO, edit, 4), edit);
  assert.deepEqual(Crop.turn(PHOTO, edit, -1), Crop.turn(PHOTO, edit, 3));
  const mirrored = Crop.flip(PHOTO, edit);
  assert.deepEqual(Crop.frameOf(PHOTO, mirrored), box(3600, 200, 300, 400));
  assert.deepEqual(Crop.flip(PHOTO, Crop.flip(PHOTO, right)), right);
  assert.equal(Crop.flip(PHOTO, Crop.straighten(PHOTO, edit, 7)).angle, -7);
});

// Where a point of the picture is in the result.
const at = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];

test('the matrix shows the same part of the picture, however it is turned', () => {
  const seen = (edit, { x, y }) => {
    const { matrix, frame } = Crop.plan(PHOTO, edit);
    const [u, v] = at(matrix, x, y);
    return [u - frame.x, v - frame.y].map((value) => Math.round(value * 1000) / 1000 || 0);
  };
  const edit = Crop.withFrame(PHOTO, START, null, box(100, 200, 300, 400));
  const corner = { x: 100, y: 200 };
  assert.deepEqual(seen(edit, corner), [0, 0]);
  assert.deepEqual(seen(Crop.turn(PHOTO, edit, 1), corner), [400, 0]);
  assert.deepEqual(seen(Crop.turn(PHOTO, edit, 2), corner), [300, 400]);
  assert.deepEqual(seen(Crop.turn(PHOTO, edit, 3), corner), [0, 300]);
  assert.deepEqual(seen(Crop.flip(PHOTO, edit), corner), [300, 0]);
  // Mirrored as it is seen, also when it was turned before.
  assert.deepEqual(seen(Crop.flip(PHOTO, Crop.turn(PHOTO, edit, 1)), corner), [0, 0]);
  // The middle of the frame stays where it is in the picture.
  const straight = Crop.straighten(PHOTO, edit, 12);
  const { frame } = Crop.plan(PHOTO, straight);
  const [u, v] = seen(straight, { x: 250, y: 400 });
  assert.ok(Math.hypot(u - frame.width / 2, v - frame.height / 2) < 1.5);
});

test('sizes follow the shape, and nothing is enlarged unless it may be', () => {
  const frame = box(0, 0, 3143, 3143);
  const sizeOf = (wanted, shape = SQUARE, of = frame) => {
    const { width, height, isLimited } = Crop.size(of, shape, wanted);
    return [width, height, isLimited];
  };
  assert.deepEqual(sizeOf(null), [3143, 3143, false]);
  assert.deepEqual(sizeOf({ width: 1080 }), [1080, 1080, false]);
  assert.deepEqual(sizeOf({ height: 1080 }, WIDE, box(0, 0, 4000, 2250)), [1920, 1080, false]);
  assert.deepEqual(sizeOf({ width: 1080 }, WIDE, box(0, 0, 3143, 1768)), [1080, 608, false], 'the shape counts, not the rounded frame');
  assert.deepEqual(sizeOf({ width: 1080 }, WIDE, box(0, 0, 1080, 607)), [1080, 608, false]);
  assert.deepEqual([sizeOf({ longest: 1000 }, WIDE), sizeOf({ longest: 1000 }, { width: 9, height: 16 })], [[1000, 563, false], [563, 1000, false]]);
  assert.deepEqual(sizeOf({ percent: 50 }), [1572, 1572, false]);
  assert.deepEqual(sizeOf({ percent: 0.001 }), [1, 1, false]);
  assert.deepEqual(sizeOf({ width: 5000 }), [3143, 3143, true]);
  assert.deepEqual(sizeOf({ percent: 200 }), [3143, 3143, true]);
  assert.deepEqual(sizeOf({ width: 5000, mayEnlarge: true }), [5000, 5000, false]);
  assert.deepEqual(sizeOf({ width: 100 }, null, box(0, 0, 200, 50)), [100, 25, false]);
  assert.deepEqual(Crop.size(frame, SQUARE, { width: 5000 }).wanted, { width: 5000, height: 5000 });
});

test('a picture is untouched only when nothing at all is changed', () => {
  const isUntouched = (edit, shape, wanted) => Crop.plan(PHOTO, edit, shape, wanted).isUntouched;
  assert.equal(isUntouched(START, 'original', { width: 9000 }), true, 'not enlarged');
  assert.equal(isUntouched(START, { width: 4, height: 3 }, { percent: 100 }), true);
  assert.equal(isUntouched(Crop.turn(PHOTO, START, 4), null, null), true);
  for (const edit of [Crop.turn(PHOTO, START, 1), Crop.flip(PHOTO, START), Crop.straighten(PHOTO, START, 0.1), Crop.withFrame(PHOTO, START, null, box(0, 0, 3999, 3000))]) assert.equal(isUntouched(edit), false);
  assert.equal(isUntouched(START, SQUARE), false);
  assert.equal(isUntouched(START, null, { percent: 50 }), false);
  assert.equal(isUntouched(START, null, { percent: 200, mayEnlarge: true }), false);
});

test('very small and very wide pictures', () => {
  const pixel = { width: 1, height: 1 };
  for (const shape of [null, 'original', SQUARE, WIDE]) assert.deepEqual(Crop.frameOf(pixel, START, shape), box(0, 0, 1, 1));
  assert.deepEqual(Crop.drag(pixel, 0, box(0, 0, 1, 1), 'se', 5, 5), box(0, 0, 1, 1));
  const line = { width: 30_000, height: 1 };
  assert.deepEqual(Crop.frameOf(line, START, SQUARE), box(15_000, 0, 1, 1));
  assert.deepEqual(Crop.frameOf(line, Crop.turn(line, START, 1)), box(0, 0, 1, 30_000));
  assert.deepEqual(Crop.size(box(0, 0, 30_000, 1), null, { width: 100 }).height, 1);
});

test('fields set one side from the top left', () => {
  const frame = box(100, 100, 400, 300);
  assert.deepEqual(Crop.resize(PHOTO, 0, frame, { width: 500 }), box(100, 100, 500, 300));
  assert.deepEqual(Crop.resize(PHOTO, 0, frame, { height: 9999 }), box(100, 100, 400, 2900));
  assert.deepEqual(Crop.resize(PHOTO, 0, frame, { height: 600 }, { width: 4, height: 3 }), box(100, 100, 800, 600));
  assert.deepEqual(Crop.resize(PHOTO, 0, frame, { width: 0 }), box(100, 100, 1, 300));
});
