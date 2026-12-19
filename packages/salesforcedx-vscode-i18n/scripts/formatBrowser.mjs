/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { format as formatUtil } from 'node-inspect-extracted';

const parseNumber = { '%d': Number, '%i': Number.parseInt, '%f': Number.parseFloat };

// Handle only Message's placeholders; use Node's extracted formatter for object inspection and JSON errors.
export const format = (template, ...args) => {
  if (args.length === 0) return template;

  let index = 0;
  return template.replace(/%[sdifj%]/g, placeholder => {
    if (placeholder === '%%') return '%';
    if (index >= args.length) return placeholder;

    const value = args[index++];
    if (placeholder === '%s' || placeholder === '%j') return formatUtil(placeholder, value);
    if (typeof value === 'symbol') return 'NaN';
    if (typeof value === 'bigint' && placeholder !== '%f') return `${value}n`;

    const number = parseNumber[placeholder](value);
    return Object.is(number, -0) ? '-0' : String(number);
  });
};
