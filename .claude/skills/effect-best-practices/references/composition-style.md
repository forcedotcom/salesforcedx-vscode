# Effect Composition Style

How effects read, compose, and execute. Single-use yielded bindings are enforced
by `local/inline-single-use-yield-binding`; LS-enforced shapes annotated below. Rest is style.
From real review decisions in this repo.

## Core principle: an effect is a value you build flat, then run

An `Effect` is an immutable description, not executed work
([docs](https://effect.website/docs/getting-started/the-effect-type/)). Nothing
runs until a runner (`runPromise`/`runSync`/`yield*`). 3 consequences shape every
call site:

1. **Build the whole thing as one flat `.pipe` chain**, ops top-to-bottom.
2. **Make execution the terminal step**, not a wrapper around the expression —
   config-enforced by `missedPipeableOpportunity`.
3. **Bail conditions and dispatch are separate** — guard clauses up top, the pipe
   handles real variance.
4. **No single-use intermediate vars.** A value read once is a pipe step, not a
   `const`; keep the `const` only when read ≥2×. Yielded bindings are enforced by
   `local/inline-single-use-yield-binding`. Standalone `pipe(value, …)` is for
   values without `.pipe(...)`; `local/no-standalone-pipeable-value` rejects
   Effect, Stream, and Schema values that already have `.pipe(...)`. The
   nested-call-arg half (`f(g(x))`) is config-enforced by
   `missedPipeableOpportunity`, which fires at ≥2 pipeable
   call-kind transformations; judgment remains for what the pipe's subject should
   be — nested Schema combinators invert to pipe (`Schema.String.pipe(Schema.NullOr,
   Schema.optional)`, `x.pipe(Schema.Array, Schema.optional)`).

Rest is application of these to specific combinators.

## Build effect as flat pipe, run it as terminal step

`pipe(value, f, g, h)` = `h(g(f(value)))`
([docs](https://effect.website/docs/getting-started/building-pipelines/#pipe)) —
so steps apply **inner-first**: unwrapping `outer(inner(x))` gives
`x.pipe(inner, outer)`. Config-enforced by `missedPipeableOpportunity`. Make
"run it" the last pipe entry instead of wrapping the whole expression in
`runPromise(...)`.

```typescript
// PREFERRED — flat: build effect, transform, then run as the final pipe step
await someEffect.pipe(
  Effect.tapError(error => Effect.logWarning('thing failed', { error })),
  Effect.ignore,
  getApexTestingRuntime().runPromise
);

// AVOID — extra nesting: the runner wraps the entire expression
await getApexTestingRuntime().runPromise(
  someEffect.pipe(
    Effect.tapError(error => Effect.logWarning('thing failed', { error })),
    Effect.ignore
  )
);
```

Identical behavior. Same for any terminal combinator — `Effect.runFork`,
`Effect.fork`, `Effect.exit`, a `provide` + run, an outer `semaphore.withPermits`:
put it last. Nested wrappers unwrap inner-first, so
`a.withPermits(1)(b.withPermits(1)(X))` → `X.pipe(b.withPermits(1), a.withPermits(1))`
— order inverts, permit nesting is preserved.

### Point-free terminal step safe ONLY when impl doesn't use `this`

3 cases:

- **Bare `Effect.runPromise` (standalone fn)** — always safe point-free; no
  receiver. `effect.pipe(..., Effect.runPromise)`.
- **`runtime.runPromise` (method)** — safe because `ManagedRuntime`'s
  `runPromise` is a closure over `self`, **not** `this` (effect
  `internal/managedRuntime.js` — `runPromise(effect, options)` uses
  `self.cachedRuntime`). Works regardless of receiver.
- **Arbitrary methods** — **don't blanket-apply.** Most VS Code API + class
  methods rely on `this`; passing `obj.method` as a callback detaches the
  receiver, breaks them. Verify the impl uses a captured closure var (not
  `this`) first. Unsure → keep explicit `x => obj.method(x)`.

Distinct from anti-patterns.md "Mixing Effect and Promise Chains": that bans the
`.then(...)` *after* the run, not the point-free run itself.
`effect.pipe(Effect.runPromise)` is fine; `effect.pipe(Effect.runPromise).then(...)`
is not.

## Keep side effects in the pipe with tap — including terminal ones

`Effect.tap` / `tapBoth` / `tapError` run a side effect **and pass the original
value through**. Use them for everything the pipe should do — logging, sentinels,
cache writes *between* transforms, **and** the terminal show-channel/fire-toast
at the end. The goal is one pipe that ends in execution: no imperative tail after
`yield*`/`await` re-inspecting the result.

```typescript
// PREFERRED — one progress wrapper; the builder may ignore the reporter/token when unused.
return yield* promptService.withProgress({ title: executionName, cancellable: true })(() =>
  runApexTests({ /* ... */ }).pipe(
    Effect.tapBoth({ onSuccess: () => appendEnded, onFailure: () => appendEnded }),
    Effect.tap(() => channelService.showChannel),
    Effect.tap(result =>
      Effect.sync(() => {
        void (result === undefined
          ? vscode.window.showErrorMessage
          : vscode.window.showInformationMessage)(executionName);
      })
    )
  )
);

// AVOID — pull the result out, then branch imperatively below the pipe.
// Splits one operation across two reading modes (pipe + statements).
const result = yield* runApexTests({ /* ... */ }).pipe(/* ... */);
yield* channelService.showChannel;
(result === undefined ? /* ... */ : /* ... */)(executionName);
return result;
```

Wrap synchronous side effects in `Effect.sync` inside the tap.

### Watch success-value vs failure-channel distinction

Before `tapBoth`/`tapError`, know which channel carries what. An effect resolving
to `undefined` on a soft failure is still on the **success** channel — `tapError`
won't see it. `tapBoth({ onFailure })` fires on *cancellation* too → spurious
"Failed" toast on dismiss. So branch on the resolved value inside a plain
`Effect.tap` (success channel): it sees the `undefined`-vs-value distinction and
never fires on cancellation, all while staying in the pipe.

## Match over nested ternaries for dispatch

Effect chosen among 3+ cases → nested ternary nests visually. Build with
`Match.value(...).pipe(Match.when(...), Match.orElse(...))` — each case one flat
line, then continue the same pipe into tap/ignore/run.

Enforced by `local/no-nested-effect-ternary` (`**/*.ts`, type-aware). Flags nested
ternaries (3+ branches) typed as `Effect`. Non-Effect nested ternaries and a single
Effect ternary stay allowed.

```typescript
await Match.value(single.id).pipe(
  Match.when(
    id => isClass(id) || isSuiteClass(id),
    () => CacheService.setCachedClassTestParam(getTestName(single))
  ),
  Match.when(isMethod, () => CacheService.setCachedMethodTestParam(getTestName(single))),
  Match.orElse(() => Effect.void),                 // the "neither" fallthrough
  Effect.tapError(error => Effect.logWarning('cache set failed', { error })),
  Effect.ignore,
  getApexTestingRuntime().runPromise
);
```

`Match.orElse(() => Effect.void)` = idiomatic no-op branch (replaces trailing
`: Effect.void` of a ternary).

### Missing-value failures vs successful skips

When a missing yielded value immediately fails, attach `Effect.filterOrFail` to the producing Effect. Use `Predicate.isNotUndefined` for `T | undefined`; no single-use yielded binding or separate error guard. Existing producing failures pass through unchanged.

```typescript
import * as Effect from 'effect/Effect';
import * as Predicate from 'effect/Predicate';

// fetchSummary: Effect<Summary | undefined, ApiError>
return yield* fetchSummary.pipe(
  Effect.filterOrFail(Predicate.isNotUndefined, () => new SummaryNotFoundError({ message: 'Summary missing' })),
  Effect.flatMap(buildResult)
);
```

Not `const summary = yield* fetchSummary; if (Predicate.isUndefined(summary)) return yield* new SummaryNotFoundError(...)`.

An expected successful skip is different: `if (isDebug) return;` or `if (Predicate.isUndefined(optionalInput)) return;` remains a success-path guard. Do not turn cancellation/no-op contracts into failures just to use `filterOrFail`.

### Keep successful prerequisite guards as early returns — don't fold into Match

Bail conditions (`if (isDebug || !single) return;`) aren't dispatch dimensions.
2 reasons to leave as guard clauses above the matcher:

1. **Narrowing.** Early `if (!single) return` refines `single` to non-`undefined`
   for every branch below → `getTestName(single)` type-checks without `!`.
   `Match.when(predicate, …)` with a boolean fn does **not** refine the matched
   type ([docs](https://effect.website/docs/code-style/pattern-matching/) — only
   literal/Schema discriminators narrow), so folding the guard in re-widens the
   value, forces non-null assertions.
2. **Separation of concerns.** "Should I run at all" (`isDebug`) is orthogonal to
   "which variant" (class vs method vs neither). Mixing
   `Match.when({ isDebug: true }, () => Effect.void)` into dispatch conflates the
   two.

Pattern: short-circuit prerequisites up top, matcher handles real variance on
proven-good input. Expected skip (missing optional plugin, incompatible version):
nls write on that guard — not `fail`+`catchTag` whose only arm prints `message`.

## Linear body → point-free pipe, not a generator

Straight-line `Effect.fn` body — data in, one path out, no branching, no reused
intermediate — is a single point-free `pipe`. Reserve `function*` for **dependent**
`yield*`, branching, or early return.

Any step that can throw (parsing, JSON, non-Effect FFI) must be lifted with
`Effect.try`/`Effect.tryPromise` — a bare throw inside the pipe's input becomes an
uncatchable `Die` defect, not a typed failure (`catchTag`/`catchAll` won't see it).
Same rule as "no throw inside Effect.gen" in `anti-patterns.md`, applied to
point-free pipes too.

```typescript
// PREFERRED — one pipe: constructors/array ops as steps, Effect.map for the tail
export const parseAndFilterUsers = Effect.fn('svc.parseAndFilterUsers')(
  (jsonText: string) =>
    Effect.try({ try: () => JSON.parse(jsonText), catch: cause => new JsonParseError({ cause }) }).pipe(
      Effect.map(Arr.filter(user => user.status === 'active')),
      Effect.map(Arr.map(user => user.id)),
      // data-last, point-free — the fn, not Arr.dedupe(xs)
      Effect.map(Arr.dedupe),
      Effect.map(Chunk.fromIterable)
    )
);

// GENERATOR — a plain array starts the standalone pipe; the grouped chunk uses .pipe(...)
export const fetchHeapDumpOverlayResults = Effect.fn('svc.fetchHeapDumpOverlayResults')(function* (
  logFileContents: string
) {
  return yield* pipe(
    extractHeapDumpIdsFromLog(logFileContents.split(/\r?\n/)),
    Arr.map(entry => entry.heapDumpId),
    Arr.dedupe,
    Stream.fromIterable,
    Stream.grouped(MAX_QUERY_IDS),
    Stream.mapEffect(chunk => chunk.pipe(Chunk.toArray, runOverlayQuery), { concurrency: QUERY_CONCURRENCY }),
    Stream.flattenIterables,
    Stream.runCollect,
    Effect.map(Chunk.toArray)
  );
});

```

## Flatten nested pipes into sibling steps

A callback that itself calls `.pipe(...)` is a pipe inside a pipe — an indent that
makes the reader hold the outer combinator in mind while parsing the inner chain.
Prefer combinators as **siblings in one chain**. Two moves:

**1. Pure step feeding an effectful one → split `Effect.map` + `Effect.flatMap`.**
`x => pure(x).pipe(effectfulStep)` → pure part (array head, field pluck, `??`) its
own `Effect.map`; effectful part the next sibling, point-free. A data-last overload
(`(f) => (A) => Effect<B>`, e.g. `Effect.transposeMapOption`) is what makes the
`flatMap` arg point-free — no `x => …x` wrapper, no inner `.pipe`.

```typescript
// AVOID — flatMap callback opens a nested .pipe to head-then-decode
Effect.flatMap(result => Arr.head(result.records).pipe(Effect.transposeMapOption(decode)))
// PREFERRED — pure head as its own map, effectful decode as a sibling flatMap
Effect.map(result => Arr.head(result.records)),
Effect.flatMap(Effect.transposeMapOption(decode))
```

**2. Inner `.pipe(...)` that repeats verbatim at N≥2 sites → extract a parameterized
point-free helper**, varying bits as params. Call sites become the bare name;
nesting and duplication both go — and it closes gaps where one copy forgot a step
(e.g. `mapError`).

```typescript
const decodeOrFail = <A, I>(schema: Schema.Schema<A, I>, label: string) => (input: unknown) =>
  Schema.decodeUnknown(schema)(input).pipe(
    Effect.mapError((e: ParseResult.ParseError) =>
      new TraceFlagNotFoundError({ message: `Failed to decode ${label}: ${ParseResult.TreeFormatter.formatErrorSync(e)}` }))
  );
// call sites: records.map(decodeOrFail(Schema, 'trace flag records'))
```

**Threshold is reuse (N≥2), not nesting.** Single-use inner pipes and payloads stay
**inline** in their one pipe — extracting a single-use `const`/helper to "flatten"
just relocates it and adds indirection. Goal: one large pipe, no intermediate vars,
not a scatter of single-use helpers above it. And don't touch genuine multi-step
composition — a `Stream` inside `mapConcatEffect`, a branch with its own chain.
Target only nesting that **exists to sequence steps** or **repeats verbatim**.

## Attach recovery to a subsequence — pipe from the first Effect

Inside an already-running gen, recover a span of yields by piping from that span's first Effect. Nested `Effect.gen` is a wrapper around a sequence combinators already cover.

```typescript
// PREFERRED — pipe from the first Effect being recovered
yield* api.services.QueryService.pipe(
  Effect.flatMap(qs =>
    qs.query({ soql: 'SELECT COUNT() FROM SourceMember', tooling: true }, Schema.Unknown)
  ),
  Effect.map(({ totalSize }) => totalSize),
  Effect.orElseSucceed(() => 'query failed')
)

// AVOID — nested gen whose only job is to make the sequence pipeable
yield* Effect.gen(function* () {
  const qs = yield* api.services.QueryService
  const { totalSize } = yield* qs.query(
    { soql: 'SELECT COUNT() FROM SourceMember', tooling: true },
    Schema.Unknown
  )
  return totalSize
}).pipe(Effect.orElseSucceed(() => 'query failed'))
```

`unnecessaryEffectGen` misses this (1 `yield* X` only). 2+ yields + trailing recovery still need this rewrite. `orElseSucceed` / `catchAllCause` stay judgment.

Keep recovery on the recovered subject. A nested pipe over a *different* subject is load-bearing when the inner chain has its own recovery. Hoisting `catchAllCause` / `orElseSucceed` onto an outer lookup pipe changes which failures recover.

```typescript
// PREFERRED — only the query recovers; getServicesApi / getValue still fail
getServicesApi.pipe(
  Effect.flatMap(api =>
    Effect.flatMap(api.services.SettingsService, settings =>
      settings.getValue<number>(SOQL_CONFIGURATION_NAME, 'maxQueryLimit')
    )
  ),
  Effect.flatMap(maxRows =>
    runBuilderQueryEffect(maxRows).pipe(Effect.catchAllCause(recover))
  )
)

// AVOID — lookup failure now takes the recover path
getServicesApi.pipe(
  Effect.flatMap(api =>
    Effect.flatMap(api.services.SettingsService, settings =>
      settings.getValue<number>(SOQL_CONFIGURATION_NAME, 'maxQueryLimit')
    )
  ),
  Effect.flatMap(maxRows => runBuilderQueryEffect(maxRows)),
  Effect.catchAllCause(recover)
)
```

## Quick reference

| Situation | Do | Don't |
| --- | --- | --- |
| Build any multi-op effect | one flat `.pipe(...)` chain — merged steps as siblings, dropping any the merge makes dead; config-enforced by `unnecessaryPipeChain`, which fires wherever a pipe's subject is itself a pipe — method or function form, callbacks included; only a nested pipe over a *different* subject stays judgment | `x.pipe(a).pipe(b)`, `pipe(pipe(x, a), b)` |
| Run a built effect / any nested `f(g(pipeable))` | `pipeable.pipe(g, f)` — inner-first, terminal step last; config-enforced by `missedPipeableOpportunity` at ≥2 pipeable transformations | wrap whole expr in `runPromise(effect.pipe(...))` |
| Nested Schema combinators (`Schema.optional(Schema.NullOr(Schema.String))`, `Schema.optional(Schema.Array(x))`) | `Schema.String.pipe(Schema.NullOr, Schema.optional)`, `x.pipe(Schema.Array, Schema.optional)` | nested `Schema.optional(Schema.NullOr/Array(...))` calls |
| Point-free terminal step | bare `Effect.runPromise` always; methods only when closure-based (e.g. `ManagedRuntime.runPromise`) | point-free any `this`-bound method |
| Any side effect (mid-pipe or terminal) | `Effect.tap` / `tapError` / `tapBoth`, value passes through | imperative tail after `yield*` re-inspecting the result |
| Sync side effect inside a tap | wrap in `Effect.sync(() => ...)` | — |
| Return the run's value | `return yield* effect.pipe(...)`; `local/inline-single-use-yield-binding` for a single-use yielded value; `returnEffectInGen` for a raw `return effect` (missing `yield*`) | — |
| 3+ way effect dispatch | `Match.value().pipe(Match.when, Match.orElse)`; enforced by `local/no-nested-effect-ternary` (typed `Effect` only; a 2-branch Effect ternary and non-Effect nested ternaries stay allowed) | nested ternary |
| No-op Match branch | `Match.orElse(() => Effect.void)` | — |
| Successful prerequisite skip (`isDebug`, optional input absent) | early-return guard clause above the matcher | fold into `Match.when({...})` or fail |
| Missing yielded value must fail | producing Effect `.pipe(Effect.filterOrFail(Predicate.isNotUndefined, errorFactory), ...)` | yielded binding followed by an immediate error guard |
| Linear `Effect.fn` body (data in, one path out) | single point-free `pipe`, constructors/array ops as steps, `Effect.map` for post-collect | — |
| `Effect.gen` body is only `yield* X` | `X` itself — or `Effect.asVoid(X)` when the `yield*` isn't `return`ed and `X` isn't void; config-enforced by `unnecessaryEffectGen`, which matches `Effect.gen` only (an `Effect.fn` wrapper keeps its span) | `Effect.gen` wrapper around one `yield*` |
| Throwing step inside a point-free pipe (parse, FFI) | lift with `Effect.try`/`Effect.tryPromise` | bare `JSON.parse(...)`/throwing call as a pipe step |
| Callback does `pure(x).pipe(step)` | split: pure part as `Effect.map`, effectful part as sibling `Effect.flatMap` (point-free) | one `flatMap` whose callback opens a nested `.pipe` |
| Same `decode.pipe(mapError)` at N≥2 sites | extract parameterized point-free helper (`decodeOrFail(schema, label)`), call bare | copy the transform+error-remap into each site |
| Single-use inner pipe / payload | inline it in the one pipe (goal: one large pipe, no intermediate vars) | extract a single-use `const`/helper just to shorten the pipe |
| Nested pipe that only sequences steps | flatten to sibling steps | leave nesting that adds no branching |
| Nested pipe with real branching or its own `Stream`/sub-chain | keep nested — it's genuine composition | flatten mechanically and lose the structure |
| Recovery around a subsequence of an outer gen | pipe from first Effect; recovery as sibling. `catchTags` inside `Effect.fn`: `local/no-nested-effect-gen-catch-tags` | `yield* Effect.gen(function* () { … }).pipe(orElseSucceed / catchAllCause / catchTags)` |
| Inner chain has its own recovery | keep the nested pipe on that subject | hoist `catchAllCause` / `orElseSucceed` onto an outer lookup pipe |
