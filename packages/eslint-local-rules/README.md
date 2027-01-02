# @salesforce/eslint-plugin-vscode-extensions

Custom ESLint rules for Salesforce VSCode extensions.

## Rules

### no-duplicate-error-message-conversion

Reports `isError(value) ? value.message : String(value)` and `value instanceof Error ? value.message : String(value)` for the same identifier or property chain. Like other syntax-only rules, the predicate matches the `isError` identifier. Calls and computed expressions with side effects are excluded.

Recommends `getMessageFromError` from `@salesforce/effect-ext-utils` when the nearest package declares it in dependencies, devDependencies, or peerDependencies; otherwise recommends `getErrorMessage` from `@salesforce/salesforcedx-utils`. The canonical `salesforcedx-utils` helper implementation is exempt. Different formatting (stacks, JSON, custom messages) remains allowed. No autofix: the Effect helper formats non-Error values differently. Enabled as an error for workspace package code in `eslint.config.mjs`; standalone automation can run without built workspace dependencies.

### prefer-effect-array-ensure

Reports `Array.isArray(value) ? value : [value]` and `!Array.isArray(value) ? [value] : value` when the nearest package declares `effect` in dependencies, devDependencies, or peerDependencies. Matches only the same identifier or property-access chain with identifier or literal keys; calls and other potentially side-effectful expressions are excluded.

Use `import * as Arr from 'effect/Array'` and `Arr.ensure(value)`. No autofix. Shape checks, transformed results, element selection, undefined-to-empty fallbacks, and nested-array conversions remain unchanged.

### prefer-effect-string-trim

Reports trim-only callbacks passed to `Effect.map`, including single-return function bodies and data-first calls. Resolves namespace imports from `effect/Effect` and named `Effect` imports from `effect`, including aliases; unrelated or shadowed bindings remain allowed.

Use `Effect.map(String.trim)` with `import * as String from 'effect/String'`. Optional chaining, nullish handling, non-Effect calls, and callbacks doing additional work remain unchanged. No autofix: imports and optional-value handling require review. Enabled as an error for TypeScript in `eslint.config.mjs`.

### no-effect-tag

Replaces `no-option-tag`. Reports direct `_tag` reads on Effect tagged values: dot access, computed string keys (including literal-typed variables), and object destructuring, including computed keys. Uses TypeScript declaration origins, including inherited tags from `Data.TaggedClass`, `Data.TaggedError`, and `Schema.TaggedError`. Unrelated application `_tag` fields remain allowed, even with `Some`/`None` tags. Requires type information.

Writes, assignment targets, deletes, and type-only accesses remain allowed. No autofix: predicates, partial matches, and exhaustive dispatch have different control flow.

**Bad:**

```typescript
option._tag === 'Some';
either['_tag'] === 'Left';
const { ['_tag']: tag } = exit;
switch (error._tag) { /* dispatch */ }
```

**Dedicated APIs:**

```typescript
import * as Option from 'effect/Option';
import * as Either from 'effect/Either';
import * as Exit from 'effect/Exit';

Option.isNone(option);
Option.isSome(option);
Option.match(option, { onNone: () => 0, onSome: value => value });
Either.isLeft(either);
Either.isRight(either);
Either.match(either, { onLeft: error => error.message, onRight: value => String(value) });
Exit.match(exit, { onFailure: cause => String(cause), onSuccess: value => String(value) });
```

**Other Effect tags — predicate or type guard:**

```typescript
import * as Predicate from 'effect/Predicate';

const isFailed = Predicate.isTagged('Failed');
if (isFailed(error)) { /* error narrowed to the matching tagged shape */ }
```

**Dispatch — handle all variants or preserve intentional unmatched cases:**

```typescript
import * as Match from 'effect/Match';

Match.value(error).pipe(
  Match.tag('Failed', error => error.message),
  Match.tag('Cancelled', () => 'Cancelled'),
  Match.exhaustive
);

Match.value(error).pipe(Match.tag('Failed', error => error.message), Match.option);
Match.value(error).pipe(Match.tag('Failed', error => error.message), Match.orElse(() => 'Other'));
```

Enabled as `'local/no-effect-tag': 'error'` in `eslint.config.mjs` for TypeScript production files. Test directories, `*.test.*`, `*.spec.*`, and Playwright configuration files are excluded.

