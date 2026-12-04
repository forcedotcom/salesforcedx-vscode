/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD-3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
/// <reference types="vitest/globals" />

import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';

type Workflow = {
  on?: Record<string, unknown>;
  permissions?: Record<string, unknown>;
  jobs?: Record<string, Record<string, unknown>>;
};

const workflow = (name: string): Workflow =>
  parse(readFileSync(join(process.cwd(), '.github', 'workflows', name), 'utf8'));

const stepsFor = (workflowFile: string, job: string) =>
  workflow(workflowFile).jobs?.[job].steps as Array<{
    id?: string;
    name?: string;
    run?: string;
  }>;

const workflowScript = (workflowFile: string, job: string, selector: string): string => {
  const step = stepsFor(workflowFile, job).find(candidate => candidate.name === selector || candidate.id === selector);
  if (!step?.run) throw new Error(`Missing ${selector} in ${workflowFile}:${job}`);
  return step.run;
};

type StubbedCommand = 'gh' | 'npm' | 'pnpm';

const withStubbedCommands = <T>(
  use: (run: (script: string, env?: Record<string, string>) => ReturnType<typeof spawnSync>, calls: () => string[]) => T
): T => {
  const directory = mkdtempSync(join(tmpdir(), 'publish-npm-types-'));
  const log = join(directory, 'calls');
  writeFileSync(log, '');
  const stub = (command: StubbedCommand, body: string) => {
    const file = join(directory, command);
    writeFileSync(file, `#!/usr/bin/env bash\nprintf '%s %s\\n' '${command}' "$*" >> "$COMMAND_LOG"\n${body}\n`);
    chmodSync(file, 0o755);
  };

  stub('gh', 'printf \'%s\\n\' "${GH_IS_PRERELEASE:-${GH_ASSETS:-}}"; exit "${GH_STATUS:-0}"');
  stub('npm', 'if [ "$1" = view ]; then exit "${NPM_VIEW_STATUS:-1}"; fi');
  stub('pnpm', 'exit "${PNPM_STATUS:-0}"');

  const run = (script: string, env: Record<string, string> = {}) =>
    spawnSync('bash', ['-euo', 'pipefail', '-c', script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        ...env,
        COMMAND_LOG: log,
        RUNNER_TEMP: directory,
        PATH: `${directory}:${process.env.PATH}`
      }
    });

  try {
    return use(run, () => readFileSync(log, 'utf8').trim().split('\n').filter(Boolean));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

describe('Services types publishing', () => {
  const typesPublish = workflow('publishNpmTypes.yml');

  it('can only be started as an independent manually dispatched workflow', () => {
    expect(typesPublish.on).toMatchObject({
      workflow_dispatch: {
        inputs: {
          githubTag: { required: true },
          packageVersion: { required: true },
          prerelease: { required: true, type: 'boolean' },
          dispatchId: { required: false, type: 'string' }
        }
      }
    });
    expect(typesPublish.on).not.toHaveProperty('workflow_call');
    expect(typesPublish.on).not.toHaveProperty('release');
  });

  it('validates the immutable source and package version before compiling or publishing', () => {
    const steps = typesPublish.jobs?.publish.steps as Array<Record<string, unknown>>;
    const names = steps.map(step => step.name);

    expect(names).toEqual([
      undefined,
      undefined,
      'Update npm for trusted publishing',
      'Validate release contract',
      'Reject an existing npm version',
      'Compile and package declarations',
      'Publish declarations'
    ]);
    expect(steps[0]).toMatchObject({ uses: 'actions/checkout@v4', with: { ref: '${{ inputs.githubTag }}' } });
    expect(steps[2]).toMatchObject({
      name: 'Update npm for trusted publishing',
      run: 'npm install --global npm@latest'
    });
    expect(steps[5].run).toContain(
      'npm pkg set version="$PACKAGE_VERSION" --prefix packages/salesforcedx-vscode-services-types'
    );
    expect(steps[6].run).toContain('DIST_TAG=$([ "$PRERELEASE" = \'true\' ] && echo prerelease || echo latest)');
  });

  it('executes the real release checks before build commands and rejects invalid or existing versions', () => {
    const validate = workflowScript('publishNpmTypes.yml', 'publish', 'Validate release contract');
    const rejectExisting = workflowScript('publishNpmTypes.yml', 'publish', 'Reject an existing npm version');

    withStubbedCommands((run, calls) => {
      const invalid = run(validate, { GITHUB_TAG: 'v68.17.5', PACKAGE_VERSION: 'not-semver' });
      expect(invalid.status).not.toBe(0);
      expect(calls()).toEqual([]);
    });

    withStubbedCommands((run, calls) => {
      const mismatch = run(validate, { GITHUB_TAG: 'v68.17.5', PACKAGE_VERSION: '68.17.6' });
      expect(mismatch.status).not.toBe(0);
      expect(calls()).toEqual([]);
    });

    withStubbedCommands((run, calls) => {
      const existing = run(rejectExisting, {
        PACKAGE_NAME: '@salesforce/vscode-services',
        PACKAGE_VERSION: '68.17.5',
        NPM_VIEW_STATUS: '0'
      });
      expect(existing.status).not.toBe(0);
      expect(calls()).toEqual(['npm view @salesforce/vscode-services@68.17.5 version']);
    });
  });

  it('executes the real build and publish commands with the correct channel, and stops after a build failure', () => {
    const compile = workflowScript('publishNpmTypes.yml', 'publish', 'Compile and package declarations');
    const publish = workflowScript('publishNpmTypes.yml', 'publish', 'Publish declarations');

    withStubbedCommands((run, calls) => {
      expect(run(compile, { PACKAGE_VERSION: '68.17.5' }).status).toBe(0);
      expect(run(publish, { PRERELEASE: 'false' }).status).toBe(0);
      expect(calls()).toEqual([
        'pnpm --filter salesforcedx-vscode-services compile',
        'pnpm --filter @salesforce/vscode-services compile',
        'npm pkg set version=68.17.5 --prefix packages/salesforcedx-vscode-services-types',
        expect.stringMatching(/^pnpm --dir packages\/salesforcedx-vscode-services-types pack --pack-destination /),
        'npm publish --access public --tag latest'
      ]);
    });

    withStubbedCommands((run, calls) => {
      expect(run(publish, { PRERELEASE: 'true' }).status).toBe(0);
      expect(calls()).toEqual(['npm publish --access public --tag prerelease']);
    });

    withStubbedCommands((run, calls) => {
      expect(run(compile, { PNPM_STATUS: '9' }).status).toBe(9);
      expect(calls()).toEqual(['pnpm --filter salesforcedx-vscode-services compile']);
    });
  });

  it('executes the real Services-VSIX asset check for present and absent assets', () => {
    const verifyStable = workflowScript('publishVSCode.yml', 'verify-services-vsix', 'services-vsix');
    const verifyPrerelease = workflowScript(
      'promote-to-prerelease.yml',
      'verify-services-prerelease-vsix',
      'services-vsix'
    );

    withStubbedCommands((run, calls) => {
      const output = join(tmpdir(), `services-vsix-${Date.now()}`);
      try {
        expect(
          run(verifyStable, {
            GITHUB_OUTPUT: output,
            RELEASE_TAG: 'v68.17.5',
            RELEASE_VERSION: '68.17.5',
            GH_ASSETS: 'salesforcedx-vscode-services-68.17.5.vsix'
          }).status
        ).toBe(0);
        expect(readFileSync(output, 'utf8')).toBe('published=true\n');
        expect(calls()).toEqual(['gh release view v68.17.5 --json assets --jq .assets[].name']);
      } finally {
        rmSync(output, { force: true });
      }
    });

    withStubbedCommands((run, calls) => {
      const output = join(tmpdir(), `services-vsix-${Date.now()}`);
      try {
        expect(
          run(verifyPrerelease, {
            GITHUB_OUTPUT: output,
            RELEASE_TAG: 'v68.17.5-nightly.develop.20261130',
            RELEASE_VERSION: '68.17.5',
            GH_ASSETS: 'salesforcedx-vscode-core-68.17.5.vsix'
          }).status
        ).toBe(0);
        expect(readFileSync(output, 'utf8')).toBe('published=false\n');
        expect(calls()).toEqual([
          'gh release view v68.17.5-nightly.develop.20261130 --json assets --jq .assets[].name'
        ]);
      } finally {
        rmSync(output, { force: true });
      }
    });
  });

  it('fails when the Services-VSIX asset lookup fails', () => {
    const verifyStable = workflowScript('publishVSCode.yml', 'verify-services-vsix', 'services-vsix');

    withStubbedCommands(run => {
      expect(
        run(verifyStable, {
          GITHUB_OUTPUT: join(tmpdir(), `services-vsix-${Date.now()}`),
          RELEASE_TAG: 'v68.17.5',
          RELEASE_VERSION: '68.17.5',
          GH_STATUS: '1'
        }).status
      ).toBe(1);
    });
  });

  it.each([
    ['true', 'prerelease'],
    ['false', 'latest']
  ])('uses release isPrerelease=%s to select npm %s', (isPrerelease, distTag) => {
    const verify = workflowScript('publishVSCode.yml', 'verify-release', 'Verify release exists');
    const publish = workflowScript('publishNpmTypes.yml', 'publish', 'Publish declarations');

    withStubbedCommands((run, calls) => {
      const output = join(tmpdir(), `release-type-${Date.now()}`);
      try {
        expect(
          run(verify, {
            GITHUB_OUTPUT: output,
            RELEASE_TAG: 'v68.17.5',
            GH_IS_PRERELEASE: isPrerelease
          }).status
        ).toBe(0);
        expect(readFileSync(output, 'utf8')).toBe(`prerelease=${isPrerelease}\n`);
        expect(run(publish, { PRERELEASE: readFileSync(output, 'utf8').trim().split('=')[1] }).status).toBe(0);
        expect(calls()).toEqual([
          'gh release view v68.17.5 --json isPrerelease --jq .isPrerelease',
          `npm publish --access public --tag ${distTag}`
        ]);
      } finally {
        rmSync(output, { force: true });
      }
    });
  });

  it('does not output a publication channel when the release lookup fails', () => {
    const verify = workflowScript('publishVSCode.yml', 'verify-release', 'Verify release exists');

    withStubbedCommands(run => {
      const output = join(tmpdir(), `release-type-${Date.now()}`);
      try {
        expect(run(verify, { GITHUB_OUTPUT: output, RELEASE_TAG: 'v68.17.5', GH_STATUS: '1' }).status).toBe(1);
        expect(existsSync(output)).toBe(false);
      } finally {
        rmSync(output, { force: true });
      }
    });
  });

  it('dispatches and waits for types publication only after the Services VSIX succeeds, using its release channel', () => {
    const stable = workflow('publishVSCode.yml');
    expect(stable.on).not.toHaveProperty('workflow_dispatch.inputs.prerelease');
    expect(stable.jobs?.['verify-release']).toMatchObject({
      outputs: { prerelease: '${{ steps.release.outputs.prerelease }}' }
    });
    expect(stable.jobs?.['verify-services-vsix']).toMatchObject({
      needs: ['publish', 'prepare-release-metadata'],
      outputs: { published: '${{ steps.services-vsix.outputs.published }}' }
    });
    expect(stable.jobs?.['publish-services-types']).toMatchObject({
      needs: ['publish', 'prepare-release-metadata', 'verify-release', 'verify-services-vsix'],
      if: "always() && needs.publish.result == 'success' && needs.verify-services-vsix.outputs.published == 'true'",
      env: { PRERELEASE: '${{ needs.verify-release.outputs.prerelease }}' }
    });
    const dispatch = workflowScript(
      'publishVSCode.yml',
      'publish-services-types',
      'Dispatch and verify Services types publication'
    );
    expect(dispatch).toContain('gh workflow run publishNpmTypes.yml');
    expect(dispatch).toContain('-f githubTag="$RELEASE_TAG"');
    expect(dispatch).toContain('-f packageVersion="$PACKAGE_VERSION"');
    expect(dispatch).toContain('-f prerelease="$PRERELEASE"');
    expect(dispatch).toContain('-f dispatchId="$DISPATCH_ID"');
    expect(dispatch).toContain('gh run watch "$RUN_ID" --repo "$GITHUB_REPOSITORY" --exit-status');
  });

  it('dispatches and waits for prerelease types publication only after Marketplace prerelease promotion succeeds', () => {
    const prerelease = workflow('promote-to-prerelease.yml');
    expect(prerelease.jobs?.['write-changelog']).toMatchObject({
      outputs: { 'prerelease-version': '${{ steps.version.outputs.version }}' }
    });
    expect(prerelease.jobs?.['publish-services-types']).toMatchObject({
      needs: ['find-nightly', 'write-changelog', 'promote', 'verify-services-prerelease-vsix'],
      if: "always() && needs.promote.result == 'success' && needs.verify-services-prerelease-vsix.outputs.published == 'true'"
    });
    expect(prerelease.jobs?.['verify-services-prerelease-vsix']).toMatchObject({
      needs: ['find-nightly', 'write-changelog', 'promote'],
      outputs: { published: '${{ steps.services-vsix.outputs.published }}' }
    });
  });

  it('keeps OIDC permission on the independent publisher and includes type jobs in notifications', () => {
    const stable = workflow('publishVSCode.yml');
    const prerelease = workflow('promote-to-prerelease.yml');

    expect(typesPublish.jobs?.publish).toMatchObject({ permissions: { 'id-token': 'write' } });
    expect(stable.permissions ?? {}).not.toHaveProperty('id-token');
    expect(prerelease.permissions ?? {}).not.toHaveProperty('id-token');
    for (const notification of ['notify-on-failure', 'notify-on-success']) {
      expect(prerelease.jobs?.[notification].needs).toEqual(
        expect.arrayContaining(['verify-services-prerelease-vsix', 'publish-services-types'])
      );
    }
  });
});
