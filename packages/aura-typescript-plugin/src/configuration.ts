/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Schema from 'effect/Schema';

export const AuraFileSnapshot = Schema.Struct({
  fileName: Schema.NonEmptyString,
  text: Schema.String,
  version: Schema.NonEmptyString
});

export const AuraPluginConfiguration = Schema.Union([
  Schema.Struct({ enable: Schema.Literal(false) }),
  Schema.Struct({
    enable: Schema.Literal(true),
    roots: Schema.Array(Schema.NonEmptyString),
    declarationsPath: Schema.NonEmptyString,
    activationMode: Schema.optional(Schema.Literals(['always', 'configured', 'off'])),
    auraFileSnapshots: AuraFileSnapshot.pipe(Schema.Array, Schema.optional)
  })
]);

/** Partial-semantic web servers prefix client-owned URI filenames with a caret. */
export const canonicalTypeScriptFileName = (file: string) => (file.startsWith('^/') ? file.slice(1) : file);
