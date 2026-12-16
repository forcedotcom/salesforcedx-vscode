/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import QueryValidationFeature from '../../src/queryValidationFeature';
import type { ClientCapabilities } from 'vscode-languageclient';

type SoqlClientCapabilities = ClientCapabilities & { soql?: { runQuery?: boolean; otherCapability?: boolean } };

describe('QueryValidationFeature', () => {
  it('advertises run-query validation without replacing existing SOQL capabilities', () => {
    const capabilities: SoqlClientCapabilities = { soql: { otherCapability: true } };

    new QueryValidationFeature().fillClientCapabilities(capabilities);

    expect(capabilities).toEqual({ soql: { otherCapability: true, runQuery: true } });
  });

  it('recognizes whether the client supports run-query validation', () => {
    const unsupported: SoqlClientCapabilities = { soql: {} };
    const supported: SoqlClientCapabilities = { soql: { runQuery: true } };

    expect(QueryValidationFeature.hasRunQueryValidation({})).toBe(false);
    expect(QueryValidationFeature.hasRunQueryValidation(unsupported)).toBe(false);
    expect(QueryValidationFeature.hasRunQueryValidation(supported)).toBe(true);
  });
});
