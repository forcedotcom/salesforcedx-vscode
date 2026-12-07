/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

/* eslint-disable @typescript-eslint/consistent-type-assertions, no-param-reassign, prefer-const */
import type { ScopeSpan } from './scopeSerializer';
import type { ScopeAddress } from '../model/scopes';
import { SOQLParser, type ParserError } from '@salesforce/soql-common/soql-parser.lib';
import * as Parser from '@salesforce/soql-common/soql-parser.lib/generated/SoqlParser';
import { type SoqlParserListener } from '@salesforce/soql-common/soql-parser.lib/generated/SoqlParserListener';
import { parseHeaderComments } from '@salesforce/soql-common/soqlComments';
import {
  type CharStream,
  ParserRuleContext,
  Token,
  type TokenStream,
  NoViableAltException,
  InputMismatchException
} from 'antlr4ts';
import { Interval } from 'antlr4ts/misc/Interval';
import { ErrorNode, type ParseTreeListener, type ParseTree } from 'antlr4ts/tree';
import { messages } from '../messages/i18n';
import { AndOrConditionImpl } from '../model/impl/andOrConditionImpl';
import { FieldCompareConditionImpl } from '../model/impl/fieldCompareConditionImpl';
import { FieldRefImpl } from '../model/impl/fieldRefImpl';
import { FieldSelectionImpl } from '../model/impl/fieldSelectionImpl';
import { FromImpl } from '../model/impl/fromImpl';
import { HeaderCommentsImpl } from '../model/impl/headerCommentsImpl';
import { IncludesConditionImpl } from '../model/impl/includesConditionImpl';
import { InListConditionImpl } from '../model/impl/inListConditionImpl';
import { InSubqueryConditionImpl } from '../model/impl/inSubqueryConditionImpl';
import { LimitImpl } from '../model/impl/limitImpl';
import { LiteralImpl } from '../model/impl/literalImpl';
import { NestedConditionImpl } from '../model/impl/nestedConditionImpl';
import { NotConditionImpl } from '../model/impl/notConditionImpl';
import { OrderByExpressionImpl } from '../model/impl/orderByExpressionImpl';
import { OrderByImpl } from '../model/impl/orderByImpl';
import { QueryImpl } from '../model/impl/queryImpl';
import { SelectCountImpl } from '../model/impl/selectCountImpl';
import { SelectExprsImpl } from '../model/impl/selectExprsImpl';
import { SubquerySelectionImpl } from '../model/impl/subquerySelectionImpl';
import { TypeofSelectionImpl } from '../model/impl/typeofSelectionImpl';
import { UnmodeledSyntaxImpl } from '../model/impl/unmodeledSyntaxImpl';
import { WhereImpl } from '../model/impl/whereImpl';
import {
  AndOr,
  type Bind,
  type Condition,
  ConditionOperator,
  type CompareValue,
  type ErrorType,
  type Field,
  type From,
  type GroupBy,
  type Limit,
  type Literal,
  type ModelError,
  type Offset,
  Order,
  type OrderBy,
  type OrderByExpression,
  type Query,
  type RecordTrackingType,
  type Select,
  type UnmodeledSyntax,
  type Update,
  type Where,
  type With,
  type SelectExpression,
  NullsOrder
} from '../model/model';
import {
  REASON_UNMODELED_ALIAS,
  REASON_UNMODELED_AS,
  REASON_UNMODELED_BIND,
  REASON_UNMODELED_CALCULATEDCONDITION,
  REASON_UNMODELED_COLONEXPRESSION,
  REASON_UNMODELED_COMPLEXGROUP,
  REASON_UNMODELED_DISTANCE,
  REASON_UNMODELED_DISTANCECONDITION,
  REASON_UNMODELED_EMPTYCONDITION,
  REASON_UNMODELED_FUNCTIONREFERENCE,
  REASON_UNMODELED_INSEMIJOINCONDITION,
  REASON_UNMODELED_INCOLONEXPRESSIONCONDITION,
  REASON_UNMODELED_OFFSET,
  REASON_UNMODELED_RECORDTRACKING,
  REASON_UNMODELED_SELECT,
  REASON_UNMODELED_SEMIJOIN,
  REASON_UNMODELED_TYPEOF,
  REASON_UNMODELED_UPDATE,
  REASON_UNMODELED_USING,
  REASON_UNMODELED_WITH,
  REASON_UNMODELED_GROUPBY,
  type UnmodeledSyntaxReason
} from '../model/unmodeled';
import { SoqlModelUtils } from '../model/util';
import { stripAllRows } from './allRows';

/**
 * Opt-in deserialization features. Defaults (all false/absent) keep the output
 * byte-identical for the legacy SOQL builder; new consumers opt into richer trees.
 */
export type DeserializeOptions = {
  /** Keep mixed AND/OR, NOT, and parenthesized WHERE groups as a typed condition tree instead of `unmodeled:complex-group`. */
  preserveComplexWhereGroups?: boolean;
  /** Keep SELECT subqueries, WHERE semi-joins, and TYPEOF expressions as typed nodes instead of unmodeled syntax. */
  preserveNestedSelectExpressions?: boolean;
};

const sourceRange = (context: ParserRuleContext): ScopeSpan['range'] | undefined => {
  const { start, stop } = context;
  return start.startIndex >= 0 && stop !== undefined && stop.stopIndex >= start.startIndex
    ? { start: start.startIndex, end: stop.stopIndex + 1 }
    : undefined;
};

const addSourceSpan = (spans: ScopeSpan[], address: ScopeAddress, context: ParserRuleContext): void => {
  const range = sourceRange(context);
  if (range !== undefined) spans.push({ address, range });
};

