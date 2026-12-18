/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Console from 'effect/Console';
import * as Effect from 'effect/Effect';

const MISSING_LABEL_MSG = '!!! MISSING LABEL !!!';
// tslint:disable: no-any
interface LocalizationProvider {
  localize(label: string, args?: string | string[]): string;
}

export class Localization implements LocalizationProvider {
  private readonly delegate: Message;

  constructor(delegate: Message) {
    this.delegate = delegate;
  }

  public localize(label: string, args?: string | string[]): string {
    return this.delegate.localize(label, args);
  }
}

type MessageBundle = {
  readonly [index: string]: string;
};

export class Message implements LocalizationProvider {
  private readonly messages: MessageBundle;

  constructor(messages: MessageBundle) {
    this.messages = messages;
  }

  public localize(label: string, args?: string | string[]): string {
    let possibleLabel = this.getLabel(label);

    if (args === undefined && possibleLabel) {
      return possibleLabel;
    }

    // Note: We are getting an array of arrays when we want to consume the ...args param
    // e.g. [['value1', 'value2']]
    const messageArgs = Array.isArray(args)
      ? args[0].constructor === Array
        ? args[0]
        : args
      : args === undefined
        ? []
        : [args];

    if (!possibleLabel) {
      Console.warn(`Missing label for key: ${label}`).pipe(Effect.runSync);
      possibleLabel = `${MISSING_LABEL_MSG} ${label}`;

      if (Array.isArray(messageArgs) && messageArgs.length > 0) {
        messageArgs.forEach(arg => {
          possibleLabel += ` (${arg})`;
        });
      }
      return possibleLabel;
    }

    if (Array.isArray(messageArgs) && messageArgs.length > 0) {
      const expectedNumArgs = possibleLabel.split('%s').length - 1;
      if (messageArgs.length !== expectedNumArgs) {
        // just log it, we might want to hide some in some languges on purpose
        Console.log(
          `Arguments do not match for label '${label}', got ${messageArgs.length} but want ${expectedNumArgs}`
        ).pipe(Effect.runSync);
      }

      return formatLocalizedMessage(possibleLabel, messageArgs);
    }

    return possibleLabel;
  }

  private getLabel(label: string): string | undefined {
    return this.messages[label] ? this.messages[label] : undefined;
  }
}

const formatLocalizedMessage = (message: string, args: string[]): string => {
  let argumentIndex = 0;
  const formatted = message.replaceAll('%s', () => args[argumentIndex++] ?? '%s');
  return argumentIndex < args.length ? `${formatted} ${args.slice(argumentIndex).join(' ')}` : formatted;
};
