import { existsSync, lstatSync } from 'node:fs';
import { isAbsolute, resolve, win32 } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const VALUE_OPTIONS = new Set(['-C', '-c', '--config-env', '--exec-path', '--git-dir', '--work-tree', '--namespace']);

export const NO_VERIFY_REASON =
  'git with --no-verify/-n or core.hooksPath override is blocked. Run without skipping hooks so repository hooks run.';
export const TRACKED_BASE_BRANCH_REASON =
  'Creating a branch from origin/develop or origin/main without --no-track is blocked. Add --no-track to avoid tracking the shared base branch.';
const DYNAMIC_GIT_REASON =
  'Git commands assembled with shell expansion are blocked because safeguards cannot verify the resulting command. Use literal Git arguments.';
const ATTACHED_DIRECTORY_REASON =
  'git push with --git-dir or --work-tree is blocked because safeguards cannot verify the target repository. Use git -C <repo> push.';
const SHELL_EXECUTORS = new Set(['bash', 'sh', 'zsh']);
const WRAPPERS = new Set(['command', 'env', 'sudo']);
const SUDO_VALUE_OPTIONS = new Set([
  '-C',
  '-g',
  '-h',
  '-p',
  '-R',
  '-T',
  '-u',
  '--chdir',
  '--group',
  '--host',
  '--prompt',
  '--user'
]);

const cleanOutput = (value, limit) => value.replace(CONTROL_CHARS, '').slice(0, limit);

const defaultRun = ({ command, args = [], cwd }) => {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    env: process.env
  });
  return {
    ok: result.status === 0,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`
  };
};

const defaultRunAsync = ({ command, args = [], cwd }) =>
  new Promise(resolveRun => {
    const child = spawn(command, args, { cwd, env: process.env });
    const output = [];
    child.stdout?.on('data', data => output.push(data));
    child.stderr?.on('data', data => output.push(data));
    child.on('error', error => resolveRun({ ok: false, output: String(error) }));
    child.on('close', code => resolveRun({ ok: code === 0, output: Buffer.concat(output).toString() }));
  });

const decodeShellWord = word =>
  word.replace(/^\$HOME(?=\/|$)/, process.env.HOME ?? '$HOME').replace(/^~(?=\/|$)/, process.env.HOME ?? '~');

const resolveCommandDirectory = (cwd, value) =>
  isAbsolute(value) || win32.isAbsolute(value) ? value : resolve(cwd, value);

const shellSegments = command => {
  const parsed = [...command].reduce(
    (state, character, index, characters) => {
      if (state.escaped) {
        return character === '\n'
          ? { ...state, escaped: false }
          : { ...state, escaped: false, word: `${state.word}${character}` };
      }
      if (character === '\\' && state.quote !== "'") {
        const escapedCharacter = characters[index + 1];
        return state.quote === '"' && escapedCharacter && !['$', '`', '"', '\\', '\n'].includes(escapedCharacter)
          ? { ...state, word: `${state.word}${character}` }
          : { ...state, escaped: true };
      }
      if (state.quote) {
        return character === state.quote
          ? { ...state, quote: undefined }
          : {
              ...state,
              word: `${state.word}${character}`,
              dynamic: state.dynamic || (state.quote === '"' && (character === '$' || character === '`'))
            };
      }
      if (character === '"' || character === "'") return { ...state, quote: character };
      if (/\s/.test(character)) {
        return state.word
          ? {
              ...state,
              segments: [
                ...state.segments.slice(0, -1),
                [...state.segments.at(-1), { dynamic: state.dynamic, value: state.word }]
              ],
              word: '',
              dynamic: false
            }
          : state;
      }
      if (';&|'.includes(character)) {
        const segment = state.word
          ? [...state.segments.at(-1), { dynamic: state.dynamic, value: state.word }]
          : state.segments.at(-1);
        return { ...state, segments: [...state.segments.slice(0, -1), segment, []], word: '', dynamic: false };
      }
      return {
        ...state,
        word: `${state.word}${character}`,
        dynamic: state.dynamic || character === '$' || character === '`'
      };
    },
    { segments: [[]], word: '', quote: undefined, escaped: false, dynamic: false }
  );
  const last = parsed.word
    ? [...parsed.segments.at(-1), { dynamic: parsed.dynamic, value: parsed.word }]
    : parsed.segments.at(-1);
  return [...parsed.segments.slice(0, -1), last].filter(segment => segment.length);
};

