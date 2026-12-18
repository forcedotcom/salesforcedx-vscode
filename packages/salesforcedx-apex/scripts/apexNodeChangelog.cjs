/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

'use strict';

const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

const createPreset = require(
  join(process.env.RUNNER_TEMP, 'apex-node-changelog/node_modules/conventional-changelog-conventionalcommits')
);
const packageOnly = new Map();

// Git's path filter selects whole commits, including their original monorepo subjects and bodies.
const isApexNodeCommit = ({ scope, hash }) => {
  if (scope === 'apex' || scope === 'apex-node') return true;
  if (!packageOnly.has(hash)) {
    const files = execFileSync(
      'git',
      ['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', '-z', hash],
      {
        encoding: 'utf8'
      }
    )
      .split('\0')
      .filter(Boolean);
    packageOnly.set(hash, files.length > 0 && files.every(file => file.startsWith('packages/salesforcedx-apex/')));
  }
  return packageOnly.get(hash);
};

module.exports = createPreset().then(config => ({
  ...config,
  recommendedBumpOpts: {
    ...config.recommendedBumpOpts,
    whatBump: commits => config.recommendedBumpOpts.whatBump(commits.filter(isApexNodeCommit))
  },
  writerOpts: {
    ...config.writerOpts,
    transform: (commit, context) =>
      isApexNodeCommit(commit) ? config.writerOpts.transform(commit, context) : undefined
  }
}));
