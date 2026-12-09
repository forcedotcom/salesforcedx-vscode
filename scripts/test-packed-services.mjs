import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import {
  createPackedFixturesDirectory,
  installAndCompileFixtures,
  packServicesPackage
} from './packedServicesFixtures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const temp = createPackedFixturesDirectory('salesforce-effect-packed-');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmOptions = { cwd: root, encoding: 'utf8', shell: process.platform === 'win32', timeout: 180000 };
const privateServicesPackages = /@salesforce\/vscode-services-(?:effect-v3|v3-compat)/;
const protocols = [
  {
    fixture: 'packedLegacy',
    endpoint: '@salesforce/vscode-services',
    version: '3.22.4'
  },
  {
    fixture: 'packedV2',
    endpoint: '@salesforce/vscode-services/v2',
    version: '4.1.4'
  }
];

try {
  const published = packServicesPackage(
    path.join(root, 'packages/salesforcedx-vscode-services-types'),
    temp,
    'services.tgz'
  );
  assert.equal(published.name, '@salesforce/vscode-services');
  assert.doesNotMatch(JSON.stringify(published.publishedPackage.dependencies), privateServicesPackages);
  assert.ok(published.packed.files.every(file => !file.path.startsWith('node_modules/')));

  const artifacts = protocols.map(protocol => {
    const directory = path.join(temp, protocol.fixture);
    fs.mkdirSync(directory);
    const archive = path.join(directory, 'services.tgz');
    fs.copyFileSync(published.archive, archive);
    const apex = packServicesPackage(path.join(root, 'packages/salesforcedx-apex'), directory, 'apex.tgz');
    const utils = packServicesPackage(path.join(root, 'packages/salesforcedx-utils'), directory, 'utils.tgz');
    const i18n = packServicesPackage(path.join(root, 'packages/salesforcedx-vscode-i18n'), directory, 'i18n.tgz');
    return { ...published, ...protocol, directory, archive, apex, utils, i18n };
  });

  const mixed = path.join(temp, 'packedMixed');
  fs.mkdirSync(mixed);
  fs.copyFileSync(published.archive, path.join(mixed, 'packedLegacy.tgz'));
  const mixedApex = packServicesPackage(path.join(root, 'packages/salesforcedx-apex'), mixed, 'apex.tgz');
  const mixedUtils = packServicesPackage(path.join(root, 'packages/salesforcedx-utils'), mixed, 'utils.tgz');
  const mixedI18n = packServicesPackage(path.join(root, 'packages/salesforcedx-vscode-i18n'), mixed, 'i18n.tgz');
  await installAndCompileFixtures([
    ...artifacts.map(artifact => ({
      fixture: artifact.fixture,
      directory: artifact.directory,
      packedPackages: [artifact, artifact.apex, artifact.utils, artifact.i18n]
    })),
    {
      fixture: 'packedMixed',
      directory: mixed,
      packedPackages: [published, mixedApex, mixedUtils, mixedI18n]
    }
  ]);

  // Both majors are intentional dependencies; npm must still report a valid peer/dependency tree.
  for (const directory of [...artifacts.map(artifact => artifact.directory), mixed]) {
    const npmTree = execFileSync(npm, ['ls', '--all', '--json'], { ...npmOptions, cwd: directory });
    assert.doesNotMatch(npmTree, privateServicesPackages);
  }

  for (const artifact of artifacts) {
    const requireConsumer = createRequire(path.join(artifact.directory, 'package.json'));
    assert.equal(requireConsumer('effect/package.json').version, artifact.version);
    const requireServices = createRequire(requireConsumer.resolve(artifact.name));
    assert.equal(requireServices('effect/package.json').version, '4.1.4');
    assert.equal(requireServices('effect-v3/package.json').version, '3.22.4');
    const installed = path.join(artifact.directory, 'node_modules/@salesforce/vscode-services');
    for (const { path: declaration } of artifact.packed.files.filter(file => /\.d\.[cm]?ts$/.test(file.path))) {
      assert.doesNotMatch(
        fs.readFileSync(path.join(installed, declaration), 'utf8'),
        privateServicesPackages,
        declaration
      );
    }
    assert.doesNotMatch(
      fs.readFileSync(path.join(installed, 'out/services.d.ts'), 'utf8'),
      /@effect\/|from\s+["']effect\//
    );
    if (artifact.fixture === 'packedLegacy') {
      assert.deepEqual(Object.keys(requireConsumer(artifact.name)), ['ICONS']);
      for (const platform of ['node', 'browser']) {
        const bundle = await esbuild.build({
          entryPoints: [path.join(artifact.directory, 'runtime.ts')],
          bundle: true,
          platform,
          format: 'esm',
          write: false,
          metafile: true
        });
        const inputs = Object.keys(bundle.metafile.inputs);
        const v4Directory = path.dirname(requireServices.resolve('effect/package.json'));
        assert.ok(
          inputs.every(
            file => !path.resolve(root, file).startsWith(`${v4Directory}${path.sep}`) && !file.includes('/out/v2/')
          ),
          'unversioned root must not load V4 contracts or its runtime'
        );
        const result = await import(
          `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}#root-${platform}`
        );
        assert.equal(result.observed, '$(sf-org-leaf)');
      }
    } else {
      for (const platform of ['node', 'browser']) {
        const bundle = await esbuild.build({
          entryPoints: [path.join(artifact.directory, 'runtime.ts')],
          bundle: true,
          platform,
          format: 'esm',
          write: false,
          metafile: true
        });
        assert.ok(Object.keys(bundle.metafile.inputs).some(file => file.includes('node_modules/effect/')));
        const legacyEffectDirectory = path.dirname(requireServices.resolve('effect-v3/package.json'));
        assert.ok(
          Object.keys(bundle.metafile.inputs).every(
            file => !path.resolve(root, file).startsWith(`${legacyEffectDirectory}${path.sep}`)
          ),
          '/v2 must not load the package-owned V3 runtime'
        );
        assert.equal(
          requireServices.resolve('effect/Schema'),
          requireConsumer.resolve('effect/Schema'),
          '/v2 and a consumer in this installation must resolve the same ordinary V4 copy'
        );
        const result = await import(
          `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
        );
        assert.deepEqual(result.observed, {
          aliases: ['configured-alias'],
          target: 'configured-alias',
          orgIds: ['00D000000000001'],
          failureTag: 'NoTargetOrgConfiguredError'
        });
      }
    }
    console.log(
      `PASS actual packed ${artifact.endpoint} declarations and bundle isolation with independent consumer Effect ${artifact.version}`
    );
  }

  console.log('PASS actual packed V3/V4 public contracts reject cross-major Effects, Contexts, Layers and refs');
} catch (error) {
  console.error('Packed services check failed:', error);
  process.exitCode = 1;
} finally {
  try {
    // Only this invocation's directory. Retry transient Windows file locks.
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch (error) {
    console.error('Packed services cleanup failed:', error);
    process.exitCode = 1;
  }
}
