/*
 * Copyright (c) 2020, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export const xmlCharMap: { [index: string]: string } = {
  '<': '&lt;',
  '>': '&gt;',
  '&': '&amp;',
  '"': '&quot;',
  "'": '&apos;'
};

export type CommonOptions = {
  json?: boolean;
  loglevel?: LogLevel;
};

export type ApexDiagnostic = {
  lineNumber?: number;
  columnNumber?: number;
  exceptionMessage?: string;
  compileProblem?: string;
  exceptionStackTrace?: string;
  className?: string;
};
