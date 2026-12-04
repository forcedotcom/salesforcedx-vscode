/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { SfProject } from '@salesforce/core';
import { ComponentSet } from '@salesforce/source-deploy-retrieve';
import type { CompatibilityHost } from '@salesforce/vscode-services-v3-compat/host';
import { makeV4Host, createLegacyServices } from './host.js';

/** Return real SDK instances across the same host boundary as production. */
export const makeRestoredContracts = async (root: string) => {
  const owner = await makeV4Host();
  const project = await SfProject.resolve(root);
  const components = ComponentSet.fromSource(project.getPackageDirectories().map(directory => directory.fullPath));
  const legacy = await createLegacyServices({
    ...owner.host,
    getSfProject: async () => ({ _tag: 'Success', value: project }),
    getComponentSetFromProjectDirectories: async options => ({ _tag: 'Success', value: new ComponentSet([...components].filter(component => options?.metadataMembers?.some(member => member.fullName === component.fullName && member.type === component.type.name) ?? true)) }),
    describeCustomObject: async name => ({ _tag: 'Failure', reasons: [{ _tag: 'Fail', error: { _tag: 'MetadataDescribeError', message: 'Object not found', function: 'describeCustomObject', objectName: name, cause: new Error('NOT_FOUND') } }] })
  } satisfies CompatibilityHost);
  return { legacy, project, components, dispose: async () => { await legacy.dispose(); await owner.runtime.dispose(); } };
};
