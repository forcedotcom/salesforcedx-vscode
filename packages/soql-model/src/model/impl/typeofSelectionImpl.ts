/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type SyntaxOptions, type TypeofSelection, type TypeofWhen, type UnmodeledSyntax } from '../model';

export class TypeofSelectionImpl implements TypeofSelection {
  public readonly kind = 'typeof' as const;
  constructor(
    public operand: string,
    public whens: TypeofWhen[],
    public elseFields?: string[],
    public alias?: UnmodeledSyntax
  ) {}
  public toSoqlSyntax(options?: SyntaxOptions): string {
    const whens = this.whens.map(({ typeName, fields }) => `WHEN ${typeName} THEN ${fields.join(', ')}`).join(' ');
    const elseSyntax = this.elseFields ? ` ELSE ${this.elseFields.join(', ')}` : '';
    const syntax = `TYPEOF ${this.operand} ${whens}${elseSyntax} END`;
    return this.alias ? `${syntax} ${this.alias.toSoqlSyntax(options)}` : syntax;
  }
}
