/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { ResolvedPackageInfo, ToolingTestClass } from '../testDiscovery/schemas';
import type { TestResult } from '@salesforce/vscode-services/v2';
import * as Array from 'effect/Array';
import * as Effect from 'effect/Effect';
import { pipe } from 'effect/Function';
import * as Option from 'effect/Option';
import { isNotUndefined } from 'effect/Predicate';
import * as Ref from 'effect/Ref';
import * as vscode from 'vscode';
import type { URI } from 'vscode-uri';
import { LOCAL_NAMESPACE_KEY, UNPACKAGED_PACKAGE_ID, UNPACKAGED_PACKAGE_KEY } from '../constants';
import { nls } from '../messages';
import {
  createClassId,
  createMethodId,
  createNamespaceId,
  createPackageId,
  getTestName,
  isMethod
} from '../utils/testItemUtils';
import { getFullClassName } from '../utils/toolingTestClassHelpers';

/**
 * A test class grouped by full name, with one or more Tooling API entries (e.g. from multiple discovery runs).
 * entries is non-empty so entries[0] is safe.
 */
type ClassEntry = {
  fullClassName: string;
  entries: Array.NonEmptyReadonlyArray<ToolingTestClass>;
};

/**
 * Tree of test classes: namespace key → package key → list of class entries.
 * Used to build the Test Explorer hierarchy (Namespace → Package → Class → Method).
 */
type NamespacePackageStructure = Map<string, Map<string, ClassEntry[]>>;

/**
 * Builds a map from Apex class ID to namespace prefix for the given test classes.
 * Used when resolving package membership (e.g. InstalledSubscriberPackage fallback in subscriber orgs).
 */
export const buildClassIdToNamespace = (apexClasses: ToolingTestClass[]): Map<string, Option.Option<string>> =>
  new Map(apexClasses.flatMap(cls => (Option.isSome(cls.id) ? [[cls.id.value, cls.namespacePrefix] as const] : [])));

/**
 * Groups test classes by namespace and package (2GP / 1GP / unpackaged).
 * Deduplicates classes with the same full name within each package (e.g. from multiple discovery entries).
 *
 * @param apexClasses - Apex test classes from the Tooling API
 * @param classIdToPackage - Resolved package info from resolvePackage2Members
 */
export const buildNamespacePackageStructure = (
  apexClasses: ToolingTestClass[],
  classIdToPackage: Map<string, ResolvedPackageInfo>
): NamespacePackageStructure => {
  const structure = new Map<string, Map<string, ClassEntry[]>>();

  const ensureNamespace = (nsKey: string): Map<string, ClassEntry[]> => {
    const existing = structure.get(nsKey);
    if (existing) {
      return existing;
    }
    const pkMap = new Map<string, ClassEntry[]>();
    structure.set(nsKey, pkMap);
    return pkMap;
  };

  const addToPackage = (
    nsKey: string,
    pkgKey: string,
    fullClassName: string,
    entries: Array.NonEmptyReadonlyArray<ToolingTestClass>
  ): void => {
    const pkMap = ensureNamespace(nsKey);
    const existing = pkMap.get(pkgKey);
    const list = existing ?? [];
    if (!existing) {
      pkMap.set(pkgKey, list);
    }
    list.push({ fullClassName, entries });
  };

  apexClasses.forEach(cls => {
    const fullClassName = getFullClassName(cls);
    const namespaceKey = Option.match(cls.namespacePrefix, { onNone: () => LOCAL_NAMESPACE_KEY, onSome: ns => ns });
    const pkgInfo = Option.match(cls.id, { onNone: () => undefined, onSome: id => classIdToPackage.get(id) });
    const pkgKey = pkgInfo?.package2Id ?? (Option.isSome(cls.namespacePrefix) ? '1gp' : UNPACKAGED_PACKAGE_KEY);
    addToPackage(namespaceKey, pkgKey, fullClassName, Array.make(cls));
  });

  // Merge duplicate fullClassName within same package (e.g. from multiple discovery entries)
  structure.forEach(pkMap =>
    pkMap.forEach((list, pkgKey) => {
      const byFullName = new Map<string, ToolingTestClass[]>();
      list.forEach(({ fullClassName, entries }) => {
        const existing = byFullName.get(fullClassName) ?? [];
        existing.push(...entries);
        byFullName.set(fullClassName, existing);
      });
      pkMap.set(
        pkgKey,
        [...byFullName.entries()].flatMap(([fullClassName, entries]) =>
          Array.isReadonlyArrayNonEmpty(entries) ? [{ fullClassName, entries }] : []
        )
      );
    })
  );

  return structure;
};

