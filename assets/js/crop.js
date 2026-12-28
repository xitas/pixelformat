'use strict';

// Where a picture is cut, how it is turned and which size it gets. Everything is in the
// real pixels of the picture, whole ones for frames, so nothing depends on a screen.
// Pure.
//
// A picture is { width, height }, upright. An edit is what a person did to it:
//   { turns, isFlipped, angle, base }   mirrored first, then turned to the right by
//              `turns` quarters, then straightened by `angle` degrees, also to the
//              right, around its middle. `base` is the frame that was chosen last, as
//              { frame, angle, shape }, or null for the whole picture.
// A frame { x, y, width, height } lies in the bounds of the picture as it is then: the
// box around it, which is the picture itself when it is not straightened. A shape is
// { width, height } of any size, "original" for that of the picture, "swapped" for that
// with wide and tall changed, or null for any. Those that take a `turned` picture
// know no names.
//
//   resolve(turned, shape)     { width, height } for a name
//   START                      the edit of a picture that nobody has touched
//   MOST_ANGLE
//   turnedSize(picture, turns), bounds(turned, angle)   { width, height }
//   canStraighten(picture)     not when it is only a few pixels wide or tall
//   fits(turned, angle, frame)   whether a frame has no empty corner
//   frameOf(picture, edit, shape)   the frame there is now. Another shape or angle than
//              that of `base` keeps the middle, and as much of the area as fits
//   withFrame(picture, edit, shape, frame)   the edit with this frame as its base
//   turn(picture, edit, quarters), flip(picture, edit)   the edit after that, with the
//              same part of the picture in the frame
//   straighten(picture, edit, angle)
//   move(turned, angle, frame, x, y)   the frame there, or as near as it can be
//   drag(turned, angle, frame, handle, dx, dy, shape)   with a side or corner moved:
//              "n", "se", … What lies opposite stays
//   resize(turned, angle, frame, { width } or { height }, shape)   from its top left
//   size(frame, shape, wanted)   what is saved: { width, height, wanted, isLimited }.
//              `wanted` is { percent }, { width }, { height } or { longest }, for the
//              longer one of the two, or null, with `mayEnlarge`; the other side
//              follows from the shape
//   plan(picture, edit, shape, wanted)   all of it: { turned, bounds, angle, frame,
//              size, isUntouched, matrix }, where the matrix leads from the picture to
//              its bounds, as setTransform takes it
const Crop = (function build() {
  const START = { turns: 0, isFlipped: false, angle: 0, base: null };
  const MOST_ANGLE = 45;
  const LEAST_SIDE = 3; // A thinner picture has no whole pixel for some angles.
  const CLOSE = 1e-6;
  // Mirrored and turned: [a, b, c, d] of a matrix, without errors of rounding.
  const QUARTERS = [[1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1], [0, -1, 1, 0]];

  const limit = (value, least, most) => Math.min(Math.max(value, least), most);
  const swapped = ({ width, height }) => ({ width: height, height: width });
  const isSame = (a, b) => a === b || (a !== null && b !== null && Math.abs(a.width * b.height - b.width * a.height) < 1e-9 * a.width * b.height);
  const turnedSize = ({ width, height }, turns) => (turns % 2 ? swapped({ width, height }) : { width, height });
  const canStraighten = ({ width, height }) => Math.min(width, height) >= LEAST_SIDE;

  function axes(angle) {
    const turn = (angle * Math.PI) / 180;
    return [Math.cos(turn), Math.sin(turn)];
  }

  function bounds({ width, height }, angle) {
    if (!angle) return { width, height };
    const [cos, sin] = axes(Math.abs(angle));
    const up = (value) => Math.ceil(value - CLOSE);
    return { width: up(width * cos + height * sin), height: up(height * cos + width * sin) };
  }

  // Of a point in the bounds, from the middle of the picture, along its own sides.
  function inPicture(turned, angle, x, y) {
    const box = bounds(turned, angle);
    const [cos, sin] = axes(angle);
    const [dx, dy] = [x - box.width / 2, y - box.height / 2];
    return [dx * cos + dy * sin, dy * cos - dx * sin];
  }

  function inBounds(turned, angle, along, down) {
    const box = bounds(turned, angle);
    const [cos, sin] = axes(angle);
    return [box.width / 2 + along * cos - down * sin, box.height / 2 + along * sin + down * cos];
  }

  // How far a frame reaches from its middle, along the sides of the picture.
  function reach(angle, { width, height }) {
    const [cos, sin] = axes(Math.abs(angle));
    return [(width * cos + height * sin) / 2, (width * sin + height * cos) / 2];
  }

  const middleOf = ({ x, y, width, height }) => [x + width / 2, y + height / 2];

  function fits(turned, angle, frame) {
    const [along, down] = inPicture(turned, angle, ...middleOf(frame));
    const [across, up] = reach(angle, frame);
    return Math.abs(along) + across <= turned.width / 2 + CLOSE && Math.abs(down) + up <= turned.height / 2 + CLOSE;
  }

  // The last frame that fits on the way from `make(0)` to `make(1)`, or null.
  function furthest(turned, angle, make) {
    const whole = make(1);
    if (fits(turned, angle, whole)) return whole;
    let [from, to, best] = [0, 1, null];
    for (let i = 0; i < 40; i++) {
      const middle = (from + to) / 2;
      const frame = make(middle);
      if (fits(turned, angle, frame)) [from, best] = [middle, frame];
      else to = middle;
    }
    return best;
  }

  // Whole pixels of a shape, from one side. The longer one is rounded first, so that the
  // shape is met as well as possible.
  function shaped(shape, width) {
    if (shape.width >= shape.height) {
      const w = Math.max(1, Math.round(width));
      return { width: w, height: Math.max(1, Math.round((w * shape.height) / shape.width)) };
    }
    const h = Math.max(1, Math.round((width * shape.height) / shape.width));
    return { width: Math.max(1, Math.round((h * shape.width) / shape.height)), height: h };
  }

  const around = ([x, y], { width, height }) => ({ x: Math.round(x - width / 2) || 0, y: Math.round(y - height / 2) || 0, width, height });

  function move(turned, angle, frame, x, y) {
    const { width, height } = frame;
    const [along, down] = inPicture(turned, angle, x + width / 2, y + height / 2);
    const [across, up] = reach(angle, frame);
    const [mostAlong, mostDown] = [Math.max(0, turned.width / 2 - across), Math.max(0, turned.height / 2 - up)];
    const middle = inBounds(turned, angle, limit(along, -mostAlong, mostAlong), limit(down, -mostDown, mostDown));
    const [left, top] = [middle[0] - width / 2, middle[1] - height / 2];
    // The nearest whole pixel may lie just outside.
    let best = null;
    for (let i = -3; i <= 3; i++) {
      for (let j = -3; j <= 3; j++) {
        const next = { x: Math.round(left) + i || 0, y: Math.round(top) + j || 0, width, height };
        const far = Math.hypot(next.x - left, next.y - top);
        if ((!best || far < best.far) && fits(turned, angle, next)) best = { next, far };
      }
    }
    return best?.next ?? frame;
  }

  function drag(turned, angle, frame, handle, dx, dy, shape = null) {
    const [isLeft, isRight, isTop, isBottom] = ['w', 'e', 'n', 's'].map((side) => handle.includes(side));
    const { x, y, width, height } = frame;
    const [right, bottom] = [x + width, y + height];
    const wide = Math.max(1, width + (isRight ? dx : isLeft ? -dx : 0));
    const tall = Math.max(1, height + (isBottom ? dy : isTop ? -dy : 0));
    if (!shape) {
      const across = isLeft || isRight ? furthest(turned, angle, (part) => {
        const w = Math.max(1, Math.round(width + (wide - width) * part));
        return { ...frame, x: isLeft ? right - w : x, width: w };
      }) ?? frame : frame;
      return isTop || isBottom ? furthest(turned, angle, (part) => {
        const h = Math.max(1, Math.round(height + (tall - height) * part));
        return { ...across, y: isTop ? bottom - h : y, height: h };
      }) ?? across : across;
    }
    const byHeight = (tall * shape.width) / shape.height;
    const isCorner = (isLeft || isRight) && (isTop || isBottom);
    const wanted = isCorner ? Math.max(wide, byHeight) : isLeft || isRight ? wide : byHeight;
    return furthest(turned, angle, (part) => {
      const next = shaped(shape, width + (wanted - width) * part);
      return {
        x: isLeft ? right - next.width : isRight ? x : Math.round(x + (width - next.width) / 2),
        y: isTop ? bottom - next.height : isBottom ? y : Math.round(y + (height - next.height) / 2),
        ...next,
      };
    }) ?? frame;
  }

  function resize(turned, angle, frame, { width = null, height = null }, shape = null) {
    if (!shape) return drag(turned, angle, frame, width === null ? 's' : 'e', (width ?? 0) - frame.width, (height ?? 0) - frame.height);
    const wanted = width ?? (height * shape.width) / shape.height;
    const { x, y } = frame;
    return furthest(turned, angle, (part) => ({ x, y, ...shaped(shape, frame.width + (wanted - frame.width) * part) })) ?? frame;
  }

  const resolve = (turned, shape) => (shape === 'original' ? turned : shape === 'swapped' ? swapped(turned) : shape);

  function baseOf(picture, { turns, base }) {
    const turned = turnedSize(picture, turns);
    return base ?? { frame: { x: 0, y: 0, ...turned }, angle: 0, shape: turned };
  }

  const angleOf = (picture, { angle }) => (canStraighten(picture) ? angle : 0);

  function frameOf(picture, edit, wantedShape = null) {
    const turned = turnedSize(picture, edit.turns);
    const angle = angleOf(picture, edit);
    const { frame, angle: before, shape: old } = baseOf(picture, edit);
    const shape = resolve(turned, wantedShape);
    if (angle === before && (!shape || isSame(shape, old))) return frame;
    const to = shape && !isSame(shape, old) ? shape : old ?? frame;
    // The same place of the picture stays in the middle.
    const middle = inBounds(turned, angle, ...inPicture(turned, before, ...middleOf(frame)));
    const width = isSame(to, old ?? frame) ? frame.width : Math.sqrt((frame.width * frame.height * to.width) / to.height);
    const found = furthest(turned, angle, (part) => around(middle, shaped(to, width * part)));
    if (found) return found;
    // Too near to an edge even for one pixel.
    const box = bounds(turned, angle);
    const pixel = { x: Math.floor(box.width / 2), y: Math.floor(box.height / 2), width: 1, height: 1 };
    return move(turned, angle, pixel, middle[0] - 0.5, middle[1] - 0.5);
  }

  function withFrame(picture, edit, wantedShape, frame) {
    const shape = resolve(turnedSize(picture, edit.turns), wantedShape);
    return { ...edit, base: { frame, angle: angleOf(picture, edit), shape: shape ? { width: shape.width, height: shape.height } : null } };
  }

  function turn(picture, edit, quarters) {
    let { turns, base } = edit;
    for (let i = 0; i < (((quarters % 4) + 4) % 4); i++) {
      if (base) {
        const { frame: { x, y, width, height }, angle, shape } = base;
        const box = bounds(turnedSize(picture, turns), angle);
        base = { frame: { x: box.height - y - height, y: x, width: height, height: width }, angle, shape: shape && swapped(shape) };
      }
      turns = (turns + 1) % 4;
    }
    return { ...edit, turns, base };
  }

  // Left and right change places, as one sees it.
  function flip(picture, edit) {
    const { turns, isFlipped, angle, base } = edit;
    const mirrored = base && { ...base, angle: 0 - base.angle, frame: { ...base.frame, x: bounds(turnedSize(picture, turns), base.angle).width - base.frame.x - base.frame.width } };
    return { turns: (4 - turns) % 4, isFlipped: !isFlipped, angle: 0 - angle, base: mirrored };
  }

  // In tenths of a degree.
  const straighten = (picture, edit, angle) => ({ ...edit, angle: Math.round(limit(angle, -MOST_ANGLE, MOST_ANGLE) * 10) / 10 || 0 });

  function size(frame, shape, wanted) {
    const whole = { width: frame.width, height: frame.height };
    const { percent = null, longest = null, mayEnlarge = false } = wanted ?? {};
    let { width = null, height = null } = wanted ?? {};
    const least = (value) => Math.max(1, Math.round(value));
    const ratio = shape ?? frame;
    if (longest !== null) [width, height] = ratio.width >= ratio.height ? [longest, null] : [null, longest];
    if (percent === null && width === null && height === null) return { ...whole, wanted: whole, isLimited: false };
    let result;
    if (percent !== null) result = { width: least((frame.width * percent) / 100), height: least((frame.height * percent) / 100) };
    else if (width !== null) result = { width: least(width), height: least((width * ratio.height) / ratio.width) };
    else result = { width: least((height * ratio.width) / ratio.height), height: least(height) };
    // The side that follows may be one larger, by rounding.
    const [spareWidth, spareHeight] = [height === null ? 0 : 1, width === null ? 0 : 1];
    const isLimited = !mayEnlarge && (result.width > frame.width + spareWidth || result.height > frame.height + spareHeight);
    return { ...(isLimited ? whole : result), wanted: result, isLimited };
  }

  // From the picture to its bounds.
  function matrixOf(picture, { turns, isFlipped }, angle) {
    const turned = turnedSize(picture, turns);
    const box = bounds(turned, angle);
    const [cos, sin] = axes(angle);
    const [a, b, c, d] = QUARTERS[turns];
    const [p, q] = isFlipped ? [-a, -b] : [a, b];
    const all = angle ? [cos * p - sin * q, sin * p + cos * q, cos * c - sin * d, sin * c + cos * d] : [p, q, c, d];
    const [w, h] = [picture.width / 2, picture.height / 2];
    return [...all, box.width / 2 - all[0] * w - all[2] * h, box.height / 2 - all[1] * w - all[3] * h];
  }

  function plan(picture, edit, wantedShape = null, wanted = null) {
    const turned = turnedSize(picture, edit.turns);
    const angle = angleOf(picture, edit);
    const frame = frameOf(picture, edit, wantedShape);
    const result = size(frame, resolve(turned, wantedShape), wanted);
    const isWhole = frame.width === turned.width && frame.height === turned.height;
    return {
      turned, bounds: bounds(turned, angle), angle, frame, size: result, matrix: matrixOf(picture, edit, angle),
      isUntouched: !edit.turns && !edit.isFlipped && !angle && isWhole && result.width === frame.width && result.height === frame.height,
    };
  }

  return {
    START, MOST_ANGLE, turnedSize, bounds, canStraighten, fits, frameOf, withFrame, turn, flip, straighten, move, drag, resize, resolve, size, plan,
    source: `const Crop = (${build})();`,
  };
})();
