'use strict';

// The code that reads files for Inspect and puts it in words, loaded once for each test
// file.
const { READING, loadScripts } = require('../helpers.js');

module.exports = loadScripts(['SvgFile', 'Formats', 'Metadata', 'Labels', 'Pool', ...READING, 'PhotoDetails', 'Findings']);