/**
 * Returns namespace keys in display order: Local first, then others alphabetically.
 */
export const sortNamespaceKeys = (structure: NamespacePackageStructure): string[] =>
  [...structure.keys()].toSorted((a, b) =>
    a === LOCAL_NAMESPACE_KEY ? -1 : b === LOCAL_NAMESPACE_KEY ? 1 : a.localeCompare(b)
  );

/**
 * Returns package keys in display order. For the local namespace, Unpackaged is first; otherwise order is unchanged.
 */
export const getPackageKeysOrdered = (nsKey: string, packageKeys: string[]): string[] =>
  nsKey === LOCAL_NAMESPACE_KEY && packageKeys.includes(UNPACKAGED_PACKAGE_KEY)
    ? [UNPACKAGED_PACKAGE_KEY, ...packageKeys.filter(k => k !== UNPACKAGED_PACKAGE_KEY)]
    : packageKeys;

/**
 * Type guard: ensures list is non-empty and first entry has non-empty entries,
 * so getPackageLabelAndId's classEntriesList[0].entries[0] is safe.
 */
const isNonEmptyClassEntriesList = (
  list: readonly ClassEntry[] | undefined
): list is Array.NonEmptyReadonlyArray<ClassEntry> =>
  isNotUndefined(list) && Array.isReadonlyArrayNonEmpty(list) && Array.isReadonlyArrayNonEmpty(list[0].entries);

/**
 * Resolves package info for an Option-wrapped class id against the id→package map.
 * `none` id or missing map entry → `undefined`.
 */
const resolvePackageInfoForClassId = (
  id: Option.Option<string>,
  classIdToPackage: Map<string, ResolvedPackageInfo>
): ResolvedPackageInfo | undefined =>
  pipe(
    id,
    Option.flatMap(classId => Option.fromNullishOr(classIdToPackage.get(classId))),
    Option.getOrUndefined
  );

/**
 * Returns the display label and stable ID for a package node in the Test Explorer.
 * Handles unpackaged, 1GP (namespaced), and 2GP (including Unlocked suffix when applicable).
 * Requires classEntriesList to be non-empty with non-empty entries.
 */
export const getPackageLabelAndId = (
  nsKey: string,
  pkgKey: string,
  classEntriesList: Array.NonEmptyReadonlyArray<ClassEntry>,
  classIdToPackage: Map<string, ResolvedPackageInfo>
): { packageLabel: string; packageId: string } => {
  if (pkgKey === UNPACKAGED_PACKAGE_KEY) {
    return {
      packageLabel: nls.localize('test_explorer_unpackaged_metadata_label'),
      packageId: UNPACKAGED_PACKAGE_ID
    };
  }
  if (pkgKey === '1gp') {
    return {
      packageLabel: nls.localize('test_explorer_1gp_package_label', nsKey),
      packageId: createPackageId(nsKey, '1gp')
    };
  }
  const firstClass = classEntriesList[0].entries[0];
  const info = resolvePackageInfoForClassId(firstClass.id, classIdToPackage);
  const baseName = info?.packageName ?? pkgKey;
  const containerOptions = info ? info.containerOptions : Option.none();
  const packageLabel = Option.match(containerOptions, {
    onNone: () => baseName,
    onSome: option =>
      option === 'Unlocked' ? `${baseName} (Unlocked)` : nls.localize('test_explorer_managed_package_label', baseName)
  });
  return { packageLabel, packageId: createPackageId(nsKey, pkgKey) };
};

