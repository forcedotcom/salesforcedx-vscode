import type { CheckEvent, CheckRun, CommitStatus, PullFile, PullRequest, PullReview } from '@salesforce/octokit-effect';

export declare const BASE_BRANCH: 'develop';
export declare const BOT_LOGIN: 'svc-idee-bot';
export declare const REQUIRED_CHECKS: readonly string[];
export declare const categoryEventHeadSha: (event: CheckEvent) => string | undefined;
export declare const categoryEventGate: (
  event: CheckEvent,
  repository: string
) => { readonly _tag: 'Skip'; readonly reason: string } | undefined;
export declare const isSnykStatusContext: (context: string | undefined) => boolean;

export type PreClassifyFacts = {
  readonly pull: typeof PullRequest.Type | undefined;
  readonly files: ReadonlyArray<PullFile>;
  readonly statuses: ReadonlyArray<CommitStatus>;
  readonly checkRuns: ReadonlyArray<CheckRun>;
  readonly reviews: ReadonlyArray<PullReview>;
  readonly teamMembershipState: string;
  readonly botLogin: string;
  readonly expectedHeadSha?: string;
};

export declare const deniedFile: (files: ReadonlyArray<Pick<PullFile, 'filename'>>) => string | undefined;
export declare const preClassifyPull: (
  pull: PreClassifyFacts['pull'],
  teamMembershipState: string,
  expectedHeadSha?: string
) => { readonly _tag: 'Skip'; readonly reason: string } | undefined;
export declare const preClassifyFiles: (
  files: PreClassifyFacts['files']
) => { readonly _tag: 'Skip'; readonly reason: string } | undefined;
export declare const preClassifyDecision: (
  input: PreClassifyFacts
) =>
  | { readonly _tag: 'Skip'; readonly reason: string }
  | { readonly _tag: 'Dismiss'; readonly reason: string }
  | { readonly _tag: 'Classify'; readonly reason: string };
