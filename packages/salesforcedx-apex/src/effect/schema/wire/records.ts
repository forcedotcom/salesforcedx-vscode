/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';
import { SalesforceId } from '../salesforceId.js';

/** A minimal Salesforce query record containing its record ID. */
export const IdRecordSchema = Schema.Struct({ Id: SalesforceId });

export const RecordSaveResultSchema = <A, R>(idSchema: Schema.Decoder<A, R>) =>
  Schema.Union([
    Schema.Struct({
      success: Schema.Literal(true),
      id: idSchema,
      errors: Schema.Array(Schema.Unknown)
    }),
    Schema.Struct({
      success: Schema.Literal(false),
      id: Schema.optional(Schema.Never),
      errors: Schema.NonEmptyArray(Schema.Unknown)
    })
  ]);