const isHooksPathOverride = value =>
  value === 'core.hooksPath' ||
  value.startsWith('core.hooksPath=') ||
  value.toLowerCase().startsWith('core.hookspath=');

const gitCommand = words => {
  const values = words.map(word => (typeof word === 'string' ? word : word.value));
  const git = values.indexOf('git');
  if (git < 0) return undefined;
  return values.slice(git + 1).reduce(
    (state, word) => {
      if (state.subcommand) return { ...state, arguments: [...state.arguments, word] };
      if (state.awaiting) {
        if (state.awaiting === '-C') {
          return { ...state, directory: decodeShellWord(word), awaiting: undefined };
        }
        if ((state.awaiting === '-c' || state.awaiting === '--config-env') && isHooksPathOverride(word)) {
          return { ...state, hooksPathOverride: true, awaiting: undefined };
        }
        return { ...state, awaiting: undefined };
      }
      if (VALUE_OPTIONS.has(word)) {
        return word === '--git-dir' || word === '--work-tree'
          ? { ...state, attachedDirectory: true, awaiting: word }
          : { ...state, awaiting: word };
      }
      if (word.startsWith('--git-dir=') || word.startsWith('--work-tree=')) {
        return { ...state, attachedDirectory: true };
      }
      if (word.startsWith('-c') && word.includes('=') && isHooksPathOverride(word.slice(2).replace(/^=/, ''))) {
        return { ...state, hooksPathOverride: true };
      }
      if (word.startsWith('-')) return state;
      return { ...state, subcommand: word };
    },
    {
      arguments: [],
      attachedDirectory: false,
      directory: undefined,
      awaiting: undefined,
      hooksPathOverride: false,
      subcommand: undefined
    }
  );
};

const unwrapCommand = tokens => {
  const start = tokens.findIndex(token => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token.value));
  const command = tokens.slice(start < 0 ? tokens.length : start);
  if (!command.length) return { command: [] };
  if (command[0].dynamic) return { reason: DYNAMIC_GIT_REASON };
  if (!WRAPPERS.has(command[0].value)) return { command };
  const wrapped = command.slice(1).reduce(
    (state, token) => {
      if (state.done) return state;
      if (state.reason) return state;
      if (state.awaiting) return { ...state, awaiting: false };
      if (state.wrapper === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(token.value)) return state;
      if (state.wrapper === 'env' && (token.value === '-S' || token.value === '--split-string')) {
        return { ...state, reason: DYNAMIC_GIT_REASON };
      }
      if (state.wrapper === 'sudo' && SUDO_VALUE_OPTIONS.has(token.value)) return { ...state, awaiting: true };
      if (token.value.startsWith('-')) return state;
      return { ...state, command: command.slice(command.indexOf(token)), done: true };
    },
    { awaiting: false, command: [], done: false, reason: undefined, wrapper: command[0].value }
  );
  if (wrapped.reason) return { reason: wrapped.reason };
  return wrapped.command.length ? unwrapCommand(wrapped.command) : { command: [] };
};

const inspectCommand = (command, cwd, inspect) =>
  shellSegments(command).reduce(
    (state, tokens) => {
      if (state.reason) return state;
      const unwrapped = unwrapCommand(tokens);
      if (unwrapped.reason) return { ...state, reason: unwrapped.reason };
      const words = unwrapped.command;
      const executable = words[0]?.value;
      if (!executable) return state;
      if (executable === 'cd') {
        const directory = decodeShellWord(words[1]?.value ?? '');
        return directory ? { ...state, cwd: resolveCommandDirectory(state.cwd, directory) } : state;
      }
      if (SHELL_EXECUTORS.has(executable)) {
        const commandIndex = words.findIndex(token => /^-[^-]*c/.test(token.value));
        const nested = words[commandIndex + 1];
        return commandIndex >= 0 && nested ? inspectCommand(nested.value, state.cwd, inspect) : state;
      }
      if (executable === 'eval') {
        const nested = words
          .slice(1)
          .map(token => token.value)
          .join(' ');
        return /(?:^|[;&|]\s*)(?:bash|sh|zsh)(?:\s|$)/.test(nested)
          ? { ...state, reason: DYNAMIC_GIT_REASON }
          : inspectCommand(nested, state.cwd, inspect);
      }
      return executable === 'git' ? { ...state, reason: inspect(words, state.cwd) } : state;
    },
    { cwd, reason: undefined }
  );

