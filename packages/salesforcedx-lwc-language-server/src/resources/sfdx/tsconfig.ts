/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/**
 * Base TypeScript configuration for SFDX projects.
 * This is written to `.sfdx/tsconfig.sfdx.json` in the workspace root.
 */
export const baseTsConfigJson = {
  compilerOptions: {
    skipLibCheck: true,
    target: 'ESNext',
    module: 'NodeNext',
    paths: {
      'c/*': []
    }
  }
} as const;

/** TypeScript configuration written to `tsconfig.json` in each SFDX LWC module directory. */
export const getModuleTsConfig = (relativeWorkspaceRoot: string) => ({
  extends: `${relativeWorkspaceRoot}/.sfdx/tsconfig.sfdx.json`,
  include: ['**/*.ts', `${relativeWorkspaceRoot}/.sfdx/typings/lwc/**/*.d.ts`],
  exclude: ['**/__tests__/**']
});