const collectSourceQuerySpans = (query: Parser.SoqlInnerQueryContext, base: ScopeAddress, spans: ScopeSpan[]): void => {
  addSourceSpan(spans, base, query);
  const select = query.soqlSelectClause();
  if (select instanceof Parser.SoqlSelectExprsClauseContext) {
    const selectAddress = [...base, { clause: 'select' }] as const;
    addSourceSpan(spans, selectAddress, select);
    select
      .soqlSelectExprs()
      .getRuleContexts(Parser.SoqlSelectExprContext)
      .forEach((expression, index) => {
        const itemAddress = [...selectAddress, { selectItem: index }] as const;
        addSourceSpan(spans, itemAddress, expression);
        if (expression instanceof Parser.SoqlSelectInnerQueryExprContext) {
          const subqueryAddress = [...itemAddress, { subquery: true }] as const;
          collectSourceQuerySpans(expression.soqlInnerQuery(), subqueryAddress, spans);
        }
      });
  }
  const from = query.soqlFromClause();
  if (from !== undefined) addSourceSpan(spans, [...base, { clause: 'from' }], from);
  const where = query.soqlWhereClause();
  if (where !== undefined) addSourceSpan(spans, [...base, { clause: 'where' }], where);
  const orderBy = query.soqlOrderByClause();
  if (orderBy !== undefined) addSourceSpan(spans, [...base, { clause: 'orderBy' }], orderBy);
  const limit = query.soqlLimitClause();
  if (limit !== undefined) addSourceSpan(spans, [...base, { clause: 'limit' }], limit);
};

/** Scope spans measured against the original parsed source, preserving user whitespace and comments. */
export const sourceScopeSpans = (soqlSyntax: string): readonly ScopeSpan[] => {
  const parser = SOQLParser({ isApex: true, isMultiCurrencyEnabled: true, apiVersion: 50.0 });
  const { headerPaddedSoqlText } = parseHeaderComments(soqlSyntax);
  const { soql: strippedSoqlText } = stripAllRows(headerPaddedSoqlText);
  const tree = parser.parseQuery(strippedSoqlText).getParseTree();
  if (!(tree instanceof Parser.SoqlQueryContext)) return [];
  const spans: ScopeSpan[] = [];
  collectSourceQuerySpans(tree.soqlInnerQuery(), [], spans);
  return spans;
};

export const deserialize = (soqlSyntax: string, options: DeserializeOptions = {}): Query => {
  let query: Query | undefined;

  const parser = SOQLParser({
    isApex: true,
    isMultiCurrencyEnabled: true,
    apiVersion: 50.0
  });

  const { headerComments, headerPaddedSoqlText } = parseHeaderComments(soqlSyntax);

  // the vendored ANTLR parser lacks ALL/ROWS tokens; strip the trailing clause before parse and re-inject as a flag
  const { soql: strippedSoqlText, allRows } = stripAllRows(headerPaddedSoqlText);

  const result = parser.parseQuery(strippedSoqlText);
  const parseTree = result.getParseTree();
  const errors = result.getParserErrors();
  if (parseTree) {
    const queryListener = new QueryListener(options);
    parseTree.enterRule(queryListener as ParseTreeListener);
    query = queryListener.getQuery();
    if (query && headerComments) {
      query.headerComments = new HeaderCommentsImpl(headerComments);
    }
    if (query && allRows) {
      query.allRows = true;
    }
  }

  const errorIdentifer = new ErrorIdentifier(parseTree, result.getTokenStream());
  const classifiedErrors = errors.map(error => errorIdentifer.identifyError(error));
  // Parser recovery can report the same diagnostic twice; keep distinct errors in their original order.
  const uniqueErrors = classifiedErrors
    .map((error, index) => ({ error, parserError: errors[index] }))
    .filter(
      ({ error }, index) =>
        classifiedErrors.findIndex(
          other =>
            other.type === error.type &&
            other.message === error.message &&
            other.lineNumber === error.lineNumber &&
            other.charInLine === error.charInLine &&
            other.grammarRule === error.grammarRule
        ) === index
    );
  const modelErrors = uniqueErrors.map(({ error, parserError }, index) => {
    const previous = uniqueErrors[index - 1];
    return previous &&
      isSecondaryRecovery(parserError, error, previous.parserError, previous.error, result.getTokenStream())
      ? { ...error, isSecondaryRecovery: true }
      : error;
  });
  if (query) {
    query.errors = modelErrors;
  } else {
    throw Error(JSON.stringify(modelErrors));
  }
  return query;
};

const isNextDefaultToken = (earlier: ParserError, later: ParserError, tokenStream: TokenStream): boolean => {
  const earlierIndex = earlier.getToken()?.tokenIndex;
  const laterIndex = later.getToken()?.tokenIndex;
  if (earlierIndex === undefined || laterIndex === undefined || laterIndex <= earlierIndex) return false;
  for (let index = earlierIndex + 1; index < laterIndex; index++) {
    if (tokenStream.get(index).channel === Token.DEFAULT_CHANNEL) return false;
  }
  return true;
};

const isSecondaryRecovery = (
  parserError: ParserError,
  error: ModelError,
  previousParserError: ParserError,
  previousError: ModelError,
  tokenStream: TokenStream
): boolean => {
  if (previousError.type === 'UNKNOWN' || parserError.getLineNumber() !== previousParserError.getLineNumber()) {
    return false;
  }
  if (error.type === 'UNKNOWN' && error.grammarRule === 'SoqlGenericOptionContext') {
    const currentIndex = parserError.getToken()?.tokenIndex;
    const previousIndex = previousParserError.getToken()?.tokenIndex;
    return currentIndex !== undefined && previousIndex !== undefined && currentIndex <= previousIndex;
  }
  if (error.type === 'UNKNOWN' && error.grammarRule === 'SoqlQueryContext') {
    return (
      previousError.type === 'UNRECOGNIZEDCOMPAREOPERATOR' &&
      isNextDefaultToken(previousParserError, parserError, tokenStream)
    );
  }
  return (
    error.type === 'UNEXPECTEDEOF' &&
    parserError.getToken()?.type === Token.EOF &&
    (previousError.type === 'INCOMPLETELIMIT' || previousError.type === 'UNRECOGNIZEDCOMPAREVALUE') &&
    isNextDefaultToken(previousParserError, parserError, tokenStream)
  );
};

