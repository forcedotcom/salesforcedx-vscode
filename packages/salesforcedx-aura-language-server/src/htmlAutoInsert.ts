/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Schema from 'effect/Schema';

// The VS Code HTML extension's existing request, not an Aura-specific editing protocol.
export const HTML_AUTO_INSERT_REQUEST = 'html/autoInsert';
export const HtmlAutoInsertParamsSchema = Schema.Struct({
  kind: Schema.Literal('autoClose', 'autoQuote'),
  textDocument: Schema.Struct({ uri: Schema.NonEmptyString }),
  position: Schema.Struct({ line: Schema.NonNegativeInt, character: Schema.NonNegativeInt })
});
export type HtmlAutoInsertParams = Schema.Schema.Type<typeof HtmlAutoInsertParamsSchema>;
