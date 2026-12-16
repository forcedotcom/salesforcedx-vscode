/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeServices from '@effect/platform-node/NodeServices';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Schema from 'effect/Schema';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { commandOutput } from './commandOutput.mts';

const root = fileURLToPath(new URL('../', import.meta.url));
const npm = process.platform === 'win32' ? process.execPath : 'npm';
const npmArgs =
  process.platform === 'win32'
    ? [fileURLToPath(new URL('./node_modules/npm/bin/npm-cli.js', pathToFileURL(process.execPath)))]
    : [];
const readManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      name: Schema.String,
      version: Schema.String,
      dependencies: Schema.Record(Schema.String, Schema.String),
      peerDependencies: Schema.Struct({ effect: Schema.String })
    })
  )
);

const consumer = `
import assert from 'node:assert/strict';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schema from 'effect/Schema';
import { GitHub, GitHubRequestError, githubFromToken, PullRequestState,
  allGitHubChecksSuccessful, hasFailedGitHubCheck
} from '@salesforce/octokit-effect';

const calls: Array<{ url: string; method: string; body: unknown }> = [];
globalThis.fetch = async (input, init) => {
  calls.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body });
  return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
};
const run = Effect.gen(function* () {
  const github = yield* GitHub;
  yield* github.request('POST /repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs',
    { owner: 'o', repo: 'r', run_id: 42 });
  yield* github.createReview('o', 'r', 7, 'head-sha', 'APPROVE', 'Requested by author');
}).pipe(Effect.provide(Layer.effect(GitHub, githubFromToken('fixture-token'))));
await Effect.runPromise(run);
assert.equal(calls.length, 2);
assert.equal(calls[0]?.method, 'POST');
assert.ok(calls[0]?.url.endsWith('/actions/runs/42/rerun-failed-jobs'));
assert.match(String(calls[1]?.body), /"commit_id":"head-sha"/);
assert.match(String(calls[1]?.body), /"event":"APPROVE"/);
assert.equal(allGitHubChecksSuccessful([{ conclusion: 'success' }]), true);
assert.equal(hasFailedGitHubCheck([{ conclusion: 'failure' }]), true);
assert.equal(Schema.decodeUnknownSync(PullRequestState)('OPEN'), 'OPEN');
assert.equal(new GitHubRequestError({ message: 'test', status: 403, method: 'POST', path: '/' })._tag,
  'GitHubRequestError');
`;

await Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'octokit-effect-' });
  const command = Effect.fn('testPackedOctokit.command')(function* (
    file: string,
    args: string[],
    cwd: string = directory
  ) {
    return (yield* commandOutput({ executable: file, args, cwd })).stdout;
  });
  const packed = Schema.decodeUnknownSync(
    Schema.fromJsonString(
      Schema.Array(
        Schema.Struct({
          filename: Schema.String,
          files: Schema.Array(Schema.Struct({ path: Schema.String }))
        })
      )
    )
  )(
    yield* command(
      npm,
      [...npmArgs, 'pack', './packages/effect-octokit', '--pack-destination', directory, '--json'],
      root
    )
  );
  const artifact = packed[0];
  assert.ok(artifact);
  assert.ok(artifact.files.some(file => file.path === 'out/src/github.d.ts'));
  assert.ok(artifact.files.some(file => file.path === 'README.md'));
  assert.ok(artifact.files.some(file => file.path === 'LICENSE.txt'));
  assert.ok(artifact.files.every(file => !file.path.startsWith('test/') && !file.path.includes('node_modules')));
  const manifest = readManifest(yield* fs.readFileString(`${root}/packages/effect-octokit/package.json`));
  yield* fs.writeFileString(
    `${directory}/package.json`,
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: {
        '@salesforce/octokit-effect': `file:./${artifact.filename}`,
        effect: manifest.peerDependencies.effect,
        typescript: '^5.9.3',
        '@types/node': '^24.18.0'
      }
    })
  );
  yield* fs.writeFileString(`${directory}/consumer.ts`, consumer);
  yield* fs.writeFileString(
    `${directory}/tsconfig.json`,
    JSON.stringify({
      compilerOptions: { target: 'ES2023', module: 'NodeNext', strict: true, skipLibCheck: false, outDir: 'out' },
      include: ['consumer.ts']
    })
  );
  yield* command(npm, [...npmArgs, 'install', '--ignore-scripts', '--no-audit', '--no-fund']);
  yield* Effect.log(yield* command(npm, [...npmArgs, 'ls', 'effect', '--all']));
  yield* command(process.execPath, [`${directory}/node_modules/typescript/bin/tsc`, '-p', directory]);
  yield* command(process.execPath, [`${directory}/out/consumer.js`]);
  const installed = readManifest(
    yield* fs.readFileString(`${directory}/node_modules/@salesforce/octokit-effect/package.json`)
  );
  assert.equal(installed.name, '@salesforce/octokit-effect');
  assert.equal(installed.version, manifest.version);
  assert.ok(Object.keys(installed.dependencies).every(name => !name.startsWith('@salesforce/')));
  assert.ok(!(yield* fs.exists(`${directory}/node_modules/@salesforce/octokit-effect/node_modules/effect`)));
  yield* Effect.log('Packed external TypeScript / Effect 4 consumer passed (retry + approval, mocked HTTP).');
}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise);