const hasDependencies = root => {
  const path = resolve(root, 'node_modules');
  return existsSync(path) && (lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink());
};

const gitRoot = (directory, run) => {
  const result = run({
    command: 'git',
    args: ['-C', directory, 'rev-parse', '--show-toplevel'],
    cwd: directory
  });
  return result.ok ? result.output.trim() : undefined;
};

/** Subcommands where `-n` is the short form of `--no-verify` (not dry-run). */
const NO_VERIFY_SHORT_N_SUBCOMMANDS = new Set(['commit']);

const skipsHooks = git => {
  if (!git) return false;
  if (git.hooksPathOverride) return true;
  if (hasLongOption(git.arguments, '--no-verify')) return true;
  // `git commit -n` / `-nm` skip hooks; `git push -n` is dry-run and must stay allowed.
  return NO_VERIFY_SHORT_N_SUBCOMMANDS.has(git.subcommand) && hasShortOption(git.arguments, 'n');
};

const noVerifyDenial = command =>
  inspectCommand(command, process.cwd(), words => {
    if (words.some(word => word.dynamic)) return DYNAMIC_GIT_REASON;
    return skipsHooks(gitCommand(words)) ? NO_VERIFY_REASON : undefined;
  }).reason;

const missingDependenciesDenial = ({ command, cwd, run = defaultRun }) => {
  const result = inspectCommand(command, cwd, (tokens, directory) => {
    if (tokens.some(token => token.dynamic)) return DYNAMIC_GIT_REASON;
    const git = gitCommand(tokens);
    if (git?.subcommand !== 'push') return undefined;
    if (hasShortOption(git.arguments, 'n') || hasLongOption(git.arguments, '--dry-run')) return undefined;
    if (git.attachedDirectory) return ATTACHED_DIRECTORY_REASON;
    const target = git.directory ? resolveCommandDirectory(directory, git.directory) : directory;
    const root = gitRoot(target, run);
    return !root || hasDependencies(root)
      ? undefined
      : `node_modules missing at ${root} — local lint/compile hooks can't run, so a push would ship unverified code. Run 'pnpm install' at the repo root, then push.`;
  });
  return result.reason;
};

const argumentsBeforeDoubleDash = arguments_ => {
  const doubleDash = arguments_.indexOf('--');
  return doubleDash < 0 ? arguments_ : arguments_.slice(0, doubleDash);
};

const hasShortOption = (arguments_, options) =>
  argumentsBeforeDoubleDash(arguments_).some(
    argument =>
      argument.startsWith('-') &&
      !argument.startsWith('--') &&
      [...argument.slice(1)].some(option => options.includes(option))
  );

const hasLongOption = (arguments_, option) =>
  argumentsBeforeDoubleDash(arguments_).some(argument => argument === option || argument.startsWith(`${option}=`));

const effectiveTracking = arguments_ =>
  argumentsBeforeDoubleDash(arguments_).reduce((tracking, argument) => {
    if (argument === '--no-track') return false;
    return argument === '--track' || argument.startsWith('--track=') || hasShortOption([argument], 't')
      ? true
      : tracking;
  }, undefined);

const branchDoesNotCreate = arguments_ =>
  hasShortOption(arguments_, 'alrvdDmMcCu') ||
  [
    '--all',
    '--remotes',
    '--delete',
    '--move',
    '--copy',
    '--list',
    '--show-current',
    '--edit-description',
    '--set-upstream-to',
    '--unset-upstream',
    '--contains',
    '--no-contains',
    '--merged',
    '--no-merged',
    '--points-at',
    '--column',
    '--sort',
    '--format'
  ].some(option => hasLongOption(arguments_, option));

