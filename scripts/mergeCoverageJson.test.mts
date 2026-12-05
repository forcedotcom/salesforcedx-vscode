/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mergeCoverageJson } from './mergeCoverageJson.mts';

const script = path.join(import.meta.dirname, 'mergeCoverageJson.mts');

describe('mergeCoverageJson', () => {
  let directory: string;
  const file = (name: string) => path.join(directory, name);
  const write = (name: string, contents: string) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), contents);
  };
  const coverage = (name: string) => write(`${name}/coverage/coverage-final.json`, JSON.stringify({ [name]: name }));
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { cwd: directory, encoding: 'utf8', timeout: 30_000 });
  const read = (outputDir = 'coverage') => fs.readFileSync(file(`${outputDir}/combined-coverage-final.json`), 'utf8');
  const symlink = (target: string, name: string, type: 'dir' | 'file') => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.symlinkSync(file(target), file(name), type === 'dir' && process.platform === 'win32' ? 'junction' : type);
  };

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-coverage-'));
  });

  afterEach(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('matches direct and nested coverage, including node_modules but excluding hidden directories and other names', () => {
    const matched = ['packages', 'packages/a', 'packages/group/b', 'packages/a/node_modules/dependency'];
    [...matched, 'packages/.hidden', 'packages/a/.hidden', 'outside'].forEach(coverage);
    write('packages/a/coverage-final.json', '{"wrong-directory":true}');
    write('packages/a/coverage/other.json', '{"wrong-name":true}');

    const result = run();

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(read())).toEqual(Object.fromEntries(matched.map(name => [name, name])));
    expect(result.stdout.match(/^Merged /gm)).toHaveLength(matched.length);
    expect(result.stdout).toContain(
      `Combined coverage written to ${path.join('coverage', 'combined-coverage-final.json')}`
    );
  });

  it('follows linked packages, coverage directories and files, without recursively following linked subtrees', () => {
    coverage('outside');
    coverage('outside/deeper');
    coverage('outside/also-deeper');
    symlink('outside/also-deeper', 'outside/second-link', 'dir');
    symlink('outside', 'packages/linked-package', 'dir');
    symlink('outside', 'packages/group/linked-package', 'dir');
    symlink('outside/coverage', 'packages/linked-coverage/coverage', 'dir');
    symlink('outside/coverage/coverage-final.json', 'packages/linked-file/coverage/coverage-final.json', 'file');
    symlink('missing', 'packages/broken-link', 'dir');
    symlink('packages', 'packages/cycle', 'dir');

    const result = run('reports/nested');

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(read('reports/nested'))).toEqual({ outside: 'outside' });
    expect(
      result.stdout
        .split('\n')
        .filter(line => line.startsWith('Merged '))
        .toSorted()
    ).toEqual(
      [
        'packages/group/linked-package/coverage/coverage-final.json',
        'packages/linked-coverage/coverage/coverage-final.json',
        'packages/linked-file/coverage/coverage-final.json',
        'packages/linked-package/coverage/coverage-final.json'
      ].map(name => `Merged ${name}`)
    );
  });

  it('preserves glob platform defaults for mixed-case coverage paths', () => {
    write('packages/a/CoVeRaGe/COVERAGE-final.JSON', '{"mixed-case":true}');

    const result = run();

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(JSON.parse(read())).toEqual(
      process.platform === 'darwin' || process.platform === 'win32' ? { 'mixed-case': true } : {}
    );
  });

  it('preserves the previous glob duplicate-key result across direct, sibling and nested coverage', () => {
    const directories = ['packages', 'packages/a', 'packages/z', 'packages/a/nested', 'packages/group/b'];
    directories.forEach(name =>
      write(
        `${name}/coverage/coverage-final.json`,
        JSON.stringify({ [name]: true, shared: { owner: name, s: { '0': 10, '1': 2 } } })
      )
    );
    ['packages/a/nested', 'packages/group/b'].forEach(name =>
      write(`${name}/coverage/coverage-final.json`, JSON.stringify({ [name]: true, shared: { s: { '0': 3 } } }))
    );

    const result = run('output');

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    // glob@14.0.6 selects a nested report, not the lexically last sibling z.
    // Both nested reports agree because their relative completion order is unspecified.
    expect(JSON.parse(read('output'))).toEqual({
      ...Object.fromEntries(directories.map(name => [name, true])),
      shared: { s: { '0': 3 } }
    });
    expect(result.stdout.split('\n').filter(line => line.startsWith('Merged '))).toHaveLength(directories.length);
  });

  it.each([
    ['packages/z/coverage', ['packages/a/nested', 'packages/group/b']],
    ['packages/a/coverage', ['packages/a/nested', 'packages/group/b']],
    ['packages/a/nested/coverage', ['packages/a/nested', 'packages/group/b']],
    ['packages/a', ['packages/a/nested']],
    ['packages/group', ['packages/group/b']]
  ])('preserves glob duplicate-key precedence when reading %s is delayed', async (delayedDirectory, winners) => {
    const directories = ['packages', 'packages/a', 'packages/z', 'packages/a/nested', 'packages/group/b'];
    directories.forEach(name =>
      write(`${name}/coverage/coverage-final.json`, JSON.stringify({ [name]: true, shared: name }))
    );

    await Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      yield* mergeCoverageJson(file('output')).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fileSystem,
          glob: (pattern, options) => fileSystem.glob(pattern, { ...options, root: directory }),
          lstat: name => fileSystem.lstat(file(name)),
          readDirectory: (name, options) =>
            fileSystem
              .readDirectory(file(name), options)
              .pipe(Effect.delay(Duration.millis(name === delayedDirectory ? 60 : 0))),
          readFileString: name => fileSystem.readFileString(file(name))
        })
      );
    }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

    // glob@14 resolves the literal report with lstat independently of reading coverage/.
    // Delaying an ancestor still delays all reports below it; sibling completion order is unspecified.
    expect(
      winners.map(owner => ({
        ...Object.fromEntries(directories.map(name => [name, true])),
        shared: owner
      }))
    ).toContainEqual(JSON.parse(read('output')));
  });

  it.each([false, true])('writes an empty object when there are no matches (packages exists: %s)', packagesExists => {
    if (packagesExists) fs.mkdirSync(file('packages'));

    const result = run();

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(read()).toBe('{}');
    expect(result.stdout).not.toContain('Merged ');
  });

  it('fails on malformed coverage JSON without overwriting an existing report', () => {
    write('packages/a/coverage/coverage-final.json', '{invalid');
    write('coverage/combined-coverage-final.json', '{"previous":true}');

    const result = run();

    expect(result.status).toBe(1);
    expect(result.stderr + result.stdout).toContain('SchemaError');
    expect(read()).toBe('{"previous":true}');
  });

  it('fails when a matched coverage file cannot be read', () => {
    symlink('missing.json', 'packages/a/coverage/coverage-final.json', 'file');

    const result = run();

    expect(result.status).toBe(1);
    expect(result.stderr + result.stdout).toContain('PlatformError');
    expect(fs.existsSync(file('coverage/combined-coverage-final.json'))).toBe(false);
  });
});
