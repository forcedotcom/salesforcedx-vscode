/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { ESLint } from 'eslint';
import { resolve } from 'node:path';

const playwrightFile = 'packages/playwright-vscode-ext/test/playwright/specs/commandPalette.headless.spec.ts';
const ruleId = 'playwright/no-force-option';
const eslintTimeoutMs = 60_000;

describe('Playwright ESLint configuration', () => {
  const eslint = new ESLint({ cwd: resolve(__dirname, '../../..') });

  const lintPlaywright = async (code: string): Promise<number> => {
    const [result] = await eslint.lintText(code, { filePath: playwrightFile });
    return result.messages.filter(message => message.ruleId === ruleId).length;
  };

  it(
    'reports an ordinary forced Playwright action',
    async () => {
      expect(
        await lintPlaywright(`import { test } from '@playwright/test';
test('click', async ({ page }) => {
  await page.getByRole('button').click({ force: true });
});`)
      ).toBe(1);
    },
    eslintTimeoutMs
  );

  it(
    'allows the documented Windows Test Explorer tooltip workaround',
    async () => {
      expect(
        await lintPlaywright(`import { test } from '@playwright/test';
test('click', async ({ page }) => {
  // eslint-disable-next-line playwright/no-force-option -- Windows Test Explorer tooltip intercepts pointer events
  await page.getByRole('button').click({ force: true });
});`)
      ).toBe(0);
    },
    eslintTimeoutMs
  );

  it(
    'does not report Node filesystem force options',
    async () => {
      expect(
        await lintPlaywright(`import { test } from '@playwright/test';
import * as fs from 'node:fs/promises';
test('remove', async () => {
  await fs.rm('tmp', { force: true });
});`)
      ).toBe(0);
    },
    eslintTimeoutMs
  );
});
