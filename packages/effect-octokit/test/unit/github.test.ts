/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import { GitHub, GitHubLayer } from '../../src/github.js';

const originalFetch = globalThis.fetch;

const json = (body: unknown, status = 200, headers?: Record<string, string>) => {
  const response = new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  });
  // paginate-rest reads response.url when the payload has total_count. fetch() sets it; Response does not.
  Object.defineProperty(response, 'url', { value: 'https://api.github.com/repos/o/r?per_page=100' });
  return response;
};

const run = <A, E>(effect: Effect.Effect<A, E, GitHub>) => {
  process.env.IDEE_GH_TOKEN = 'test-token';
  return effect.pipe(
    Effect.provide(GitHubLayer),
    Effect.ensuring(
      Effect.sync(() => {
        globalThis.fetch = originalFetch;
        delete process.env.IDEE_GH_TOKEN;
      })
    ),
    Effect.runPromise
  );
};

describe('GitHub', () => {
  it('maps an HTTP error onto GitHubRequestError', async () => {
    globalThis.fetch = async () => json({ message: 'nope' }, 500);
    const exit = await run(
      GitHub.use(github => github.teamMembership('forcedotcom', 'ide-experience', 'someone').pipe(Effect.result))
    );
    expect(Result.isFailure(exit) && exit.failure.status === 500 ? exit.failure.message : undefined).toContain('nope');
  });

  it('treats a missing team membership as none', async () => {
    globalThis.fetch = async () => json({ message: 'Not Found' }, 404);
    const state = await run(GitHub.use(github => github.teamMembership('forcedotcom', 'ide-experience', 'someone')));
    expect(state).toBe('none');
  });

  it('maps a GraphQL error payload onto GitHubRequestError', async () => {
    globalThis.fetch = async () => json({ data: undefined, errors: [{ message: 'boom' }] });
    const exit = await run(GitHub.use(github => github.graphql('query { viewer { login } }').pipe(Effect.result)));
    expect(Result.isFailure(exit) && exit.failure.status === 200 ? exit.failure.message : undefined).toContain('boom');
  });

  it('follows the Link header when listing pull files', async () => {
    globalThis.fetch = async input => {
      const url = String(input);
      return url.includes('page=2')
        ? json([{ filename: 'b.ts' }])
        : json([{ filename: 'a.ts' }], 200, {
            link: '<https://api.github.com/repos/o/r/pulls/1/files?page=2>; rel="next"'
          });
    };
    const files = await run(GitHub.use(github => github.pullFiles('o', 'r', 1)));
    expect(files.map(file => file.filename)).toEqual(['a.ts', 'b.ts']);
  });

  it('lists and decodes releases across pages', async () => {
    const next = 'https://api.github.com/repos/o/r/releases?per_page=100&page=2';
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        json([{ id: 1, tag_name: 'stable', draft: false, prerelease: false }], 200, {
          link: `<${next}>; rel="next"`
        })
      )
      .mockResolvedValueOnce(json([{ id: 2, tag_name: 'preview', draft: true, prerelease: true }]));
    globalThis.fetch = fetch;

    const releases = await run(GitHub.use(github => github.listReleases('o', 'r')));

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      'https://api.github.com/repos/o/r/releases?per_page=100',
      expect.objectContaining({ method: 'GET' })
    );
    expect(fetch).toHaveBeenNthCalledWith(2, next, expect.objectContaining({ method: 'GET' }));
    expect(releases).toEqual([
      { tag_name: 'stable', draft: false, prerelease: false },
      { tag_name: 'preview', draft: true, prerelease: true }
    ]);
  });

  it('rejects a listed release with a non-boolean prerelease flag', async () => {
    globalThis.fetch = async () => json([{ tag_name: 'preview', draft: false, prerelease: 'true' }]);

    const result = await run(GitHub.use(github => github.listReleases('o', 'r').pipe(Effect.result)));

    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'GitHubRequestError', method: 'GET', path: '/repos/o/r/releases' }
    });
  });

  it('posts the release parameters and decodes the created release', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValue(json({ id: 1, tag_name: 'preview', draft: false, prerelease: true }, 201));
    globalThis.fetch = fetch;

    const release = await run(
      GitHub.use(github =>
        github.createRelease({
          owner: 'o',
          repo: 'r',
          tag_name: 'preview',
          name: 'Preview',
          body: 'Release notes',
          draft: false,
          prerelease: true
        })
      )
    );

    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'https://api.github.com/repos/o/r/releases',
      expect.objectContaining({ method: 'POST' })
    );
    const body: unknown = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(body).toEqual({
      tag_name: 'preview',
      name: 'Preview',
      body: 'Release notes',
      draft: false,
      prerelease: true
    });
    expect(release).toEqual({ tag_name: 'preview', draft: false, prerelease: true });
  });

  it('rejects a created release with a missing draft flag', async () => {
    globalThis.fetch = async () => json({ tag_name: 'preview', prerelease: true }, 201);

    const result = await run(
      GitHub.use(github => github.createRelease({ owner: 'o', repo: 'r', tag_name: 'preview' }).pipe(Effect.result))
    );

    expect(result).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'GitHubRequestError', method: 'POST', path: '/repos/o/r/releases' }
    });
  });

  it('unwraps check_runs from the list response', async () => {
    globalThis.fetch = async () =>
      json({
        total_count: 1,
        check_runs: [{ name: 'lint', status: 'completed', conclusion: 'success', details_url: 'https://example.test' }]
      });
    const runs = await run(GitHub.use(github => github.checkRuns('o', 'r', 'abc')));
    expect(runs).toEqual([
      { name: 'lint', status: 'completed', conclusion: 'success', details_url: 'https://example.test' }
    ]);
  });

  it('reads a pull request body', async () => {
    globalThis.fetch = async () => json({ body: 'hello' });
    const body = await run(GitHub.use(github => github.pullBody('o', 'r', 12)));
    expect(body).toBe('hello');
  });

  it('reads a null pull request body as an empty string', async () => {
    globalThis.fetch = async () => json({ body: null });
    const body = await run(GitHub.use(github => github.pullBody('o', 'r', 12)));
    expect(body).toBe('');
  });

  it('reads the title, body, and labels of a pull request', async () => {
    globalThis.fetch = async () =>
      json({
        data: {
          repository: {
            pullRequest: {
              reviewDecision: null,
              isDraft: false,
              state: 'OPEN',
              title: 'docs [skip-validate-pr]',
              body: 'manual plan',
              labels: { nodes: [{ name: 'documentation' }] },
              baseRefName: 'develop',
              headRefOid: 'head',
              author: { login: 'octocat' },
              headRepository: { nameWithOwner: 'o/r' },
              baseRepository: { nameWithOwner: 'o/r' }
            }
          }
        }
      });
    const pull = await run(GitHub.use(github => github.pullRequest('o', 'r', 12)));
    expect(pull?.title).toBe('docs [skip-validate-pr]');
    expect(pull?.body).toBe('manual plan');
    expect(pull?.labels?.nodes).toEqual([{ name: 'documentation' }]);
  });

  it('reads workflow runs, job attempts, and workflow artifacts', async () => {
    const urls: string[] = [];
    globalThis.fetch = async input => {
      const url = String(input);
      urls.push(url);
      const data = url.includes('/actions/runs/12/jobs')
        ? {
            total_count: 1,
            jobs: [{ id: 3, name: 'web', conclusion: 'success', started_at: 'start', completed_at: 'end' }]
          }
        : url.includes('/actions/runs/12/artifacts')
          ? {
              total_count: 1,
              artifacts: [
                {
                  id: 4,
                  name: 'playwright-report',
                  expired: false,
                  created_at: 'created',
                  workflow_run: { head_sha: 'head' }
                }
              ]
            }
          : {
              total_count: 1,
              workflow_runs: [
                {
                  id: 12,
                  name: 'E2E',
                  path: '.github/workflows/e2e.yml',
                  head_sha: 'head',
                  status: 'completed',
                  conclusion: 'success',
                  run_attempt: 1
                }
              ]
            };
      const response = new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
      Object.defineProperty(response, 'url', { value: url });
      return response;
    };
    const [runs, jobs, artifacts] = await run(
      GitHub.use(github =>
        Effect.all([
          github.workflowRuns({ owner: 'o', repo: 'r', head_sha: 'head' }),
          github.workflowRunJobs('o/r', '12', 'all'),
          github.workflowRunArtifacts({ owner: 'o', repo: 'r', run_id: 12 })
        ])
      )
    );
    expect(runs[0]?.head_sha).toBe('head');
    expect(jobs[0]?.started_at).toBe('start');
    expect(artifacts[0]?.workflow_run?.head_sha).toBe('head');
    expect(urls.find(url => url.includes('/actions/runs/12/jobs'))).toContain('filter=all');
  });

  it('patches a pull request body', async () => {
    const calls: Array<{ readonly method: string; readonly url: string; readonly body: string }> = [];
    globalThis.fetch = async (input, init) => {
      calls.push({
        method: init?.method ?? 'GET',
        url: String(input),
        body: typeof init?.body === 'string' ? init.body : ''
      });
      return json({ body: 'next' });
    };
    await run(GitHub.use(github => github.updatePullBody('o', 'r', 12, 'next')));
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'PATCH',
        url: expect.stringContaining('/repos/o/r/pulls/12'),
        body: expect.stringContaining('"body":"next"')
      })
    ]);
  });

  it('retries once when GitHub sends retry-after', async () => {
    const attempts: number[] = [];
    globalThis.fetch = async () => {
      attempts.push(attempts.length);
      return attempts.length === 1
        ? json({ message: 'slow down' }, 429, { 'retry-after': '0' })
        : json({ state: 'active' });
    };
    const state = await run(GitHub.use(github => github.teamMembership('forcedotcom', 'ide-experience', 'someone')));
    expect(state).toBe('active');
    expect(attempts).toEqual([0, 1]);
  });
});
