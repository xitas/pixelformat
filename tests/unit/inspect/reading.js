'use strict';

// The code that reads files for Inspect, loaded once for each test file.
const { READING, loadScripts } = require('../helpers.js');

module.exports = loadScripts(['Formats', ...READING]);
