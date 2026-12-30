/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import coreFs from '@salesforce/core/fs';
import { SourceTracking } from '@salesforce/source-tracking';
import { MetadataRetrieveService, SourceTrackingService } from '@salesforce/vscode-services/v2';
import { Utils } from 'vscode-uri';
import { createMetadataOperationTest } from '../../unit/support/metadataOperation.js';
import { installRetrieveTransport, METADATA_RETRIEVE_TIMEOUT } from '../../unit/support/metadataOperationResponses.js';

it.each([false, true])(
  'uses real STL conflicts before merged retrieval, ignoreConflicts=%s',
  async ignoreConflicts => {
    const fixture = await createMetadataOperationTest({
      tracksSource: true,
      sourceMembers: [
        {
          MemberIdOrName: 'Remote',
          MemberType: 'ApexClass',
          MemberName: 'Remote',
          IsNameObsolete: false,
          IsNewMember: true,
          RevisionCounter: 1,
          ChangedBy: '005000000000001',
          LastModifiedDate: '2026-10-30T00:00:00.000Z'
        }
      ]
    });
    try {
      const start = installRetrieveTransport(fixture.connection);
      const nativeUpdate = vi.spyOn(SourceTracking.prototype, 'updateTrackingFromRetrieve');
      const result = await fixture.runtime.runPromiseExit(
        MetadataRetrieveService.use(service => service.retrieveComponentSet(fixture.components, { ignoreConflicts }))
      );
      const failure = result._tag === 'Failure' ? result.cause.reasons : [];
      expect(failure).toMatchObject(
        ignoreConflicts ? [] : [{ _tag: 'Fail', error: { _tag: 'SourceTrackingConflictError' } }]
      );
      expect(start).toHaveBeenCalledTimes(ignoreConflicts ? 1 : 0);
      expect(nativeUpdate).toHaveBeenCalledTimes(ignoreConflicts ? 1 : 0);
      expect(String(await coreFs.fs.promises.readFile(fixture.source.fsPath))).toBe(
        ignoreConflicts ? 'public class Remote {}' : 'public class Remote { /* local */ }'
      );
    } finally {
      await fixture.dispose();
    }
  },
  METADATA_RETRIEVE_TIMEOUT
);

it(
  'retrieves missing Apex source while preserving an unrelated local conflict',
  async () => {
    const fixture = await createMetadataOperationTest({
      tracksSource: true,
      withApexClass: false,
      sourceMembers: [
        {
          MemberIdOrName: 'Unrelated',
          MemberType: 'ApexClass',
          MemberName: 'Unrelated',
          IsNameObsolete: false,
          IsNewMember: true,
          RevisionCounter: 1,
          ChangedBy: '005000000000001',
          LastModifiedDate: '2026-10-30T00:00:00.000Z'
        }
      ]
    });
    try {
      const fs = coreFs.fs.promises;
      const unrelated = Utils.joinPath(fixture.classes, 'Unrelated.cls');
      const unrelatedBody = 'public class Unrelated { /* local */ }';
      await fs.mkdir(fixture.classes.fsPath, { recursive: true });
      await fs.writeFile(unrelated.fsPath, unrelatedBody);
      await fs.writeFile(
        Utils.joinPath(fixture.classes, 'Unrelated.cls-meta.xml').fsPath,
        '<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>67.0</apiVersion><status>Active</status></ApexClass>'
      );

      const start = installRetrieveTransport(fixture.connection);
      const getConflicts = SourceTrackingService.use(service => service.getConflicts(fixture.orgId));
      expect(await fixture.runtime.runPromise(getConflicts)).toContainEqual(
        expect.objectContaining({ name: 'Unrelated', type: 'ApexClass' })
      );
      await fixture.runtime.runPromise(
        MetadataRetrieveService.use(service => service.retrieve([{ type: 'ApexClass', fullName: 'Remote' }]))
      );
      expect(start).toHaveBeenCalledOnce();
      expect(String(await fs.readFile(fixture.source.fsPath))).toBe('public class Remote {}');
      expect(String(await fs.readFile(unrelated.fsPath))).toBe(unrelatedBody);
      expect(await fixture.runtime.runPromise(getConflicts)).toContainEqual(
        expect.objectContaining({ name: 'Unrelated', type: 'ApexClass' })
      );
    } finally {
      await fixture.dispose();
    }
  },
  METADATA_RETRIEVE_TIMEOUT
);