type KnownError = {
  type: ErrorType;
  message: string;
  predicate: (error: ParserError, context: ParseTree | undefined, failedWhereTokens: Token[]) => boolean;
};

/* eslint-disable @typescript-eslint/no-unused-vars */
class ErrorIdentifier {
  protected parseTree: ParseTree;
  protected tokenStream: TokenStream;
  protected nodesWithExceptionsAndErrorNodes: ParseTree[];
  protected knownErrors: KnownError[] = [
    {
      type: 'EMPTY',
      message: messages.error_empty,
      predicate: (error): boolean =>
        this.parseTree instanceof ParserRuleContext && this.parseTree.start.type === Token.EOF
    },
    {
      type: 'NOSELECT',
      message: messages.error_noSelect,
      predicate: (error, context): boolean =>
        context instanceof Parser.SoqlSelectClauseContext &&
        context.exception instanceof InputMismatchException &&
        !this.hasNonErrorChildren(context)
    },
    {
      type: 'NOSELECTIONS',
      message: messages.error_noSelections,
      predicate: (error, context): boolean =>
        context instanceof Parser.SoqlSelectClauseContext &&
        context.exception instanceof NoViableAltException &&
        !this.hasNonErrorChildren(context)
    },
    {
      type: 'NOFROM',
      message: messages.error_noFrom,
      predicate: (error, context): boolean =>
        context instanceof Parser.SoqlFromClauseContext &&
        context.exception instanceof InputMismatchException &&
        !this.hasNonErrorChildren(context)
    },
    {
      type: 'INCOMPLETEFROM',
      message: messages.error_incompleteFrom,
      predicate: (error, context): boolean =>
        context instanceof Parser.IdentifierContext &&
        context.parent instanceof Parser.SoqlFromExprContext &&
        context.exception instanceof InputMismatchException
    },
    {
      type: 'INCOMPLETELIMIT',
      message: messages.error_incompleteLimit,
      predicate: (error, context): boolean =>
        context instanceof Parser.SoqlIntegerValueContext &&
        this.hasAncestorOfType(context, Parser.SoqlLimitClauseContext)
    },
    {
      type: 'EMPTYWHERE',
      message: messages.error_emptyWhere,
      predicate: (error, context): boolean =>
        context instanceof Parser.SoqlWhereExprsContext && context.childCount === 0
    },
    {
      type: 'INCOMPLETENESTEDCONDITION',
      message: messages.error_incompleteNestedCondition,
      predicate: (error, context): boolean =>
        context instanceof ErrorNode && context.parent instanceof Parser.NestedWhereExprContext
    },
    {
      type: 'INCOMPLETEANDORCONDITION',
      message: messages.error_incompleteAndOrCondition,
      predicate: (error, context): boolean =>
        // trailing AND/OR
        (context instanceof Parser.SoqlWhereExprContext &&
          (context.parent instanceof Parser.SoqlAndWhereContext ||
            context.parent instanceof Parser.SoqlOrWhereContext) &&
          !this.hasNonErrorChildren(context)) ||
        // leading AND/OR
        (context instanceof ErrorNode &&
          context.parent instanceof Parser.SoqlWhereAndOrExprContext &&
          context.parent.childCount <= 2)
    },
    {
      type: 'INCOMPLETENOTCONDITION',
      message: messages.error_incompleteNotCondition,
      predicate: (error, context): boolean =>
        context instanceof Parser.SoqlWhereExprContext &&
        context.parent instanceof Parser.SoqlWhereNotExprContext &&
        !this.hasNonErrorChildren(context)
    },
    {
      type: 'UNRECOGNIZEDCOMPAREVALUE',
      message: messages.error_unrecognizedCompareValue,
      predicate: (error, context): boolean =>
        ((context instanceof Parser.SoqlLiteralValueContext &&
          (context.parent instanceof Parser.SimpleWhereExprContext ||
            context.parent instanceof Parser.SoqlLiteralValuesContext)) ||
          (context instanceof Parser.SoqlLikeValueContext && context.parent instanceof Parser.LikeWhereExprContext)) &&
        context.exception instanceof NoViableAltException
    },
    {
      type: 'UNRECOGNIZEDCOMPAREOPERATOR',
      message: messages.error_unrecognizedCompareOperator,
      predicate: (error, context, failedWhereTokens): boolean =>
        context instanceof Parser.SoqlWhereExprContext &&
        ((context.childCount >= 2 &&
          context.getChild(1) instanceof ErrorNode &&
          (context.getChild(1) as ErrorNode).symbol === error.getToken()) ||
          failedWhereTokens[1]?.type === Parser.SoqlParser.IDENTIFIER)
    },
    {
      type: 'UNRECOGNIZEDCOMPAREFIELD',
      message: messages.error_unrecognizedCompareField,
      predicate: (error, context): boolean =>
        context instanceof Parser.SoqlWhereExprsContext &&
        context.childCount >= 1 &&
        context.getChild(0) instanceof ErrorNode &&
        (context.getChild(0) as ErrorNode).symbol === error.getToken()
    },
    {
      type: 'NOCOMPAREVALUE',
      message: messages.error_noCompareValue,
      predicate: (error, context, failedWhereTokens): boolean =>
        (((context instanceof Parser.SoqlLiteralValueContext &&
          context.parent instanceof Parser.SimpleWhereExprContext) ||
          (context instanceof Parser.SoqlLikeValueContext && context.parent instanceof Parser.LikeWhereExprContext)) &&
          context.childCount === 0 &&
          context.exception instanceof InputMismatchException) ||
        (context instanceof Parser.SoqlWhereExprContext &&
          context.childCount === 2 &&
          context.getChild(1).text.toLowerCase() === 'in' &&
          context.exception instanceof NoViableAltException) ||
        (context instanceof Parser.IncludesWhereExprContext &&
          context.childCount === 2 &&
          context.exception instanceof InputMismatchException) ||
        (failedWhereTokens.length === 2 && failedWhereTokens[1].type === Parser.SoqlParser.IN)
    },
    {
      type: 'NOCOMPAREOPERATOR',
      message: messages.error_noCompareOperator,
      predicate: (error, context, failedWhereTokens): boolean =>
        context instanceof Parser.SoqlWhereExprContext &&
        ((context.childCount === 1 &&
          context.getChild(0) instanceof ErrorNode &&
          (context.getChild(0) as ErrorNode).symbol !== error.getToken()) ||
          failedWhereTokens.length === 1)
    },
    {
      type: 'INCOMPLETEMULTIVALUELIST',
      message: messages.error_incompleteMultiValueList,
      predicate: (error, context, failedWhereTokens): boolean =>
        (context instanceof Parser.SoqlWhereExprContext &&
          context.childCount === 3 &&
          context.getChild(2).text === '(' &&
          context.exception instanceof NoViableAltException) ||
        (context instanceof ErrorNode &&
          (context.parent instanceof Parser.InWhereExprContext ||
            context.parent instanceof Parser.IncludesWhereExprContext)) ||
        (context instanceof Parser.SoqlLiteralValueContext &&
          context.parent instanceof Parser.SoqlLiteralValuesContext &&
          context.exception instanceof InputMismatchException) ||
        (failedWhereTokens.length === 3 &&
          failedWhereTokens[1].type === Parser.SoqlParser.IN &&
          failedWhereTokens[2].type === Parser.SoqlParser.LPAREN)
    },
    // NOTE: new known errors should go above;
    // unexpectedEOF is an EOF catch-all, make sure it is tested last
    {
      type: 'UNEXPECTEDEOF',
      message: messages.error_unexpectedEOF,
      predicate: (error, context): boolean => error.getToken()?.type === Token.EOF
    }
  ];
  /* eslint-enable @typescript-eslint/no-unused-vars */