export const getClassPlacements = (classes: ToolingTestClass[], classIdToPackage: Map<string, ResolvedPackageInfo>) => {
  const structure = buildNamespacePackageStructure(classes, classIdToPackage);
  return sortNamespaceKeys(structure).flatMap(namespaceKey => {
    const packages = structure.get(namespaceKey)!;
    return getPackageKeysOrdered(namespaceKey, [...packages.keys()]).flatMap(packageKey => {
      const classesInPackage = packages.get(packageKey);
      if (!isNonEmptyClassEntriesList(classesInPackage)) return [];
      const { packageId, packageLabel } = getPackageLabelAndId(
        namespaceKey,
        packageKey,
        classesInPackage,
        classIdToPackage
      );
      return classesInPackage.map(entry => ({ ...entry, namespaceKey, packageId, packageLabel }));
    });
  });
};

type ClassItemContext = {
  controller: vscode.TestController;
  orgOnlyTag: vscode.TestTag | undefined;
  inWorkspaceTag: vscode.TestTag | undefined;
};

export type ApexClassResolution = {
  readonly uri: URI;
  readonly inWorkspace: boolean;
};

const getLocationTag = (ctx: ClassItemContext, resolution: ApexClassResolution | undefined) =>
  resolution?.inWorkspace ? ctx.inWorkspaceTag : (ctx.orgOnlyTag ?? ctx.inWorkspaceTag);

const getToolingTestMethodPosition = (method: ToolingTestClass['testMethods'][number] | undefined): vscode.Position =>
  new vscode.Position(Math.max(0, (method?.line ?? 1) - 1), Math.max(0, (method?.column ?? 1) - 1));

const getResultClassName = ({ apexClass: { name, namespacePrefix } }: TestResult['tests'][number]): string =>
  namespacePrefix ? `${namespacePrefix}.${name}` : name;

export const getResultItemId = (test: TestResult['tests'][number]): string =>
  test.methodName === undefined
    ? createClassId(getResultClassName(test))
    : createMethodId(getResultClassName(test), test.methodName);

const createMethodItem = (
  controller: vscode.TestController,
  id: string,
  name: string,
  uri: URI | undefined,
  tag: vscode.TestTag | undefined,
  position: vscode.Position
): vscode.TestItem => {
  const item = controller.createTestItem(id, name, uri);
  item.range = new vscode.Range(position, position);
  if (tag) item.tags = [tag];
  return item;
};

const findOrCreateContainer = (
  controller: vscode.TestController,
  collection: vscode.TestItemCollection,
  id: string,
  label: string
): vscode.TestItem => {
  const existing = collection.get(id);
  if (existing) return existing;
  const item = controller.createTestItem(id, label);
  collection.add(item);
  return item;
};

const removeClassItem = (controller: vscode.TestController, classItem: vscode.TestItem): void => {
  const packageItem = classItem.parent;
  if (!packageItem) return;
  const namespaceItem = packageItem.parent;
  packageItem.children.delete(classItem.id);
  if (namespaceItem && packageItem.children.size === 0) {
    namespaceItem.children.delete(packageItem.id);
    if (namespaceItem.children.size === 0) controller.items.delete(namespaceItem.id);
  }
};

const readTestItems = (classItems: ReadonlyMap<string, vscode.TestItem>) => {
  const findClass = (fullClassName: string) => classItems.get(createClassId(fullClassName));
  return {
    findClass,
    findResultItem: (test: TestResult['tests'][number]) => {
      const classItem = findClass(getResultClassName(test));
      return test.methodName === undefined ? classItem : classItem?.children.get(getResultItemId(test));
    },
    findMethodItem: (item: vscode.TestItem) =>
      item.parent && findClass(getTestName(item.parent))?.children.get(item.id),
    getClasses: (): Iterable<vscode.TestItem> => classItems.values()
  };
};

export type TestExplorerItems = ReturnType<typeof readTestItems>;

const collectMethods = (item: vscode.TestItem): (readonly [string, vscode.TestItem])[] =>
  isMethod(item.id) ? [[item.id, item]] : [...item.children].flatMap(([, child]) => collectMethods(child));