### no-schema-is-wrapper

Reports named bindings such as `const isItem = Schema.is(Item)` and functions whose only operation is returning `Schema.is(Item)(value)` or a fixed `Schema.is(Item)` predicate. Use `Schema.is(Item)(value)` directly, or pass `Schema.is(Item)` directly to a filter or other callback consumer. Functions with additional validation logic and schema factories remain allowed.

Like other AST-only Effect rules, it matches the `Schema` identifier. Enabled as an error in `eslint.config.mjs`. No autofix: removing a wrapper may require updating imports and callers in other modules.

### no-schema-is-throw-guard

Reports `if (!Schema.is(Id)(value)) { throw ... }` and success checks with a throwing `else`, including checks of an unchanged boolean initialized from `Schema.is(Id)(value)`. Ordinary predicates, filters, and non-throwing branches remain allowed. Like other AST-only Effect rules, it matches the `Schema` identifier.

Use `Schema.asserts` or `Schema.decodeUnknownSync`, with a custom `Schema.annotations` message or `Schema.filter` failure message on the schema. No autofix: the schema may live in another module.

### no-legacy-telemetry-service

Disallows value imports of `TelemetryService` and value namespace imports from the retired `@salesforce/salesforcedx-utils-vscode` package, calls to `TelemetryService.getInstance()`, and identifiers named `telemetryService`. Namespace imports are rejected because they can access the legacy service via members or destructuring. Wrap work in Effect and use `annotateRootSpan` ([ADR-0012](../../docs/adr/0012-spans-only-observability.md)); `fireSpan` is a last resort, not the default. Type-only imports remain allowed.

The only exemptions preserve the frozen core API: `salesforcedx-vscode-core/src/services/telemetry/telemetryService.ts`, `src/telemetry/index.ts`, `src/index.ts`, `src/services/telemetry/telemetryServiceProvider.ts`, and telemetry tests. The rule is enabled as an error for TypeScript files in `eslint.config.mjs`.

### no-duplicate-i18n-values

Disallows English text in translation files that should be localized. This rule checks i18n locale files (e.g., `i18n.ja.ts`) and flags any translations that appear to be in English or duplicate the English source text.

### no-vscode-message-literals

Enforces that `vscode.window.show*Message` calls use localized strings via `nls.localize()` or variables, not string literals.

**Bad:**

```typescript
vscode.window.showErrorMessage('An error occurred');
vscode.window.showWarningMessage(`Failed: ${error}`);
```

**Good:**

```typescript
vscode.window.showErrorMessage(nls.localize('error_message'));
const msg = nls.localize('error_with_details', error);
vscode.window.showWarningMessage(msg);
vscode.window.showErrorMessage(`${nls.localize('prefix')} - ${details}`);
```

The rule allows template literals that contain `nls.localize()` calls.

### no-inline-esbuild-platform

Enforces that `process.env.ESBUILD_PLATFORM` is compared inline against a string literal (e.g. `=== 'web'` / `!== 'web'`, including ternary tests). esbuild's `define` replaces the literal at bundle time so `'web' === 'web'` constant-folds and the dead *call* folds ([ADR 0013](../../docs/adr/0013-dual-target-bundle-time-split.md)); assigning it to a variable, object/class property, destructuring it, or comparing against a non-literal (`=== someVar`) defeats the fold and leaves the node call live in the web bundle.

**Bad:**

```typescript
const isWebMode = process.env.ESBUILD_PLATFORM === 'web';
const { ESBUILD_PLATFORM } = process.env;
doThing(process.env.ESBUILD_PLATFORM);
if (process.env.ESBUILD_PLATFORM === someVar) { ... }
```

**Good:**

```typescript
if (process.env.ESBUILD_PLATFORM === 'web') { ... }
const reporter = process.env.ESBUILD_PLATFORM === 'web' ? webReporter : nodeReporter;
```

Test files set/delete/save-restore the env var as Vitest plumbing; that is allowed via an `off` override in `eslint.config.mjs`, not the rule.

### no-effect-fn-wrapper

Enforces that an arrow function wrapping an `Effect.fn` call hoists its params into the generator, where they become typed arguments instead of closure captures. The wrapper arrow then disappears.

**Bad:**

