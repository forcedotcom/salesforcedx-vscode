/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

export const settingsCore = {
  'files.exclude': {
    '**/.git': true,
    '**/.svn': true,
    '**/.hg': true,
    '**/CVS': true,
    '**/.DS_Store': true,
    '**/core/build/repository/**': true,
    '**/core/ext/**': true,
    '**/target/**': true,
    '**/bin/**': true,
    'META-INF/': true
  },
  'files.watcherExclude': {
    '**/.git/objects/**': true,
    '**/.git/subtree-cache/**': true,
    '**/node_modules/**': true,
    '**/core/build/repository/**': true,
    '**/core/ext/**': true,
    '**/target/**': true,
    '**/bin/**': true
  },
  'perforce.maxBuffer': 10_485_760,
  'perforce.editOnFileSave': true,
  'perforce.editOnFileModified': true,
  'perforce.addOnFileCreate': true,
  'perforce.deleteOnFileDelete': true,
  'perforce.client': '${p4_client}',
  'perforce.user': '${p4_user}',
  'perforce.port': '${p4_port}',
  'extensions.ignoreRecommendations': true,
  'salesforcedx-vscode-lightning.activationMode': 'always',
  'salesforcedx-vscode-lightning.showLightningExplorer': true,
  'salesforcedx-vscode-core.internal-development': false
} as const;
