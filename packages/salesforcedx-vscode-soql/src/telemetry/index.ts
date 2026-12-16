/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
export type TelemetryModelJson =
  | {
      fields: number;
      orderBy: number;
      limit: number;
      errors: number;
      unsupported: number;
    }
  | {
      source: 'where-editor';
      index: number;
      stage: 'input-received' | 'validation-incomplete' | 'validation-invalid' | 'validation-valid';
      valueLength: number;
    };
