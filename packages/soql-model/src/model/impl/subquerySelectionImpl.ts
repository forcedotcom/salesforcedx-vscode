/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type Query, type SubquerySelection, type SyntaxOptions, type UnmodeledSyntax } from '../model';

export class SubquerySelectionImpl implements SubquerySelection {
  public readonly kind = 'subquery' as const;
  constructor(
    public query: Query,
    public alias?: UnmodeledSyntax
  ) {}
  public toSoqlSyntax(options?: SyntaxOptions): string {
    const syntax = `( ${this.query.toSoqlSyntax(options).trim()} )`;
    return this.alias ? `${syntax} ${this.alias.toSoqlSyntax(options)}` : syntax;
  }
}
