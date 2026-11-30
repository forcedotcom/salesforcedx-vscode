/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/*
 * Container lifecycle: pull / run / restart / teardown, returning a typed ContainerHandle that
 * threads through swap, seed, and verify. The toolkit owns docker (plan C1).
 *
 * Readiness is FOLDED INTO run and restart — they resolve only once the workbench URL answers, so a
 * caller can never obtain an unhealthy handle. `restart` is a SINGLE verb: one `docker restart`
 * re-scans /base/extension-overrides (applies a swap) AND re-runs the image's start-time org auth;
 * splitting them would be a fiction the image doesn't support (ADR 0022).
 */

import * as FetchHttpClient from '@effect/platform/FetchHttpClient';
import * as HttpClient from '@effect/platform/HttpClient';
import * as Duration from 'effect/Duration';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Schedule from 'effect/Schedule';
import { bootEnvToDockerArgs, type BootEnv } from './auth';
import { defaultRunner, type CommandRunner } from './runner';

/** The code-server port inside the CB image (served with --auth none); published to a host port. */
export const CONTAINER_PORT = 58_080;

/*
 * A running container + the facts downstream steps need. Returned by run/restart, accepted by every
 * verb. Deliberately does NOT carry bootEnv: the access token is an INPUT to `run` (baked into the
 * container's env by `docker run`), not a downstream fact — keeping it here would (a) leak a live
 * secret into any object a consumer logs, and (b) falsely imply mutating it before `restart` re-auths
 * (it can't — `docker restart` reuses the original container env).
 */
export type ContainerHandle = {
  name: string;
  imageRef: string;
  /** URL the workbench is served at, e.g. http://localhost:8123. */
  publishedUrl: string;
  /** Host port published to the container's code-server port. */
  publishedPort: number;
  /**
   * The bind mounts `run` applied (empty when none). Recorded so downstream steps — notably seed —
   * can validate a path against a REAL mount instead of trusting a "keep in sync" comment.
   */
  mounts: readonly Mount[];
};

/** A host→container bind mount (e.g. the fixture project). */
export type Mount = { hostPath: string; containerPath: string };

/** Returns true once the workbench URL answers. Injectable for tests; default does an HTTP GET. */
export type ReadinessProbe = (url: string) => Promise<boolean>;

export type ReadinessOptions = {
  /** Overall wait budget in ms (default 120_000 — 60×2s, matching #7718). */
  timeoutMs?: number;
  /** Poll interval in ms (default 2_000). */
  intervalMs?: number;
  /** Health probe (default: GET the URL, ok on any response below 400). */
  probe?: ReadinessProbe;
};

export type RunSpec = {
  name: string;
  imageRef: string;
  /** Host port to publish the container's code-server port to. */
  publishedPort: number;
  /**
   * Org boot env baked into `docker run` so the image's start-time auth logs into an org. OPTIONAL:
   * omit it for a deliberate NO-ORG boot — the container comes up with no SF_ACCESS_TOKEN/INSTANCE_URL,
   * so the image authenticates no org and `sf:has_target_org` is false (org-gated commands hide). The
   * default (org-authed) path always passes it; only the no-org visibility phase leaves it undefined.
   */
  bootEnv?: BootEnv;
  mounts?: readonly Mount[];
  /** Workbench URL; defaults to http://localhost:<publishedPort>. */
  url?: string;
  readiness?: ReadinessOptions;
};

export type LifecycleOptions = { runner?: CommandRunner };

/*
 * Default probe: GET the workbench URL. Two guards the naive version missed:
 *  - a per-request Effect.timeout — otherwise a half-open socket (container accepted the TCP
 *    connection but never responds) hangs the request forever and the overall readiness budget is a
 *    lie (the loop can only check the deadline BETWEEN probes, not mid-probe).
 *  - `status < 400` (NOT res.ok) — code-server with `--auth none` answers `/` with a 302 redirect
 *    (e.g. to `?folder=…`); res.ok (2xx-only) would reject that healthy response and burn the whole
 *    budget. This matches #7718's proven `curl -fsS` (no -L), which treats 3xx as success and only
 *    fails on 4xx/5xx. A booting server that answers 4xx/5xx is correctly still "not ready".
 */
const defaultProbe: ReadinessProbe = async url => {
  try {
    return await FetchHttpClient.layer.pipe(
      Layer.toRuntime,
      Effect.flatMap(runtime =>
        HttpClient.get(url).pipe(
          Effect.map(res => res.status < 400),
          Effect.timeout(Duration.seconds(5)),
          Effect.provide(runtime),
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: 'manual' })
        )
      ),
      Effect.scoped,
      Effect.runPromise
    );
  } catch {
    return false;
  }
};

