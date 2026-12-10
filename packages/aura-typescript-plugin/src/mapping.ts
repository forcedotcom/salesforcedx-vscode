/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as EffectArray from 'effect/Array';
import * as Option from 'effect/Option';
import { isUndefined } from 'effect/Predicate';
import type ts from 'typescript/lib/tsserverlibrary.js';
import {
  contextFunctionName,
  toSourceSpan,
  containsVirtualFileMarker,
  type AuraVirtualFile
} from './createAuraVirtualFile.js';

const isLink = (value: ts.SymbolDisplayPart): value is ts.JSDocLinkDisplayPart => 'target' in value;

export const createSourceMapping = (virtualFiles: readonly AuraVirtualFile[]) => {
  const virtualFileFor = (file: string) => virtualFiles.find(entry => entry.fileName === file);
  const fileName = (file: string) => virtualFileFor(file)?.sourceFileName ?? file;
  const span = (file: string) => (value: ts.TextSpan) =>
    containsVirtualFileMarker(file)
      ? Option.flatMap(Option.fromNullishOr(virtualFileFor(file)), entry => toSourceSpan(entry)(value))
      : Option.some(value);
  const optionalSpan =
    (file: string) =>
    (value: ts.TextSpan | undefined): Option.Option<ts.TextSpan | undefined> =>
      isUndefined(value) ? Option.some(undefined) : span(file)(value);
  const text = (value: string) =>
    virtualFiles.reduce(
      (result, entry) =>
        result
          .replaceAll(entry.fileName, entry.sourceFileName)
          .replaceAll(entry.fileName.replace(/\.js$/, ''), entry.sourceFileName)
          .replaceAll(
            entry.fileName.slice(entry.fileName.lastIndexOf('/') + 1),
            entry.sourceFileName.slice(entry.sourceFileName.lastIndexOf('/') + 1)
          )
          .replaceAll(
            entry.fileName.slice(entry.fileName.lastIndexOf('/') + 1).replace(/\.js$/, ''),
            entry.sourceFileName.slice(entry.sourceFileName.lastIndexOf('/') + 1)
          ),
      value
    );
  const documentSpan = <A extends ts.DocumentSpan>(value: A): Option.Option<A> =>
    Option.all({
      textSpan: span(value.fileName)(value.textSpan),
      contextSpan: optionalSpan(value.fileName)(value.contextSpan),
      originalTextSpan: optionalSpan(value.originalFileName ?? value.fileName)(value.originalTextSpan),
      originalContextSpan: optionalSpan(value.originalFileName ?? value.fileName)(value.originalContextSpan)
    }).pipe(
      Option.map(mapped => ({
        ...value,
        ...mapped,
        fileName: fileName(value.fileName),
        ...('name' in value && typeof value.name === 'string' ? { name: text(value.name) } : {}),
        ...('containerName' in value && typeof value.containerName === 'string'
          ? { containerName: text(value.containerName) }
          : {}),
        ...(!isUndefined(value.originalFileName) ? { originalFileName: fileName(value.originalFileName) } : {})
      }))
    );
  const displayParts = (
    values: ts.SymbolDisplayPart[] | undefined
  ): Option.Option<ts.SymbolDisplayPart[] | undefined> =>
    isUndefined(values)
      ? Option.some(undefined)
      : Option.all(
          values.map(value =>
            isLink(value)
              ? documentSpan(value.target).pipe(Option.map(target => ({ ...value, text: text(value.text), target })))
              : Option.some({ ...value, text: text(value.text) })
          )
        ).pipe(Option.filter(parts => parts.every(part => !containsVirtualFileMarker(part.text))));
  const signatureDocumentation = (values: ts.SymbolDisplayPart[] | undefined) => {
    const unmappableLinks = new Set(
      values?.flatMap((part, index) => (isLink(part) && Option.isNone(documentSpan(part.target)) ? [index] : []))
    );
    // TypeScript emits a link as opening marker, target, optional label, closing marker.
    return displayParts(
      values?.flatMap((part, index) => {
        if (unmappableLinks.has(index)) {
          const label = values[index + 1];
          return [{ kind: 'text', text: label?.kind === 'linkText' ? label.text : part.text }];
        }
        if (
          (unmappableLinks.has(index - 1) && (part.kind === 'linkText' || part.kind === 'link')) ||
          (part.kind === 'link' &&
            (unmappableLinks.has(index + 1) ||
              (values[index - 1]?.kind === 'linkText' && unmappableLinks.has(index - 2))))
        ) {
          return [];
        }
        return [part];
      })
    );
  };
  const tags = (
    values: ts.JSDocTagInfo[] | undefined,
    mapText = displayParts
  ): Option.Option<ts.JSDocTagInfo[] | undefined> =>
    isUndefined(values)
      ? Option.some(undefined)
      : Option.all(
          values.map(value => mapText(value.text).pipe(Option.map(mappedText => ({ ...value, text: mappedText }))))
        );
  const changes = (values: ts.FileTextChanges[]) =>
    Option.all(
      values.map(value =>
        value.isNewFile === true && containsVirtualFileMarker(value.fileName)
          ? Option.none()
          : Option.all(
              value.textChanges.map(change =>
                containsVirtualFileMarker(change.newText)
                  ? Option.none()
                  : span(value.fileName)(change.span).pipe(Option.map(mappedSpan => ({ ...change, span: mappedSpan })))
              )
            ).pipe(Option.map(textChanges => ({ ...value, fileName: fileName(value.fileName), textChanges })))
      )
    );
  const codeAction = <A extends ts.CodeAction>(value: A): Option.Option<A> =>
    changes(value.changes).pipe(
      Option.filter(() => !containsVirtualFileMarker(JSON.stringify(value.commands ?? []))),
      Option.map(mappedChanges => ({ ...value, changes: mappedChanges, description: text(value.description) }))
    );
  const quickInfo = (file: string) => (value: ts.QuickInfo) =>
    Option.all({
      textSpan: span(file)(value.textSpan),
      displayParts: displayParts(value.displayParts),
      documentation: displayParts(value.documentation),
      tags: tags(value.tags)
    }).pipe(Option.map(mapped => ({ ...value, ...mapped })));
  const details = (value: ts.CompletionEntryDetails) =>
    Option.all({
      displayParts: displayParts(value.displayParts),
      documentation: displayParts(value.documentation),
      source: displayParts(value.source),
      sourceDisplay: displayParts(value.sourceDisplay),
      tags: tags(value.tags)
    }).pipe(
      Option.map(mapped => ({
        ...value,
        ...mapped,
        displayParts: mapped.displayParts ?? [],
        codeActions: value.codeActions?.flatMap(action => Option.toArray(codeAction(action)))
      }))
    );
  const signature = (file: string) => (value: ts.SignatureHelpItems) =>
    // TypeScript walks outward to the synthetic identity call between real calls.
    // Its argument span can map, but the call itself is not source assistance.
    value.items.some(item =>
      item.prefixDisplayParts.some(part => part.kind === 'functionName' && part.text === contextFunctionName)
    )
      ? Option.none()
      : Option.all({
          applicableSpan: span(file)(value.applicableSpan),
          items: Option.all(
            value.items.map(item =>
              Option.all({
                prefixDisplayParts: displayParts(item.prefixDisplayParts),
                suffixDisplayParts: displayParts(item.suffixDisplayParts),
                separatorDisplayParts: displayParts(item.separatorDisplayParts),
                documentation: signatureDocumentation(item.documentation),
                tags: tags(item.tags, signatureDocumentation),
                parameters: Option.all(
                  item.parameters.map(parameter =>
                    Option.all({
                      displayParts: displayParts(parameter.displayParts),
                      documentation: signatureDocumentation(parameter.documentation)
                    }).pipe(
                      Option.map(mapped => ({
                        ...parameter,
                        ...mapped,
                        displayParts: mapped.displayParts ?? [],
                        documentation: mapped.documentation ?? []
                      }))
                    )
                  )
                )
              }).pipe(
                Option.map(mapped => ({
                  ...item,
                  ...mapped,
                  prefixDisplayParts: mapped.prefixDisplayParts ?? [],
                  suffixDisplayParts: mapped.suffixDisplayParts ?? [],
                  separatorDisplayParts: mapped.separatorDisplayParts ?? [],
                  documentation: mapped.documentation ?? [],
                  tags: mapped.tags ?? []
                }))
              )
            )
          )
        }).pipe(Option.map(mapped => ({ ...value, ...mapped })));
  return {
    virtualFileFor,
    fileName,
    span,
    optionalSpan,
    text,
    documentSpan,
    displayParts,
    tags,
    changes,
    codeAction,
    quickInfo,
    details,
    signature
  };
};

export const uniqueSpans = <A extends ts.DocumentSpan>(values: readonly A[]) =>
  EffectArray.dedupeWith(
    values,
    (value, other) =>
      other.fileName === value.fileName &&
      other.textSpan.start === value.textSpan.start &&
      other.textSpan.length === value.textSpan.length
  );
