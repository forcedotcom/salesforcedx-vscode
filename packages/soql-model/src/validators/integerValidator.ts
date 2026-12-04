/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { messages } from '../messages/i18n';
import { type ValidateResult, Validator } from './validator';

const IntegerInput = Schema.Trim.check(
  Schema.isPattern(/^[+-]?[0-9]+$/, { message: messages.error_fieldInput_integer })
);

export class IntegerValidator extends Validator {
  // eslint-disable-next-line class-methods-use-this
  public validate(input: string): ValidateResult {
    return Schema.decodeUnknownResult(IntegerInput)(input).pipe(
      Result.match({
        onFailure: error => ({ isValid: false, message: error.message }),
        onSuccess: () => ({ isValid: true })
      })
    );
  }
}
