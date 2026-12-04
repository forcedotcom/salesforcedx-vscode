/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import { isNotUndefined, isString, isUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';
import type { Node } from 'vscode-html-languageservice';
import { attributeRule } from './attributeValueSchemas';
import { treeItemsLiteral } from './auraLiteralSchemas';

const references = new Map([
  ['lightning:progressindicator.currentStep', { tags: ['lightning:progressstep'], field: 'value', groups: [] }],
  ['lightning:tabset.selectedTabId', { tags: ['lightning:tab'], field: 'id', groups: [] }],
  ['lightning:accordion.activeSectionName', { tags: ['lightning:accordionsection'], field: 'name', groups: [] }],
  [
    'lightning:verticalnavigation.selectedItem',
    {
      tags: [
        'lightning:verticalnavigationitem',
        'lightning:verticalnavigationitemicon',
        'lightning:verticalnavigationitembadge'
      ],
      field: 'name',
      groups: ['lightning:verticalnavigationsection', 'lightning:verticalnavigationoverflow']
    }
  ]
]);

/** A documented record-form constructor requirement, distinct from either selector's type/grammar. */
export const literalOwnerRequirement = (
  tag: string,
  literals: ReadonlyMap<string, string | undefined>,
  complete: boolean
) =>
  tag.toLowerCase() === 'lightning:recordform' && complete
    ? attributeRule(
        tag,
        'fields/layoutType',
        Schema.String.pipe(
          Schema.check(
            Schema.makeFilter(() => literals.has('fields') || literals.has('layoutType'), {
              message: 'recordForm requires fields or layoutType, directly or through an own aura:set child.'
            })
          )
        )
      )
    : undefined;

/** Local references are checked only when every child and referenced name is static and the owner is complete. */
export const scopedAttributeReference =
  (decode: (value: string) => string) => (node: Node, attribute: string, complete: boolean, source: string) => {
    if (node.tag?.toLowerCase() === 'lightning:tree' && attribute === 'selectedItem' && complete) {
      const raw = node.attributes?.items;
      const parsed = isString(raw)
        ? Schema.decodeUnknownOption(treeItemsLiteral)(decode(raw.slice(1, -1)))
        : Option.none();
      if (Option.isNone(parsed)) return undefined;
      const treeNames = (items: typeof parsed.value): readonly string[] | undefined => {
        const itemGroups = items.map(item => {
          if (isUndefined(item.name) || /\{[!#]/.test(item.name)) return undefined;
          const children = treeNames(item.items ?? []);
          return isUndefined(children) ? undefined : [item.name, ...children];
        });
        return itemGroups.some(isUndefined) ? undefined : itemGroups.filter(isNotUndefined).flat();
      };
      const itemNames = treeNames(parsed.value);
      if (isUndefined(itemNames) || itemNames.length === 0) return undefined;
      return attributeRule(
        node.tag,
        attribute,
        Schema.String.pipe(
          Schema.check(
            Schema.makeFilter(value => itemNames.includes(value), {
              message: 'Expected a name present in the complete literal tree items.'
            })
          )
        )
      );
    }
    const reference = references.get(`${node.tag?.toLowerCase()}.${attribute}`);
    if (isUndefined(reference) || !complete) return undefined;
    if (node.tag?.toLowerCase() === 'lightning:accordion') {
      const multiple = node.attributes?.allowMultipleSectionsOpen;
      if (isString(multiple) && !/^(['"])false\1$/i.test(multiple)) return undefined;
    }
    const collect = (owner: Node): readonly string[] | undefined => {
      const children = owner.children;
      const gaps = [
        source.slice(owner.startTagEnd, children[0]?.start ?? owner.endTagStart),
        ...children.map((child, index) => source.slice(child.end, children[index + 1]?.start ?? owner.endTagStart))
      ];
      if (gaps.some(text => /\{[!#]/.test(text))) return undefined;
      const groups = children.map(child => {
        const tag = child.tag?.toLowerCase();
        if (isUndefined(tag)) return undefined;
        if (reference.groups.includes(tag)) {
          return collect(child);
        } else if (reference.tags.includes(tag)) {
          const raw = child.attributes?.[reference.field];
          if (!isString(raw) || !/^(['"])[\s\S]*\1$/.test(raw)) return undefined;
          const name = decode(raw.slice(1, -1));
          if (/\{[!#]/.test(name)) return undefined;
          return [name];
        } else return undefined;
      });
      return groups.some(isUndefined) ? undefined : groups.filter(isNotUndefined).flat();
    };
    const names = collect(node);
    if (isUndefined(names) || names.length === 0) return undefined;
    return attributeRule(
      node.tag ?? 'unknown',
      attribute,
      Schema.String.pipe(
        Schema.check(
          Schema.makeFilter(value => names.includes(value), {
            message: `Expected a reference to a statically declared child ${reference.field}: ${names.join(', ')}.`
          })
        )
      )
    );
  };
