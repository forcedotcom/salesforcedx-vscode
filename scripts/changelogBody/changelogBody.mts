/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as NodeServices from '@effect/platform-node/NodeServices';
import { GitHub } from '@salesforce/octokit-effect';
import { Array as Arr, Effect, Exit, HashMap, HashSet, Layer, Logger, Option, Schema } from 'effect';
import * as FileSystem from 'effect/FileSystem';
import * as Path from 'effect/Path';
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import * as String from 'effect/String';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { commandOutput } from '../commandOutput.mts';
import { GitHubCliLive } from '../githubCli.mts';
import { gitLocalEnv } from '../shared/gitLocalEnv.mts';
import { openCodePrompt } from '../shared/openCode.mts';

const owner = 'forcedotcom';
const repoName = 'salesforcedx-vscode';
const repo = `${owner}/${repoName}`;
const keptTypes = ['feat', 'fix', 'perf'] as const;
const sectionNames = ['Added', 'Fixed', 'Changed', 'Under the Hood'] as const;
const apexNodeScopes = HashSet.fromIterable(['apex', 'apex-node']);

const Fact = Schema.Struct({
  sha: Schema.String,
  pr: Schema.Number,
  type: Schema.Literals(keptTypes),
  subject: Schema.String,
  title: Schema.String,
  body: Schema.optional(Schema.String),
  labels: Schema.Array(Schema.String),
  packages: Schema.HashSet(Schema.String),
  paths: Schema.Array(Schema.String),
  issues: Schema.Array(Schema.Number),
  discussions: Schema.Array(Schema.Number)
});
type Fact = typeof Fact.Type;

const Entry = Schema.Struct({
  pr: Schema.Number,
  sentence: Schema.String,
  package: Schema.optional(Schema.String)
});
type Entry = typeof Entry.Type;

class IdenticalChangelogRefs extends Schema.TaggedError<IdenticalChangelogRefs>()('IdenticalChangelogRefs', {
  from: Schema.String,
  to: Schema.String,
  sha: Schema.String,
  message: Schema.String
}) {}

class MissingChangelogFact extends Schema.TaggedError<MissingChangelogFact>()('MissingChangelogFact', {
  pr: Schema.Number,
  message: Schema.String
}) {}

const git = Effect.fn('changelogBody.git')(function* (cwd: string, args: readonly string[]) {
  return yield* commandOutput({
    executable: 'git',
    args,
    cwd,
    env: gitLocalEnv,
    extendEnv: true
  }).pipe(Effect.map(({ stdout }) => stdout));
});

const revParse = Effect.fn('changelogBody.revParse')(function* (cwd: string, ref: string) {
  return yield* git(cwd, ['rev-parse', '--verify', `${ref}^{commit}`]).pipe(Effect.map(String.trim));
});

const excludedPackages = HashSet.fromIterable([
  'effect-octokit',
  'playwright-vscode-ext',
  'drivable-vscode',
  'opencode-decisions',
  'salesforcedx-vscode-services-types'
]);

const nonSourceDirectories = HashSet.fromIterable([
  '__fixtures__',
  '__mocks__',
  '__tests__',
  'fixtures',
  'images',
  'jest',
  'test',
  'test-fixtures',
  'test-workspaces',
  'testData',
  'testSetup'
]);

const nonSourcePaths = [
  'packages/salesforcedx-lightning-lsp-common/src/testSupport/**',
  'packages/soql-builder-ui/src/testing/**',
  '{scripts,.github/scripts}/{test[-A-Z]*,setupVitest.*}',
  'scripts/{packedServicesFixtures.mjs,vscodeMock.ts}',
  'scripts/changelogBody/changelogBody.mts',
  'scripts/concatenateSha256.mts',
  'scripts/generateSha256.mts',
  'scripts/listVscodeExtensions.mts',
  'scripts/parsePackageJson.mts',
  'scripts/repoRoot.mts',
  'scripts/{calculate*Version,*Release*,release*,foldStableChangelog}.{mts,sh}'
];

const shippedAssetPaths = [
  'packages/*/syntaxes/**/*.tmLanguage.json',
  'packages/salesforcedx-vscode-visualforce/syntaxes/visualforce.json',
  'packages/salesforcedx-aura-language-server/src/resources/{aura-standard,transformed-aura-system}.json',
  'packages/salesforcedx-vscode-metadata/src/sobjects/resources/minSObjects.json',
  'packages/salesforcedx-vscode-apex-oas/resources/templates/**/*.ejs',
  'packages/salesforcedx-vscode-services/media/icons-src/**/*.svg'
];

