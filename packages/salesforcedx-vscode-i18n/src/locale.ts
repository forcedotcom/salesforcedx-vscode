/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { DEFAULT_LOCALE, LOCALE_JA } from './constants';
import { type Locale } from './types/localization/config';

const SUPPORTED_LOCALES: ReadonlySet<string> = new Set([DEFAULT_LOCALE, LOCALE_JA]);

const isLocale = (value: unknown): value is Locale => {
  if (typeof value !== 'string') {
    return false;
  }
  return SUPPORTED_LOCALES.has(value);
};

export const parseLocale = (value: unknown): Locale | undefined => (isLocale(value) ? value : undefined);
