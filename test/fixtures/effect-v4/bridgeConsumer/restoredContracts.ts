/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import type { PublicLegacyServicesApi } from '../bridgeHost/legacyClasses.js';
import { makeRestoredContracts } from '../bridgeHost/restoredContracts.js';

const root = await mkdtemp(fileURLToPath(new URL('./restored-contracts-', import.meta.url)));
try {
  await mkdir(join(root, 'force-app', 'main', 'default', 'classes'), { recursive: true });
  await writeFile(join(root, 'sfdx-project.json'), JSON.stringify({ packageDirectories: [{ path: 'force-app', default: true }], namespace: '', sourceApiVersion: '65.0' }));
  await writeFile(join(root, 'force-app', 'main', 'default', 'classes', 'Example.cls'), 'public class Example {}');
  await writeFile(join(root, 'force-app', 'main', 'default', 'classes', 'Example.cls-meta.xml'), '<?xml version="1.0" encoding="UTF-8"?><ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>65.0</apiVersion><status>Active</status></ApexClass>');
  const fixture = await makeRestoredContracts(root);
  try {
    const api: PublicLegacyServicesApi = fixture.legacy;
    const dependencies = Layer.succeedContext(api.services.prebuiltServicesDependencies);
    const projectProgram = Effect.gen(function* () {
      const service = yield* api.services.ProjectService;
      return yield* service.getSfProject();
    });
    assert.equal(await Effect.runPromise(projectProgram.pipe(Effect.provide(dependencies))), fixture.project);
    assert.equal(await Effect.runPromise(projectProgram.pipe(Effect.provide(api.services.ProjectService.Default))), fixture.project);
    assert.equal(fixture.project.getPackageDirectories()[0]?.fullPath, `${join(root, 'force-app')}${sep}`);
    const components = await Effect.runPromise(api.services.ComponentSetService.getComponentSetFromProjectDirectories({ metadataMembers: [{ type: 'ApexClass', fullName: 'Example' }] }).pipe(Effect.provide(dependencies)));
    const component = [...components.getSourceComponents()][0];
    assert.ok(component);
    assert.equal(component, [...fixture.components.getSourceComponents()][0]);
    assert.equal(component.name, 'Example');
    assert.equal(component.fullName, 'Example');
    assert.equal(component.type.name, 'ApexClass');
    assert.equal(component.content, join(root, 'force-app', 'main', 'default', 'classes', 'Example.cls'));
    assert.equal(component.xml, join(root, 'force-app', 'main', 'default', 'classes', 'Example.cls-meta.xml'));
    assert.deepEqual(component.getChildren(), []);
    assert.deepEqual(await component.parseXml(), { ApexClass: { apiVersion: '65.0', status: 'Active', '@_xmlns': 'http://soap.sforce.com/2006/04/metadata' } });
    const error = await Effect.runPromise(api.services.MetadataDescribeService.describeCustomObject('Missing__c').pipe(Effect.provide(dependencies), Effect.flip));
    assert.equal(error._tag, 'MetadataDescribeError');
    if (error._tag === 'MetadataDescribeError') {
      assert.equal(error.objectName, 'Missing__c');
      assert.equal(error.function, 'describeCustomObject');
      assert.equal(error.message, 'Object not found');
    }
  } finally {
    await fixture.dispose();
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
