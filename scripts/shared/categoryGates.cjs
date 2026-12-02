// Dependency-free gates shared by the preflight and the trusted approver.
const BASE_BRANCH = 'develop';
const BOT_LOGIN = 'svc-idee-bot';
// Required develop checks; require their presence, not just an absence of failures.
const REQUIRED_CHECKS = [
  'pr-validation / pr-validation',
  'build-and-test / build-all / build-all',
  'build-and-test / unit-tests / windows-unit-tests / windows-unit-tests',
  'build-and-test / unit-tests / linux-unit-tests / linux-unit-tests',
  'code-quality'
];
const DENYLIST = [/(^|\/)CODEOWNERS$/, /^APPROVAL_POLICY\.md$/, /^\.github\/workflows\/.+/, /(^|\/)out\//];
const failed = new Set(['failure', 'cancelled', 'timed_out', 'error', 'action_required', 'startup_failure']);

const skip = reason => ({ _tag: 'Skip', reason });

const categoryEventHeadSha = event =>
  event.workflow_run?.head_sha ??
  event.check_run?.head_sha ??
  event.check_suite?.head_sha ??
  event.pull_request?.head?.sha;

const categoryEventGate = (event, repository) => {
  if (event.check_run?.name === 'category-approve' || event.workflow_run?.name === 'Category Approve') {
    return skip('own category approval completion');
  }
  if (event.workflow_run) {
    if (event.action !== 'completed') return skip('workflow is not completed');
    if (event.workflow_run.head_repository?.full_name !== repository)
      return skip('workflow head is not from this repository');
  }
};

// Snyk's informational commit statuses stay visible in GitHub, but do not gate automation.
const isSnykStatusContext = context => /^(?:security|license)\/snyk(?: \([^)]*\))?$/i.test(context ?? '');

const deniedFile = files =>
  files.map(file => file.filename).find(filename => DENYLIST.some(pattern => pattern.test(filename)));

const preClassifyFiles = files => {
  const denied = deniedFile(files);
  if (denied !== undefined) return skip(`denylist ${denied}`);
};

const preClassifyPull = (pull, teamMembershipState, expectedHeadSha) => {
  if (pull === undefined) return skip('not a pull request');
  if (expectedHeadSha !== undefined && pull.headRefOid !== expectedHeadSha)
    return skip('event is for a previous PR head');
  if (pull.baseRefName !== BASE_BRANCH) return skip('base branch is not develop');
  if (pull.state.toLowerCase() !== 'open') return skip('pull request is not open');
  if (pull.isDraft) return skip('pull request is a draft');
  if (pull.reviewDecision === 'CHANGES_REQUESTED') return skip('review is CHANGES_REQUESTED');
  if (pull.author?.login === 'dependabot[bot]') return skip('author is dependabot');
  if (!pull.headRepository || pull.headRepository.nameWithOwner !== pull.baseRepository?.nameWithOwner) {
    return skip('pull request is from a fork');
  }
  if (teamMembershipState !== 'active') {
    return skip('author is not an active @forcedotcom/ide-experience member');
  }
  if (!pull.headRefOid) return skip('missing head sha');
};

const preClassifyDecision = input => {
  const pullGate = preClassifyPull(input.pull, input.teamMembershipState, input.expectedHeadSha);
  if (pullGate) return pullGate;
  const fileGate = preClassifyFiles(input.files);
  if (fileGate) return fileGate;
  const approved = input.reviews.some(
    review =>
      review.user?.login === input.botLogin && review.state === 'APPROVED' && review.commit_id === input.pull.headRefOid
  );
  const checks = [...input.statuses.filter(status => !isSnykStatusContext(status.context)), ...input.checkRuns];
  const checkFailed = checks.some(check => failed.has((check.conclusion ?? check.state ?? 'pending').toLowerCase()));
  if (checkFailed && approved) return { _tag: 'Dismiss', reason: 'a check failed after approval' };
  if (checkFailed) return skip('a check failed');
  if (approved) return skip('bot already approved this head');
  if (checks.some(check => check.conclusion == null && check.state !== 'success')) {
    return skip('CI is still pending');
  }
  const missing = REQUIRED_CHECKS.find(
    name =>
      !checks.some(
        check =>
          (check.name ?? check.context) === name &&
          ((check.conclusion ?? check.state) === 'success' ||
            (name === 'pr-validation / pr-validation' &&
              check.conclusion === 'skipped' &&
              check.status === 'completed' &&
              // Match contains() in salesforcecli/github-workflows/validatePR.yml: title OR body, case-insensitive.
              [input.pull.title, input.pull.body].some(text => text?.toLowerCase().includes('[skip-validate-pr]')))) &&
          (check.head_sha === undefined || check.head_sha === input.pull.headRefOid)
      )
  );
  if (missing) return skip(`required CI check is not successful: ${missing}`);
  return { _tag: 'Classify', reason: 'gates passed' };
};

module.exports = {
  BASE_BRANCH,
  BOT_LOGIN,
  REQUIRED_CHECKS,
  categoryEventHeadSha,
  categoryEventGate,
  isSnykStatusContext,
  deniedFile,
  preClassifyPull,
  preClassifyFiles,
  preClassifyDecision
};
