import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const windowsNpmCli = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const directWindowsNpm = process.platform === 'win32' && fs.existsSync(windowsNpmCli);
const npm = directWindowsNpm ? process.execPath : process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmArgs = directWindowsNpm ? [windowsNpmCli] : [];
const pnpm = process.env.npm_execpath ?? (process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');
const npmOptions = {
  cwd: root,
  encoding: 'utf8',
  shell: process.platform === 'win32' && !directWindowsNpm,
  timeout: 180000
};
const pnpmOptions = { ...npmOptions, shell: process.platform === 'win32' && !process.env.npm_execpath };
const execFileAsync = promisify(execFile);
const workspacePackageVersions = new Map(
  fs
    .readdirSync(path.join(root, 'packages'), { withFileTypes: true })
    .filter(entry => entry.isDirectory() && fs.existsSync(path.join(root, 'packages', entry.name, 'package.json')))
    .map(entry => {
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'packages', entry.name, 'package.json'), 'utf8'));
      return [manifest.name, manifest.version];
    })
);

const readPackage = packageDirectory =>
  JSON.parse(fs.readFileSync(path.join(packageDirectory, 'package.json'), 'utf8'));

const normalizeWorkspaceRanges = manifest => {
  const publishedDependencyRange = (name, range) => {
    if (!range.startsWith('workspace:')) return range;
    const workspaceRange = range.slice('workspace:'.length);
    const version = workspacePackageVersions.get(name);
    assert.ok(version, `${name}: missing workspace package version`);
    if (workspaceRange === '*') return version;
    if (workspaceRange === '^') return `^${version}`;
    if (workspaceRange === '~') return `~${version}`;
    return workspaceRange;
  };
  const normalizedDependencies = Object.fromEntries(
    ['dependencies', 'optionalDependencies', 'peerDependencies', 'devDependencies']
      .filter(field => manifest[field])
      .map(field => [
        field,
        Object.fromEntries(
          Object.entries(manifest[field]).map(([name, range]) => [name, publishedDependencyRange(name, range)])
        )
      ])
  );
  return { ...manifest, ...normalizedDependencies };
};

export const createPackedFixturesDirectory = prefix => {
  // GitHub's runner temp is working storage; Windows os.tmpdir() is on the slow system volume.
  const parent = fs.realpathSync(process.env.RUNNER_TEMP ?? os.tmpdir());
  const relative = path.relative(fs.realpathSync(root), parent);
  assert.ok(
    relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative),
    'packed fixtures must stay outside the checkout'
  );
  const directory = fs.mkdtempSync(path.join(parent, prefix));
  console.log(`Packed fixture storage: ${directory}`);
  return directory;
};

const runCommand = async (file, args, options) => {
  try {
    const result = await execFileAsync(file, args, options);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  } catch (error) {
    if (error.stdout) process.stdout.write(error.stdout);
    if (error.stderr) process.stderr.write(error.stderr);
    throw error;
  }
};

const finishAll = async (promises, phase) => {
  // Do not clean up while a sibling install/typecheck still owns files in its directory.
  const results = await Promise.allSettled(promises);
  const failures = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (failures.length > 0) throw new AggregateError(failures, `Packed fixture ${phase} failed`);
};

const getExactWorkspaceDependencies = ({ dependencies = {} }) =>
  Object.keys(dependencies).filter(name => dependencies[name] === 'workspace:*');

export const packServicesPackage = (packageDirectory, directory, archiveName) => {
  fs.mkdirSync(directory, { recursive: true });
  const pnpmPacked = JSON.parse(
    execFileSync(pnpm, ['--dir', packageDirectory, 'pack', '--pack-destination', directory, '--json'], pnpmOptions)
  );
  const archive = path.join(directory, archiveName);
  fs.renameSync(pnpmPacked.filename, archive);
  const packed = {
    ...pnpmPacked,
    integrity: `sha512-${createHash('sha512').update(fs.readFileSync(archive)).digest('base64')}`
  };
  const manifest = readPackage(packageDirectory);
  const publishedPackage = normalizeWorkspaceRanges(manifest);
  const exactWorkspaceDependencies = getExactWorkspaceDependencies(manifest);
  return { name: publishedPackage.name, directory, archive, packed, publishedPackage, exactWorkspaceDependencies };
};

