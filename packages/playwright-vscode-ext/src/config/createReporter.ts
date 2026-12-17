/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ReporterDescription } from '@playwright/test';
import { getEnvironmentVariable } from '../utils/environment';

/** Shared CI/local reporter policy for the web and desktop config factories */
export const createReporter = (junitOutputFile: string): ReporterDescription[] =>
  getEnvironmentVariable('CI')
    ? [
        ['html', { open: 'never' }],
        // `line` must stay: html + github both report printsToStdio() false, and when no reporter prints to stdio
        // playwright unshifts `dot` in CI. Dot's `·`/`F` marks carry no trailing newline, so they land in front of
        // github's `::error`/`::notice` workflow commands, GitHub stops parsing them, and the failure annotations
        // silently vanish. A CLI `--reporter=` list replaces this one wholesale.
        ['line'],
        ['junit', { outputFile: junitOutputFile }],
        // Only annotate the initial GitHub Actions run, not sequential retries or local `CI=true` runs.
        ...(getEnvironmentVariable('GITHUB_ACTIONS') && getEnvironmentVariable('E2E_NO_GITHUB_REPORTER') !== '1'
          ? [['github'] as ReporterDescription]
          : [])
      ]
    : [['html', { open: 'never' }], ['list']];
