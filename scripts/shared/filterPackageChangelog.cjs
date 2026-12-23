/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

'use strict';

const { execFileSync } = require('node:child_process');

module.exports = (packagePath, scopes) => config => {
  const packageOnly = new Map();

  // The action's git-path selects whole commits. For mixed commits, only a package-scoped
  // subject describes a change that should count toward this package's release.
  const isPackageCommit = ({ scope, hash }) => {
    if (scopes.includes(scope)) return true;
    if (!packageOnly.has(hash)) {
      const files = execFileSync(
        'git',
        [
          'diff-tree',
          '--root',
          '--diff-merges=first-parent',
          '--no-commit-id',
          '--name-only',
          '--no-renames',
          '-r',
          '-z',
          hash
        ],
        { encoding: 'utf8' }
      )
        .split('\0')
        .filter(Boolean);
      packageOnly.set(hash, files.length > 0 && files.every(file => file.startsWith(`${packagePath}/`)));
    }
    return packageOnly.get(hash);
  };

  return {
    ...config,
    recommendedBumpOpts: {
      ...config.recommendedBumpOpts,
      whatBump: commits => config.recommendedBumpOpts.whatBump(commits.filter(isPackageCommit))
    },
    writerOpts: {
      ...config.writerOpts,
      transform: (commit, context) =>
        isPackageCommit(commit) ? config.writerOpts.transform(commit, context) : undefined
    }
  };
};