/*
 * Poll until the workbench answers or the budget is exhausted; throw loud (with docker logs) on timeout.
 * Effect.retry probes immediately, then waits intervalMs between probes; the outer Effect.timeout
 * interrupts the whole loop (including a sleep in progress), so the wait never exceeds timeoutMs.
 * A probe returning false is turned into a failure so retry re-runs it; a probe that rejects is a
 * defect and propagates, as before.
 */
const waitForWorkbench = async (
  runner: CommandRunner,
  handle: ContainerHandle,
  readiness: ReadinessOptions = {}
): Promise<void> => {
  const timeoutMs = readiness.timeoutMs ?? 120_000;
  const intervalMs = readiness.intervalMs ?? 2000;
  const probe = readiness.probe ?? defaultProbe;
  // timeoutMs <= 0: fail fast without probing (an already-spent budget must not burn a probe).
  const ready =
    timeoutMs <= 0
      ? false
      : await Effect.promise(() => probe(handle.publishedUrl)).pipe(
          Effect.filterOrFail(
            ok => ok,
            () => 'not-ready' as const
          ),
          Effect.retry(Schedule.spaced(Duration.millis(intervalMs))),
          Effect.timeout(Duration.millis(timeoutMs)),
          Effect.as(true),
          Effect.orElseSucceed(() => false),
          Effect.runPromise
        );
  if (ready) {
    return;
  }
  let logs = '';
  try {
    logs = await runner('docker', ['logs', handle.name]);
  } catch {
    /* best-effort */
  }
  throw new Error(`Code Builder never became reachable at ${handle.publishedUrl} within ${timeoutMs}ms\n${logs}`);
};

/** Pull the image. */
export const pull = async (imageRef: string, options: LifecycleOptions = {}): Promise<void> => {
  await (options.runner ?? defaultRunner)('docker', ['pull', imageRef]);
};

/*
 * Start the container (detached), then wait for the workbench. Resolves only when healthy — the
 * returned handle is always usable.
 */
export const run = async (spec: RunSpec, options: LifecycleOptions = {}): Promise<ContainerHandle> => {
  const runner = options.runner ?? defaultRunner;
  const publishedUrl = spec.url ?? `http://localhost:${spec.publishedPort}`;
  const mountArgs = (spec.mounts ?? []).flatMap(m => ['-v', `${m.hostPath}:${m.containerPath}`]);
  await runner('docker', [
    'run',
    '-d',
    '--name',
    spec.name,
    // No bootEnv → no org env args: a deliberate no-org boot (the image authenticates no org).
    ...(spec.bootEnv ? bootEnvToDockerArgs(spec.bootEnv) : []),
    ...mountArgs,
    '-p',
    `${spec.publishedPort}:${CONTAINER_PORT}`,
    spec.imageRef
  ]);
  const handle: ContainerHandle = {
    name: spec.name,
    imageRef: spec.imageRef,
    publishedUrl,
    publishedPort: spec.publishedPort,
    mounts: spec.mounts ?? []
  };
  try {
    await waitForWorkbench(runner, handle, spec.readiness);
  } catch (err) {
    // Readiness failed — tear the just-started container down so a retry with the same name isn't
    // blocked by "container name already in use", and no orphan is left running.
    await teardown(handle, { runner });
    throw err;
  }
  return handle;
};

/*
 * Restart the container and wait for the workbench again. One `docker restart` both re-scans the
 * extension-overrides (applying a prior swap) and re-runs the image's start-time org auth.
 *
 * CAVEAT (plan §16 OQ3): `docker restart` reuses the env baked at `docker run`, so start-time org
 * auth re-runs against the ORIGINAL SF_ACCESS_TOKEN — there is no path to inject a fresh token here.
 * `waitForWorkbench` only probes code-server's HTTP surface (which answers 2xx/3xx regardless of org
 * auth state), so a restart after the token expired resolves as "healthy" while the org is actually
 * unauthenticated, and downstream org-dependent specs then fail with confusing auth errors far from
 * the cause. Low likelihood in practice (sf tokens last ~2h vs. a typically-seconds run→restart gap),
 * so this is documented rather than asserted; if it ever bites, add a post-restart org-auth check.
 */
export const restart = async (
  handle: ContainerHandle,
  readiness: ReadinessOptions = {},
  options: LifecycleOptions = {}
): Promise<ContainerHandle> => {
  const runner = options.runner ?? defaultRunner;
  await runner('docker', ['restart', handle.name]);
  await waitForWorkbench(runner, handle, readiness);
  return handle;
};

/** Remove the container (best-effort; safe to call in an always()/finally cleanup). */
export const teardown = async (handle: ContainerHandle, options: LifecycleOptions = {}): Promise<void> => {
  try {
    await (options.runner ?? defaultRunner)('docker', ['rm', '-f', handle.name]);
  } catch {
    /* best-effort cleanup */
  }
};
