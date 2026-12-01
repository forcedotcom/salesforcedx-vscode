/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';

const FormatSettingsSchema = Schema.Record({ key: Schema.String, value: Schema.Unknown });
const ConfigurationResultSchema = Schema.Tuple(Schema.Unknown, Schema.Unknown, Schema.Unknown);

export const defaultMarkupSettings = { format: {}, formatEnabled: true, cssEnabled: true };

/** Keep native formatter option keys; only explicitly false validation/format flags disable a feature. */
export const decodeMarkupSettings = (result: unknown) =>
  Schema.decodeUnknown(ConfigurationResultSchema)(result).pipe(
    Effect.map(([formatResult, htmlStyles, cssValidate]) => {
      const format: typeof FormatSettingsSchema.Type = Schema.is(FormatSettingsSchema)(formatResult)
        ? formatResult
        : {};
      return {
        format,
        formatEnabled: !Schema.is(Schema.Boolean)(format.enable) || format.enable,
        cssEnabled: [htmlStyles, cssValidate].every(value => !Schema.is(Schema.Boolean)(value) || value)
      };
    })
  );
