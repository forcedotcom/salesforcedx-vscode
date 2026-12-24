/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';

/** Minimal package.json shape covering workspace detection and dependency validation. */
export const PackageJsonSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  // Workspace detection checks truthiness, not the shape of these fields.
  lwc: Schema.optionalKey(Schema.Unknown),
  workspaces: Schema.optionalKey(Schema.Unknown)
});

export type PackageJson = Schema.Schema.Type<typeof PackageJsonSchema>;