```typescript
// params on wrapper arrow, generator has none (closure capture)
const findById = (id: UserId) =>
  Effect.fn('UserService.findById')(function* () {
    yield* repo.findById(id); // id from closure
  });
```

**Good:**

```typescript
const findById = Effect.fn('UserService.findById')(function* (id: UserId) {
  yield* repo.findById(id);
});
```

Note: Immediately-invoked `Effect.fn` calls (e.g. `Effect.fn('x')(function* (){})()`) are flagged by the Effect Language Service rule `effectFnIife` (config-enforced in `config/effect-diagnostics.json`), not this rule. Use `Effect.gen(...).pipe(Effect.withSpan(...))` for one-shot effects.

### inline-single-use-yield-binding

Reports a single-use `const x = yield* e` when the next statement returns `x` directly or passes it as the first argument to a call. Calls can appear in an initializer, return, or expression statement, with or without `yield*`. An initializer must declare one variable and pass `x` as the sole argument.

Alongside bare function calls, the rule checks statically named methods on value imports of `Effect` from `effect` or namespace imports from `effect/Effect`, including aliases. It uses ESLint scope references and intentionally skips unrelated or shadowed receivers, dynamic method names, non-adjacent uses, and bindings read more than once.

Only `return x` is autofixed, and only if removing the declaration preserves comments. Call reports require a manual pipe rewrite using `Effect.map` for pure calls or `Effect.flatMap` for Effect-returning calls. Nesting as `f(yield* e)` reads the callee before the yield runs.

**Bad:**

```typescript
const value = yield* readValue;
return value;
```

**Good:**

```typescript
return yield* readValue;
```

**Bad:**

```typescript
const user = yield* getUser;
return formatUser(user);
```

**Good (pure transform):**

```typescript
return yield* getUser.pipe(Effect.map(formatUser));
```

**Bad:**

```typescript
const inputs = yield* getInputs;
yield* run(inputs);
```

**Good (Effect-returning step):**

```typescript
yield* getInputs.pipe(Effect.flatMap(run));
```

Unlike the Effect Language Service's `returnEffectInGen`, this rule handles a local bound to the *yielded value*, not an un-run `Effect` returned from a generator.

### no-single-use-local-const

Reports local `const` values with exactly one runtime read, including delayed reads and reads in nested scopes. Requires TypeScript type information to exclude function values. Skips `for-in` and `for-of` bindings and cases reported by `inline-single-use-yield-binding`. Has no autofix and leaves unread bindings to `no-unused-vars`.

Registered but disabled. When enabling it, scope it to `packages/*/src`, excluding tests and scripts.

### no-nested-effect-gen-catch-tags

Inside an `Effect.fn` generator, do not wrap a span in `Effect.gen` just so `.pipe` can attach `Effect.catchTags`. Pipe from that span's first Effect and keep `catchTags` on that pipe. `catchTags` after other `.pipe` steps is the same shape. An `Effect.gen` service body, an `Effect.gen` inside `Effect.fn` with no `catchTags`, and `Effect.catchTags` on a non-`Effect.gen` receiver stay allowed. The rule is AST-only: it matches an `Effect` identifier, the same way `no-effect-fn-wrapper` does.

**Bad:**

```typescript
const persist = Effect.fn('Example.persist')(function* () {
  yield* Effect.gen(function* () {
    const api = yield* (yield* ExtensionProviderService).getServicesApi;
    yield* api.v2.services.SettingsService.use(settings => settings.setValue('section', 'key', true));
  }).pipe(
    Effect.catchTags({
      MissingSettingsError: error => Effect.logWarning(error.message)
    })
  );
});
```

**Good:**

```typescript
const persist = Effect.fn('Example.persist')(function* () {
  yield* ExtensionProviderService.pipe(
    Effect.flatMap(provider => provider.getServicesApi),
    Effect.flatMap(api =>
      api.v2.services.SettingsService.use(settings => settings.setValue('section', 'key', true))
    ),
    Effect.catchTags({
      MissingSettingsError: error => Effect.logWarning(error.message)
    })
  );
});
```

This monorepo enables the rule as `error` for `**/*.ts` in `eslint.config.mjs`, next to `local/no-effect-fn-wrapper`.

### effect-fn-catch-middleware-last

