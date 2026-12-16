import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import ts from 'typescript';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';

// Effect LS diagnostics ratchet.
// Runs @effect/tsgo `diagnostics` on one package directory (argv),
// then fails ONLY on findings whose rule name is listed in config/effect-diagnostics.json
// `enforcedRules` (any severity). Everything else is reported informationally.
// Decoupled from the CLI exit code (which counts errors) so per-rule gating is uniform.
// A CLI invocation that can't be parsed as JSON for any reason other than an empty-package
// NoFilesToCheckError fails the gate — a broken run must never silently drop enforced findings.
// Requires a compiled tree: cross-package imports resolve to `unknown` (TS2307) without
// `out/*.d.ts`, spawning phantom findings — the wireit `dependencies: ["compile"]` guarantees it.

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const cliPackage = require.resolve('@effect/tsgo/package.json');
const cli = path.resolve(path.dirname(cliPackage), require(cliPackage).bin['effect-tsgo']);
const configPath = path.join(repoRoot, 'config', 'effect-diagnostics.json');

const packageDirArg = process.argv[2];
if (packageDirArg === undefined) {
  console.error('usage: node scripts/effect-diagnostics.mjs <package-dir>');
  process.exit(1);
}

const pkgDir = path.resolve(process.cwd(), packageDirArg);
const name = path.basename(pkgDir);
const tsconfig = path.join(pkgDir, process.argv[3] ?? 'tsconfig.json');

const diagnosticsConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const enforceAllRules =
  (diagnosticsConfig.allRulesPackages?.includes(name) ?? false) ||
  (diagnosticsConfig.allRulesProjects?.includes(path.relative(repoRoot, tsconfig).split(path.sep).join('/')) ?? false);
// Derive rule names from the installed plugin so upgrades cannot silently leave new rules disabled.
const enforcedRules = enforceAllRules
  ? Object.keys(
      JSON.parse(fs.readFileSync(path.join(repoRoot, 'node_modules/@effect/language-service/schema.json'), 'utf8'))
        .definitions.effectLanguageServicePluginDiagnosticSeverityDefinition.properties
    )
  : diagnosticsConfig.enforcedRules;
if (!Array.isArray(enforcedRules)) {
  console.error(
    `config/effect-diagnostics.json: "enforcedRules" must be an array of rule names (got ${JSON.stringify(enforcedRules)})`
  );
  process.exit(1);
}
const enforcedSet = new Set(enforcedRules);
// --lspconfig replaces the project's Effect plugin config; enable off-by-default rules
// here without pinning them in tsconfig.common.json (which also affects editor/tsc).
const { config: projectTsconfig, error: configError } = ts.parseConfigFileTextToJson(
  tsconfig,
  fs.readFileSync(tsconfig, 'utf8')
);
if (configError !== undefined) {
  console.error(ts.flattenDiagnosticMessageText(configError.messageText, '\n'));
  process.exit(1);
}
const projectDiagnosticSeverity = projectTsconfig.compilerOptions?.plugins?.find(
  plugin => plugin.name === '@effect/language-service'
)?.diagnosticSeverity;
const ruleSeverities = Object.fromEntries(enforcedRules.map(name => [name, 'error']));
const lspConfig = JSON.stringify({
  diagnosticSeverity: enforceAllRules
    ? { ...projectDiagnosticSeverity, ...ruleSeverities }
    : { ...ruleSeverities, ...projectDiagnosticSeverity }
});

// Per-package CLI budget: bound a hung/runaway invocation instead of hanging the whole CI job.
const perPackageTimeoutMs = 5 * 60 * 1000;

// Run the CLI; parse JSON.
// - Valid JSON -> diagnostics.
// - NoFilesToCheckError (a package with no analyzable files) -> benign skip.
// - Anything else (crash, timeout, maxBuffer overflow, non-JSON output) -> hard failure
//   that fails the gate, so a broken invocation can never silently drop enforced findings.
const runPackage = () => {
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
  if (parsed !== undefined) return { name, diagnostics: parsed.diagnostics ?? [] };
  const rawError = (result.stderr || result.stdout || '').trim();
  const benignSkip = result.error === undefined && rawError.includes('NoFilesToCheckError');
  return benignSkip
    ? { name, skipped: true, reason: rawError.split('\n')[0] || 'NoFilesToCheckError' }
    : {
        name,
        failed: true,
        detail: rawError || (result.error ? `${result.error.code ?? result.error.message}` : `exit ${result.status}`)
      };
};

const result = runPackage();
const skipped = result.skipped ? [result] : [];
const failed = result.failed ? [result] : [];
const violations =
  result.skipped || result.failed
    ? []
    : result.diagnostics.filter(
        d => enforcedSet.has(d.name) && !(d.name === 'extendsNativeError' && /\.d\.[cm]?ts$/.test(d.file))
      );

const isGithubActions = process.env.GITHUB_ACTIONS === 'true';

skipped.forEach(r => console.log(`skip ${r.name}: ${r.reason}`));

failed.forEach(r =>
  console.log(
    isGithubActions
      ? `::error::effect-diagnostics failed to run on ${r.name}: ${r.detail}`
      : `FAIL ${r.name}: ${r.detail}`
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
console.log(
  `1 package checked, ${skipped.length} skipped, ${failed.length} failed, ${violations.length} enforced violation(s)`
);

process.exit(violations.length > 0 || failed.length > 0 ? 1 : 0);
