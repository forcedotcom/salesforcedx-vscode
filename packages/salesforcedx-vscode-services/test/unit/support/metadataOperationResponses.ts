/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { Connection } from '@salesforce/core';
import { RequestStatus } from '@salesforce/source-deploy-retrieve';

export const deployId = '0Af000000000001';
export const deployResponse = (
  status: RequestStatus
): Awaited<ReturnType<Connection['metadata']['checkDeployStatus']>> => ({
  id: deployId,
  status,
  done: true,
  success: status === RequestStatus.Succeeded || status === RequestStatus.SucceededPartial,
  checkOnly: false,
  createdBy: '005000000000001',
  createdByName: 'Fixture',
  createdDate: '2026-10-30T00:00:00.000Z',
  lastModifiedDate: '2026-10-30T00:00:00.000Z',
  ignoreWarnings: false,
  numberComponentErrors: 0,
  numberComponentsDeployed: 1,
  numberComponentsTotal: 1,
  numberTestErrors: 0,
  numberTestsCompleted: 0,
  numberTestsTotal: 0,
  runTestsEnabled: false,
  rollbackOnError: true,
  details: {
    componentFailures: [],
    componentSuccesses: [
      {
        changed: true,
        created: false,
        deleted: false,
        success: true,
        createdDate: '2026-10-30T00:00:00.000Z',
        componentType: 'ApexClass',
        fileName: 'classes/Remote.cls',
        fullName: 'Remote',
        id: '01p000000000001'
      }
    ]
  }
});

// The real SDK retrieve workflow uses disk-backed fixtures. Setup can exceed Vitest's default timeout under load.
export const METADATA_RETRIEVE_TIMEOUT = 15_000;

// Actual Metadata API ZIP: unpackaged/classes/Remote.cls, descriptor and package.xml.
const zipFile =
  'UEsDBBQAAAAIAAAAXl1Bt1XwGAAAABYAAAAdAAAAdW5wYWNrYWdlZC9jbGFzc2VzL1JlbW90ZS5jbHMrKE3KyUxWSM5JLC5WCErNzS9JVaiuBQBQSwMEFAAAAAgAAABeXS43Yz1jAAAAewAAACYAAAB1bnBhY2thZ2VkL2NsYXNzZXMvUmVtb3RlLmNscy1tZXRhLnhtbE3NwQmAMAxA0VXEAZoioiCxIO7gPdSIBWuLieL4XkQ8/nf5OGS+x41Eijtuu/Tlqpo7AEmUjSzp8Gx8ilBZ24CtIbLSTEqlQ8ph4kNC2l3TGovwAxQlPcUNXsPFCG8ifD/3AFBLAwQUAAAACAAAAF5dS7BNbnYAAACYAAAAFgAAAHVucGFja2FnZWQvcGFja2FnZS54bWw1zm0KwkAMRdGtSBcwGUQqSAyIGxB3EMf4gc1kaILU3SvS/jxwHzw8cXnxXVaTDtX33SOi7QDcuCW/2VgkFVNY59xD3oBK8JWDO8L4NHFCFb3I6HQWtRCExVhZhQ5NpuPA7gh/I8yz9695WqV+mzLCIoT5Dn0BUEsBAhQDFAAAAAgAAABeXUG3VfAYAAAAFgAAAB0AAAAAAAAAAAAAAIABAAAAAHVucGFja2FnZWQvY2xhc3Nlcy9SZW1vdGUuY2xzUEsBAhQDFAAAAAgAAABeXS43Yz1jAAAAewAAACYAAAAAAAAAAAAAAIABUwAAAHVucGFja2FnZWQvY2xhc3Nlcy9SZW1vdGUuY2xzLW1ldGEueG1sUEsBAhQDFAAAAAgAAABeXUuwTW52AAAAmAAAABYAAAAAAAAAAAAAAIAB+gAAAHVucGFja2FnZWQvcGFja2FnZS54bWxQSwUGAAAAAAMAAwDjAAAApAEAAAAA';

export const installRetrieveTransport = (connection: Connection) => {
  const response = {
    id: '09S000000000001',
    done: true,
    success: true,
    status: 'Succeeded',
    zipFile,
    fileProperties: [
      {
        fullName: 'Remote',
        type: 'ApexClass',
        fileName: 'unpackaged/classes/Remote.cls',
        lastModifiedDate: '2026-10-30T00:00:00.000Z'
      }
    ]
  } as Awaited<ReturnType<Connection['metadata']['checkRetrieveStatus']>>;
  vi.spyOn(connection.metadata, 'checkRetrieveStatus').mockResolvedValue(response);
  return vi
    .spyOn(connection.metadata, 'retrieve')
    .mockResolvedValue({ id: response.id, done: false, state: 'InProgress' });
};
