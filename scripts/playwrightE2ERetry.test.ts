/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { parse } from 'yaml';

const require = createRequire(import.meta.url);

it('reruns failed Playwright tests instead of restoring a cached single-worker success', () => {
  const action = Schema.decodeUnknownSync(
    Schema.Struct({
      runs: Schema.Struct({
        steps: Schema.Array(
          Schema.Struct({
            name: Schema.optional(Schema.String),
            run: Schema.optional(Schema.String),
            'continue-on-error': Schema.optional(Schema.Union([Schema.Boolean, Schema.String])),
            env: Schema.optional(Schema.Record(Schema.String, Schema.String))
          })
        )
      })
    })
  )(parse(readFileSync('.github/actions/playwright-e2e/action.yml', 'utf8')));
  const retry = action.runs.steps.find(step => step.name === 'Retry failed tests (sequential)');
  expect(retry?.['continue-on-error']).toBeUndefined();
  expect(retry?.run).toContain('--last-failed');
  expect(retry?.env).toMatchObject({ PLAYWRIGHT_WORKERS: '1', WIREIT_CACHE: 'none' });

  const directory = mkdtempSync(join(tmpdir(), 'playwright-wireit-retry-'));
  // Package-manager metadata takes precedence over cwd in Wireit. Inheriting the
  // outer test:scripts metadata would recursively run this repository's tests.
  const fixtureEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^(npm_|NODE_RUN_|WIREIT_)/i.test(key))
  );
  const run = (env: NodeJS.ProcessEnv, ...args: string[]) =>
    spawnSync(process.execPath, ['--run', 'test', '--', ...args], {
      cwd: directory,
      env: {
        ...fixtureEnv,
        PATH: `${join(process.cwd(), 'node_modules', '.bin')}${delimiter}${fixtureEnv.PATH}`,
        WIREIT_CACHE: 'local',
        ...env
      },
      encoding: 'utf8'
    });
  try {
    writeFileSync(
      join(directory, 'package.json'),
      JSON.stringify({
        scripts: { test: 'wireit' },
        wireit: {
          test: {
            command: `${JSON.stringify(process.execPath)} ${JSON.stringify(require.resolve('@playwright/test/cli'))} test --workers=1`,
            env: { PLAYWRIGHT_WORKERS: { external: true } },
            files: ['*.cjs'],
            output: []
          }
        }
      })
    );
    writeFileSync(
      join(directory, 'retry.spec.cjs'),
      `const { test, expect } = require(${JSON.stringify(require.resolve('@playwright/test'))});
const { appendFileSync } = require('node:fs');
test('passes initially', () => expect(true).toBe(true));
test('fails later', () => {
  appendFileSync('attempts.txt', 'run\\n');
  expect(process.env.FAIL_TEST).not.toBe('1');
});
`
    );
    const initial = run({ PLAYWRIGHT_WORKERS: '1' }, '--', '--last-failed');
    expect(initial.status, `${initial.error}\n${initial.stdout}\n${initial.stderr}`).toBe(0);
    expect(run({ PLAYWRIGHT_WORKERS: '2', FAIL_TEST: '1' }).status).toBe(1);
    // Reproduce the false green: Wireit restores the earlier single-worker success.
    expect(run({ PLAYWRIGHT_WORKERS: '1', FAIL_TEST: '1' }, '--', '--last-failed').status).toBe(0);
    expect(readFileSync(join(directory, 'attempts.txt'), 'utf8')).toBe('run\nrun\n');
    // Fail again to invalidate freshness, then apply the real action's retry environment.
    expect(run({ PLAYWRIGHT_WORKERS: '2', FAIL_TEST: '1' }).status).toBe(1);
    const result = run({ ...retry?.env, FAIL_TEST: '1' }, '--', '--last-failed');
    expect(result.status).toBe(1);
    expect(result.stdout.replaceAll(/\u001B\[[0-?]*[ -/]*[@-~]/g, '')).toContain('Running 1 test');
    expect(readFileSync(join(directory, 'attempts.txt'), 'utf8')).toBe('run\nrun\nrun\nrun\n');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 30_000);
