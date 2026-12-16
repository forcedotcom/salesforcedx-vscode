/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { Mock as VitestMock } from 'vitest';
import type * as EffectExtUtilsModule from '@salesforce/effect-ext-utils';
import * as Effect from 'effect/Effect';
import * as Stream from 'effect/Stream';
import type { JsonObject } from '../../../src/json';
import {
  ChannelService,
  ConnectionService,
  FsService,
  NotificationModeService,
  PromptService,
  QueryService,
  SettingsService,
  WorkspaceService,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';

const mockChannel = {
  appendToChannel: (msg: string) => Effect.void,
  clearChannel: Effect.void,
  getChannel: Effect.succeed({ show: vi.fn() })
} as unknown as ChannelService['Service'];

const mockExtensionProvider: ExtensionProviderService['Service'] = {
  getServicesApi: Effect.succeed({
    v2: { services: { ChannelService } }
  } as unknown as SalesforceVSCodeServicesApiV2)
};

vi.mock(
  '@salesforce/effect-ext-utils',
  async () => await vi.importActual<typeof EffectExtUtilsModule>('@salesforce/effect-ext-utils')
);

import { ExtensionProviderService } from '@salesforce/effect-ext-utils';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import {
  convertToCSV,
  formatFieldValue,
  formatFieldValueForDisplay,
  generateTableOutput,
  displayTableResults,
  convertQueryResultToCSV,
  executeDataQuery,
  runSoqlQuery
} from '../../../src/commands/dataQuery';

const notificationMode = {
  getProgressLocation: () => Effect.succeed(vscode.ProgressLocation.Notification),
  showSuccessNotification: () => Effect.void
} as unknown as NotificationModeService['Service'];
import { formatErrorMessage } from '../../../src/commands/queryUtils';
import { prepareQuery } from '../../../src/prepareQuery';
import { nls } from '../../../src/messages';
import { messages } from '../../../src/messages/i18n';

const settingsService = {
  getValue: (_section: string, _key: string, defaultValue?: unknown) => Effect.succeed(defaultValue),
  getValueOrElse: (_section: string, _key: string, defaultValue: unknown) => Effect.succeed(defaultValue)
} as unknown as SettingsService['Service'];

describe('DataQuery Pure Functions', () => {
  describe('formatFieldValueForDisplay', () => {
    it('should handle null and undefined values', () => {
      expect(formatFieldValueForDisplay(null)).toBe('');
      expect(formatFieldValueForDisplay(undefined)).toBe('');
    });

    it('should handle primitive values', () => {
      expect(formatFieldValueForDisplay('test')).toBe('test');
      expect(formatFieldValueForDisplay(123)).toBe('123');
      expect(formatFieldValueForDisplay(true)).toBe('true');
    });

    it('should handle objects with Id', () => {
      const obj = { Id: '001', Name: 'Test' };
      expect(formatFieldValueForDisplay(obj)).toBe('001, Test'); // Shows just the values
    });

    it('should handle objects without Id', () => {
      const obj = { Name: 'Test' };
      expect(formatFieldValueForDisplay(obj)).toBe('Test'); // Shows just the values
    });

    it('should fallback to [Object] when no meaningful field exists', () => {
      const obj = { attributes: { type: 'Account' }, someNumber: 123 };
      expect(formatFieldValueForDisplay(obj)).toBe('123'); // Shows just the values
    });

    it('should truncate long strings', () => {
      const longString = 'a'.repeat(60);
      expect(formatFieldValueForDisplay(longString)).toBe(`${'a'.repeat(47)}...`);
    });

    it('should not truncate short strings', () => {
      const shortString = 'test';
      expect(formatFieldValueForDisplay(shortString)).toBe('test');
    });

    it('should handle objects with multiple fields', () => {
      const obj = { Name: 'John Doe', Email: 'john@example.com', Phone: '555-1234' };
      expect(formatFieldValueForDisplay(obj)).toBe('John Doe, john@example.com, 555-1234');
    });

    it('should filter out attributes field from objects', () => {
      const obj = {
        attributes: { type: 'User', url: '/services/data/v60.0/sobjects/User/005XX' },
        Name: 'John Doe',
        Id: '005XX0000001'
      };
      expect(formatFieldValueForDisplay(obj)).toBe('John Doe, 005XX0000001');
      expect(formatFieldValueForDisplay(obj)).not.toContain('type');
      expect(formatFieldValueForDisplay(obj)).not.toContain('url');
    });

    it('should handle objects with only attributes field', () => {
      const obj = { attributes: { type: 'User', url: '/services/data/v60.0/sobjects/User/005XX' } };
      expect(formatFieldValueForDisplay(obj)).toBe('[Object]');
    });

    it('should handle objects with null and undefined values', () => {
      const obj = { Name: 'John Doe', NullField: null, UndefinedField: undefined, EmptyString: '' };
      expect(formatFieldValueForDisplay(obj)).toBe('John Doe, null, undefined, ');
    });

    it('should handle objects with numeric and boolean values', () => {
      const obj = { Name: 'Test', Count: 42, IsActive: true, Score: 3.14, IsDeleted: false };
      expect(formatFieldValueForDisplay(obj)).toBe('Test, 42, true, 3.14, false');
    });

    it('should handle objects with date values', () => {
      const date = new Date('2023-01-01T12:00:00Z');
      const obj = { Name: 'Test', CreatedDate: date };
      const result = formatFieldValueForDisplay(obj);
      expect(result).toContain('Test');
      expect(result).toContain('2023'); // Should contain the year from the date
      // Note: Date string might be truncated due to 50 character limit
    });

    it('should truncate long comma-separated values', () => {
      const obj = {
        Field1: 'Very long value that should be truncated because it exceeds the limit',
        Field2: 'Another very long value that will make the total exceed 50 characters'
      };
      const result = formatFieldValueForDisplay(obj);
      expect(result).toHaveLength(50); // Should be exactly 50 characters (47 + '...')
      expect(result.endsWith('...')).toBe(true);
    });

    it('should handle nested objects within objects', () => {
      const obj = {
        Name: 'Test',
        NestedObject: { Id: '001XX', Name: 'Nested' }
      };
      expect(formatFieldValueForDisplay(obj)).toBe('Test, 001XX, Nested');
    });

    it('should handle arrays within objects', () => {
      const obj = {
        Name: 'Test',
        Tags: ['tag1', 'tag2', 'tag3']
      };
      expect(formatFieldValueForDisplay(obj)).toBe('Test, tag1,tag2,tag3');
    });

    it('should handle empty objects', () => {
      expect(formatFieldValueForDisplay({})).toBe('[Object]');
    });

    it('should handle objects with special characters', () => {
      const obj = {
        Name: 'Test & Co.',
        Description: 'Special chars: <>&"\'',
        Unicode: '🚀 Unicode test'
      };
      expect(formatFieldValueForDisplay(obj)).toBe('Test & Co., Special chars: <>&"\', 🚀 Unicode test');
    });
  });

  describe('formatFieldValue', () => {
    it('should handle null and undefined values', () => {
      expect(formatFieldValue(null)).toBe('');
      expect(formatFieldValue(undefined)).toBe('');
    });

    it('should handle primitive values', () => {
      expect(formatFieldValue('test')).toBe('test');
      expect(formatFieldValue(123)).toBe('123');
      expect(formatFieldValue(true)).toBe('true');
    });

    it('should stringify objects', () => {
      const obj = { Id: '001', Name: 'Test' };
      expect(formatFieldValue(obj)).toBe('{"Id":"001","Name":"Test"}');
    });
  });

  describe('convertToCSV', () => {
    it('should return empty string for empty records', () => {
      expect(convertToCSV([])).toBe('');
    });

    it('should convert simple records to CSV', () => {
      const records = [
        { Id: '001', Name: 'Test1' },
        { Id: '002', Name: 'Test2' }
      ];
      const expected = 'Id,Name\n001,Test1\n002,Test2';
      expect(convertToCSV(records)).toBe(expected);
    });

    it('should filter out attributes field', () => {
      const records = [{ Id: '001', Name: 'Test1', attributes: { type: 'Account', url: 'https://example.com' } }];
      const expected = 'Id,Name\n001,Test1';
      expect(convertToCSV(records)).toBe(expected);
    });

    it('should handle fields with special characters', () => {
      const records = [{ Id: '001', Name: 'Test,Value', Description: 'Test"Quote' }];
      const expected = 'Id,Name,Description\n001,"Test,Value","Test""Quote"';
      expect(convertToCSV(records)).toBe(expected);
    });

    it.each([
      ['comma', 'Acme, Inc.', '"Acme, Inc."'],
      ['quotes', 'say "hello"', '"say ""hello"""'],
      ['LF', 'first\nlast\n', '"first\nlast\n"'],
      ['CR', 'first\rlast\r', '"first\rlast\r"'],
      ['CRLF', 'first\r\nlast\r\n', '"first\r\nlast\r\n"'],
      ['Unicode', 'café 中文 🚀', 'café 中文 🚀'],
      ['leading BOM', '\uFEFFtext', '\uFEFFtext'],
      ['BOM only', '\uFEFF', '\uFEFF'],
      ['leading BOM and comma', '\uFEFFone,two', '"\uFEFFone,two"'],
      ['leading BOM and quote', '\uFEFFsay "hello"', '"\uFEFFsay ""hello"""'],
      ['leading BOM and LF', '\uFEFFfirst\nlast', '"\uFEFFfirst\nlast"'],
      ['leading BOM and CR', '\uFEFFfirst\rlast', '"\uFEFFfirst\rlast"'],
      ['whitespace', ' \t padded \t ', ' \t padded \t '],
      ['empty string', '', ''],
      ['null', null, ''],
      ['zero', 0, '0'],
      ['false', false, 'false']
    ])('preserves %s cells without a final record separator', (_description, value, encoded) => {
      expect(convertToCSV([{ Id: '001', Value: value }])).toBe(`Id,Value\n001,${encoded}`);
    });

    it('escapes column headers using the same CSV rules as cells', () => {
      expect(convertToCSV([{ 'Field,one': 'a', 'Field"two': 'b', 'Field\nthree': 'c' }])).toBe(
        '"Field,one","Field""two","Field\nthree"\na,b,c'
      );
    });

    it('preserves one-column empty rows, including the final row', () => {
      expect(convertToCSV([{ Name: '' }, { Name: null }, { Name: 'last' }, { Name: '' }])).toBe('Name\n\n\nlast\n');
    });

    it('preserves leading BOMs in one-column rows and headers', () => {
      expect(convertToCSV([{ '\uFEFFName': '\uFEFFtext' }])).toBe('\uFEFFName\n\uFEFFtext');
    });

    it('does not unquote BOM-like text inside another quoted cell', () => {
      expect(convertToCSV([{ First: 'before,"\uFEFFtext",after', Second: '\uFEFFtext' }])).toBe(
        'First,Second\n"before,""\uFEFFtext"",after",\uFEFFtext'
      );
    });

    it('keeps the string-returning API for a full 50,000-record result', () => {
      const records = Array.from({ length: 50_000 }, (_, index) => ({ Name: `Record ${index}` }));
      const csv = convertToCSV(records);
      expect(csv.split('\n')).toHaveLength(50_001);
      expect(csv.startsWith('Name\nRecord 0\n')).toBe(true);
      expect(csv.endsWith('\nRecord 49999')).toBe(true);
    });

    it('preserves SELECT order when early scalar and relationship values are null', () => {
      expect(
        convertToCSV([
          { Name: 'First', AnnualRevenue: null, Owner: null, Id: '001' },
          { Name: 'Second', AnnualRevenue: 0, Owner: { Name: 'Zoë', Manager: { Name: '李' } }, Id: '002' }
        ])
      ).toBe('Name,AnnualRevenue,Owner.Name,Owner.Manager.Name,Id\nFirst,,,,001\nSecond,0,Zoë,李,002');
    });

    it('repeats parent values only within each parent while stacking independent subqueries', () => {
      expect(
        convertToCSV([
          {
            Name: 'Acme, "West"',
            Active: false,
            Revenue: 0,
            Contacts: { totalSize: 2, done: true, records: [{ Name: 'A\nB' }, { Name: 'Zoë' }] },
            Assets: { totalSize: 2, done: true, records: [{ Name: '雪' }, { Name: '🚀' }] }
          },
          {
            Name: '',
            Active: null,
            Revenue: null,
            Contacts: { totalSize: 0, done: true, records: [] },
            Assets: { totalSize: 1, done: true, records: [{ Name: 'Last' }] }
          }
        ])
      ).toBe(
        'Name,Active,Revenue,Contacts.Name,Assets.Name\n' +
          '"Acme, ""West""",false,0,"A\nB",雪\n' +
          '"Acme, ""West""",false,0,Zoë,\n' +
          '"Acme, ""West""",false,0,,🚀\n' +
          ',,,,Last'
      );
    });

    describe('bad data handling', () => {
      it('should handle null and undefined values', () => {
        const records: JsonObject[] = [{ Id: '001', Name: null }];
        const expected = 'Id,Name\n001,';
        expect(convertToCSV(records)).toBe(expected);
      });

      it('should handle object values', () => {
        const records = [{ Id: '001', Owner: { Id: '005', Name: 'John' } }];
        const expected = 'Id,Owner.Id,Owner.Name\n001,005,John';
        expect(convertToCSV(records)).toBe(expected);
      });

      it('should handle malformed records with undefined first record', () => {
        const records = [undefined, { Id: '001', Name: 'Test' }];
        // @ts-expect-error - testing malformed input
        expect(convertToCSV(records)).toBe('Id,Name\n001,Test');
      });

      it('should handle malformed records with null first record', () => {
        const records = [null, { Id: '001', Name: 'Test' }];
        // @ts-expect-error - testing malformed input
        expect(convertToCSV(records)).toBe('Id,Name\n001,Test');
      });

      it('should handle malformed records with non-object first record', () => {
        const records = ['not an object', { Id: '001', Name: 'Test' }];
        // @ts-expect-error - testing bad input
        expect(convertToCSV(records)).toBe('Id,Name\n001,Test');
      });

      it('should handle records with empty object as first record', () => {
        const records: JsonObject[] = [{}, { Id: '001', Name: 'Test' }];
        expect(convertToCSV(records)).toBe('Id,Name\n,\n001,Test');
      });

      it('should handle records with malformed individual records', () => {
        const records = [{ Id: '001', Name: 'Test1' }, null, { Id: '002', Name: 'Test2' }];
        const expected = 'Id,Name\n001,Test1\n002,Test2';
        // @ts-expect-error - testing malformed input
        expect(convertToCSV(records)).toBe(expected);
      });
    });
  });

  describe('generateTableOutput', () => {
    it('should return empty string for empty records', () => {
      expect(generateTableOutput([], 'Test Table')).toBe('');
    });

    it('should generate table for simple records', () => {
      const records: JsonObject[] = [
        { Id: '001', Name: 'Test1' },
        { Id: '002', Name: 'Test2' }
      ];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Test Table');
      expect(output).toContain('Id');
      expect(output).toContain('Name');
      expect(output).toContain('001');
      expect(output).toContain('002');
      expect(output).toContain('Test1');
      expect(output).toContain('Test2');
    });

    it('should filter out attributes field', () => {
      const records = [{ Id: '001', Name: 'Test1', attributes: { type: 'Account', url: 'https://example.com' } }];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Id');
      expect(output).toContain('Name');
      expect(output).not.toContain('attributes');
    });

    it('should handle long field values with truncation', () => {
      const longName = 'a'.repeat(60);
      const records = [{ Id: '001', Name: longName }];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain(`${'a'.repeat(47)}...`);
    });

    it('should handle object values', () => {
      const records = [{ Id: '001', Owner: { Id: '005', Name: 'John' } }];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('005'); // Shows the Id from the object (prioritized over Name)
    });

    it('should handle dot notation fields from SOQL', () => {
      // When querying SELECT Createdby.Name FROM Account, Salesforce returns flattened field names
      const records = [{ Id: '001', 'Createdby.Name': 'Jane Doe' }];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Jane Doe'); // Should show the actual value, not [Object]
      expect(output).toContain('Createdby.Name'); // Should show the field name as column header
    });

    it('should handle relationship objects without dot notation', () => {
      // When querying SELECT Createdby FROM Account, Salesforce returns the whole object
      const records: JsonObject[] = [
        { Id: '001', Createdby: { Id: '005XX0000000001', Name: 'Jane Doe', Username: 'jane@example.com' } }
      ];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Createdby.Id'); // Should create separate column for nested Id
      expect(output).toContain('Createdby.Name'); // Should create separate column for nested Name
      expect(output).toContain('005XX0000000001'); // Should show the actual Id value
      expect(output).toContain('Jane Doe'); // Should show the actual Name value
      expect(output).not.toContain('[Object]'); // Should not show [Object]
    });

    it('should flatten nested objects into separate columns', () => {
      // Test case similar to "SELECT Account.Id, Account.Name FROM Contact"
      const records = [{ Id: '003XX0000001', Account: { Id: '001Hr00001lNW3IIAW', Name: 'Edge Communications' } }];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Account.Id'); // Should have separate column for Account.Id
      expect(output).toContain('Account.Name'); // Should have separate column for Account.Name
      expect(output).toContain('001Hr00001lNW3IIAW'); // Should show the account Id
      expect(output).toContain('Edge Communications'); // Should show the account Name
      expect(output).not.toContain('001Hr00001lNW3IIAW, Edge Communications'); // Should not combine values
    });

    it('should handle mixed null and non-null relationship objects', () => {
      // Test case for "SELECT Id, ApexClass.Name, ApexClass.ApiVersion FROM ApexTestResult"
      // where some records have null ApexClass and others don't
      const records = [
        { Id: '07MHr000007AtGNMA0', ApexClass: null },
        { Id: '07MHr000007B0ZRMA0', ApexClass: { Name: 'MyUnitTest', ApiVersion: 64 } },
        { Id: '07MHr000007B1akMAC', ApexClass: { Name: 'FileUtilitiesTest', ApiVersion: 63 } }
      ];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('ApexClass.Name'); // Should have separate column for ApexClass.Name
      expect(output).toContain('ApexClass.ApiVersion'); // Should have separate column for ApexClass.ApiVersion
      expect(output).toContain('MyUnitTest'); // Should show the class name
      expect(output).toContain('FileUtilitiesTest'); // Should show the other class name
      expect(output).toContain('64'); // Should show the API version
      expect(output).toContain('63'); // Should show the other API version
      expect(output).not.toContain('ApexClass  '); // Should NOT have empty ApexClass column
    });

    it('should preserve field order and put Id first', () => {
      // Test that Id appears first and field order is preserved
      const records = [
        { Id: '07MHr000007AtGNMA0', ApexClass: null },
        { Id: '07MHr000007B0ZRMA0', ApexClass: { Name: 'MyUnitTest', ApiVersion: 64 } }
      ];
      const output = generateTableOutput(records, 'Test Table');

      // Id should appear before ApexClass fields
      const idIndex = output.indexOf('Id');
      const apexClassNameIndex = output.indexOf('ApexClass.Name');
      const apexClassApiVersionIndex = output.indexOf('ApexClass.ApiVersion');

      expect(idIndex).toBeLessThan(apexClassNameIndex);
      expect(idIndex).toBeLessThan(apexClassApiVersionIndex);
      expect(apexClassNameIndex).toBeLessThan(apexClassApiVersionIndex);
    });

    it('should handle complex nested objects with multiple levels', () => {
      const records = [
        {
          Id: '001XX0000001',
          Account: {
            Id: '001XX0000002',
            Name: 'Test Account',
            Owner: { Id: '005XX0000001', Name: 'John Doe' }
          }
        }
      ];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Account.Id');
      expect(output).toContain('Account.Name');
      expect(output).toContain('Account.Owner.Id');
      expect(output).toContain('Account.Owner.Name');
      expect(output).toContain('005XX0000001');
      expect(output).toContain('John Doe');
    });

    it('should handle records with attributes field properly', () => {
      const records = [
        {
          attributes: { type: 'Account', url: '/services/data/v60.0/sobjects/Account/001XX' },
          Id: '001XX0000001',
          Name: 'Test Account',
          Owner: {
            attributes: { type: 'User', url: '/services/data/v60.0/sobjects/User/005XX' },
            Id: '005XX0000001',
            Name: 'John Doe'
          }
        }
      ];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).not.toContain('attributes'); // Should not show attributes columns
      expect(output).toContain('Id');
      expect(output).toContain('Name');
      expect(output).toContain('Owner.Id');
      expect(output).toContain('Owner.Name');
      expect(output).not.toContain('type'); // Should not show attributes content
      expect(output).not.toContain('url'); // Should not show attributes content
    });

    it('should handle empty nested objects', () => {
      const records = [{ Id: '001XX0000001', EmptyRelation: {} }];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Id');
      expect(output).not.toContain('EmptyRelation'); // Empty objects should not create columns
    });

    it('should expand sub-query records into separate rows with prefixed columns', () => {
      const records = [
        {
          Id: '001Rt00001iD52NIAS',
          Name: 'Account10001',
          Contacts: {
            totalSize: 2,
            done: true,
            records: [
              { Id: '003a', Name: 'Con1' },
              { Id: '003b', Name: 'Con2' }
            ]
          }
        }
      ];
      const output = generateTableOutput(records, 'Test Table');

      // Column headers
      expect(output).toContain('Contacts.Id');
      expect(output).toContain('Contacts.Name');
      // Both sub-records appear as separate rows
      expect(output).toContain('003a');
      expect(output).toContain('Con1');
      expect(output).toContain('003b');
      expect(output).toContain('Con2');
      // Parent fields appear only on the first child row
      expect(output.match(/001Rt00001iD52NIAS/g)?.length).toBe(1);
      // No leftover internal sub-query fields
      expect(output).not.toContain('Contacts.totalSize');
      expect(output).not.toContain('Contacts.done');
      expect(output).not.toContain('Contacts.records');
      expect(output).not.toContain('[object Object]');
    });

    it('should flatten nested Account.Parent on sub-query rows (CSV matches table)', () => {
      const records = [
        {
          Id: '001leaf',
          Name: 'LeafAcct',
          Contacts: {
            totalSize: 1,
            done: true,
            records: [
              {
                Id: '003x',
                FirstName: 'H',
                LastName: 'P',
                Account: {
                  Name: 'LeafAcct',
                  Parent: {
                    Name: 'MidAcct',
                    Parent: {
                      Name: 'RootAcct'
                    }
                  }
                }
              }
            ]
          }
        }
      ];
      const output = generateTableOutput(records, 'Test Table');
      expect(output).toContain('Contacts.Account.Name');
      expect(output).toContain('Contacts.Account.Parent.Name');
      expect(output).toContain('Contacts.Account.Parent.Parent.Name');
      expect(output).toContain('RootAcct');
      expect(output).not.toContain('[object Object]');

      const csv = convertToCSV(records);
      expect(csv).toContain('Contacts.Account.Parent.Parent.Name');
      expect(csv).toContain('RootAcct');
      expect(csv.split('\n')).toHaveLength(2);
    });

    it('should stack multiple sub-queries independently (not cross-product)', () => {
      // 2 Contacts + 3 Assets → 4 rows, not 6
      const records = [
        {
          Id: '001Rt00001iD52NIAS',
          Contacts: {
            totalSize: 2,
            done: true,
            records: [{ Id: '003a' }, { Id: '003b' }]
          },
          Assets: {
            totalSize: 3,
            done: true,
            records: [{ Id: '02i1' }, { Id: '02i2' }, { Id: '02i3' }]
          }
        }
      ];
      const output = generateTableOutput(records, 'Test Table');

      // Correct columns
      expect(output).toContain('Contacts.Id');
      expect(output).toContain('Assets.Id');

      // All sub-records present
      expect(output).toContain('003a');
      expect(output).toContain('003b');
      expect(output).toContain('02i1');
      expect(output).toContain('02i2');
      expect(output).toContain('02i3');

      // Parent Id appears exactly once (row 0 only)
      expect(output.match(/001Rt00001iD52NIAS/g)?.length).toBe(1);

      // No cross-product duplication: each sub-record Id appears exactly once
      expect(output.match(/003a/g)?.length).toBe(1);
      expect(output.match(/003b/g)?.length).toBe(1);
      expect(output.match(/02i1/g)?.length).toBe(1);
      expect(output.match(/02i2/g)?.length).toBe(1);
      expect(output.match(/02i3/g)?.length).toBe(1);

      // Exactly 4 data rows: 1 (shared first) + 1 (Contact overflow) + 2 (Asset overflow)
      // Data rows follow the ─── separator line; count non-empty lines after it.
      const lines = output.split('\n');
      const sepIdx = lines.findIndex(line => line.trim().startsWith('─'));
      const dataLines = lines.slice(sepIdx + 1).filter(line => line.trim().length > 0);
      expect(dataLines).toHaveLength(4);
    });

    it('should emit the parent row with empty sub-columns when a sub-query has no records', () => {
      const records = [
        { Id: '001a', Name: 'No Contacts', Contacts: { totalSize: 0, done: true, records: [] } },
        {
          Id: '001b',
          Name: 'Has Contacts',
          Contacts: { totalSize: 1, done: true, records: [{ Id: '003a', Name: 'Con1' }] }
        }
      ];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Contacts.Id');
      expect(output).toContain('Contacts.Name');
      expect(output).toContain('No Contacts'); // parent row still appears
      expect(output).toContain('003a');
      expect(output).toContain('Con1');
      expect(output).not.toContain('Contacts.totalSize');
      expect(output).not.toContain('Contacts.done');
      expect(output).not.toContain('Contacts.records');
      expect(output).not.toContain('[object Object]');
    });

    it('should handle deeply nested objects', () => {
      const records = [
        {
          Id: '001XX0000001',
          Level1: {
            Id: '002XX0000001',
            Level2: {
              Id: '003XX0000001',
              Name: 'Deep Value'
            }
          }
        }
      ];
      const output = generateTableOutput(records, 'Test Table');

      expect(output).toContain('Id');
      expect(output).toContain('Level1.Id');
      expect(output).toContain('Level1.Level2.Id');
      expect(output).toContain('Level1.Level2.Name');
      expect(output).toContain('003XX0000001');
      expect(output).toContain('Deep Value');
    });

    describe('bad data handling', () => {
      it('should handle malformed records with undefined first record', () => {
        const records = [undefined, { Id: '001', Name: 'Test' }];
        // @ts-expect-error - testing malformed input
        const output = generateTableOutput(records, 'Test Table');
        expect(output).toContain('Id');
        expect(output).toContain('001');
        expect(output).toContain('Test');
      });

      it('should handle malformed records with null first record', () => {
        const records = [null, { Id: '001', Name: 'Test' }];
        // @ts-expect-error - testing malformed input
        const output = generateTableOutput(records, 'Test Table');
        expect(output).toContain('Id');
        expect(output).toContain('001');
      });

      it('should handle malformed records with non-object first record', () => {
        const records = ['not an object', { Id: '001', Name: 'Test' }];
        // @ts-expect-error - testing bad input
        const output = generateTableOutput(records, 'Test Table');
        expect(output).toContain('Id');
        expect(output).toContain('001');
      });

      it('should handle records with empty object as first record', () => {
        const records: JsonObject[] = [{}, { Id: '001', Name: 'Test' }];
        const output = generateTableOutput(records, 'Test Table');
        expect(output).toContain('Id');
        expect(output).toContain('Name');
        expect(output).toContain('001');
        expect(output).toContain('Test');
      });

      it('should handle records with malformed individual records', () => {
        const records = [{ Id: '001', Name: 'Test1' }, null, { Id: '002', Name: 'Test2' }];
        // @ts-expect-error - testing malformed input
        const output = generateTableOutput(records, 'Test Table');
        expect(output).toContain('Test Table');
        expect(output).toContain('Id');
        expect(output).toContain('Name');
        expect(output).toContain('001');
        expect(output).toContain('002');
      });
    });
  });

  describe('convertQueryResultToCSV', () => {
    it('should return no records message if records are empty', () => {
      const result = convertQueryResultToCSV({ records: [], totalSize: 0, done: true });
      expect(result).toBe(messages.data_query_no_records);
    });
    it('should convert records to CSV if present', () => {
      const result = convertQueryResultToCSV({ records: [{ Id: '001', Name: 'Test' }], totalSize: 1, done: true });
      expect(result).toContain('Id,Name');
      expect(result).toContain('001,Test');
    });

    it('should handle null records', () => {
      // @ts-expect-error - testing malformed input
      const result = convertQueryResultToCSV({ records: null, totalSize: 0, done: true });
      expect(result).toBe(messages.data_query_no_records);
    });
  });

  describe('formatErrorMessage', () => {
    const errorCases = [
      { input: { message: 'HTTP response contains html content' }, expected: messages.data_query_error_org_expired },
      { input: { message: 'INVALID_SESSION_ID' }, expected: messages.data_query_error_session_expired },
      { input: { message: 'INVALID_LOGIN' }, expected: messages.data_query_error_invalid_login },
      { input: { message: 'INSUFFICIENT_ACCESS' }, expected: messages.data_query_error_insufficient_access },
      { input: { message: 'MALFORMED_QUERY' }, expected: messages.data_query_error_malformed_query },
      { input: { message: 'INVALID_FIELD' }, expected: messages.data_query_error_invalid_field },
      { input: { message: 'INVALID_TYPE' }, expected: messages.data_query_error_invalid_type },
      { input: { message: 'connection error' }, expected: messages.data_query_error_connection },
      { input: { message: 'tooling not found' }, expected: messages.data_query_error_tooling_not_found },
      { input: { message: 'Some other error' }, expected: nls.localize('data_query_error_message', 'Some other error') }
    ];
    errorCases.forEach(({ input, expected }) => {
      it(`should handle error: ${input.message}`, () => {
        expect(formatErrorMessage(input)).toBe(expected);
      });
    });

    it('should handle Error instances', () => {
      const error = new Error('HTTP response contains html content');
      expect(formatErrorMessage(error)).toBe(messages.data_query_error_org_expired);
    });

    it('should handle objects with message property', () => {
      const error = { message: 'INVALID_SESSION_ID' };
      expect(formatErrorMessage(error)).toBe(messages.data_query_error_session_expired);
    });

    it('should handle string errors', () => {
      const error = 'Some random error message';
      expect(formatErrorMessage(error)).toBe(nls.localize('data_query_error_message', 'Some random error message'));
    });

    it('should handle null and undefined', () => {
      expect(formatErrorMessage(null)).toBe(nls.localize('data_query_error_message', 'null'));
      expect(formatErrorMessage(undefined)).toBe(nls.localize('data_query_error_message', 'undefined'));
    });
  });

  describe('runSoqlQuery ALL ROWS handling', () => {
    const makeApiMock = () => {
      const connection = {};
      const query = vi.fn((_options: unknown, _recordSchema: unknown) =>
        Effect.succeed({ records: Stream.empty, totalSize: 0 })
      );
      const queryService = { query } as unknown as QueryService['Service'];
      const mockPromptService = {
        withProgress:
          () =>
          <A, E, R>(self: Effect.Effect<A, E, R>) =>
            self
      } as unknown as PromptService['Service'];
      const provider: ExtensionProviderService['Service'] = {
        getServicesApi: Effect.succeed({
          v2: {
            services: {
              ConnectionService,
              QueryService,
              ChannelService,
              PromptService,
              NotificationModeService,
              SettingsService
            }
          }
        } as unknown as SalesforceVSCodeServicesApiV2)
      };
      const mockConnectionService = {
        getConnection: () => Effect.succeed(connection),
        invalidateCachedConnections: () => Effect.void,
        listAllAuthorizations: () => Effect.succeed([])
      } as unknown as ConnectionService['Service'];
      return { provider, query, queryService, mockConnectionService, mockPromptService };
    };

    it('strips trailing ALL ROWS and passes scanAll true on the REST branch', async () => {
      const { provider, query, queryService, mockConnectionService, mockPromptService } = makeApiMock();
      await Effect.runPromise(
        runSoqlQuery(prepareQuery('SELECT Id FROM Account ALL ROWS;'), false).pipe(
          Effect.provideService(ExtensionProviderService, provider),
          Effect.provideService(ConnectionService, mockConnectionService),
          Effect.provideService(ChannelService, mockChannel),
          Effect.provideService(PromptService, mockPromptService),
          Effect.provideService(NotificationModeService, notificationMode),
          Effect.provideService(SettingsService, settingsService),
          Effect.provideService(QueryService, queryService)
        )
      );
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({ soql: 'SELECT Id FROM Account', scanAll: true, tooling: false }),
        expect.anything()
      );
    });

    it('strips trailing ALL ROWS and passes scanAll true on the Tooling branch', async () => {
      const { provider, query, queryService, mockConnectionService, mockPromptService } = makeApiMock();
      await Effect.runPromise(
        runSoqlQuery(prepareQuery('SELECT Id FROM ApexClass ALL ROWS'), true).pipe(
          Effect.provideService(ExtensionProviderService, provider),
          Effect.provideService(ConnectionService, mockConnectionService),
          Effect.provideService(ChannelService, mockChannel),
          Effect.provideService(PromptService, mockPromptService),
          Effect.provideService(NotificationModeService, notificationMode),
          Effect.provideService(SettingsService, settingsService),
          Effect.provideService(QueryService, queryService)
        )
      );
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({ soql: 'SELECT Id FROM ApexClass', scanAll: true, tooling: true }),
        expect.anything()
      );
    });

    it('passes scanAll false and unchanged text when ALL ROWS is absent', async () => {
      const { provider, query, queryService, mockConnectionService, mockPromptService } = makeApiMock();
      await Effect.runPromise(
        runSoqlQuery(prepareQuery('SELECT Id FROM Account'), false).pipe(
          Effect.provideService(ExtensionProviderService, provider),
          Effect.provideService(ConnectionService, mockConnectionService),
          Effect.provideService(ChannelService, mockChannel),
          Effect.provideService(PromptService, mockPromptService),
          Effect.provideService(NotificationModeService, notificationMode),
          Effect.provideService(SettingsService, settingsService),
          Effect.provideService(QueryService, queryService)
        )
      );
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({ soql: 'SELECT Id FROM Account', scanAll: false }),
        expect.anything()
      );
    });
  });

  describe('displayTableResults', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    const runWithMocks = <A>(eff: Effect.Effect<A, unknown, ExtensionProviderService | ChannelService>) =>
      Effect.runPromise(
        eff.pipe(
          Effect.provideService(ExtensionProviderService, mockExtensionProvider),
          Effect.provideService(ChannelService, mockChannel)
        )
      );

    it('should display no records message for empty results', async () => {
      await runWithMocks(displayTableResults({ records: [], totalSize: 0, done: true }));
    });

    it('should display table for results with records', async () => {
      await runWithMocks(displayTableResults({ records: [{ Id: '001', Name: 'Test' }], totalSize: 1, done: true }));
    });

    it('should handle null records', async () => {
      // @ts-expect-error - testing malformed input
      await runWithMocks(displayTableResults({ records: null, totalSize: 0, done: true }));
    });

    it('should add newline before table output', async () => {
      await runWithMocks(displayTableResults({ records: [{ Id: '001', Name: 'Test' }], totalSize: 1, done: true }));
    });
  });

  describe('Helper Functions', () => {
    describe('isRecord', () => {
      // Note: isRecord is not exported, but we can test it indirectly through other functions
      it('should identify valid records through generateTableOutput', () => {
        const validRecords = [{ Id: '001', Name: 'Test' }];
        const output = generateTableOutput(validRecords, 'Test');
        expect(output).toContain('Test');
      });

      it('should handle invalid records through generateTableOutput', () => {
        const invalidRecords = [null, undefined, 'string', 123];
        // @ts-expect-error - testing bad input
        const output = generateTableOutput(invalidRecords, 'Test');
        expect(output).toBe('');
      });
    });

    describe('flattenRecord', () => {
      // Note: flattenRecord is not exported, but we can test it indirectly
      it('should flatten records correctly through generateTableOutput', () => {
        const records = [
          {
            Id: '001',
            Account: { Id: '002', Name: 'Test Account' },
            SimpleField: 'Simple'
          }
        ];
        const output = generateTableOutput(records, 'Test');

        expect(output).toContain('Id');
        expect(output).toContain('Account.Id');
        expect(output).toContain('Account.Name');
        expect(output).toContain('SimpleField');
        expect(output).toContain('001');
        expect(output).toContain('002');
        expect(output).toContain('Test Account');
        expect(output).toContain('Simple');
      });
    });

    describe('getAllFlattenedFields', () => {
      // Note: getAllFlattenedFields is not exported, but we can test it indirectly
      it('should collect all fields from multiple records', () => {
        const records: JsonObject[] = [
          { Id: '001', Account: { Id: '002' } },
          { Id: '003', Account: { Name: 'Test' } },
          { Id: '004', Contact: { Email: 'test@example.com' } }
        ];
        const output = generateTableOutput(records, 'Test');

        expect(output).toContain('Id');
        expect(output).toContain('Account.Id');
        expect(output).toContain('Account.Name');
        expect(output).toContain('Contact.Email');
      });

      it('should preserve field order', () => {
        const records: JsonObject[] = [
          { Id: '001', ZField: 'last', AField: 'first' },
          { Id: '002', BField: 'middle' }
        ];
        const output = generateTableOutput(records, 'Test');

        // Id should come first
        const idIndex = output.indexOf('Id');
        const zFieldIndex = output.indexOf('ZField');
        const aFieldIndex = output.indexOf('AField');
        const bFieldIndex = output.indexOf('BField');

        expect(idIndex).toBeLessThan(zFieldIndex);
        expect(idIndex).toBeLessThan(aFieldIndex);
        expect(idIndex).toBeLessThan(bFieldIndex);
        expect(zFieldIndex).toBeLessThan(aFieldIndex);
        expect(zFieldIndex).toBeLessThan(bFieldIndex);
        expect(aFieldIndex).toBeLessThan(bFieldIndex);
      });

      it('should expand null relationship fields when a later record shows them as objects', () => {
        // NullField is null in record 1 but a relationship object in record 2.
        // It should be expanded to NullField.Name, not emitted as a plain column.
        const records = [
          { Id: '001', NullField: null },
          { Id: '002', NullField: { Name: 'Not Null' } }
        ];
        const output = generateTableOutput(records, 'Test');

        expect(output).toContain('Id');
        expect(output).toContain('NullField.Name');
        expect(output).not.toContain('NullField  '); // Should not have a bare NullField column
      });

      it('should preserve SELECT column order when a primitive field is null in early records', () => {
        // AnnualRevenue is null in record 1 but non-null in record 2.
        // It must appear in its original position (3rd), not at the end.
        const records = [
          { Id: '001', Name: 'Acme', AnnualRevenue: null, CreatedDate: '2024-01-01' },
          { Id: '002', Name: 'Edge', AnnualRevenue: 1_500_000, CreatedDate: '2024-02-01' }
        ];
        const output = generateTableOutput(records, 'Test');

        const annualRevenueIndex = output.indexOf('AnnualRevenue');
        const createdDateIndex = output.indexOf('CreatedDate');

        expect(annualRevenueIndex).toBeGreaterThan(-1);
        expect(createdDateIndex).toBeGreaterThan(-1);
        // AnnualRevenue (3rd in SELECT) must appear before CreatedDate (4th)
        expect(annualRevenueIndex).toBeLessThan(createdDateIndex);
      });
    });
  });

  describe('Edge Cases and Error Handling', () => {
    it('should handle circular references in objects', () => {
      const obj: { Name: string; circular?: unknown } = { Name: 'Test' };
      obj.circular = obj; // Create circular reference

      // Should not crash, should convert to string representation
      const result = formatFieldValueForDisplay(obj);
      expect(typeof result).toBe('string');
      expect(result).toContain('Test');
    });

    it('should handle very large objects', () => {
      const largeObj: any = {};
      for (let i = 0; i < 100; i++) {
        largeObj[`field${i}`] = `value${i}`;
      }

      const result = formatFieldValueForDisplay(largeObj);
      expect(typeof result).toBe('string');
      expect(result.length).toBeLessThanOrEqual(50); // Should be truncated
    });

    it('should handle objects with symbol properties', () => {
      const sym = Symbol('test');
      const obj = {
        Name: 'Test',
        [sym]: 'symbol value'
      };

      const result = formatFieldValueForDisplay(obj);
      expect(result).toBe('Test'); // Symbols should be ignored by Object.entries
    });

    it('should handle objects with getter properties', () => {
      const obj = {
        Name: 'Test',
        get computed() {
          return 'computed value';
        }
      };

      const result = formatFieldValueForDisplay(obj);
      expect(result).toBe('Test, computed value');
    });
  });

  describe('executeDataQuery', () => {
    const withProgress = vi.fn(
      (_title: string, _location: vscode.ProgressLocation) =>
        <A, E, R>(self: Effect.Effect<A, E, R>) =>
          self
    );

    beforeEach(() => {
      (vscode.window.showInformationMessage as VitestMock).mockResolvedValue(undefined);
      withProgress.mockClear();
    });

    const noopPromptService = {
      withProgress
    } as unknown as PromptService['Service'];

    const makeProvider = (query: VitestMock) => {
      const show = vi.fn();
      const appendToChannel = vi.fn((_msg: string) => Effect.void);
      const channel = {
        appendToChannel,
        clearChannel: Effect.void,
        getChannel: Effect.succeed({ show }),
        showChannel: Effect.sync(() => {
          show();
        })
      } as unknown as ChannelService['Service'];
      const provider: ExtensionProviderService['Service'] = {
        getServicesApi: Effect.succeed({
          v2: {
            services: {
              ConnectionService,
              QueryService,
              ChannelService,
              WorkspaceService,
              FsService,
              PromptService,
              NotificationModeService,
              SettingsService
            }
          }
        } as unknown as SalesforceVSCodeServicesApiV2)
      };
      return { provider, show, appendToChannel, channel };
    };

    const run = (query: VitestMock) => {
      const { provider, show, appendToChannel, channel } = makeProvider(query);
      return Effect.runPromise(
        executeDataQuery(prepareQuery('SELECT Id FROM Account'), 'REST').pipe(
          Effect.provideService(ExtensionProviderService, provider),
          Effect.provideService(ChannelService, channel as unknown as ChannelService['Service']),
          Effect.provideService(ConnectionService, {} as unknown as ConnectionService['Service']),
          Effect.provideService(FsService, {
            writeFile: () => Effect.void,
            showTextDocument: () => Effect.void
          } as unknown as FsService['Service']),
          Effect.provideService(WorkspaceService, {
            getWorkspaceInfoOrThrow: () => Effect.succeed({ uri: URI.file('/ws') })
          } as unknown as WorkspaceService['Service']),
          Effect.provideService(PromptService, noopPromptService),
          Effect.provideService(NotificationModeService, notificationMode),
          Effect.provideService(SettingsService, settingsService),
          Effect.provideService(QueryService, {
            query: (...args: [unknown, unknown]) => query(...args)
          } as unknown as QueryService['Service'])
        )
      ).then(() => ({ show, appendToChannel }));
    };

    it('routes a query rejection through catchAllCause: appends formatted error and shows channel once', async () => {
      const query = vi.fn(() => Effect.fail(new Error('boom')));
      const { show, appendToChannel } = await run(query);
      expect(appendToChannel).toHaveBeenCalledWith(nls.localize('data_query_error_message', 'boom'));
      expect(show).toHaveBeenCalledTimes(1);
      expect(withProgress).toHaveBeenCalledTimes(1);
    });

    it('appends completion message and shows channel once on success', async () => {
      const query = vi.fn(() => Effect.succeed({ records: Stream.make({ Id: '001' }), totalSize: 1 }));
      const { show, appendToChannel } = await run(query);
      expect(appendToChannel).toHaveBeenCalledWith(nls.localize('data_query_complete', 1));
      expect(show).toHaveBeenCalledTimes(1);
      expect(withProgress).toHaveBeenCalledTimes(1);
    });
  });
});
