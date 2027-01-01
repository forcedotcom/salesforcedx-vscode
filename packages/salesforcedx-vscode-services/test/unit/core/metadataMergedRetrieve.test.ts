/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import coreFs from '@salesforce/core/fs';
import {
  MetadataChangeNotificationService,
  MetadataRetrieveService,
  OrgMetadataCatalog,
  OrgId
} from '@salesforce/vscode-services/v2';
import * as Effect from 'effect/Effect';
import * as Fiber from 'effect/Fiber';
import * as PubSub from 'effect/PubSub';
import * as Schema from 'effect/Schema';
import { createMetadataOperationTest } from '../support/metadataOperation.js';
import { installRetrieveTransport, METADATA_RETRIEVE_TIMEOUT } from '../support/metadataOperationResponses.js';

it(
  'invalidates primed workspace-type membership before publishing the first retrieved local ApexClass',
  async () => {
    const test = await createMetadataOperationTest({ withApexClass: false });
    try {
      vi.spyOn(test.connection.metadata, 'describe').mockResolvedValue({
        metadataObjects: [
          {
            xmlName: 'ApexClass',
            directoryName: 'classes',
            inFolder: false,
            metaFile: true,
            suffix: 'cls',
            childXmlNames: []
          }
        ],
        organizationNamespace: '',
        partialSaveAllowed: true,
        testRequired: false
      });
      installRetrieveTransport(test.connection);
      await test.runtime.runPromise(
        Effect.gen(function* () {
          const catalog = yield* OrgMetadataCatalog;
          expect((yield* catalog.getChildren()).find(entry => entry.name === 'ApexClass')).toMatchObject({
            inOrg: true,
            inWorkspace: false
          });
          const subscription = yield* MetadataChangeNotificationService.use(service =>
            PubSub.subscribe(service.pubsub)
          );
          const requery = yield* PubSub.take(subscription).pipe(
            Effect.flatMap(notification =>
              catalog.getChildren().pipe(Effect.map(entries => ({ event: notification, children: entries })))
            ),
            Effect.forkChild
          );
          yield* MetadataRetrieveService.use(service => service.retrieve([{ type: 'ApexClass', fullName: 'Remote' }]));
          const { event, children } = yield* Fiber.join(requery);
          expect(event).toMatchObject({ operation: 'retrieve', orgId: test.orgId });
          expect(children.find(entry => entry.name === 'ApexClass')).toMatchObject({
            inOrg: true,
            inWorkspace: true
          });
        }).pipe(Effect.scoped)
      );
      expect(String(await coreFs.fs.promises.readFile(test.source.fsPath))).toBe('public class Remote {}');
    } finally {
      await test.dispose();
    }
  },
  METADATA_RETRIEVE_TIMEOUT
);

it(
  'rejects an expected-org mismatch before native retrieve starts',
  async () => {
    const fixture = await createMetadataOperationTest();
    try {
      const start = installRetrieveTransport(fixture.connection);
      const wrongOrg = Schema.decodeUnknownSync(OrgId)('00D000000000002');
      expect(
        await fixture.runtime.runPromise(
          MetadataRetrieveService.use(service =>
            service.retrieve([{ type: 'ApexClass', fullName: 'Remote' }], { expectedOrgId: wrongOrg })
          ).pipe(Effect.flip)
        )
      ).toMatchObject({ _tag: 'InactiveOrgOperationError', expectedOrgId: wrongOrg });
      expect(start).not.toHaveBeenCalled();
    } finally {
      await fixture.dispose();
    }
  },
  METADATA_RETRIEVE_TIMEOUT
);
