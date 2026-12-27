'use strict';

const { expect } = require('@playwright/test');

// Every control that can be seen has room for a finger, and nothing is wider than
// the screen. Also with letters that take hardly any room, as a control must not
// owe its size to a wide font.
async function checkSizes(page) {
  const found = await page.evaluate(() => {
    const small = [];
    const narrow = new CSSStyleSheet();
    narrow.replaceSync('* { letter-spacing: -0.45em !important; }');
    for (const sheets of [[], [narrow]]) {
      document.adoptedStyleSheets = sheets;
      for (const node of document.querySelectorAll('button, select, summary, textarea, a.tool, .segmented label, .check, input:not([type="file"], [type="radio"], [type="checkbox"])')) {
        if (!node.checkVisibility()) continue;
        const { width, height } = node.getBoundingClientRect();
        const isField = node.matches('input, select, textarea');
        if (width < 43.99 || height < 43.99 || (isField && parseFloat(getComputedStyle(node).fontSize) < 16)) small.push(`${node.outerHTML.slice(0, 90)} ${width}x${height}`);
      }
    }
    document.adoptedStyleSheets = [];
    const { scrollWidth, clientWidth } = document.documentElement;
    return { small, sideways: scrollWidth > clientWidth };
  });
  expect(found).toEqual({ small: [], sideways: false });
}

module.exports = { checkSizes };