const trackedBaseBranchDenial = ({ command, cwd }) =>
  inspectCommand(command, cwd, tokens => {
    const git = gitCommand(tokens);
    if (!git) return undefined;
    const arguments_ = git.subcommand === 'checkout' ? argumentsBeforeDoubleDash(git.arguments) : git.arguments;
    const remoteBaseIndex = arguments_.findIndex(
      argument => argument === 'origin/develop' || argument === 'origin/main'
    );
    const namesBranchBeforeRemoteBase = arguments_
      .slice(0, remoteBaseIndex)
      .some(argument => !argument.startsWith('-'));
    const tracking = effectiveTracking(git.arguments);
    const createsBranch =
      (git.subcommand === 'worktree' && git.arguments[0] === 'add') ||
      (git.subcommand === 'checkout' && (hasShortOption(git.arguments, 'bB') || tracking === true)) ||
      (git.subcommand === 'switch' &&
        (hasShortOption(git.arguments, 'cC') ||
          hasLongOption(git.arguments, '--create') ||
          hasLongOption(git.arguments, '--force-create') ||
          tracking === true)) ||
      (git.subcommand === 'branch' && !branchDoesNotCreate(git.arguments) && namesBranchBeforeRemoteBase);
    return remoteBaseIndex >= 0 && tracking !== false && createsBranch ? TRACKED_BASE_BRANCH_REASON : undefined;
  }).reason;

export const commandDenial = (input, policy = 'all') =>
  policy === 'no-verify'
    ? noVerifyDenial(input.command)
    : policy === 'push-dependencies'
      ? missingDependenciesDenial(input)
      : policy === 'tracked-base-branch'
        ? trackedBaseBranchDenial(input)
        : (noVerifyDenial(input.command) ?? trackedBaseBranchDenial(input) ?? missingDependenciesDenial(input));

const failure = (step, output, limit = 500) => ({
  ok: false,
  step,
  output: cleanOutput(output, limit)
});

const runStep = ({ root, step, command, args = [], run, limit }) => {
  const result = run({ command, args, cwd: root });
  return result.ok ? { ok: true, step } : failure(step, result.output, limit);
};

const runStepAsync = async ({ root, step, command, args = [], run, limit }) => {
  const result = await run({ command, args, cwd: root });
  return result.ok ? { ok: true, step } : failure(step, result.output, limit);
};

const effectDiagnostics = ({ root, file, run, requireExecutable = false }) => {
  const executable = resolve(root, 'node_modules/.bin/effect-tsgo');
  if (!existsSync(executable)) {
    return requireExecutable
      ? failure('effect LS', `${executable} not found — run pnpm install`)
      : { ok: true, step: `effect LS (${file})` };
  }
  const result = run({
    command: executable,
    args: ['diagnostics', '--file', file, '--format', 'json'],
    cwd: root
  });
  if (!result.ok) return failure(`effect LS (${file})`, result.output, 1500);
  let findings;
  try {
    findings = JSON.parse(result.output).diagnostics.length > 0;
  } catch {
    return failure(`effect LS (${file})`, result.output, 1500);
  }
  return result.ok && !findings
    ? { ok: true, step: `effect LS (${file})` }
    : failure(`effect LS (${file})`, result.output, 1500);
};

const effectDiagnosticsAsync = async ({ root, file, run, requireExecutable = false }) => {
  const executable = resolve(root, 'node_modules/.bin/effect-tsgo');
  if (!existsSync(executable)) {
    return requireExecutable
      ? failure('effect LS', `${executable} not found — run pnpm install`)
      : { ok: true, step: `effect LS (${file})` };
  }
  const result = await run({
    command: executable,
    args: ['diagnostics', '--file', file, '--format', 'json'],
    cwd: root
  });
  if (!result.ok) return failure(`effect LS (${file})`, result.output, 1500);
  let findings;
  try {
    findings = JSON.parse(result.output).diagnostics.length > 0;
  } catch {
    return failure(`effect LS (${file})`, result.output, 1500);
  }
  return result.ok && !findings
    ? { ok: true, step: `effect LS (${file})` }
    : failure(`effect LS (${file})`, result.output, 1500);
};

export const verifyEdit = ({ root, files, run = defaultRun }) => {
  const compile = runStep({
    root,
    step: 'compile',
    command: 'pnpm',
    args: ['compile'],
    run
  });
  if (!compile.ok) return compile;
  const typescriptFiles = [...new Set(files)]
    .map(file => (isAbsolute(file) ? file : resolve(root, file)))
    .filter(file => file.endsWith('.ts') && existsSync(file));
  return (
    typescriptFiles.map(file => effectDiagnostics({ root, file, run })).find(result => !result.ok) ?? {
      ok: true,
      step: 'edit verification'
    }
  );
};

