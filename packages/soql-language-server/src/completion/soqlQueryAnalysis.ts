/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  CalculatedWhereExprContext,
  IncludesWhereExprContext,
  InWhereExprContext,
  InWhereExprForColonExprContext,
  InWhereExprWithSemiJoinContext,
  LikeWhereExprContext,
  SimpleWhereExprContext,
  type SoqlFieldContext,
  type SoqlFromExprsContext,
  type SoqlGroupByExprsContext,
  type SoqlInnerQueryContext,
  SoqlParser,
  type SoqlQueryContext,
  type SoqlSelectColumnExprContext,
  type SoqlSemiJoinContext
} from '@salesforce/soql-common/soql-parser.lib/generated/SoqlParser';
import { type SoqlParserListener } from '@salesforce/soql-common/soql-parser.lib/generated/SoqlParserListener';
import { type ParserRuleContext, type Token } from 'antlr4ts';
import { ParseTreeWalker, type RuleNode } from 'antlr4ts/tree';

interface InnerSoqlQueryInfo {
  soqlInnerQueryNode: RuleNode;
  select: Token;
  from?: Token;
  sobjectName?: string;
  selectedFields?: string[];
  groupByFields?: string[];
  isSemiJoin?: boolean;
}

export interface ParsedSoqlField {
  sobjectName: string;
  fieldName: string;
  operator?: string;
}
export class SoqlQueryAnalyzer {
  private innerQueriesListener = new SoqlInnerQueriesListener();
  constructor(protected parsedQueryTree: SoqlQueryContext) {
    ParseTreeWalker.DEFAULT.walk<SoqlParserListener>(this.innerQueriesListener, parsedQueryTree);
  }

  public innermostQueryInfoAt(cursorTokenIndex: number): InnerSoqlQueryInfo | undefined {
    const queries = this.queryInfosAt(cursorTokenIndex);
    return queries.length > 0 ? queries[0] : undefined;
  }

  public queryInfosAt(cursorTokenIndex: number): InnerSoqlQueryInfo[] {
    return this.innerQueriesListener.findQueriesAt(cursorTokenIndex);
  }

  public extractWhereField(cursorTokenIndex: number): ParsedSoqlField | undefined {
    const sobject = this.innermostQueryInfoAt(cursorTokenIndex)?.sobjectName;

    if (sobject) {
      const whereFieldListener = new SoqlWhereFieldListener(cursorTokenIndex, sobject);
      ParseTreeWalker.DEFAULT.walk<SoqlParserListener>(whereFieldListener, this.parsedQueryTree);
      return whereFieldListener.result;
    } else {
      return undefined;
    }
  }
}

 
class SoqlInnerQueriesListener implements SoqlParserListener {
  private innerSoqlQueries = new Map<number, InnerSoqlQueryInfo>();

  /**
   * Return the list of nested queries which cover the given token position
   *
   * @param atIndex token index
   * @returns the array of queryinfos ordered from the innermost to the outermost
   */
  public findQueriesAt(atIndex: number): InnerSoqlQueryInfo[] {
    const innerQueries = Array.from(this.innerSoqlQueries.values()).filter(query =>
      this.queryContainsTokenIndex(query, atIndex)
    );
    return innerQueries.toSorted((queryA, queryB) => queryB.select.tokenIndex - queryA.select.tokenIndex);
  }

  private queryContainsTokenIndex(innerQuery: InnerSoqlQueryInfo, atTokenIndex: number): boolean {
    // NOTE: We use the parent node to take into account the enclosing
    // parentheses (in the case of inner SELECTs), and the whole text until EOF
    // (for the top-level SELECT). BTW: soqlInnerQueryNode always has a parent.
    const queryNode = innerQuery.soqlInnerQueryNode.parent ?? innerQuery.soqlInnerQueryNode;

    const startIndex = queryNode.ruleContext.start.tokenIndex;
    const stopIndex = queryNode.ruleContext.stop?.tokenIndex;

    return atTokenIndex > startIndex && !!stopIndex && atTokenIndex <= stopIndex;
  }

  private findAncestorSoqlInnerQueryContext(node: RuleNode | undefined): RuleNode | undefined {
    let soqlInnerQueryNode = node;
    while (
      soqlInnerQueryNode &&
      ![SoqlParser.RULE_soqlInnerQuery, SoqlParser.RULE_soqlSemiJoin].includes(soqlInnerQueryNode.ruleContext.ruleIndex)
    ) {
      soqlInnerQueryNode = soqlInnerQueryNode.parent;
    }

    return soqlInnerQueryNode;
  }

