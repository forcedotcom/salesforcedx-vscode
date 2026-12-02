/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Array from 'effect/Array';
import * as Either from 'effect/Either';
import * as Option from 'effect/Option';
import { isString, isUndefined } from 'effect/Predicate';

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
const readTrivia = (source: string, index: number): Either.Either<number | undefined, string> => {
  if (index >= source.length) return Either.right(undefined);
  if (/\s/.test(source[index])) return Either.right(index + 1);
  if (!startsComment(source, index)) return Either.right(undefined);
  if (source[index + 1] === '/') {
    const lineEnd = source.indexOf('\n', index + 2);
    return Either.right(lineEnd < 0 ? source.length : lineEnd + 1);
  }
  const end = source.indexOf('*/', index + 2);
  return end < 0 ? Either.left('Unterminated Aura comment.') : Either.right(end + 2);
};

/** Locate structured data after whitespace/comments without interpreting a legacy CSV payload. */
export const auraLiteralContentStart = (source: string): Either.Either<number, string> =>
  Either.all(
    Array.unfold<number | undefined, Either.Either<number, string>>(0, index => {
      if (isUndefined(index)) return Option.none();
      const trivia = readTrivia(source, index);
      if (Either.isLeft(trivia)) return Option.some([Either.left(trivia.left), undefined]);
      return isUndefined(trivia.right)
        ? Option.some([Either.right(index), undefined])
        : Option.some([Either.right(trivia.right), trivia.right]);
    })
  ).pipe(Either.map(indices => indices.at(-1) ?? 0));
const readEscape = (source: string, start: number): Either.Either<{ value: string; end: number }, string> => {
  const character = source[start + 1];
  if (character === 'u') {
    const digits = source.slice(start + 2, start + 6);
    return /^[\da-fA-F]{4}$/.test(digits)
      ? Either.right({ value: String.fromCharCode(Number.parseInt(digits, 16)), end: start + 6 })
      : Either.left('Expected four hexadecimal digits after \\u.');
  }
  const value = escapes.get(character);
  return isUndefined(value)
    ? Either.left('Unknown or incomplete Aura string escape.')
    : Either.right({ value, end: start + 2 });
};
const readToken = (
  source: string,
  start: number,
  quote?: string
): Either.Either<{ value: string; end: number }, string> => {
  const parts = Array.unfold<number | undefined, string | Either.Either<number, string>>(start, index => {
    if (isUndefined(index)) return Option.none();
    if (index >= source.length)
      return Option.some([
        isUndefined(quote) ? Either.right(index) : Either.left('Unterminated Aura string.'),
        undefined
      ]);
    const character = source[index];
    if (character === quote) return Option.some([Either.right(index + 1), undefined]);
    if (isUndefined(quote) && (/[\s{}[\],:'"]/.test(character) || startsComment(source, index)))
      return Option.some([Either.right(index), undefined]);
    if (!isUndefined(quote) && character === '\n')
      return Option.some([Either.left('Unterminated Aura string.'), undefined]);
    if (character === '\\') {
      const escaped = readEscape(source, index);
      return Either.isLeft(escaped)
        ? Option.some([Either.left(escaped.left), undefined])
        : Option.some([escaped.right.value, escaped.right.end]);
    }
    return Option.some([character, index + 1]);
  });
  const end = parts.find((part): part is Either.Either<number, string> => !isString(part));
  return isUndefined(end)
    ? Either.left('Incomplete Aura token.')
    : end.pipe(Either.map(position => ({ value: parts.filter(isString).join(''), end: position })));
};

/** Scan data tokens without evaluating JavaScript; decode escapes exactly once, then let native JSON validate structure. */
export const normalizeAuraLiteral = (source: string, quoteNumbers = false): Either.Either<string, string> => {
  const scanned = Array.unfold<number | undefined, Either.Either<string, string>>(0, index => {
    if (isUndefined(index) || index >= source.length) return Option.none();
    const character = source[index];
    const trivia = readTrivia(source, index);
    if (Either.isLeft(trivia)) return Option.some([Either.left(trivia.left), undefined]);
    if (!isUndefined(trivia.right)) return Option.some([Either.right(''), trivia.right]);
    if (/[{}[\],:]/.test(character)) return Option.some([Either.right(character), index + 1]);
    const quoted = character === '"' || character === "'";
    const token = readToken(source, quoted ? index + 1 : index, quoted ? character : undefined);
    return Either.isLeft(token)
      ? Option.some([Either.left(token.left), undefined])
      : Option.some([Either.right(quoted ? JSON.stringify(token.right.value) : token.right.value), token.right.end]);
  });
  return Either.all(scanned).pipe(
    Either.map(values => values.filter(value => value.length > 0)),
    Either.map(tokens =>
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