  constructor(parseTree: ParseTree, tokenStream: TokenStream) {
    this.parseTree = parseTree;
    this.tokenStream = tokenStream;
    this.nodesWithExceptionsAndErrorNodes = [];
    this.findExceptionsAndErrorNodes(parseTree);
  }

  protected getFailedWhereTokens(error: ParserError, context?: ParseTree): Token[] {
    // The new parser can abandon a WHERE expression before adding children to its context.
    if (
      !(context instanceof Parser.SoqlWhereExprContext) ||
      context.childCount !== 0 ||
      !(context.exception instanceof NoViableAltException)
    ) {
      return [];
    }
    const startIndex = context.exception.startToken.tokenIndex;
    const endIndex = error.getToken()?.tokenIndex;
    if (startIndex < 0 || endIndex === undefined || endIndex < startIndex) {
      return [];
    }
    const tokens: Token[] = [];
    for (let index = startIndex; index <= endIndex; index++) {
      const token = this.tokenStream.get(index);
      if (token.channel === Token.DEFAULT_CHANNEL && token.type !== Token.EOF) {
        tokens.push(token);
      }
    }
    return tokens;
  }

  public identifyError(error: ParserError): ModelError {
    const context = this.matchErrorToContext(error);
    const failedWhereTokens = this.getFailedWhereTokens(error, context);
    const knownErrorMatch = this.knownErrors.find(knownError =>
      knownError.predicate(error, context, failedWhereTokens)
    );

    return knownErrorMatch
      ? {
          type: knownErrorMatch.type,
          message: knownErrorMatch.message,
          lineNumber: error.getLineNumber(),
          charInLine: error.getCharacterPositionInLine(),
          grammarRule: this.getGrammarRule(error)
        }
      : {
          type: 'UNKNOWN',
          message: error.getMessage(),
          lineNumber: error.getLineNumber(),
          charInLine: error.getCharacterPositionInLine(),
          grammarRule: this.getGrammarRule(error)
        };
  }

  protected findExceptionsAndErrorNodes(context: ParseTree): void {
    if (context instanceof ParserRuleContext && context.exception) {
      this.nodesWithExceptionsAndErrorNodes.push(context);
    }
    if (context instanceof ErrorNode) {
      this.nodesWithExceptionsAndErrorNodes.push(context);
    }
    if (context.childCount > 0) {
      for (let i = 0; i < context.childCount; i++) {
        const child = context.getChild(i);
        this.findExceptionsAndErrorNodes(child);
      }
    }
  }

  protected getGrammarRule(error: ParserError): string | undefined {
    const context = this.matchErrorToContext(error);
    if (context) {
      return context.constructor.name;
    }
    return undefined;
  }

