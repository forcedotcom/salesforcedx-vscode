/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type ConditionOperator, type Field, type InSubqueryCondition, type Query, type SyntaxOptions } from '../model';

export class InSubqueryConditionImpl implements InSubqueryCondition {
  public readonly kind = 'inSubquery' as const;
  constructor(
    public field: Field,
    public operator: ConditionOperator,
    public query: Query
  ) {}
  public toSoqlSyntax(options?: SyntaxOptions): string {
    return `${this.field.toSoqlSyntax(options)} ${this.operator} ( ${this.query.toSoqlSyntax(options).trim()} )`;
  }
}
