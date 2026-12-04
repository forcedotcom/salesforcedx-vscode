import type { CheckRun, PullFile, PullRequest, PullReview } from '@salesforce/effect-octokit';
import { BOT_LOGIN } from '../scripts/shared/categoryDecision.mts';

export const file = (filename: string): PullFile => ({
  filename,
  sha: 'abc123',
  status: 'modified',
  additions: 1,
  deletions: 0,
  changes: 1,
  blob_url: 'https://github.com/acme/repo/blob/abc123/file',
  raw_url: 'https://github.com/acme/repo/raw/abc123/file',
  contents_url: 'https://api.github.com/repos/acme/repo/contents/file'
});

export const pull: typeof PullRequest.Type = {
  reviewDecision: 'REVIEW_REQUIRED',
  isDraft: false,
  state: 'OPEN',
  baseRefName: 'develop',
  headRefOid: 'abc123',
  author: { login: 'mshanemc' },
  headRepository: { nameWithOwner: 'forcedotcom/salesforcedx-vscode' },
  baseRepository: { nameWithOwner: 'forcedotcom/salesforcedx-vscode' }
};

export const green: CheckRun = {
  id: 1,
  head_sha: 'abc123',
  node_id: 'check-1',
  external_id: null,
  url: 'https://api.github.com/repos/acme/repo/check-runs/1',
  html_url: null,
  details_url: null,
  status: 'completed',
  conclusion: 'success',
  started_at: null,
  completed_at: null,
  output: { title: null, summary: null, text: null, annotations_count: 0, annotations_url: '' },
  name: 'test',
  check_suite: null,
  app: null,
  pull_requests: []
};

export const approved: PullReview = {
  id: 1,
  node_id: 'review-1',
  user: {
    login: BOT_LOGIN,
    id: 1,
    node_id: 'user-1',
    avatar_url: '',
    gravatar_id: null,
    url: '',
    html_url: '',
    followers_url: '',
    following_url: '',
    gists_url: '',
    starred_url: '',
    subscriptions_url: '',
    organizations_url: '',
    repos_url: '',
    events_url: '',
    received_events_url: '',
    type: 'Bot',
    site_admin: false
  },
  body: 'Approved',
  state: 'APPROVED',
  html_url: '',
  pull_request_url: '',
  _links: { html: { href: '' }, pull_request: { href: '' } },
  commit_id: pull.headRefOid,
  author_association: 'MEMBER'
};
