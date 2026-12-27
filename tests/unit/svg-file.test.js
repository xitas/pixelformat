'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts } = require('./helpers.js');

const { SvgFile } = loadScripts(['SvgFile']);
const bytes = (text) => new TextEncoder().encode(text);
const sizeOf = (attributes) => {
  const { width, height } = SvgFile.prepare(bytes(`<svg ${attributes}/>`));
  return [width, height];
};

test('takes the size of the file, in any unit', () => {
  assert.deepEqual(sizeOf('width="30" height="20"'), [30, 20]);
  assert.deepEqual(sizeOf("width='1in' height=' 72pt '"), [96, 96]);
  assert.deepEqual(sizeOf('width="2.54cm" height="25.4mm"'), [96, 96]);
  assert.deepEqual(sizeOf('width="0.2" height="1e1px"'), [1, 10]);
});

test('makes up what is missing from the viewBox', () => {
  assert.deepEqual(sizeOf('viewBox="0 0 24 12"'), [1024, 512]);
  assert.deepEqual(sizeOf('viewBox="-5,-5, 10 , 40" width="100%" height="100%"'), [256, 1024]);
  assert.deepEqual(sizeOf('viewBox="0 0 24 12" width="48"'), [48, 24]);
  assert.deepEqual(sizeOf('viewBox="0 0 24 12" height="48"'), [96, 48]);
  assert.deepEqual(sizeOf(''), [1024, 512]);
  for (const bad of ['0 0 0 5', '0 0 5', '0 0 a b', '0 0 -5 5', '']) assert.deepEqual(sizeOf(`viewBox="${bad}"`), [1024, 512], bad);
  assert.deepEqual(sizeOf('width="-3" height="0"'), [1024, 512]);
});

test('writes the size into the file and changes nothing else', () => {
  const before = '<!-- <svg> --><!DOCTYPE svg [<!ENTITY a "]>"> <!-- it\'s -->]>\n';
  const { text } = SvgFile.prepare(bytes(`<?xml version="1.0"?>${before}<svg xmlns="http://www.w3.org/2000/svg" width="10.4" id='a>b' height="5"><g width="1"/></svg>`));
  assert.equal(text, `${before}<svg xmlns="http://www.w3.org/2000/svg" id='a>b' viewBox="0 0 10.4 5" width="10" height="5"><g width="1"/></svg>`);
  assert.equal(SvgFile.prepare(bytes('<svg viewBox="0 0 2 1"/>')).text, '<svg viewBox="0 0 2 1" xmlns="http://www.w3.org/2000/svg" width="1024" height="512"/>');
  assert.match(SvgFile.prepare(bytes('<s:svg xmlns:s="http://www.w3.org/2000/svg" width="1" height="1"></s:svg>')).text, /^<s:svg xmlns:s=[^>]* width="1" height="1"><\/s:svg>$/);
});

test('reads other encodings', () => {
  const text = '<svg width="3" height="4"><text>é</text></svg>';
  assert.match(SvgFile.prepare(Buffer.from(`<?xml version="1.0" encoding="ISO-8859-1"?>${text}`, 'latin1')).text, /é/);
  for (const start of ['\ufeff', '']) {
    const wide = Buffer.from(`${start}<?xml version="1.0" encoding="UTF-16"?>${text}`, 'utf16le');
    assert.equal(SvgFile.isSvg(wide), true);
    assert.match(SvgFile.prepare(wide).text, /^<svg.*é/);
  }
  assert.match(SvgFile.prepare(bytes(`<?xml version="1.0" encoding="none"?>${text}`)).text, /é/);
});

test('refuses what is not well-formed, without taking long', () => {
  const long = 200_000;
  for (const bad of ['', '<svg', '<svg width=3>', '<svg width="3>', '<svg a="<">', '<!--', '<!DOCTYPE svg [', '<?xml', '<!DOCTYPE svg "', '<html><svg/></html>',
    `<svg${' '.repeat(long)}`, `<svg${' a=""'.repeat(long)}`, '<!---->'.repeat(long), `<${'a'.repeat(long)}`, `<svg width="${'1'.repeat(long)}x"`]) {
    assert.equal(SvgFile.prepare(bytes(bad)), null, bad.slice(0, 30));
  }
  assert.deepEqual(sizeOf(`width="${'1'.repeat(long)}" height="5"`), [300, 5], 'as browsers do');
});