export const verifyEditAsync = async ({ root, files, run = defaultRunAsync }) => {
  const compile = await runStepAsync({
    root,
    step: 'compile',
    command: 'pnpm',
    args: ['compile'],
    run
  });
  if (!compile.ok) return compile;
  const typescriptFiles = [...new Set(files)]
    .map(file => (isAbsolute(file) ? file : resolve(root, file)))
    .filter(file => file.endsWith('.ts') && existsSync(file));
  for (const file of typescriptFiles) {
    const result = await effectDiagnosticsAsync({ root, file, run });
    if (!result.ok) return result;
  }
  return { ok: true, step: 'edit verification' };
};

const changedTypescriptFiles = ({ root, run }) => {
  const changed = run({
    command: 'git',
    args: ['diff', '--name-only', 'HEAD'],
    cwd: root
  });
  const untracked = run({
    command: 'git',
    args: ['ls-files', '--others', '--exclude-standard'],
    cwd: root
  });
  return [
    ...new Set([
      ...(changed.ok ? changed.output.split('\n') : []),
      ...(untracked.ok ? untracked.output.split('\n') : [])
    ])
  ].filter(file => file.endsWith('.ts') && existsSync(resolve(root, file)));
};

const changedTypescriptFilesAsync = async ({ root, run }) => {
  const [changed, untracked] = await Promise.all([
    run({ command: 'git', args: ['diff', '--name-only', 'HEAD'], cwd: root }),
    run({ command: 'git', args: ['ls-files', '--others', '--exclude-standard'], cwd: root })
  ]);
  return [
    ...new Set([
      ...(changed.ok ? changed.output.split('\n') : []),
      ...(untracked.ok ? untracked.output.split('\n') : [])
    ])
  ].filter(file => file.endsWith('.ts') && existsSync(resolve(root, file)));
};

export const verifyCompletion = ({ root, run = defaultRun }) => {
  const steps = [
    () => runStep({ root, step: 'compile', command: 'pnpm', args: ['compile'], run }),
    () => runStep({ root, step: 'lint', command: 'pnpm', args: ['lint'], run }),
    ...changedTypescriptFiles({ root, run }).map(
      file => () => effectDiagnostics({ root, file, run, requireExecutable: true })
    ),
    () => runStep({ root, step: 'test', command: 'pnpm', args: ['test'], run }),
    () => runStep({ root, step: 'vscode:bundle', command: 'pnpm', args: ['vscode:bundle'], run }),
    () => runStep({ root, step: 'knip', command: 'pnpm', args: ['check:knip'], run })
  ];
  return steps.reduce((result, step) => (result.ok ? step() : result), { ok: true, step: 'completion verification' });
};

export const verifyCompletionAsync = async ({ root, run = defaultRunAsync }) => {
  const steps = [
    () => runStepAsync({ root, step: 'compile', command: 'pnpm', args: ['compile'], run }),
    () => runStepAsync({ root, step: 'lint', command: 'pnpm', args: ['lint'], run }),
    ...(await changedTypescriptFilesAsync({ root, run })).map(
      file => () => effectDiagnosticsAsync({ root, file, run, requireExecutable: true })
    ),
    () => runStepAsync({ root, step: 'test', command: 'pnpm', args: ['test'], run }),
    () => runStepAsync({ root, step: 'vscode:bundle', command: 'pnpm', args: ['vscode:bundle'], run }),
    () => runStepAsync({ root, step: 'knip', command: 'pnpm', args: ['check:knip'], run })
  ];
  for (const step of steps) {
    const result = await step();
    if (!result.ok) return result;
  }
  return { ok: true, step: 'completion verification' };
};

export const editedPaths = (tool, args) => {
  if (tool === 'edit' || tool === 'write') {
    const file = args.filePath ?? args.path;
    return file ? [file] : [];
  }
  if (tool !== 'apply_patch') return [];
  const paths = [
    ...String(args.patchText ?? '').matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)
  ].map(match => match[1] ?? match[2]);
  return [...new Set(paths)];
};

export const formatEditFailure = result =>
  result.ok
    ? undefined
    : `Verification failed after edit: ${result.step}. Fix the errors before continuing:\n${result.output}`;

export const formatCompletionFailure = result =>
  result.ok ? undefined : `Verification failed: ${result.step} — ${result.output}. Fix the errors and try again.`;