const isMarketplaceSource = (file: string) => {
  const directories = file.split('/').slice(0, -1);
  const [root, name] = directories;
  // The shipped Apex test execution API lives in src/tests.
  const inTestsDirectory = directories.includes('tests') && !file.startsWith('packages/salesforcedx-apex/src/tests/');
  return (
    !(root === 'packages' && HashSet.has(excludedPackages, name)) &&
    !inTestsDirectory &&
    !directories.some(directory => HashSet.has(nonSourceDirectories, directory)) &&
    !/\.(?:test|spec|config|setup)\.[^/]+$/.test(file) &&
    !/(?:^|\/)\.eslintrc(?:\.[^/]+)?$/.test(file) &&
    !nonSourcePaths.some(pattern => posix.matchesGlob(file, pattern)) &&
    (/\.(?:[cm]?[jt]s|[jt]sx|css|html|sh)$/.test(file) ||
      shippedAssetPaths.some(pattern => posix.matchesGlob(file, pattern)))
  );
};

const packageName = (file: string) => {
  const [root, name] = file.split('/', 2);
  return root === 'packages'
    ? Option.fromUndefinedOr(name).pipe(Option.filter(pkg => pkg.startsWith('salesforce') || pkg.startsWith('docs')))
    : Option.none();
};

const packageSet = (files: readonly string[]) => {
  const names = HashSet.fromIterable(Arr.getSomes(files.map(packageName)));
  const collapsed = HashSet.has(names, 'salesforcedx-vscode-core')
    ? HashSet.filter(names, name => name === 'salesforcedx-vscode-core' || name === 'docs')
    : names;
  const features = HashSet.filter(collapsed, name => name !== 'salesforcedx-vscode-services' && name !== 'docs');
  return HashSet.has(collapsed, 'salesforcedx-vscode-services') && HashSet.size(features) === 1
    ? HashSet.remove(collapsed, 'salesforcedx-vscode-services')
    : collapsed;
};

