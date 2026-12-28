'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./helpers.js');

const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));

test('the browser jobs use the image of the installed Playwright version', () => {
  const { version } = lock.packages['node_modules/@playwright/test'];
  const images = [...workflow.matchAll(/^ *image: (.*)$/gm)].map(([, image]) => image);
  assert.deepEqual(images, [`mcr.microsoft.com/playwright:v${version}-noble`]);
  assert.doesNotMatch(workflow, /playwright install/);
});

test('accessibility is checked in Chromium, once', () => {
  assert.match(workflow, /^      - run: npm run test:a11y\n        if: matrix\.browser == 'chromium'$/m);
});

test('every slow test runs in a job that has what it needs', () => {
  const [unit, browser] = workflow.split(/^  browser:$/m);
  assert.match(unit, /^      - run: npm run test:slow:node$/m);
  assert.match(browser, /^      - run: npm run test:slow:browser\n        if: matrix\.browser == 'chromium'$/m);
  const slow = path.join(ROOT, 'tests', 'slow');
  for (const name of fs.readdirSync(slow, { recursive: true }).filter((each) => each.endsWith('.test.js'))) {
    const needsBrowser = fs.readFileSync(path.join(slow, name), 'utf8').includes('@playwright/test');
    assert.equal(path.dirname(name), needsBrowser ? 'browser' : '.', name);
  }
});

// The rules for master on GitHub require checks with these names.
test('the jobs keep the names that merging requires', () => {
  assert.match(workflow, /^    name: unit$/m);
  assert.match(workflow, /^    name: browser-\$\{\{ matrix\.browser \}\}$/m);
  assert.match(workflow, /^        browser: \[chromium, firefox, webkit\]$/m);
});
