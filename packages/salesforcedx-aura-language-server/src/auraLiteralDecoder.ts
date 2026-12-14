/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Array from 'effect/Array';
import * as Option from 'effect/Option';
import { isString, isUndefined } from 'effect/Predicate';
import * as Result from 'effect/Result';

// JsonStreamReader.readEscapedChar/readString, shared by both quote styles and unquoted identifiers.
// https://github.com/forcedotcom/aura/blob/779ffdcc715565d3b961becd28aa163d289557aa/aura-util/src/main/java/org/auraframework/util/json/JsonStreamReader.java
const escapes = new Map([
  ['"', '"'],
  ["'", "'"],
  ['\\', '\\'],
  ['/', '/'],
  ['b', '\b'],
  ['f', '\f'],
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
  ['0', '\0'],
  ['v', '\v']
]);
const startsComment = (source: string, index: number) =>
  source[index] === '/' && (source[index + 1] === '/' || source[index + 1] === '*');
// The only trivia reader: token scanning and structured-array dispatch share these exact boundaries/errors.
const readTrivia = (source: string, index: number): Result.Result<number | undefined, string> => {
  if (index >= source.length) return Result.succeed(undefined);
  if (/\s/.test(source[index])) return Result.succeed(index + 1);
  if (!startsComment(source, index)) return Result.succeed(undefined);
  if (source[index + 1] === '/') {
    const lineEnd = source.indexOf('\n', index + 2);
    return Result.succeed(lineEnd < 0 ? source.length : lineEnd + 1);
  }
  const end = source.indexOf('*/', index + 2);
  return end < 0 ? Result.fail('Unterminated Aura comment.') : Result.succeed(end + 2);
};

/** Locate structured data after whitespace/comments without interpreting a legacy CSV payload. */
export const auraLiteralContentStart = (source: string): Result.Result<number, string> =>
  Result.all(
    Array.unfold<number | undefined, Result.Result<number, string>>(0, index => {
      if (isUndefined(index)) return Option.none();
      const trivia = readTrivia(source, index);
      if (Result.isFailure(trivia)) return Option.some([Result.fail(trivia.failure), undefined]);
      return isUndefined(trivia.success)
        ? Option.some([Result.succeed(index), undefined])
        : Option.some([Result.succeed(trivia.success), trivia.success]);
    })
  ).pipe(Result.map(indices => indices.at(-1) ?? 0));
const readEscape = (source: string, start: number): Result.Result<{ value: string; end: number }, string> => {
  const character = source[start + 1];
  if (character === 'u') {
    const digits = source.slice(start + 2, start + 6);
    return /^[\da-fA-F]{4}$/.test(digits)
      ? Result.succeed({ value: String.fromCharCode(Number.parseInt(digits, 16)), end: start + 6 })
      : Result.fail('Expected four hexadecimal digits after \\u.');
  }
  const value = escapes.get(character);
  return isUndefined(value)
    ? Result.fail('Unknown or incomplete Aura string escape.')
    : Result.succeed({ value, end: start + 2 });
};
const readToken = (
  source: string,
  start: number,
  quote?: string
): Result.Result<{ value: string; end: number }, string> => {
  const parts = Array.unfold<number | undefined, string | Result.Result<number, string>>(start, index => {
    if (isUndefined(index)) return Option.none();
    if (index >= source.length)
      return Option.some([
        isUndefined(quote) ? Result.succeed(index) : Result.fail('Unterminated Aura string.'),
        undefined
      ]);
    const character = source[index];
    if (character === quote) return Option.some([Result.succeed(index + 1), undefined]);
    if (isUndefined(quote) && (/[\s{}[\],:'"]/.test(character) || startsComment(source, index)))
      return Option.some([Result.succeed(index), undefined]);
    if (!isUndefined(quote) && character === '\n')
      return Option.some([Result.fail('Unterminated Aura string.'), undefined]);
    if (character === '\\') {
      const escaped = readEscape(source, index);
      return Result.isFailure(escaped)
        ? Option.some([Result.fail(escaped.failure), undefined])
        : Option.some([escaped.success.value, escaped.success.end]);
    }
    return Option.some([character, index + 1]);
  });
  const end = parts.find((part): part is Result.Result<number, string> => !isString(part));
  return isUndefined(end)
    ? Result.fail('Incomplete Aura token.')
    : end.pipe(Result.map(position => ({ value: parts.filter(isString).join(''), end: position })));
};

/** Scan data tokens without evaluating JavaScript; decode escapes exactly once, then let native JSON validate structure. */
export const normalizeAuraLiteral = (source: string, quoteNumbers = false): Result.Result<string, string> => {
  const scanned = Array.unfold<number | undefined, Result.Result<string, string>>(0, index => {
    if (isUndefined(index) || index >= source.length) return Option.none();
    const character = source[index];
    const trivia = readTrivia(source, index);
    if (Result.isFailure(trivia)) return Option.some([Result.fail(trivia.failure), undefined]);
    if (!isUndefined(trivia.success)) return Option.some([Result.succeed(''), trivia.success]);
    if (/[{}[\],:]/.test(character)) return Option.some([Result.succeed(character), index + 1]);
    const quoted = character === '"' || character === "'";
    const token = readToken(source, quoted ? index + 1 : index, quoted ? character : undefined);
    return Result.isFailure(token)
      ? Option.some([Result.fail(token.failure), undefined])
      : Option.some([
          Result.succeed(quoted ? JSON.stringify(token.success.value) : token.success.value),
          token.success.end
        ]);
  });
  return Result.all(scanned).pipe(
    Result.map(values => values.filter(value => value.length > 0)),
    Result.map(tokens =>
      tokens
        .map((token, position) => {
          if (!token.startsWith('"') && tokens[position + 1] === ':') return JSON.stringify(token);
          if (/^[+-]?(?:\d|\.\d)/.test(token))
            return quoteNumbers
              ? JSON.stringify(token)
              : token
                  .replace(/^\+/, '')
                  .replace(/^(-?)\./, '$10.')
                  .replace(/\.(?=[eE]|$)/, '.0');
          if (token === ',' && ['}', ']'].includes(tokens[position + 1])) return '';
          return token;
        })
        .join(' ')
    )
  );
};