export const parseSubject = (subject: string) =>
  Option.gen(function* () {
    const typed = /^([a-zA-Z]+)(?:\(([^)]*)\))?!?:\s*([\s\S]*)$/.exec(subject);
    const typeName = yield* Option.fromUndefinedOr(typed?.[1]);
    const rest = yield* Option.fromUndefinedOr(typed?.[3]);
    const pr = yield* Option.fromUndefinedOr(/\(#(\d+)\)\s*$/.exec(rest)?.[1]);
    const type = yield* Arr.findFirst(keptTypes, candidate => candidate === typeName.toLowerCase());
    const scope = typed?.[2];
    return {
      type,
      scope,
      pr: Number(pr),
      message: rest
        .replace(/\(#\d+\)\s*$/, '')
        .replaceAll(/\[W-\d+\]\s*/g, '')
        .trim()
    };
  });

export const shouldIncludeInVscodeReleaseNotes = (scope: string | undefined) =>
  !HashSet.has(apexNodeScopes, scope ?? '');

const numbersIn = (text: string, kind: 'issues' | 'discussions') =>
  Arr.getSomes(
    [...text.matchAll(new RegExp(`github\\.com/${repo}/${kind}/(\\d+)`, 'g'))].map(match =>
      Option.fromUndefinedOr(match[1]).pipe(Option.map(Number))
    )
  );

const referenceSection = (body: string) =>
  Option.fromUndefinedOr(/### What issues does this PR fix or reference\?\s*([\s\S]*?)(?=\n### |$)/.exec(body)?.[1]);

const loadKeptCommit = Effect.fn('changelogBody.loadKeptCommit')(function* (
  cwd: string,
  sha: string,
  parsed: { readonly type: (typeof keptTypes)[number]; readonly pr: number; readonly message: string }
) {
  const paths = yield* git(cwd, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', sha]).pipe(
    Effect.map(nameOnly => nameOnly.split('\0').filter(isMarketplaceSource).toSorted())
  );
  if (paths.length === 0) return Option.none<Fact>();

  const pull = yield* GitHub.use(github => github.pullRequest(owner, repoName, parsed.pr));
  if (isUndefined(pull?.title)) {
    return yield* new MissingChangelogFact({ pr: parsed.pr, message: `PR ${parsed.pr} has no title` });
  }
  const body = Option.fromNullishOr(pull.body);
  const references = body.pipe(Option.flatMap(referenceSection));
  return yield* Schema.decodeUnknownEffect(Fact)({
    sha,
    pr: parsed.pr,
    type: parsed.type,
    subject: parsed.message,
    title: pull.title,
    body: Option.getOrUndefined(body),
    labels: pull.labels?.nodes.map(label => label.name) ?? [],
    packages: packageSet(paths),
    paths,
    issues: Option.match(references, { onNone: () => [], onSome: section => numbersIn(section, 'issues') }),
    discussions: Option.match(references, {
      onNone: () => [],
      onSome: section => numbersIn(section, 'discussions')
    })
  }).pipe(Effect.map(Option.some));
});

const loadCommit = Effect.fn('changelogBody.loadCommit')(function* (cwd: string, sha: string) {
  return yield* git(cwd, ['show', '-s', '--format=%s', sha]).pipe(
    Effect.map(line => parseSubject(line.trim())),
    Effect.flatMap(parsed =>
      Option.match(parsed, {
        onNone: () => Effect.succeed(Option.none<Fact>()),
        onSome: commit =>
          shouldIncludeInVscodeReleaseNotes(commit.scope)
            ? loadKeptCommit(cwd, sha, commit)
            : Effect.succeed(Option.none<Fact>())
      })
    )
  );
});

const sectionsSchema = (facts: readonly Fact[]) =>
  Schema.Struct({
    Added: Schema.Array(Entry),
    Fixed: Schema.Array(Entry),
    Changed: Schema.Array(Entry),
    'Under the Hood': Schema.Array(Entry)
  }).pipe(
    Schema.check(
      Schema.makeFilter(sections => {
        const actual = sectionNames
          .flatMap(name => sections[name].map(entry => entry.pr))
          .toSorted((left, right) => left - right);
        const expected = facts.map(fact => fact.pr).toSorted((left, right) => left - right);
        const byPr = HashMap.fromIterable(facts.map(fact => [fact.pr, fact] as const));
        const visible = [sections.Added, sections.Fixed, sections.Changed].flat();
        const badPackage = visible.find(entry =>
          Option.match(HashMap.get(byPr, entry.pr), {
            onNone: () => true,
            onSome: fact => isUndefined(entry.package) || !HashSet.has(fact.packages, entry.package)
          })
        );
        const badHood = sections['Under the Hood'].find(
          entry => !isUndefined(entry.package) || Option.isNone(HashMap.get(byPr, entry.pr))
        );
        const emptyPackage = HashSet.fromIterable(
          facts.filter(fact => HashSet.isEmpty(fact.packages)).map(fact => fact.pr)
        );
        const misplaced = visible.find(entry => HashSet.has(emptyPackage, entry.pr));
        const result =
          expected.length === actual.length && expected.every((pr, index) => pr === actual[index])
            ? !isUndefined(badPackage)
              ? `package for PR ${badPackage.pr} is not in that fact's package set`
              : !isUndefined(badHood)
                ? `Under the Hood PR ${badHood.pr} must omit package`
                : !isUndefined(misplaced)
                  ? `PR ${misplaced.pr} has no package and must be Under the Hood`
                  : true
            : 'PR set does not match the changelog facts';
        return result === true ? undefined : result;
      })
    )
  );

const linkList = (fact: Fact) =>
  [
    `[PR #${fact.pr}](https://github.com/${repo}/pull/${fact.pr})`,
    ...fact.issues.map(issue => `[ISSUE #${issue}](https://github.com/${repo}/issues/${issue})`),
    ...fact.discussions.map(
      discussion => `[DISCUSSION #${discussion}](https://github.com/${repo}/discussions/${discussion})`
    )
  ].join(', ');

const factFor = Effect.fn('changelogBody.factFor')(function* (byPr: HashMap.HashMap<number, Fact>, pr: number) {
  return yield* Option.match(HashMap.get(byPr, pr), {
    onNone: () => Effect.fail(new MissingChangelogFact({ pr, message: `PR ${pr} missing from facts after decode` })),
    onSome: Effect.succeed
  });
});

const packageBlocks = Effect.fn('changelogBody.packageBlocks')(function* (
  entries: readonly Entry[],
  byPr: HashMap.HashMap<number, Fact>
) {
  return yield* Effect.forEach(
    Object.entries(
      Arr.groupBy(
        entries.flatMap(entry => (isUndefined(entry.package) ? [] : [{ ...entry, package: entry.package }])),
        entry => entry.package
      )
    ).toSorted(([left], [right]) => left.localeCompare(right)),
    ([name, group]) =>
      Effect.forEach(
        group.toSorted((left, right) => left.pr - right.pr),
        entry => factFor(byPr, entry.pr).pipe(Effect.map(fact => `- ${entry.sentence} (${linkList(fact)})`)),
        { concurrency: 'unbounded' }
      ).pipe(Effect.map(lines => [`#### ${name}`, ...lines].join('\n\n'))),
    { concurrency: 'unbounded' }
  ).pipe(Effect.map(blocks => blocks.join('\n\n')));
});

const toMarkdown = Effect.fn('changelogBody.toMarkdown')(function* (
  sections: Schema.Schema.Type<ReturnType<typeof sectionsSchema>>,
  facts: readonly Fact[]
) {
  const byPr = HashMap.fromIterable(facts.map(fact => [fact.pr, fact] as const));
  const [visible, hoodLinks] = yield* Effect.all(
    [
      Effect.forEach(
        ['Added', 'Fixed', 'Changed'] as const,
        name =>
          sections[name].length === 0
            ? Effect.succeed(Option.none<string>())
            : packageBlocks(sections[name], byPr).pipe(Effect.map(body => Option.some(`## ${name}\n\n${body}`))),
        { concurrency: 'unbounded' }
      ),
      Effect.forEach(sections['Under the Hood'], entry => factFor(byPr, entry.pr).pipe(Effect.map(linkList)), {
        concurrency: 'unbounded'
      })
    ],
    { concurrency: 'unbounded' }
  );
  return [
    ...Arr.getSomes(visible),
    hoodLinks.length === 0
      ? undefined
      : `## Under the Hood\n\n- We made some under the hood changes. (${hoodLinks.join(', ')})`
  ]
    .filter(isNotUndefined)
    .join('\n\n');
});

export const changelogBody = Effect.fn('changelogBody.program')(function* ({
  cwd,
  from,
  to
}: {
  readonly cwd: string;
  readonly from: string;
  readonly to: string;
}) {
  const [fromSha, toSha] = yield* Effect.all([revParse(cwd, from), revParse(cwd, to)], {
    concurrency: 'unbounded'
  });
  if (fromSha === toSha) {
    return yield* new IdenticalChangelogRefs({
      from,
      to,
      sha: fromSha,
      message: `${from} and ${to} resolve to ${fromSha}`
    });
  }
  const facts = yield* git(cwd, ['log', '--reverse', `${fromSha}..${toSha}`, '--format=%H']).pipe(
    Effect.map(log => log.split('\n').filter(Schema.is(Schema.NonEmptyString))),
    Effect.flatMap(shas => Effect.forEach(shas, sha => loadCommit(cwd, sha), { concurrency: 'unbounded' })),
    Effect.map(Arr.getSomes)
  );
  if (facts.length === 0) return '';
  const skill = yield* Effect.all([Path.Path, FileSystem.FileSystem], { concurrency: 'unbounded' }).pipe(
    Effect.flatMap(([path, fs]) =>
      fs.readFileString(path.join(cwd, '.opencode', 'skills', 'changelog-judgment', 'SKILL.md'))
    )
  );
  const promptFacts = facts.map(fact => ({ ...fact, packages: Arr.fromIterable(fact.packages).toSorted() }));
  const text = yield* openCodePrompt({ prompt: `${skill}\n\nChangelog facts:\n${JSON.stringify(promptFacts)}` });
  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(sectionsSchema(facts)))(text).pipe(
    Effect.flatMap(sections => toMarkdown(sections, facts))
  );
});

const stderrLogger = Logger.make(({ message }) => {
  process.stderr.write(`${typeof message === 'string' ? message : JSON.stringify(message)}\n`);
});

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await Schema.decodeUnknownEffect(Schema.Tuple([Schema.NonEmptyString, Schema.NonEmptyString]))(
    process.argv.slice(2)
  ).pipe(
    Effect.flatMap(([from, to]) =>
      git(process.cwd(), ['rev-parse', '--show-toplevel']).pipe(
        Effect.flatMap(cwd => changelogBody({ cwd: cwd.trim(), from, to }))
      )
    ),
    Effect.tap(body =>
      Effect.sync(() => {
        process.stdout.write(body.length === 0 ? body : `${body}\n`);
      })
    ),
    Effect.tapError(error => Effect.logError('changelog body failed', { error })),
    Effect.exit,
    Effect.tap(exit =>
      Effect.sync(() => {
        if (Exit.isFailure(exit)) process.exitCode = 1;
      })
    ),
    Effect.provide(Layer.mergeAll(GitHubCliLive, NodeServices.layer, Logger.layer([stderrLogger]))),
    Effect.runPromise
  );
}