/** Pack the real private services extension's compiled V4 modules for isolated implementation fixtures. */
export const packServicesExtension = (packageDirectory, directory, archiveName) => {
  const staging = fs.mkdtempSync(path.join(path.dirname(directory), 'services-extension-pack-'));
  try {
    const manifest = readPackage(packageDirectory);
    const publishedPackage = normalizeWorkspaceRanges(manifest);
    delete publishedPackage.scripts?.preinstall;
    fs.writeFileSync(path.join(staging, 'package.json'), JSON.stringify(publishedPackage));
    fs.cpSync(path.join(packageDirectory, 'out/src'), path.join(staging, 'out/src'), { recursive: true });
    return {
      ...packServicesPackage(staging, directory, archiveName),
      exactWorkspaceDependencies: getExactWorkspaceDependencies(manifest)
    };
  } finally {
    fs.rmSync(staging, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
};

const installFixture = async ({ fixture: fixtureName, directory, packedPackages }) => {
  const fixture = path.join(root, 'test/fixtures/effect-v4', fixtureName);
  for (const file of fs
    .readdirSync(fixture)
    .filter(
      file => file === 'package.json' || file === 'tsconfig.json' || file.endsWith('.ts') || file.endsWith('.mjs')
    )) {
    fs.copyFileSync(path.join(fixture, file), path.join(directory, file));
  }
  const updateLock = process.argv.includes('--update-lock') || process.argv.includes(`--update-lock=${fixtureName}`);
  const lockPath = path.join(fixture, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    // A rebuilt local archive can change the published version of an exact workspace dependency.
    // Keep the committed dependency check anchored to the old archive before refreshing its metadata.
    const lockedArchives = new Map(
      packedPackages.map(({ name, archive }) => {
        const entry = lock.packages[`node_modules/${name}`];
        return [name, entry?.resolved === `file:${path.basename(archive)}` ? entry.version : undefined];
      })
    );
    const packedVersions = new Map(packedPackages.map(({ name, packed }) => [name, packed.version]));
    for (const { name, publishedPackage, packed, exactWorkspaceDependencies } of packedPackages) {
      const packageLock = lock.packages[`node_modules/${name}`];
      if (!packageLock) {
        assert.ok(updateLock, `${name}: missing package in committed consumer lock`);
        continue;
      }
      if (!updateLock) {
        const expectedDependencies = publishedPackage.dependencies && { ...publishedPackage.dependencies };
        for (const dependency of exactWorkspaceDependencies) {
          const lockedVersion = lockedArchives.get(dependency);
          if (lockedVersion && expectedDependencies[dependency] === packedVersions.get(dependency)) {
            expectedDependencies[dependency] = lockedVersion;
          }
        }
        assert.deepEqual(
          packageLock.dependencies,
          expectedDependencies,
          `${name}: update the consumer lock when published dependencies change`
        );
      }
      // Refresh only rebuilt local archive metadata, leaving registry identities untouched.
      packageLock.integrity = packed.integrity;
      packageLock.version = packed.version;
      packageLock.dependencies = publishedPackage.dependencies;
      for (const field of ['peerDependencies', 'peerDependenciesMeta']) {
        if (!updateLock) {
          assert.deepEqual(
            packageLock[field],
            publishedPackage[field],
            `${name}: update the consumer lock when published ${field} change`
          );
        }
        if (publishedPackage[field] === undefined) delete packageLock[field];
        else packageLock[field] = publishedPackage[field];
      }
    }
    fs.writeFileSync(path.join(directory, 'package-lock.json'), JSON.stringify(lock));
  } else {
    assert.ok(updateLock, `${fixtureName}: missing committed consumer lock`);
  }
  if (updateLock) {
    // Existing registry versions/hashes survive unless changed dependencies require an update.
    await runCommand(npm, [...npmArgs, 'install', '--package-lock-only'], {
      ...npmOptions,
      cwd: directory,
      timeout: 600000
    });
    fs.copyFileSync(path.join(directory, 'package-lock.json'), lockPath);
  }
  const started = Date.now();
  await runCommand(npm, [...npmArgs, 'ci'], { ...npmOptions, cwd: directory, timeout: 600000 });
  console.log(`${fixtureName}: npm ci completed in ${((Date.now() - started) / 1000).toFixed(1)}s`);
};

export const installAndCompileFixtures = async fixtures => {
  await finishAll(fixtures.map(installFixture), 'installation');
  // Consumer projects can import a sibling host project: install every dependency tree first.
  await finishAll(
    fixtures.map(({ directory }) =>
      runCommand(
        process.execPath,
        [path.join(directory, 'node_modules/typescript/bin/tsc'), '-p', path.join(directory, 'tsconfig.json')],
        {
          cwd: directory,
          encoding: 'utf8',
          timeout: 180000
        }
      )
    ),
    'typecheck'
  );
};