/** Prefer the run's selected methods over current tree items with the same ID. */
export const createResultLookup = (
  testsToRun: readonly vscode.TestItem[],
  findResultItem: TestExplorerItems['findResultItem']
) => {
  const selectedMethods = new Map(testsToRun.flatMap(collectMethods));
  return (test: TestResult['tests'][number]) => ({
    className: getResultClassName(test),
    item: selectedMethods.get(getResultItemId(test)) ?? findResultItem(test)
  });
};

/** The class index points into the native tree; each class's children are its method index. */
export const makeTestExplorerProjection = Effect.gen(function* () {
  const classItems = yield* Ref.make(new Map<string, vscode.TestItem>());
  const withTestItems = <A>(use: (items: TestExplorerItems) => A) =>
    Ref.get(classItems).pipe(Effect.map(items => use(readTestItems(items))));

  const addClass = (
    ctx: ClassItemContext,
    { fullClassName, entries, namespaceKey, packageId, packageLabel }: ReturnType<typeof getClassPlacements>[number],
    resolution: ApexClassResolution | undefined
  ) =>
    Ref.update(classItems, items => {
      const uri = resolution?.uri;
      const tag = getLocationTag(ctx, resolution);
      const id = createClassId(fullClassName);
      const classItem = ctx.controller.createTestItem(id, entries[0].name, uri);
      if (tag) classItem.tags = [tag];

      Array.dedupe(entries.flatMap(entry => (entry.testMethods ?? []).map(m => m.name))).forEach(methodName => {
        const position = getToolingTestMethodPosition(entries[0].testMethods?.find(m => m.name === methodName));
        classItem.children.add(
          createMethodItem(ctx.controller, createMethodId(fullClassName, methodName), methodName, uri, tag, position)
        );
      });

      const previous = items.get(id);
      const namespaceItem = findOrCreateContainer(
        ctx.controller,
        ctx.controller.items,
        createNamespaceId(namespaceKey),
        getNamespaceDisplayLabel(namespaceKey)
      );
      const packageItem = findOrCreateContainer(ctx.controller, namespaceItem.children, packageId, packageLabel);
      packageItem.children.add(classItem);
      if (previous && previous.parent !== packageItem) removeClassItem(ctx.controller, previous);
      return items.set(id, classItem);
    });

  const removeClass = (controller: vscode.TestController, fullClassName: string) =>
    Ref.update(classItems, items => {
      const classItem = items.get(createClassId(fullClassName));
      if (classItem) {
        removeClassItem(controller, classItem);
        items.delete(classItem.id);
      }
      return items;
    });

  const updateMethods = (
    ctx: ClassItemContext,
    classItem: vscode.TestItem,
    discoveredClass: ToolingTestClass,
    resolution: ApexClassResolution | undefined
  ): void => {
    const fullClassName = getTestName(classItem);
    const uri = resolution?.uri ?? classItem.uri;
    const tag = getLocationTag(ctx, resolution);
    // Tooling API is authoritative for which methods are tests. Keep retained items and order by source line.
    const methods = new Map(
      (discoveredClass.testMethods ?? []).map(method => [method.name, getToolingTestMethodPosition(method)])
    );
    classItem.children.replace(
      [...methods]
        .toSorted(([, a], [, b]) => a.line - b.line)
        .map(([name, position]) => {
          const id = createMethodId(fullClassName, name);
          const item = classItem.children.get(id);
          if (!item) return createMethodItem(ctx.controller, id, name, uri, tag, position);
          item.range = new vscode.Range(position, position);
          return item;
        })
    );

    // Update class tags if workspace presence changed (URI is readonly on TestItem).
    if (resolution?.inWorkspace && ctx.inWorkspaceTag && !classItem.tags.includes(ctx.inWorkspaceTag)) {
      classItem.tags = [ctx.inWorkspaceTag];
    }
  };

  return {
    addClass,
    removeClass,
    updateMethods,
    withTestItems,
    clear: Ref.update(classItems, () => new Map())
  };
});

/**
 * Returns the display label for a namespace node. Local namespace is localized; others use the key as-is.
 */
export const getNamespaceDisplayLabel = (nsKey: string): string =>
  nsKey === LOCAL_NAMESPACE_KEY ? nls.localize('test_explorer_local_namespace_label') : nsKey;
