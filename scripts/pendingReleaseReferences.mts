/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as NodeServices from '@effect/platform-node/NodeServices';
import { GitHub, GitHubLayer } from '@salesforce/octokit-effect';
import * as Config from 'effect/Config';
import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';
import * as FileSystem from 'effect/FileSystem';
import * as Schema from 'effect/Schema';

class InvalidReleaseTag extends Schema.TaggedError<InvalidReleaseTag>()('InvalidReleaseTag', {
  message: Schema.String
}) {}

export const pendingReleaseReferences = Effect.fn('pendingReleaseReferences')(function* (owner: string, repo: string) {
  const github = yield* GitHub;
  const tag = (yield* github.listReleases(owner, repo)).find(
    release => !release.draft && !release.prerelease
  )?.tag_name;
  const version = tag?.replace(/^v/, '');
  if (version === undefined || !/^\d+\.\d+\.\d+$/.test(version)) {
    return yield* new InvalidReleaseTag({
      message: tag === undefined ? 'No stable GitHub release found' : `Invalid stable release tag '${tag}'`
    });
  }

  // The root changelog includes all prereleases folded into the stable release.
  // The extension package changelog only has the latest promoted prerelease's delta.
  const fs = yield* FileSystem.FileSystem;
  const lines = (yield* fs.readFileString('CHANGELOG.md')).split(/\r?\n/);
  const start = lines.findIndex(line => line === `# ${version}` || line.startsWith(`# ${version} `));
  if (start === -1) {
    yield* Console.warn(`::warning::No changelog section found for version ${version}`);
    return { version, issues: [], discussions: [] };
  }
  const end = lines.findIndex((line, index) => index > start && /^# \d/.test(line));
  const section = lines.slice(start + 1, end === -1 ? undefined : end).join('\n');
  const references = (pattern: RegExp) =>
    [...new Set(Array.from(section.matchAll(pattern), match => match[1]))].toSorted();
  return { version, issues: references(/issues\/(\d+)/g), discussions: references(/discussions\/(\d+)/g) };
});

if (import.meta.main) {
  NodeRuntime.runMain(
    Effect.gen(function* () {
      const [owner, repo] = (yield* Config.String('GITHUB_REPOSITORY')).split('/');
      const { version, issues, discussions } = yield* pendingReleaseReferences(owner, repo);
      yield* Console.log(`Issues referenced in changelog: ${issues.join(' ') || 'none'}`);
      yield* Console.log(`Discussions referenced in changelog: ${discussions.join(' ') || 'none'}`);
      const output = yield* Config.String('GITHUB_OUTPUT');
      const fs = yield* FileSystem.FileSystem;
      yield* fs.writeFileString(
        output,
        `version=${version}\nissues=${issues.join(' ')}\ndiscussions=${discussions.join(' ')}\n`,
        {
          flag: 'a'
        }
      );
    }).pipe(Effect.provide([GitHubLayer, NodeServices.layer]))
  );
}