`Effect.fn` applies middleware after the generator from left to right, so a later argument wraps the earlier ones. A success combinator after a catch runs on the recovered value and treats that recovery as success. Put `Effect.tap` and success-notification calls, such as `withConfigurableSuccessNotification(...)`, before `Effect.catch`, `Effect.catchTag`, `Effect.catchAll`, and the rest of the catch family. A later catch stays allowed. A later guard such as `preventOrgChanges` stays allowed, because it races the command and is not a success tap.

The rule walks `Effect.fn('span')(function* () {}, ...middleware)` and `Effect.fn('name', options)(...)`. It does not flag `Effect.fnUntraced`, `Effect.gen`, a catch inside the generator, or a catch on `.pipe`.

**Bad:**

```typescript
const deploy = Effect.fn('deploySourcePath.deployActiveEditor')(
  function* () {
    yield* deployUris();
  },
  Effect.catchTag('NoActiveEditorError', () => Effect.void),
  withConfigurableSuccessNotification('Deployed')
);
```

**Good:**

```typescript
const deploy = Effect.fn('deploySourcePath.deployActiveEditor')(
  function* () {
    yield* deployUris();
  },
  withConfigurableSuccessNotification('Deployed'),
  Effect.catchTag('NoActiveEditorError', () => Effect.void)
);

const deployActiveEditor = Effect.fn('deploySourcePath.deployActiveEditor')(
  function* () {
    yield* deployUris();
  },
  Effect.catchTag('NoActiveEditorError', () => Effect.void),
  preventOrgChanges
);
```

This monorepo enables the rule as `error` for `**/*.ts` in `eslint.config.mjs`, next to `local/require-effect-fn-span-name`.

### no-nested-effect-ternary

Disallows nested ternaries (three or more branches) whose type is Effect's `Effect`. Use `Match.value`, `Match.when`, and `Match.orElse` instead. A single Effect ternary stays allowed, and so do nested ternaries that do not produce an `Effect`. For a no-op branch, use `Match.orElse(() => Effect.void)`.

The rule is type-aware. It reports only when the conditional expression's type is `Effect` (including a union or intersection that is entirely `Effect`).

**Bad:**

```typescript
const effect =
  kind === 'a' ? doA : kind === 'b' ? doB : Effect.void;
```

**Good:**

```typescript
const effect = Match.value(kind).pipe(
  Match.when('a', () => doA),
  Match.when('b', () => doB),
  Match.orElse(() => Effect.void)
);
```

This monorepo enables the rule as `error` for `**/*.ts` in `eslint.config.mjs`, next to `local/no-effect-fn-wrapper`.

### no-raw-duration

Disallows a numeric literal or `number`-typed argument or object property whose contextual type includes Effect's `Duration` or `Duration.DurationInput`, including an optional `DurationInput`. A bare `number` in that position is milliseconds. Wrap it with `Duration.millis`. A parameter whose declared type is plain `number` or `number | undefined` stays allowed, so `Duration.millis(5000)` and a `factor?: number` argument are not flagged. Still-legal `DurationInput` values the rule does not cover: `bigint` nanos (`Effect.sleep(1n)`) and template-string inputs (`Effect.sleep("2 seconds")`).

**Bad:**

```typescript
Effect.sleep(30_000);

const ms: number = 30_000;
Effect.sleep(ms);

const opts: { timeout?: Duration.DurationInput } = { timeout: 1 };
```

**Good:**

```typescript
Effect.sleep(Duration.millis(30_000));

Duration.millis(5000);

const opts: { timeout: number } = { timeout: 30_000 };

Schedule.exponential(Duration.seconds(1), 2);
```

This monorepo enables the rule as `error` for `**/*.ts` in `eslint.config.mjs`, next to `local/require-effect-fn-span-name`.

### no-standalone-pipeable-value

Use an Effect, Stream, or Schema's `.pipe(...)` method instead of passing it as the first argument to the standalone `pipe(...)` from `effect/Function`. The rule checks the first argument's TypeScript type, including Schema classes such as `Schema.String`. Plain values (arrays, strings, parsed JSON) remain valid. Other functions named `pipe` are not affected. Type-aware ESLint parsing (`projectService`) is required.

**Bad:**