  protected matchErrorToContext(error: ParserError): ParseTree | undefined {
    for (const node of this.nodesWithExceptionsAndErrorNodes) {
      if (node instanceof ParserRuleContext && node.exception?.getOffendingToken() === error.getToken()) {
        return node;
      }
      // ErrorNode matches if location matches (or if location is off by one character when the error is on <EOF>)
      if (
        node instanceof ErrorNode &&
        node.symbol.line === error.getLineNumber() &&
        (node.symbol.charPositionInLine === error.getCharacterPositionInLine() ||
          (node.symbol.charPositionInLine === error.getCharacterPositionInLine() - 1 &&
            error.getToken()?.type === Token.EOF))
      ) {
        return node;
      }
    }
    return undefined;
  }

  // eslint-disable-next-line class-methods-use-this
  protected hasNonErrorChildren(context: ParserRuleContext): boolean {
    if (context.childCount > 0) {
      for (let i = 0; i < context.childCount; i++) {
        const child = context.getChild(i);
        if (!(child instanceof ErrorNode)) {
          return true;
        }
      }
    }
    return false;
  }

  protected hasAncestorOfType(context: ParserRuleContext, type: any): boolean {
    if (context instanceof type) {
      return true;
    }
    if (context.parent) {
      return this.hasAncestorOfType(context.parent, type);
    }
    return false;
  }
}

/**
// If we want to use a proper Visitor:
class QueryVisitor
  extends AbstractParseTreeVisitor<void>
  implements SoqlParserVisitor<void> {
  protected defaultResult(): void {}
  visitSoqlFromExpr(ctx: Parser.SoqlFromExprContext): void {}
}
 */
class QueryListener implements SoqlParserListener {
  public query?: Query;
  public select?: Select;
  public selectExpressions: SelectExpression[] = [];
  public from?: From;
  public where?: Where;
  public with?: With;
  public groupBy?: GroupBy;
  public orderBy?: OrderBy;
  public orderByExpressions: OrderByExpression[] = [];
  public limit?: Limit;
  public offset?: Offset;
  public bind?: Bind;
  public recordTrackingType?: RecordTrackingType;
  public update?: Update;

  constructor(private readonly options: DeserializeOptions = {}) {}

  public enterSoqlFromExpr(ctx: Parser.SoqlFromExprContext): void {
    const sobjectName = ctx.identifier().text;
    const alias = ctx.soqlIdentifier();
    let as: UnmodeledSyntax | undefined;
    if (alias) {
      const safeAS = ctx.AS();
      as =
        safeAS !== undefined
          ? this.toUnmodeledSyntax(safeAS.symbol, alias.stop as Token, REASON_UNMODELED_AS)
          : this.toUnmodeledSyntax(alias.start, alias.stop as Token, REASON_UNMODELED_AS);
    }

    const safeUSING = ctx.soqlUsingClause();
    const using = safeUSING
      ? this.toUnmodeledSyntax(safeUSING.start, safeUSING.stop as Token, REASON_UNMODELED_USING)
      : undefined;
    this.from = new FromImpl(sobjectName, as, using);
  }

  // @Override
  public enterSoqlFromExprs(ctx: Parser.SoqlFromExprsContext): void {
    const fromExprContexts = ctx.getRuleContexts(Parser.SoqlFromExprContext);
    if (fromExprContexts?.length === 1) {
      const fromCtx = fromExprContexts[0];
      fromCtx.enterRule(this);
    }
  }

  public enterSoqlFromClause(ctx: Parser.SoqlFromClauseContext): void {
    if (ctx.tryGetRuleContext(0, Parser.SoqlFromExprsContext)) {
      ctx.soqlFromExprs().enterRule(this);
    }
  }

  public enterSoqlSelectExprs(ctx: Parser.SoqlSelectExprsContext): void {
    const exprContexts = ctx.getRuleContexts(Parser.SoqlSelectExprContext);
    exprContexts.forEach(exprContext => {
      // normally we would want to exprContext.enterRule(this) and delegate to
      // other functions but the antr4-tool's typescript definitions are not
      // perfect for listeners; workaround by type-checking
      if (exprContext instanceof Parser.SoqlSelectColumnExprContext) {
        const fieldCtx = exprContext.soqlField();
        const field = this.toField(fieldCtx);
        if (field instanceof UnmodeledSyntaxImpl) {
          this.selectExpressions.push(
            this.toUnmodeledSyntax(exprContext.start, exprContext.stop as Token, field.reason)
          );
        } else {
          let alias: UnmodeledSyntax | undefined;
          const aliasCtx = exprContext.soqlAlias();
          if (aliasCtx) {
            alias = this.toUnmodeledSyntax(aliasCtx.start, aliasCtx.stop as Token, REASON_UNMODELED_ALIAS);
          }
          this.selectExpressions.push(new FieldSelectionImpl(field, alias));
        }
      } else if (
        exprContext instanceof Parser.SoqlSelectInnerQueryExprContext &&
        this.options.preserveNestedSelectExpressions
      ) {
        const aliasCtx = exprContext.soqlAlias();
        const alias = aliasCtx
          ? this.toUnmodeledSyntax(aliasCtx.start, aliasCtx.stop as Token, REASON_UNMODELED_ALIAS)
          : undefined;
        this.selectExpressions.push(new SubquerySelectionImpl(this.toInnerQuery(exprContext.soqlInnerQuery()), alias));
      } else if (
        exprContext instanceof Parser.SoqlSelectTypeofExprContext &&
        this.options.preserveNestedSelectExpressions
      ) {
        const typeOfCtx = exprContext.soqlTypeofExpr();
        const aliasCtx = exprContext.soqlAlias();
        const alias = aliasCtx
          ? this.toUnmodeledSyntax(aliasCtx.start, aliasCtx.stop as Token, REASON_UNMODELED_ALIAS)
          : undefined;
        const whens = typeOfCtx.soqlWhenExpr().map(when => ({
          typeName: when.soqlWhenOperand().identifier().text,
          fields: when.soqlResultExpr().map(result => result.soqlIdentifier().text)
        }));
        const elseFields = typeOfCtx
          .soqlElseExpr()
          ?.soqlResultExpr()
          .map(result => result.soqlIdentifier().text);
        this.selectExpressions.push(
          new TypeofSelectionImpl(typeOfCtx.soqlTypeofOperand().soqlIdentifier().text, whens, elseFields, alias)
        );
      } else {
        // not a modeled case
        const reason =
          exprContext instanceof Parser.SoqlSelectInnerQueryExprContext
            ? REASON_UNMODELED_SEMIJOIN
            : exprContext instanceof Parser.SoqlSelectTypeofExprContext
              ? REASON_UNMODELED_TYPEOF
              : exprContext instanceof Parser.SoqlSelectDistanceExprContext
                ? REASON_UNMODELED_DISTANCE
                : REASON_UNMODELED_SELECT;
        this.selectExpressions.push(this.toUnmodeledSyntax(exprContext.start, exprContext.stop as Token, reason));
      }
    });
  }

