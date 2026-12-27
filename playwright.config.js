'use strict';

const { defineConfig } = require('@playwright/test');
const { DEFAULT_PORT } = require('./tools/serve.js');

const port = DEFAULT_PORT + 1; // Leaves "npm run serve" free to keep running.
const url = `http://127.0.0.1:${port}/pixelstudio/`;

module.exports = defineConfig({
  testDir: 'tests/browser',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  timeout: 30_000,
  reporter: 'list',
  use: { baseURL: url, trace: 'retain-on-failure', actionTimeout: 10_000 },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    {
      name: 'firefox',
      use: {
        browserName: 'firefox',
        // Playwright is not told of downloads of types that Firefox can open itself,
        // such as WebP. Firefox saves them either way.
        launchOptions: { firefoxUserPrefs: { 'browser.download.viewableInternally.enabledTypes': '' } },
      },
    },
  ],
  webServer: { command: `node tools/serve.js ${port}`, url, reuseExistingServer: false },
});
