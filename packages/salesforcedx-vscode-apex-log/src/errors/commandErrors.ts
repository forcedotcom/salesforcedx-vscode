/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';

export class CreateAnonymousApexScriptError extends Schema.TaggedError<CreateAnonymousApexScriptError>()(
  'CreateAnonymousApexScriptError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.instanceOf(Error))
  }
) {}

export class LogGetNoLogsError extends Schema.TaggedError<LogGetNoLogsError>()('LogGetNoLogsError', {
  message: Schema.String
}) {}

export class OpenLogsFolderError extends Schema.TaggedError<OpenLogsFolderError>()('OpenLogsFolderError', {
  message: Schema.String,
  cause: Schema.optional(Schema.instanceOf(Error))
}) {}

export class ExecAnonCompileError extends Schema.TaggedError<ExecAnonCompileError>()('ExecAnonCompileError', {
  message: Schema.String
}) {}