  private innerQueryForContext(ctx: RuleNode): InnerSoqlQueryInfo | undefined {
    const soqlInnerQueryNode = this.findAncestorSoqlInnerQueryContext(ctx);
    if (soqlInnerQueryNode) {
      const selectFromPair = this.innerSoqlQueries.get(soqlInnerQueryNode.ruleContext.start.tokenIndex);
      return selectFromPair;
    }
    return undefined;
  }

  public enterSoqlInnerQuery(ctx: SoqlInnerQueryContext): void {
    this.innerSoqlQueries.set(ctx.start.tokenIndex, {
      select: ctx.start,
      soqlInnerQueryNode: ctx
    });
  }

  public enterSoqlSemiJoin(ctx: SoqlSemiJoinContext): void {
    this.innerSoqlQueries.set(ctx.start.tokenIndex, {
      select: ctx.start,
      isSemiJoin: true,
      soqlInnerQueryNode: ctx
    });
  }

  public exitSoqlFromExprs(ctx: SoqlFromExprsContext): void {
    const selectFromPair = this.innerQueryForContext(ctx);

    const fromExpression = ctx.soqlFromExpr().at(0);
    if (fromExpression && selectFromPair) {
      selectFromPair.from = ctx.parent?.ruleContext.start;
      selectFromPair.sobjectName = fromExpression.identifier().text;
    }
  }

  public enterSoqlSelectColumnExpr(ctx: SoqlSelectColumnExprContext): void {
    const soqlField = ctx.soqlField();
    if (soqlField.childCount === 1) {
      const selectFromPair = this.innerQueryForContext(ctx);
      if (selectFromPair) {
        selectFromPair.selectedFields ??= [];
        selectFromPair.selectedFields.push(soqlField.soqlIdentifier().text);
      }
    }
  }

  public enterSoqlGroupByExprs(ctx: SoqlGroupByExprsContext): void {
    const groupByFields: string[] = [];

    ctx.soqlField().forEach((soqlField: SoqlFieldContext) => groupByFields.push(soqlField.soqlIdentifier().text));

    if (groupByFields.length > 0) {
      const selectFromPair = this.innerQueryForContext(ctx);

      if (selectFromPair) {
        selectFromPair.groupByFields = groupByFields;
      }
    }
  }
}

class SoqlWhereFieldListener implements SoqlParserListener {
  private resultDistance = Number.MAX_VALUE;
  public result?: ParsedSoqlField;

  constructor(
    private readonly cursorTokenIndex: number,
    private sobject: string
  ) {}

  public enterEveryRule(ctx: ParserRuleContext): void {
    if (ctx.start.tokenIndex > this.cursorTokenIndex) {
      return;
    }

    const whereField = getWhereField(ctx);
    if (!whereField) {
      return;
    }

    const distance = this.cursorTokenIndex - ctx.start.tokenIndex;
    if (distance < this.resultDistance) {
      this.resultDistance = distance;
      const fieldComponents = whereField.soqlIdentifier().text.split('.', 2);
      if (fieldComponents[0] === this.sobject) {
        fieldComponents.shift();
      }

      this.result = {
        sobjectName: this.sobject,
        fieldName: fieldComponents.join('.'),
        operator: getWhereOperator(ctx)
      };
    }
  }
}

const getWhereField = (ctx: ParserRuleContext): SoqlFieldContext | undefined =>
  ctx instanceof SimpleWhereExprContext ||
  ctx instanceof LikeWhereExprContext ||
  ctx instanceof IncludesWhereExprContext ||
  ctx instanceof InWhereExprWithSemiJoinContext ||
  ctx instanceof InWhereExprContext ||
  ctx instanceof InWhereExprForColonExprContext
    ? ctx.soqlField()
    : undefined;

const getWhereOperator = (ctx: ParserRuleContext): string | undefined => {
  if (ctx instanceof SimpleWhereExprContext) {
    return ctx.soqlComparisonOperator().text;
  }
  if (ctx instanceof LikeWhereExprContext) {
    return ctx.LIKE().text;
  }
  if (ctx instanceof IncludesWhereExprContext) {
    return ctx.soqlIncludesOperator().text;
  }
  if (
    ctx instanceof InWhereExprWithSemiJoinContext ||
    ctx instanceof InWhereExprContext ||
    ctx instanceof InWhereExprForColonExprContext
  ) {
    return ctx.soqlInOperator().text;
  }
  if (ctx instanceof CalculatedWhereExprContext) {
    return ctx.soqlComparisonOperator().text;
  }
  return undefined;
};