```typescript
pipe(Effect.succeed(1), Effect.map(n => n + 1));
pipe(Stream.fromIterable([1]), Stream.map(n => n + 1));
pipe(Schema.String, Schema.minLength(1));
```

**Good:**

```typescript
Effect.succeed(1).pipe(Effect.map(n => n + 1));
Stream.fromIterable([1]).pipe(Stream.map(n => n + 1));
Schema.String.pipe(Schema.minLength(1));
pipe([1, 2], xs => xs.length);
```

Enabled as `error` for TypeScript files in this monorepo's `eslint.config.mjs`.

### no-effect-service-promise-return

V3-only compatibility rule. Disallows methods that return `Promise` on the object returned from the `effect` or `scoped` callback of a class that extends `Effect.Service<…>()(…)`. It applies only to the isolated V3 services compatibility package; first-party Effect 4 services use `Context.Service` and explicit layers.

The rule is type-aware. It reports when a method on that returned object has a call signature whose return type is `Promise` (including a union or intersection that contains `Promise`).

**Bad:**

```typescript
class UserService extends Effect.Service<UserService>()('UserService', {
  effect: Effect.gen(function* () {
    const findById = async (id: string): Promise<string> => id;
    return { findById };
  })
}) {}
```

**Good:**

```typescript
class UserService extends Effect.Service<UserService>()('UserService', {
  effect: Effect.gen(function* () {
    const findById = Effect.fn('UserService.findById')(function* (id: string) {
      return id;
    });
    return { findById };
  })
}) {}
```

The monorepo keeps the rule enabled for its V3 compatibility source. It does not certify Effect 4 `Context.Service` layers; those are covered by TypeScript, Effect LS diagnostics, and V4 negative-control fixtures.

### notification-slot-matches-package-json

Enforces that `SuccessOnlyCommandKey` and `ProgressOnlyCommandKey` type alias literals in notificationMode.ts files match their slot's enum shape defined in package.json commandLevelNotifications. The rule validates that:

- Each key exists in the package.json commandLevelNotifications properties
- The key's enum values match the expected notification slot type:
  - `SuccessOnlyCommandKey`: must have enum containing only `['successToast', 'successStatusBar', 'successOff']` values (may omit any)
  - `ProgressOnlyCommandKey`: must have enum `['progressToast', 'progressStatusBar']`

**Bad:**

```typescript
// SuccessOnlyCommandKey lists a ProgressOnly command
export type SuccessOnlyCommandKey = 'My Progress Command';

// ProgressOnlyCommandKey lists a SuccessOnly command
export type ProgressOnlyCommandKey = 'My Success Command';

// Key doesn't exist in package.json
export type SuccessOnlyCommandKey = 'Nonexistent Command';
```

**Good:**

```typescript
export type SuccessOnlyCommandKey = 'My Success Command';
export type ProgressOnlyCommandKey = 'My Progress Command';
```

This rule requires files using these type aliases to be near a package.json that defines the commandLevelNotifications configuration.

### no-successive-annotate-current-span

Enforces that back-to-back `Effect.annotateCurrentSpan` calls are merged into a single call. Each call opens and annotates the current span independently, so two or more adjacent calls do redundant work that a single object-argument call expresses more cheaply. The rule detects two forms: consecutive `yield* Effect.annotateCurrentSpan(...)` statements inside a generator, and consecutive `Effect.tap(x => Effect.annotateCurrentSpan(...))` arguments inside one `.pipe(...)` chain. Any intervening statement or non-annotate `.tap` breaks the run, so only genuinely successive calls are flagged. Array forms (`Effect.all`/`forEach`) and `andThen` chains are out of scope.

The autofix merges the calls into one `Effect.annotateCurrentSpan({ ... })`: the `(key, value)` form becomes `key: value` (computed `[key]: value` when the key is not a string literal), and the single-object form is spread (`...obj`). When the merged calls set the same key more than once the rule reports `duplicateKey` and the autofix keeps the last value (object-literal later-wins semantics).

**Bad:**

```typescript
yield* Effect.annotateCurrentSpan('fileName', fileName);
yield* Effect.annotateCurrentSpan('workspacePath', workspacePath.toString());
```

**Good:**

```typescript
yield* Effect.annotateCurrentSpan({ fileName, workspacePath: workspacePath.toString() });
```

### package-json-i18n-descriptions

