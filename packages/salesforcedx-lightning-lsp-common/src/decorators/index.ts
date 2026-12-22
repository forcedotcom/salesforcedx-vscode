/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as Schema from 'effect/Schema';

export type ClassMember = {
  name: string;
  type: DecoratorTargetType;
  value?: ClassMemberPropertyValue;
  decorator?: string;
  doc?: string;
  loc?: Location;
};

const scalarPropertyValue = Schema.Union([
  Schema.Struct({ type: Schema.Literal('boolean'), value: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal('null'), value: Schema.Null }),
  Schema.Struct({ type: Schema.Literal('number'), value: Schema.Number }),
  Schema.Struct({ type: Schema.Literal('string'), value: Schema.String }),
  Schema.Struct({ type: Schema.Literal('unresolved'), value: Schema.Undefined })
]);

type NestedPropertyValue =
  | typeof scalarPropertyValue.Type
  | { readonly type: 'array'; readonly value: readonly NestedPropertyValue[] }
  | { readonly type: 'object'; readonly value: Readonly<Record<string, NestedPropertyValue | undefined>> };

const nestedPropertyValue = Schema.suspend((): Schema.Codec<NestedPropertyValue> => ClassMemberPropertyValueSchema);

const ClassMemberPropertyValueSchema = Schema.Union([
  ...scalarPropertyValue.members,
  Schema.Struct({ type: Schema.Literal('array'), value: Schema.Array(nestedPropertyValue) }),
  Schema.Struct({
    type: Schema.Literal('object'),
    value: Schema.Record(Schema.String, Schema.UndefinedOr(nestedPropertyValue))
  })
]);

export type ClassMemberPropertyValue = typeof ClassMemberPropertyValueSchema.Type;

export type Location = {
  start: Position;
  end: Position;
};

export type Position = {
  line: number;
  column: number;
};

export type DecoratorTargetType = DecoratorTargetProperty | DecoratorTargetMethod;
export type DecoratorTargetProperty = 'property';
export type DecoratorTargetMethod = 'method';
