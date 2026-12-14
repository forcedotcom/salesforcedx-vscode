/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';

const FileSystemErrorCode = Schema.Struct({ code: Schema.String });
const WrappedError = Schema.Union([
  Schema.Struct({ cause: Schema.ObjectKeyword }),
  Schema.Struct({ error: Schema.ObjectKeyword })
]);
export const fileSystemErrorCode = (error: unknown): string | undefined => {
  const coded = Schema.decodeUnknownOption(FileSystemErrorCode)(error);
  if (Option.isSome(coded)) return coded.value.code;
  const wrapped = Schema.decodeUnknownOption(WrappedError)(error);
  return Option.isSome(wrapped)
    ? fileSystemErrorCode('cause' in wrapped.value ? wrapped.value.cause : wrapped.value.error)
    : undefined;
};