  public enterSoqlLimitClause(ctx: Parser.SoqlLimitClauseContext): void {
    let value;
    if (ctx.soqlIntegerValue()) {
      const valueString = ctx.soqlIntegerValue().text;
      value = parseInt(valueString, 10);
    }
    if (typeof value === 'number' && !isNaN(value)) {
      this.limit = new LimitImpl(value);
    }
  }

  public enterSoqlOrderByClause(ctx: Parser.SoqlOrderByClauseContext): void {
    ctx.soqlOrderByClauseExprs().enterRule(this);
    this.orderBy = new OrderByImpl(this.orderByExpressions);
  }

  public enterSoqlOrderByClauseExprs(ctx: Parser.SoqlOrderByClauseExprsContext): void {
    const exprContexts = ctx.getRuleContexts(Parser.SoqlOrderByClauseExprContext);
    exprContexts.forEach(exprContext => {
      if (exprContext instanceof Parser.SoqlOrderByClauseExprContext) {
        const obCtx = exprContext;
        const fieldCtx = obCtx.soqlOrderByClauseField();
        const field = this.toOrderByField(fieldCtx);
        const order = obCtx.ASC() ? Order.Ascending : obCtx.DESC() ? Order.Descending : undefined;
        const nullsOrder = obCtx.FIRST() ? NullsOrder.First : obCtx.LAST() ? NullsOrder.Last : undefined;
        this.orderByExpressions.push(new OrderByExpressionImpl(field, order, nullsOrder));
      }
    });
  }

  public enterSoqlWhereClause(ctx: Parser.SoqlWhereClauseContext): void {
    let condition = this.exprsToCondition(ctx.soqlWhereExprs());
    // The listener already builds the full condition tree. By default we collapse
    // anything that isn't a simple AND/OR group to unmodeled syntax so the legacy
    // builder keeps its flat shape; opt-in callers keep the real tree.
    if (!this.options.preserveComplexWhereGroups && !SoqlModelUtils.isSimpleGroup(condition)) {
      condition = this.toUnmodeledSyntax(
        ctx.soqlWhereExprs().start,
        ctx.soqlWhereExprs().stop as Token,
        REASON_UNMODELED_COMPLEXGROUP
      );
    }
    this.where = new WhereImpl(condition);
  }

  public enterSoqlInnerQuery(ctx: Parser.SoqlInnerQueryContext): void {
    const selectCtx = ctx.soqlSelectClause();
    if (selectCtx) {
      // normally we would want to selectCtx.enterRule(this) and delegate to
      // other functions but the antr4-tool's typescript definitions are not
      // perfect for listeners; workaround by type-checking
      if (selectCtx instanceof Parser.SoqlSelectExprsClauseContext) {
        selectCtx.soqlSelectExprs().enterRule(this);
        this.select = new SelectExprsImpl(this.selectExpressions);
      } else if (selectCtx instanceof Parser.SoqlSelectCountClauseContext) {
        this.select = new SelectCountImpl();
      } else {
        // no selections
        this.select = new SelectExprsImpl([]);
      }
    }
    const fromCtx = ctx.soqlFromClause();
    if (fromCtx) {
      fromCtx.enterRule(this);
    }

    const whereCtx = ctx.soqlWhereClause();
    if (whereCtx) {
      whereCtx.enterRule(this as ParseTreeListener);
    }
    const withCtx = ctx.soqlWithClause();
    if (withCtx) {
      this.with = this.toUnmodeledSyntax(withCtx.start, withCtx.stop as Token, REASON_UNMODELED_WITH);
    }
    const groupByCtx = ctx.soqlGroupByClause();
    if (groupByCtx) {
      this.groupBy = this.toUnmodeledSyntax(groupByCtx.start, groupByCtx.stop as Token, REASON_UNMODELED_GROUPBY);
    }
    const orderByCtx = ctx.soqlOrderByClause();
    if (orderByCtx) {
      orderByCtx.enterRule(this);
    }
    const limitCtx = ctx.soqlLimitClause();
    if (limitCtx) {
      limitCtx.enterRule(this);
    }
    const offsetCtx = ctx.soqlOffsetClause();
    if (offsetCtx) {
      this.offset = this.toUnmodeledSyntax(offsetCtx.start, offsetCtx.stop as Token, REASON_UNMODELED_OFFSET);
    }
    const bindCtx = ctx.soqlBindClause();
    if (bindCtx) {
      this.bind = this.toUnmodeledSyntax(bindCtx.start, bindCtx.stop as Token, REASON_UNMODELED_BIND);
    }
    const recordTrackingTypeCtx = ctx.soqlRecordTrackingType();
    if (recordTrackingTypeCtx) {
      this.recordTrackingType = this.toUnmodeledSyntax(
        recordTrackingTypeCtx.start,
        recordTrackingTypeCtx.stop as Token,
        REASON_UNMODELED_RECORDTRACKING
      );
    }
    const updateCtx = ctx.soqlUpdateStatsClause();
    if (updateCtx) {
      this.update = this.toUnmodeledSyntax(updateCtx.start, updateCtx.stop as Token, REASON_UNMODELED_UPDATE);
    }
  }

