/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { OrgAuthResult, OrgDisplayResult, OrgDisplayUserResult } from './types';
import * as Command from '@effect/platform/Command';
import { AuthInfo } from '@salesforce/core';
import * as Console from 'effect/Console';
import * as DateTime from 'effect/DateTime';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import * as os from 'node:os';
import { getEnvironmentVariable } from '../utils/environment';
import { CommandExecutionError, fileSystem, path, runCommand, runFileSystem } from '../utils/platform';

/** Shell-command compatibility boundary for existing Playwright setup callers. */
export const execAsync = async (command: string, options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}) => {
  const shellCommand = Command.make(command).pipe(Command.runInShell(true));
  const output = await runCommand(
    shellCommand.pipe(
      cmd => (options.cwd === undefined ? cmd : Command.workingDirectory(cmd, options.cwd)),
      Command.env(
        Object.fromEntries(
          Object.entries(options.env ?? {}).filter((entry): entry is [string, string] => entry[1] !== undefined)
        )
      )
    )
  );
  if (output.status !== 0) {
    throw new CommandExecutionError({
      message: `Command failed: ${command}\n${output.stderr}`,
      code: output.status,
      stdout: output.stdout,
      stderr: output.stderr
    });
  }
  return { stdout: output.stdout, stderr: output.stderr };
};
export const env = { ...process.env, NO_COLOR: '1' };
const ShowAccessTokenResponse = Schema.Struct({
  result: Schema.Struct({ accessToken: Schema.optional(Schema.String) }).pipe(Schema.NullOr, Schema.optional)
});

/**
 * Run `sf org create scratch`. On failure, persist the raw CLI stdout/stderr
 * (the `--json` error body) to `~/.sf/vscode-spans/org-create-failure-<timestamp>.txt` — CI copies
 * that dir into test-results (orgE2E.yml) — and rethrow an error that includes the body. Without
 * this, `execAsync` throws a bare `Command failed: …` and the actual scratch-org error (limit hit,
 * dev-hub auth, timeout) is lost, making every CI org-create failure a black box.
 */
export const runScratchOrgCreate = async (command: string, cwd: string): Promise<void> => {
  try {
    await execAsync(command, { cwd, env });
  } catch (err) {
    const { stdout = '', stderr = '' } = err as { stdout?: string; stderr?: string };
    const body = `command: ${command}\n\n--- stdout ---\n${stdout}\n\n--- stderr ---\n${stderr}`;
    const dir = path.join(os.homedir(), '.sf', 'vscode-spans');
    const file = path.join(dir, `org-create-failure-${DateTime.unsafeNow().pipe(DateTime.toEpochMillis)}.txt`);
    await fileSystem
      .makeDirectory(dir, { recursive: true })
      .pipe(runFileSystem)
      .catch(() => undefined);
    await fileSystem
      .writeFileString(file, body)
      .pipe(runFileSystem)
      .catch(() => undefined);
    throw new Error(`Scratch org creation failed (${command}). CLI output:\n${body}`);
  }
};

/** Read credentials and saved org metadata for the Web Console authentication settings. */
export const getOrgAuthFields = async (orgAlias: string): Promise<OrgAuthResult> => {
  const displayResponse = JSON.parse(
    (await execAsync(`sf org display -o ${orgAlias} --json`, { env })).stdout
  ) as OrgDisplayResult;
  if (displayResponse.result.status === 'Deleted') {
    throw new Error(`Org ${orgAlias} is deleted.`);
  }
  const tokenResponse = Schema.decodeUnknownSync(ShowAccessTokenResponse)(
    JSON.parse((await execAsync(`sf org auth show-access-token -o ${orgAlias} --json`, { env })).stdout)
  );

  if (!displayResponse.result.instanceUrl || !displayResponse.result.apiVersion || !tokenResponse.result?.accessToken) {
    throw new Error(`Org ${orgAlias} did not return an instance URL, API version, and access token.`);
  }

  const userResponse = JSON.parse(
    (await execAsync(`sf org display user -o ${orgAlias} --json`, { env })).stdout
  ) as OrgDisplayUserResult;
  const authFields = (await AuthInfo.create({ username: displayResponse.result.username })).getFields();
  const { username, orgId, instanceName, orgEdition, namespacePrefix, isDevHub, isScratch, isSandbox } = authFields;

  return {
    accessToken: tokenResponse.result.accessToken,
    instanceUrl: displayResponse.result.instanceUrl,
    instanceApiVersion: displayResponse.result.apiVersion,
    sessionContext: {
      username,
      orgId: orgId ?? userResponse.result.orgId,
      userId: userResponse.result.id,
      instanceName,
      orgEdition,
      // Core persists a confirmed no-namespace result as null; the Web Console setting uses strings.
      namespacePrefix: namespacePrefix === null ? '' : namespacePrefix,
      isDevHub,
      isScratch,
      isSandbox
    }
  };
};

/*
 * Is the org described by `sf org display --json` actually alive and reusable? A cached scratch org
 * can be Deleted/expired while `sf org auth show-access-token` still hands back a STALE cached token —
 * reuse it and the CB container boot fails to log in ("Unable to automatically login to org during
 * start"), surfacing downstream as a confusing `NoTargetOrgConfiguredError`. So we reuse an alias only
 * when `org display` shows no positive evidence of death: a live connection, a non-Deleted status, and
 * (for scratch orgs) an expiration still in the future. Missing fields are treated as "no evidence of
 * death" so a non-scratch/older-CLI happy path isn't broken by an over-eager check.
 */
const isOrgAlive = (result: OrgDisplayResult['result']): boolean => {
  // Case-insensitive: guard against CLI casing variants ('Deleted' / 'DELETED' / 'deleted').
  if (result.status?.toLowerCase() === 'deleted') {
    return false;
  }
  if (result.connectedStatus !== undefined && result.connectedStatus !== 'Connected') {
    return false;
  }
  if (result.expirationDate !== undefined) {
    const expiresAt = Date.parse(result.expirationDate);
    if (Number.isFinite(expiresAt) && expiresAt <= DateTime.unsafeNow().pipe(DateTime.toEpochMillis)) {
      return false;
    }
  }
  return true;
};

/** Try to use existing org, return auth fields if found AND the org is actually alive (not dead/expired) */
export const tryUseExistingOrg = async (orgAlias: string): Promise<OrgAuthResult | undefined> => {
  try {
    // Liveness gate BEFORE reading the token: `show-access-token` returns a stale cached token even
    // for a Deleted/expired org, so trusting it would hand back a dead org. Fall through to create.
    const displayResponse = JSON.parse(
      (await execAsync(`sf org display -o ${orgAlias} --json`, { env })).stdout
    ) as OrgDisplayResult;
    if (!isOrgAlive(displayResponse.result)) {
      return undefined;
    }

    return await getOrgAuthFields(orgAlias);
  } catch {
    return undefined;
  }
};

/** Check if running in CI, throw error if org not found */
export const requireOrgInCI = (orgAlias: string): void => {
  if (getEnvironmentVariable('CI')) {
    throw new Error(`Scratch org with alias ${orgAlias} not found.`);
  }
  Console.warn(`Scratch org with alias ${orgAlias} not found. Will create a new one.`).pipe(Effect.runSync);
};
