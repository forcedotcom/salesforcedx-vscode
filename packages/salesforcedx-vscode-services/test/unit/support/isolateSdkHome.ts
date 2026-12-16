/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { Global } from '@salesforce/core';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { nativeHomedir } from './fixtureHome.mjs';

export const assertSdkHome = (home: string) => {
  assert.equal(nativeHomedir(), home, 'Core must see the fixture home (requires the Vitest forks pool)');
  assert.equal(Global.DIR, join(home, '.sfdx'), 'Global.DIR must be in the fixture home');
  assert.equal(Global.SFDX_DIR, join(home, '.sfdx'), 'Global.SFDX_DIR must be in the fixture home');
  assert.equal(Global.SF_DIR, join(home, '.sf'), 'Global.SF_DIR must be in the fixture home');
};

export const isolateSdkHome = (home: string) => {
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  return () => assertSdkHome(home);
};