  public enterSoqlQuery(ctx: Parser.SoqlQueryContext): void {
    const innerCtx = ctx.soqlInnerQuery();
    innerCtx.enterRule(this);
    this.query = new QueryImpl(
      this.select,
      this.from,
      this.where,
      this.with,
      this.groupBy,
      this.orderBy,
      this.limit,
      this.offset,
      this.bind,
      this.recordTrackingType,
      this.update
    );
  }

  public getQuery(): Query | undefined {
    return this.query;
  }

  // eslint-disable-next-line class-methods-use-this
  public toUnmodeledSyntax(start: Token, stop: Token, reason: UnmodeledSyntaxReason): UnmodeledSyntax {
    if (!stop && start) {
      // some error states can cause this situation
      stop = start;
    }
    if (stop.stopIndex < start.startIndex) {
      // EOF token can cause this situation
      return new UnmodeledSyntaxImpl('', reason);
    }

    const text = (start.inputStream as CharStream).getText(Interval.of(start.startIndex, stop.stopIndex));
    return new UnmodeledSyntaxImpl(text, reason);
  }

  protected toOrderByField(ctx: Parser.SoqlOrderByClauseFieldContext): Field {
    let result: Field;
    if (ctx instanceof Parser.SoqlOrderByColumnExprContext) {
      const fieldCtx = ctx.soqlField();
      result = this.toField(fieldCtx);
    } else {
      result = this.toUnmodeledSyntax(ctx.start, ctx.stop as Token, REASON_UNMODELED_DISTANCE);
    }

    return result;
  }

  protected toField(ctx: Parser.SoqlFieldContext): Field {
    let result: Field;
    const isFunctionRef = ctx.text.includes('(');
    result = isFunctionRef
      ? this.toUnmodeledSyntax(ctx.start, ctx.stop as Token, REASON_UNMODELED_FUNCTIONREFERENCE)
      : new FieldRefImpl(ctx.text);
    return result;
  }

  // eslint-disable-next-line class-methods-use-this
  protected toCompareOperator(ctx: Parser.SoqlComparisonOperatorContext): ConditionOperator {
    let operator = ConditionOperator.Equals;
    switch (ctx.text) {
      case '=': {
        operator = ConditionOperator.Equals;
        break;
      }
      case '!=': {
        operator = ConditionOperator.NotEquals;
        break;
      }
      case '<>': {
        operator = ConditionOperator.AlternateNotEquals;
        break;
      }
      case '>': {
        operator = ConditionOperator.GreaterThan;
        break;
      }
      case '<': {
        operator = ConditionOperator.LessThan;
        break;
      }
      case '>=': {
        operator = ConditionOperator.GreaterThanOrEqual;
        break;
      }
      case '<=': {
        operator = ConditionOperator.LessThanOrEqual;
        break;
      }
    }
    return operator;
  }

  protected toCompareValues(ctx: ParserRuleContext | undefined): CompareValue[] {
    if (!ctx) {
      return [];
    }
    const literalCtxs = ctx.getRuleContexts(Parser.SoqlLiteralValueContext);
    return literalCtxs.map(literalCtx => this.toCompareValue(literalCtx));
  }

  protected toCompareValue(ctx: ParserRuleContext): CompareValue {
    if (ctx instanceof Parser.SoqlColonExprLiteralValueContext || ctx instanceof Parser.SoqlColonLikeValueContext) {
      return this.toUnmodeledSyntax(ctx.start, ctx.stop as Token, REASON_UNMODELED_COLONEXPRESSION);
    }
    return this.toLiteral(ctx);
  }

  // eslint-disable-next-line class-methods-use-this
  protected toLiteral(ctx: ParserRuleContext): Literal {
    if (ctx instanceof Parser.SoqlLiteralLiteralValueContext) {
      ctx = ctx.soqlLiteral();
    }
    if (ctx instanceof Parser.SoqlLiteralCommonLiteralsContext) {
      ctx = ctx.soqlCommonLiterals();
    }
    if (
      ctx instanceof Parser.SoqlDateLiteralContext ||
      ctx instanceof Parser.SoqlDateTimeLiteralContext ||
      ctx instanceof Parser.SoqlTimeLiteralContext ||
      ctx instanceof Parser.SoqlFixedRangeDateFormulaLiteralContext ||
      ctx instanceof Parser.SoqlVariableRangeDateFormulaLiteralContext
    ) {
      return new LiteralImpl('DATE', ctx.text);
    } else if (ctx instanceof Parser.SoqlNumberLiteralContext) {
      return new LiteralImpl('NUMBER', ctx.text);
    } else if (ctx instanceof Parser.SoqlNullLiteralContext) {
      return new LiteralImpl('NULL', ctx.text);
    } else if (ctx instanceof Parser.SoqlBooleanLiteralContext) {
      return new LiteralImpl('BOOLEAN', ctx.text);
    } else if (ctx instanceof Parser.SoqlMultiCurrencyContext) {
      return new LiteralImpl('CURRENCY', ctx.text);
    }
    return new LiteralImpl('STRING', ctx.text);
  }

