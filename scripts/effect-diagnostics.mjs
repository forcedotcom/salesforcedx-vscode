import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import ts from 'typescript';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';

// Effect LS diagnostics ratchet.
// Runs Effect diagnostics on one package directory (argv),
// then fails only on rules selected by config/effect-diagnostics.json (any severity).
// Decoupled from the CLI exit code (which counts errors) so per-rule gating is uniform.
// A CLI invocation that can't be parsed as JSON for any reason other than an empty-package
// NoFilesToCheckError fails the gate — a broken run must never silently drop enforced findings.
// Type-aware rules require a compiled tree: cross-package imports resolve to `unknown` (TS2307) without
// `out/*.d.ts`, spawning phantom findings — the wireit `dependencies: ["compile"]` guarantees it.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const languageServicePackage = require.resolve('@effect/language-service/package.json');
const configPath = path.join(repoRoot, 'config', 'effect-diagnostics.json');

const packageDirArg = process.argv[2];
if (packageDirArg === undefined) {
  console.error('usage: node scripts/effect-diagnostics.mjs <package-dir>');
  process.exit(1);
}

const pkgDir = path.resolve(process.cwd(), packageDirArg);
const name = path.basename(pkgDir);
const tsconfig = path.join(pkgDir, process.argv[3] ?? 'tsconfig.json');
const projectPath = path.relative(repoRoot, tsconfig).split(path.sep).join('/');

const diagnosticsConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const enforceAllRules =
  (diagnosticsConfig.allRulesPackages?.includes(name) ?? false) ||
  (diagnosticsConfig.allRulesProjects?.includes(projectPath) ?? false);
// Derive rule names from the installed plugin so upgrades cannot silently leave new rules disabled.
const configuredRules = enforceAllRules
  ? Object.keys(
      JSON.parse(fs.readFileSync(path.join(path.dirname(languageServicePackage), 'schema.json'), 'utf8')).definitions
        .effectLanguageServicePluginDiagnosticSeverityDefinition.properties
    )
  : (diagnosticsConfig.rulesByProject?.[projectPath] ?? diagnosticsConfig.enforcedRules);
if (!Array.isArray(configuredRules)) {
  console.error(
    `config/effect-diagnostics.json: expected an array of rule names for ${projectPath} (got ${JSON.stringify(configuredRules)})`
  );
  process.exit(1);
}
// --lspconfig replaces the project's Effect plugin config; enable off-by-default rules
// here without pinning them in tsconfig.common.json (which also affects editor/tsc).
const projectConfig = ts.getParsedCommandLineOfConfigFile(tsconfig, undefined, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: error => {
    console.error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
    process.exit(1);
  }
});
const projectPlugin = projectConfig?.options.plugins?.find(plugin => plugin.name === '@effect/language-service');

// tsgo doesn't implement importFromBarrel. Its preferNamespaceImport also flags direct submodule imports.
const barrelRule = 'importFromBarrel';
const sourceDir = path.join(pkgDir, 'src') + path.sep;
const isPackageSource = file =>
  projectPath.startsWith('packages/') && path.resolve(repoRoot, file).startsWith(sourceDir);
const hasPackageSource = projectConfig?.fileNames.some(isPackageSource);
const enforcedRules = configuredRules.filter(rule => rule !== barrelRule || hasPackageSource);
const checks = [
  {
    manifest: require.resolve('@effect/tsgo/package.json'),
    bin: 'effect-tsgo',
    rules: enforcedRules.filter(rule => rule !== barrelRule)
  },
  {
    manifest: languageServicePackage,
    bin: 'effect-language-service',
    rules: enforcedRules.filter(rule => rule === barrelRule)
  }
].filter(({ rules }) => rules.length > 0);

// Bound each CLI invocation so it can't hang the CI job.
const perPackageTimeoutMs = 5 * 60 * 1000;

// Run the CLI; parse JSON.
// - Valid JSON -> diagnostics.
// - NoFilesToCheckError (a package with no analyzable files) -> benign skip.
// - Anything else (crash, timeout, maxBuffer overflow, non-JSON output) -> hard failure
//   that fails the gate, so a broken invocation can never silently drop enforced findings.
const runDiagnostics = ({ manifest, bin, rules }) => {
  const cli = path.resolve(path.dirname(manifest), require(manifest).bin[bin]);
  const ruleSet = new Set(rules);
  const ruleSeverities = Object.fromEntries(rules.map(rule => [rule, 'error']));
  const lspConfig = JSON.stringify({
    ...projectPlugin,
    diagnosticSeverity: enforceAllRules
      ? { ...projectPlugin?.diagnosticSeverity, ...ruleSeverities }
      : { ...ruleSeverities, ...projectPlugin?.diagnosticSeverity }
  });
  const result = spawnSync(
    'node',
    [cli, 'diagnostics', '--project', tsconfig, '--format', 'json', '--lspconfig', lspConfig],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: perPackageTimeoutMs
    }
  );
  const parsed = (() => {
    try {
      return JSON.parse(result.stdout);
    } catch {
      return undefined;
    }
  })();
  if (parsed !== undefined) {
    return {
      violations: (parsed.diagnostics ?? []).filter(
        d =>
          ruleSet.has(d.name) &&
          (d.name !== barrelRule || isPackageSource(d.file)) &&
          !(d.name === 'extendsNativeError' && /\.d\.[cm]?ts$/.test(d.file))
      )
    };
  }
  const rawError = (result.stderr || result.stdout || '').trim();
  const benignSkip = result.error === undefined && rawError.includes('NoFilesToCheckError');
  return benignSkip
    ? { bin, skipped: true, detail: rawError.split('\n')[0] || 'NoFilesToCheckError' }
    : {
        bin,
        failed: true,
        detail: rawError || (result.error ? `${result.error.code ?? result.error.message}` : `exit ${result.status}`)
      };
};

const results = checks.map(runDiagnostics);
const skipped = results.filter(result => result.skipped);
const failed = results.filter(result => result.failed);
const violations = results.flatMap(result => result.violations ?? []);

const isGithubActions = process.env.GITHUB_ACTIONS === 'true';

skipped.forEach(r => console.log(`skip ${name} (${r.bin}): ${r.detail}`));

failed.forEach(r =>
  console.log(
    isGithubActions ? `::error::${r.bin} failed to run on ${name}: ${r.detail}` : `FAIL ${name} (${r.bin}): ${r.detail}`
  )
);

violations.forEach(d =>
  console.log(
    isGithubActions
      ? `::error file=${d.file},line=${d.line},col=${d.column}::${d.name} ${d.message}`
      : `${d.file}:${d.line}:${d.column} ${d.name} — ${d.message}`
  )
);

console.log(
  `${enforcedRules.length} rules enforced${enforcedRules.length > 0 ? ` (${enforcedRules.join(', ')})` : ''}`
);
const packageSkipped = Number(results.length > 0 && skipped.length === results.length);
const packageFailed = Number(failed.length > 0);
console.log(
  `1 package checked, ${packageSkipped} skipped, ${packageFailed} failed, ${violations.length} enforced violation(s)`
);

process.exit(violations.length > 0 || failed.length > 0 ? 1 : 0);
