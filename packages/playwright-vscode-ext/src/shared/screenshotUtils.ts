/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type Page } from '@playwright/test';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import { fileSystem, path, runFileSystem } from '../utils/platform';

/**
 * Ensures the test-results directory exists and saves a screenshot there
 * @param page Playwright page object
 * @param fileName Name of the screenshot file
 * @param fullPage Whether to take a full page screenshot
 * @returns Path to the saved screenshot
 */
export const saveScreenshot = async (page: Page, fileName: string, fullPage = false): Promise<string> => {
  try {
    // Ensure test-results directory exists
    const testResultsDir = path.join(process.cwd(), 'test-results');
    await fileSystem.makeDirectory(testResultsDir, { recursive: true }).pipe(runFileSystem);

    // Create the full path
    const filePath = path.join(testResultsDir, fileName);

    // Take the screenshot
    await page.screenshot({ path: filePath, fullPage });

    return filePath;
  } catch (error) {
    Console.error(`Failed to save screenshot: ${String(error)}`).pipe(Effect.runSync);
    return '';
  }
};