Enforces that user-facing strings in `package.json` `contributes` sections use i18n placeholders (`%key%`) and that those keys exist in the sibling `package.nls.json` file.

### package-json-extension-icon

Validates published VS Code extensions (packages with `name` starting with `salesforcedx-vscode`):

- Must have top-level `icon` field
- Icon path must exist on disk when specified

### package-json-icon-paths

Validates icon paths in `package.json` `contributes` sections:

- Icon objects must have both `light` and `dark` properties (or neither)
- Referenced icon files must exist on disk

### package-json-command-refs

Validates command references in `package.json`:

- Commands referenced in menus must be defined in `contributes.commands`
- Warns about orphaned commands (defined but never referenced)

### package-json-view-refs

Validates view ID references in `package.json`:

- View IDs in `when` clauses must match defined views in `contributes.views`
- View IDs in `viewsWelcome` must reference defined views

### package-json-wireit-no-redundant-lockfile

Rejects explicit `pnpm-lock.yaml` entries in every `wireit.<task>.files` array when Wireit already tracks them through `packageLocks`. Includes `./pnpm-lock.yaml`, `../pnpm-lock.yaml`, and deeper ancestor-relative paths; tasks need not appear in `scripts`.

With no `packageLocks` override, detection uses `packageManager` in the linted manifest or the nearest ancestor manifest declaring it. Only `pnpm@...` enables the default check. An explicit `packageLocks` array replaces that default: `[]` or an array without `pnpm-lock.yaml` permits the input; including `pnpm-lock.yaml` rejects redundant inputs regardless of package manager.

