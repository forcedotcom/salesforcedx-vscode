/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { messages } from '../../../src/messages/i18n';
import { SObjectFieldType } from '../../../src/model/model';
import { getFieldInputValidator } from '../../../src/validators/validatorFactory';

describe.each([SObjectFieldType.Integer, SObjectFieldType.Long])('%s integer input', type => {
  const validator = getFieldInputValidator({ type });
  const validResult = { isValid: true };
  const notValidResult = { isValid: false, message: messages.error_fieldInput_integer };
  it.each([' -42', '42', '\t+42\n', '0', '-0', '00042', '9223372036854775807', '-9223372036854775808'])(
    'accepts %p without numeric conversion',
    input => {
      expect(validator.validate(input)).toEqual(validResult);
    }
  );
  it.each(['3.14', 'NaN', '', '   ', '+', '-', '42abc', '42.0', '1e3', '0x10', '4 2', '--42', 'Infinity'])(
    'rejects %p with the localized message',
    input => {
      expect(validator.validate(input)).toEqual(notValidResult);
    }
  );
});
