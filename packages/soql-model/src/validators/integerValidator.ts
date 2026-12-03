/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Either from 'effect/Either';
import * as ParseResult from 'effect/ParseResult';
import * as Schema from 'effect/Schema';
import { messages } from '../messages/i18n';
import { type ValidateResult, Validator } from './validator';

const IntegerInput = Schema.Trim.pipe(
  Schema.pattern(/^[+-]?[0-9]+$/),
  Schema.annotations({ message: () => ({ message: messages.error_fieldInput_integer, override: true }) })
);

export class IntegerValidator extends Validator {
  // eslint-disable-next-line class-methods-use-this
  public validate(input: string): ValidateResult {
    return Schema.decodeUnknownEither(IntegerInput)(input).pipe(
      Either.match({
        onLeft: error => ({ isValid: false, message: ParseResult.TreeFormatter.formatErrorSync(error) }),
        onRight: () => ({ isValid: true })
      })
    );
  }
}