Preserves `node_modules/.pnpm/lock.yaml`, exclusions (`!../../pnpm-lock.yaml`), globs, descendant/sibling lockfiles, and other inputs. Remove reported entries from `files`; no autofix. See [Wireit package locks](https://github.com/google/wireit#package-locks).

Enable as `'local/package-json-wireit-no-redundant-lockfile': 'error'` with `@eslint/json`, as shown below. This repository enables it for root and workspace manifests.

### package-json-salesforce-dep-versions

Requires caret ranges for external `@salesforce/*` entries in `dependencies` and `devDependencies` in root `package.json` and `packages/*/package.json`. Workspace references (`*`, `workspace:*`, `workspace:^`, `workspace:~`) remain allowed.

Requires caret ranges for all `@lwc/*` entries in those sections in `packages/*/package.json`.

For pnpm catalog references, pass a map from catalog name (`default` for `catalog:`) to dependency ranges as the rule's first option. The rule checks the resolved range.

`@salesforce/apex`, `@salesforce/label`, and `@salesforce/schema` retain their pin exceptions. This repository's `pnpm lint` checks the root manifest as well as workspace manifests.

### package-json-catalog-deps

Requires `devDependencies` managed by a pnpm catalog to reference it as `catalog:` (default catalog) or `catalog:<name>` (named catalog), instead of a literal range — even a literal equal to the catalog range. A `catalog:` reference whose dependency is missing from the referenced catalog is also an error.

Runtime `dependencies` are not checked: publishable packages are packed and installed outside the pnpm workspace, where `catalog:` cannot resolve, so they keep literal ranges.

Pass a map from catalog name (`default` for `catalog:`) to the cataloged dependency names and ranges as the rule's first option. To change a cataloged version, edit only `pnpm-workspace.yaml` and run `pnpm install` to regenerate `pnpm-lock.yaml`. For a package that needs a different `devDependency` version, add a named catalog entry in `pnpm-workspace.yaml` and reference `catalog:<name>`; never copy a cataloged dependency's range as a literal.

### vscodeignore-required-patterns

Validates `.vscodeignore` required patterns for web extensions (`package.json` contains a `browser` field):

- Enforces a baseline set of required ignore patterns
- Enforces `scripts/**` and `docs/**` when those directories exist in the package

**Note:** The `package-json-*` rules require `@eslint/json` to be installed and configured.

## Usage

### Installation

```bash
npm install --save-dev @salesforce/eslint-plugin-vscode-extensions @eslint/json
```

### Configuration

In your `eslint.config.mjs` (or `eslint.config.js`):

```javascript
import jsonPlugin from '@eslint/json';
import localRulesPlugin from '@salesforce/eslint-plugin-vscode-extensions';

export default [
  // Register JSON plugin
  {
    plugins: {
      json: jsonPlugin
    }
  },
  // Enable JSON linting for package.json files
  {
    files: ['**/package.json'],
    language: 'json/json',
    plugins: {
      json: jsonPlugin,
      local: localRulesPlugin
    },
    rules: {
      'local/package-json-i18n-descriptions': 'error',
      'local/package-json-extension-icon': 'error',
      'local/package-json-icon-paths': 'error',
      'local/package-json-command-refs': 'error',
      'local/package-json-view-refs': 'error',
      'local/package-json-wireit-no-redundant-lockfile': 'error'
    }
  },
  // Enable TypeScript linting for notificationMode.ts files
  {
    files: ['**/notificationMode.ts'],
    plugins: {
      local: localRulesPlugin
    },
    rules: {
      'local/notification-slot-matches-package-json': 'error'
    }
  },
  // Enable .vscodeignore linting for extension package folders
  {
    files: ['packages/*/.vscodeignore'],
    plugins: {
      local: localRulesPlugin
    },
    processor: 'local/vscodeignoreText',
    rules: {
      'local/vscodeignore-required-patterns': 'error'
    }
  }
];
```

**Why `@eslint/json` is a peerDependency:**

The rule itself doesn't import `@eslint/json` - it only works with AST nodes that ESLint provides. However, `@eslint/json` is required in your ESLint configuration to:

1. Register the JSON language parser
2. Enable ESLint to parse JSON files

This is a peerDependency (not a regular dependency) because:

- The rule doesn't directly import it
- Users need to configure it in their ESLint config
- It allows users to control the version they use
- npm will warn if it's missing during installation

This package is also used internally in the Salesforce VSCode Extensions monorepo via `eslint.config.mjs`.

## Writing JSON Rules

When writing custom ESLint rules for JSON files using `@eslint/json`, be aware that the AST structure differs from JavaScript/TypeScript.

### Root Node Type

The `@eslint/json` plugin uses `Document` as the root AST node type, **not** `Program`. Your rule visitor must use `Document:exit` (or `Document`):

```typescript
// ❌ WRONG - Program is never called for JSON files
'Program:exit': (node) => { ... }

// ✅ CORRECT - Document is the root node for JSON
'Document:exit': (node) => {
  const ast = node?.body; // The actual JSON content
  ...
}
```

### AST Structure

The JSON AST uses [@humanwhocodes/momoa](https://github.com/humanwhocodes/momoa) node types:

- `Document` - Root node, contains `body` (the JSON value)
- `Object` - JSON object `{}`
- `Array` - JSON array `[]`
- `String`, `Number`, `Boolean`, `Null` - Primitive values
- `Member` - Key-value pair in an object (has `name` and `value`)
- `Element` - Item in an array (has `value`)

Example traversal:

```typescript
const findNodeAtPath = (node: ValueNode, pathSegments: string[]): ValueNode[] => {
  if (pathSegments.length === 0) return [node];
  const [key, ...rest] = pathSegments;

  if (node.type === 'Object') {
    const member = node.members.find(m => m.name.value === key);
    return member ? findNodeAtPath(member.value, rest) : [];
  }

  if (node.type === 'Array' && key === '*') {
    return node.elements.flatMap(el => findNodeAtPath(el.value, rest));
  }

  return [];
};
```

### Testing JSON Rules

JSON rules can be unit tested using ESLint's `Linter` class with flat config:

```typescript
import { Linter } from 'eslint';
import * as json from '@eslint/json';
import { myJsonRule } from '../src/myJsonRule';

const linter = new Linter({ configType: 'flat' });

const lintJson = (code: string, filename = 'packages/test/package.json') => {
  const config = [
    {
      files: ['**/*.json'],
      plugins: {
        // IMPORTANT: include both rules AND languages from @eslint/json
        json: { rules: json.rules, languages: json.languages },
        local: { rules: { 'my-json-rule': myJsonRule } }
      },
      language: 'json/json',
      rules: { 'local/my-json-rule': 'error' }
    }
  ];
  return linter.verify(code, config, { filename });
};

// Use in tests:
const messages = lintJson('{"invalid": "json"}');
expect(messages).toHaveLength(1);
```