  protected exprsToCondition(ctx: Parser.SoqlWhereExprsContext): Condition {
    let condition: Condition;
    if (ctx instanceof Parser.SoqlWhereAndOrExprContext) {
      const andOrExprCtx = ctx;
      const left = this.exprToCondition(andOrExprCtx.soqlWhereExpr());
      let andOr: AndOr;
      let right: Condition | undefined;
      const andCtx = andOrExprCtx.soqlAndWhere();
      const orCtx = andOrExprCtx.soqlOrWhere();
      if (andCtx) {
        andOr = AndOr.And;
        const andExprs = andCtx.getRuleContexts(Parser.SoqlWhereExprContext);
        const conds = andExprs.map(expr => this.exprToCondition(expr));
        while (conds.length > 0) {
          const next = conds.pop();
          if (next) {
            right = right ? new AndOrConditionImpl(next, andOr, right) : next;
          }
        }
        condition = right ? new AndOrConditionImpl(left, andOr, right) : left;
      } else if (orCtx) {
        andOr = AndOr.Or;
        const orExprs = orCtx.getRuleContexts(Parser.SoqlWhereExprContext);
        const conds = orExprs.map(expr => this.exprToCondition(expr));
        while (conds.length > 0) {
          const next = conds.pop();
          if (next) {
            right = right ? new AndOrConditionImpl(next, andOr, right) : next;
          }
        }
        condition = right ? new AndOrConditionImpl(left, andOr, right) : left;
      } else {
        condition = left;
      }
    } else if (ctx instanceof Parser.SoqlWhereNotExprContext) {
      condition = new NotConditionImpl(this.exprToCondition(ctx.soqlWhereExpr()));
    } else {
      // empty clause
      condition = new UnmodeledSyntaxImpl('', REASON_UNMODELED_EMPTYCONDITION);
    }
    return condition;
  }

  protected exprToCondition(ctx: Parser.SoqlWhereExprContext): Condition {
    let reason = REASON_UNMODELED_EMPTYCONDITION;
    if (ctx instanceof Parser.NestedWhereExprContext) {
      const nested = this.exprsToCondition(ctx.soqlWhereExprs());
      return new NestedConditionImpl(nested);
    } else if (ctx instanceof Parser.SimpleWhereExprContext) {
      const field = this.toField(ctx.soqlField());
      const operator = this.toCompareOperator(ctx.soqlComparisonOperator());
      const value = this.toCompareValue(ctx.soqlLiteralValue());
      return new FieldCompareConditionImpl(field, operator, value);
    } else if (ctx instanceof Parser.LikeWhereExprContext) {
      const field = this.toField(ctx.soqlField());
      const operator = ConditionOperator.Like;
      const value = this.toCompareValue(ctx.soqlLikeValue());
      return new FieldCompareConditionImpl(field, operator, value);
    } else if (ctx instanceof Parser.IncludesWhereExprContext) {
      const field = this.toField(ctx.soqlField());
      const opCtx = ctx.soqlIncludesOperator();
      const operator = opCtx.EXCLUDES() ? ConditionOperator.Excludes : ConditionOperator.Includes;
      const values = this.toCompareValues(ctx.tryGetRuleContext(0, Parser.SoqlLiteralValuesContext));
      return new IncludesConditionImpl(field, operator, values);
    } else if (ctx instanceof Parser.InWhereExprContext) {
      const field = this.toField(ctx.soqlField());
      const opCtx = ctx.soqlInOperator();
      const operator = opCtx.NOT() ? ConditionOperator.NotIn : ConditionOperator.In;
      const values = this.toCompareValues(ctx.tryGetRuleContext(0, Parser.SoqlLiteralValuesContext));
      return new InListConditionImpl(field, operator, values);
    } else if (ctx instanceof Parser.CalculatedWhereExprContext) {
      reason = REASON_UNMODELED_CALCULATEDCONDITION;
    } else if (ctx instanceof Parser.DistanceWhereExprContext) {
      reason = REASON_UNMODELED_DISTANCECONDITION;
    } else if (ctx instanceof Parser.InWhereExprForColonExprContext) {
      reason = REASON_UNMODELED_INCOLONEXPRESSIONCONDITION;
    } else if (ctx instanceof Parser.InWhereExprWithSemiJoinContext) {
      if (this.options.preserveNestedSelectExpressions) {
        const operator = ctx.soqlInOperator().NOT() ? ConditionOperator.NotIn : ConditionOperator.In;
        return new InSubqueryConditionImpl(
          this.toField(ctx.soqlField()),
          operator,
          this.toSemiJoinQuery(ctx.soqlSemiJoin())
        );
      }
      reason = REASON_UNMODELED_INSEMIJOINCONDITION;
    }
    return this.toUnmodeledSyntax(ctx.start, ctx.stop as Token, reason);
  }

  protected toInnerQuery(ctx: Parser.SoqlInnerQueryContext): Query {
    const listener = new QueryListener(this.options);
    ctx.enterRule(listener);
    return listener.toQuery();
  }

  protected toSemiJoinQuery(ctx: Parser.SoqlSemiJoinContext): Query {
    const listener = new QueryListener(this.options);
    const field = listener.toField(ctx.soqlField());
    listener.select = new SelectExprsImpl([new FieldSelectionImpl(field)]);
    ctx.soqlFromClause().enterRule(listener);
    const whereCtx = ctx.soqlWhereClause();
    if (whereCtx) whereCtx.enterRule(listener);
    const withCtx = ctx.soqlWithClause();
    if (withCtx)
      listener.with = listener.toUnmodeledSyntax(withCtx.start, withCtx.stop as Token, REASON_UNMODELED_WITH);
    return listener.toQuery();
  }

  protected toQuery(): Query {
    return new QueryImpl(
      this.select,
      this.from,
      this.where,
      this.with,
      this.groupBy,
      this.orderBy,
      this.limit,
      this.offset,
      this.bind,
      this.recordTrackingType,
      this.update
    );
  }
}
