/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { NamespaceInfo, TestItem } from '../tests/apiTypes.js';
import { ApexClassId } from '@salesforce/effect-schemas/ids';
import * as Effect from 'effect/Effect';
import * as Match from 'effect/Match';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import {
  AmbiguousApexSelectionSchema,
  AmbiguousFlowSelectionSchema,
  ApexClassIdSelectionSchema,
  ApexClassSelectionSchema,
  ApexMethodSelectionSchema,
  type DottedName,
  FlowClassSelectionSchema,
  FlowMethodSelectionSchema,
  type ResolvedTestSelection,
  type TestSelection,
  QualifiedNameSchema,
  UnqualifiedNameSchema
} from './schema/testSelection.js';

const flowTestingPrefix = 'FlowTesting.';

/** Splits a fully-qualified name once, preserving any suffix such as a method name. */
export const parseDottedName = (value: string): DottedName => {
  const dot = value.indexOf('.');
  if (dot === -1) return UnqualifiedNameSchema.make({ name: value });
  const [name, ...suffix] = value.slice(dot + 1).split('.');
  return QualifiedNameSchema.make({ namespace: value.slice(0, dot), name, suffix });
};

const ambiguousApexSelection = (namespace: string, name: string, className: string) =>
  AmbiguousApexSelectionSchema.make({
    namespace,
    classCandidate: ApexClassSelectionSchema.make({ className, namespace }),
    methodCandidate: ApexMethodSelectionSchema.make({ className: namespace, method: name })
  });

const parseApexSelection = (test: string): TestSelection =>
  Match.value(parseDottedName(test)).pipe(
    Match.tagsExhaustive({
      UnqualifiedName: ({ name }) =>
        Schema.is(ApexClassId)(name)
          ? ApexClassIdSelectionSchema.make({ classId: name })
          : ApexClassSelectionSchema.make({ className: name }),
      QualifiedName: ({ namespace, name, suffix }) =>
        Match.value({ namespace, suffix }).pipe(
          Match.when(
            ({ namespace: candidate }) => candidate.length === 0,
            () => ApexClassSelectionSchema.make({ className: test })
          ),
          Match.when(
            ({ suffix: methods }) => methods.length === 1,
            () =>
              ApexMethodSelectionSchema.make({
                className: `${namespace}.${name}`,
                method: suffix[0],
                namespace
              })
          ),
          Match.orElse(() => ambiguousApexSelection(namespace, name, test))
        )
    })
  );

const parseFlowSelection = (test: string): TestSelection =>
  Match.value(parseDottedName(test.slice(flowTestingPrefix.length))).pipe(
    Match.tagsExhaustive({
      UnqualifiedName: ({ name }) => FlowClassSelectionSchema.make({ className: `${flowTestingPrefix}${name}` }),
      QualifiedName: ({ namespace, name, suffix }) =>
        Match.value(suffix.length).pipe(
          Match.when(1, () =>
            FlowMethodSelectionSchema.make({
              className: `${flowTestingPrefix}${namespace}.${name}`,
              method: suffix[0],
              namespace: `${flowTestingPrefix}${namespace}`
            })
          ),
          Match.orElse(() =>
            AmbiguousFlowSelectionSchema.make({
              namespace,
              classCandidate: FlowClassSelectionSchema.make({ className: test }),
              methodCandidate: FlowMethodSelectionSchema.make({
                className: `${flowTestingPrefix}${namespace}`,
                method: name
              })
            })
          )
        )
    })
  );

/** Parses selection syntax without guessing whether a two-part name is a namespace or method. */
export const parseTestSelection = (test: string): TestSelection =>
  test.toLowerCase().startsWith(flowTestingPrefix.toLowerCase()) ? parseFlowSelection(test) : parseApexSelection(test);

/** Resolves namespace-versus-method candidates using the org's namespace records. */
export const resolveTestSelection =
  (namespaceInfos: Effect.Effect<readonly NamespaceInfo[]>) =>
  (selection: TestSelection): Effect.Effect<ResolvedTestSelection> =>
    Match.value(selection).pipe(
      Match.tagsExhaustive({
        AmbiguousApex: ({ namespace, classCandidate, methodCandidate }) =>
          namespaceInfos.pipe(
            Effect.map(infos => (infos.some(info => info.namespace === namespace) ? classCandidate : methodCandidate))
          ),
        AmbiguousFlow: ({ namespace, classCandidate, methodCandidate }) =>
          namespaceInfos.pipe(
            Effect.map(infos =>
              Option.match(Option.fromNullishOr(infos.find(info => info.namespace === namespace)), {
                onNone: () => methodCandidate,
                onSome: namespaceInfo =>
                  FlowClassSelectionSchema.make({
                    className: classCandidate.className,
                    ...(!namespaceInfo.installedNs && { namespace: `${flowTestingPrefix}${namespace}` })
                  })
              })
            )
          ),
        ApexClassId: selection => Effect.succeed(selection),
        ApexClass: selection => Effect.succeed(selection),
        ApexMethod: selection => Effect.succeed(selection),
        FlowClass: selection => Effect.succeed(selection),
        FlowMethod: selection => Effect.succeed(selection)
      })
    );

/** Converts a resolved selection to the shape consumed by the Apex test runner. */
export const testItemFromSelection = (selection: ResolvedTestSelection): TestItem =>
  Match.value(selection).pipe(
    Match.tagsExhaustive({
      ApexClassId: ({ classId }) => ({ classId }),
      ApexClass: ({ className }) => ({ className }),
      ApexMethod: ({ className, method }) => ({ className, testMethods: [method] }),
      FlowClass: ({ className, namespace }) => ({ className, ...(namespace && { namespace }) }),
      FlowMethod: ({ className, method, namespace }) => ({
        className,
        testMethods: [method],
        ...(namespace && { namespace })
      })
    })
  );
