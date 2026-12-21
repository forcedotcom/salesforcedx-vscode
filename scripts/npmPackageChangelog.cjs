/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

'use strict';

const { join } = require('node:path');
const filterPackageChangelog = require('./shared/filterPackageChangelog.cjs');

const createPreset = require(
  join(process.env.RUNNER_TEMP, 'npm-package-changelog/node_modules/conventional-changelog-angular')
);

module.exports = createPreset().then(
  filterPackageChangelog(process.env.CHANGELOG_PACKAGE_PATH, process.env.CHANGELOG_PACKAGE_SCOPES.split(','))
);
