/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import {
  type Class,
  type ClassMethod,
  type ClassProperty,
  type ScriptFile,
  type WireDecorator,
  type LwcDecorator,
  type SourceLocation,
  type Value
} from '@lwc/metadata';

import {
  type ClassMember as InternalClassMember,
  type ClassMemberPropertyValue,
  type Location as InternalLocation
} from '@salesforce/salesforcedx-lightning-lsp-common';
import * as Match from 'effect/Match';
import * as Order from 'effect/Order';
import { isNotNull, isNotUndefined } from 'effect/Predicate';
import * as Record from 'effect/Record';
import * as Result from 'effect/Result';
import {
  type Metadata as InternalMetadata,
  type ModuleExports as InternalModuleExports,
  type ApiDecorator as InternalApiDecorator,
  type TrackDecorator as InternalTrackDecorator,
  type WireDecorator as InternalWireDecorator,
  type ApiDecoratorTarget,
  type ScalarPropertyValue,
  type TrackDecoratorTarget,
  type WireDecoratorTarget,
  type WireStaticValue
} from '../decorators/lwcDecorators';

type InternalDecorator = InternalApiDecorator | InternalTrackDecorator | InternalWireDecorator;
// This can be removed once @lwc/metadata exposes `Export` and `DataProperty` types
type LwcExport = ScriptFile['exports'][0];
type DataProperty = ClassProperty['dataProperty'];

const byMemberLocation = Order.mapInput(Order.Number, (member: InternalClassMember) => member.loc?.start.line ?? 0);
const byDecoratorLocation = <T extends { name: string }>(locations: ReadonlyMap<string, number>): Order.Order<T> =>
  Order.mapInput(Order.Number, (decorator: T) => locations.get(decorator.name) ?? 0);

const decoratorTypeMap = {
  Api: 'api',
  Track: 'track',
  Wire: 'wire'
} as const;

type DecoratorKeyType = keyof typeof decoratorTypeMap;
type DecoratorValType = (typeof decoratorTypeMap)[DecoratorKeyType];

/**
 * In the old metadata, when certain information is unavailable, the corresponding
 * key/val pair is simply omitted from the output. In order to replicate this behavior,
 * the stripKeysWithUndefinedVals helper function removes any key/val pair where the
 * value is `undefined`.
 */
const stripKeysWithUndefinedVals = <T extends Record<string, unknown>>(obj: T): T =>
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  Object.fromEntries(Object.entries(obj).filter(([, value]) => isNotUndefined(value))) as T;

const externalToInternalLoc = (ext?: SourceLocation): InternalLocation | undefined => {
  if (!ext) {
    return;
  }

  return {
    start: {
      line: ext.startLine,
      // Old metadata seems to use zero-indexed columns (ಠ_ಠ)
      column: ext.startColumn - 1
    },
    end: {
      line: ext.endLine,
      // Old metadata seems to use zero-indexed columns (ಠ_ಠ)
      column: ext.endColumn - 1
    }
  };
};

const getDecorator = (decorators: LwcDecorator[], member: ClassProperty | ClassMethod): LwcDecorator | null => {
  if (decorators.length > 0 && decorators.length > 1) {
    // eslint-disable-next-line functional/no-throw-statements -- The synchronous metadata adapter rejects unsupported decorator counts.
    throw new Error(`Unexpected number of decorators in ${member.name}: ${member.decorators.length}`);
  }
  return decorators[0] ?? null;
};

const dataPropertyToPropValue = (
  decoratorType: DecoratorValType | undefined,
  extDataProp?: DataProperty
): ClassMemberPropertyValue | undefined => {
  if (!extDataProp) {
    return;
  }
  return externalToInternalPropValue(decoratorType, extDataProp.initialValue);
};

const scalarValuePatterns = [
  { type: 'Boolean' },
  { type: 'ImportedValue' },
  { type: 'Null' },
  { type: 'Number' },
  { type: 'String' },
  { type: 'Undefined' },
  { type: 'Unresolved' }
] as const;

/**
 * This function exposes metadata related to the initialized values of decorated
 * properties. The implementation of old metadata for these initial values is
 * extremely quirky, and depends significantly on what type of decorator is applied
 * to the initialized property.
 */
const externalToInternalPropValue = (
  decoratorType: DecoratorValType | undefined,
  initialValue: Value
): ClassMemberPropertyValue | undefined =>
  Match.value(initialValue).pipe(
    Match.withReturnType<ClassMemberPropertyValue | undefined>(),
    Match.when({ type: 'Array' }, ({ value }) =>
      // Only @api includes arrays in class property metadata.
      decoratorType !== 'api'
        ? undefined
        : {
            type: 'array',
            value: value.map(el => externalToInternalPropValue(decoratorType, el)).filter(isNotUndefined)
          }
    ),
    Match.when({ type: 'Object' }, ({ value }) => ({
      type: 'object',
      // Keep object keys even when the corresponding value is omitted by the decorator rules.
      value: Object.fromEntries(
        Object.entries(value).map(([key, val]) => [key, externalToInternalPropValue(decoratorType, val)])
      )
    })),
    Match.whenOr(...scalarValuePatterns, value => externalToInternalScalarValue(decoratorType, value)),
    Match.exhaustive
  );

const wireParamToPropValue = (initialValue: Value): WireStaticValue | undefined =>
  Match.value(initialValue).pipe(
    Match.withReturnType<WireStaticValue | undefined>(),
    Match.when({ type: 'Array' }, ({ value }) => ({
      type: 'array',
      value: value.map(el => (el.type === 'ImportedValue' ? undefined : el.value))
    })),
    Match.when({ type: 'Object' }, () => ({ type: 'unresolved', value: undefined })),
    Match.whenOr(...scalarValuePatterns, value => externalToInternalScalarValue('wire', value, true)),
    Match.exhaustive
  );

const externalToInternalScalarValue = (
  decoratorType: DecoratorValType | undefined,
  initialValue: Exclude<Value, { type: 'Array' | 'Object' }>,
  isWireParam = false
): ScalarPropertyValue | undefined =>
  Match.value(initialValue).pipe(
    Match.withReturnType<ScalarPropertyValue | undefined>(),
    Match.when({ type: 'Boolean' }, ({ value }) => ({ type: 'boolean', value })),
    // Old metadata has no corresponding case for imported values.
    Match.whenOr({ type: 'ImportedValue' }, { type: 'Unresolved' }, () => ({ type: 'unresolved', value: undefined })),
    Match.when({ type: 'Null' }, () => ({ type: 'null', value: null })),
    Match.when({ type: 'Number' }, ({ value }) =>
      // Only @api and static @wire parameters include numbers.
      decoratorType !== 'api' && !isWireParam ? undefined : { type: 'number', value }
    ),
    Match.when({ type: 'String' }, ({ value }) =>
      // @track omits string values.
      decoratorType === 'track' ? undefined : { type: 'string', value }
    ),
    Match.when({ type: 'Undefined' }, () =>
      // Who knows why the old metadata treats @api differently from @wire
      // and @track here...
      decoratorType !== 'api' ? undefined : { type: 'unresolved', value: undefined }
    ),
    Match.exhaustive
  );

/**
 * This transforms information about class properties from the old to the
 * new format.
 */
const getMemberProperty = (propertyObj: ClassProperty): InternalClassMember | null => {
  if (propertyObj.decorators.length > 1) {
    // eslint-disable-next-line functional/no-throw-statements -- The synchronous metadata adapter rejects unsupported decorator counts.
    throw new Error(`LWC language server does not support multiple decorators on property ${propertyObj.name}`);
  }

  // Private properties are not included in old metadata.
  if (propertyObj.name.at(0) === '_') {
    return null;
  }

  const decorator = propertyObj.decorators[0];

  // Handle properties with no decorators (they default to undefined)
  const decoratorType = decorator ? decoratorTypeMap[decorator.type] : undefined;
  const value = dataPropertyToPropValue(
    // The old metadata represented values for @track different than those for @wire or @api.
    decoratorType,
    propertyObj.dataProperty
  );

  // Note there can only be a getter or only a setter, both are not required.
  // Use the getter if available, or the setter if there is no getter.
  const loc =
    propertyObj.propertyType === 'accessor'
      ? (propertyObj.getter ?? propertyObj.setter)?.location
      : propertyObj.dataProperty?.location;
  return stripKeysWithUndefinedVals({
    name: propertyObj.name,
    type: 'property' as const,
    value,
    decorator: decoratorType,
    doc: propertyObj.__internal__doc,
    loc: externalToInternalLoc(loc)
  });
};

/**
 * This transforms information about class methods from the old to the
 * new format.
 */
const getMemberMethod = (methodObj: ClassMethod): InternalClassMember | null => {
  if (methodObj.decorators.length > 1) {
    // eslint-disable-next-line functional/no-throw-statements -- The synchronous metadata adapter rejects unsupported decorator counts.
    throw new Error(`LWC language server does not support multiple decorators on method ${methodObj.name}`);
  }

  // Private methods are not included in old metadata.
  if (methodObj.name.at(0) === '_') {
    return null;
  }

  const decorator = methodObj.decorators[0];
  const decoratorType = decorator ? decoratorTypeMap[decorator.type] : undefined;

  return stripKeysWithUndefinedVals({
    name: methodObj.name,
    type: 'method' as const,
    decorator: decoratorType,
    doc: methodObj.__internal__doc,
    loc: externalToInternalLoc(methodObj.location)
  });
};

/**
 * This transforms information about class properties & methods from the old
 * to the new format.
 */
const getMembers = (classObj: Class): InternalClassMember[] => {
  const properties: InternalClassMember[] = classObj.properties
    .map(getMemberProperty)
    .filter((member): member is InternalClassMember => isNotNull(member));
  const methods: InternalClassMember[] = classObj.methods
    .map(getMemberMethod)
    .filter((member): member is InternalClassMember => isNotNull(member));

  // In the original metadata, the properties & methods were intermixed in the order
  // that they appeared in the component code. Since the new metadata exposes this information
  // separately, we need to combine & reorder to match the old behavior.
  const members = [...properties, ...methods];
  members.sort(byMemberLocation);
  return members;
};

const getDecoratedApiMethod = (method: ClassMethod): ApiDecoratorTarget => ({
  type: 'method',
  name: method.name
});

/**
 * Wire adapters can have params passed to them. These params take the form:
 * {
 * key: value
 * }
 *
 * The value can either be a raw string (like 'foobar') or they can reference
 * some internal Salesforce data property (like '$searchString'). The distinguishing
 * characteristic is the presence of the dollar sign.
 *
 * This function collects metadata about both types of params and returns them.
 */
const getWireParams = ({ adapterConfig }: WireDecorator) => {
  if (!adapterConfig) {
    return { staticObj: {}, params: {} };
  }
  return {
    staticObj: Record.filterMap(adapterConfig.static, ({ value }) =>
      Result.fromNullishOr(wireParamToPropValue(value), () => undefined)
    ),
    params: Record.map(adapterConfig.reactive, ({ classProperty }) => classProperty)
  };
};

const getDecoratedWiredMethod = (method: ClassMethod, decorator: WireDecorator): WireDecoratorTarget => {
  const { staticObj, params } = getWireParams(decorator);

  const adapter = {
    name: decorator.adapterId.localName,
    reference: decorator.adapterModule
  };

  return {
    type: 'method',
    name: method.name,
    static: staticObj,
    params,
    // The old LWC metadata included an 'adapter' property, which
    // is not used by lightning-language-server and is not captured in
    // the WireDecoratorTarget type. But we've captured it here so that
    // the output exactly matches that of the old LWC compiler's metadata.
    adapter
  };
};

const getDecoratedMethods = (
  methods: ClassMethod[]
): {
  wiredMethods: WireDecoratorTarget[];
  apiMethods: ApiDecoratorTarget[];
  methodLocs: Map<string, number>;
} => {
  const wiredMethods: WireDecoratorTarget[] = [];
  const apiMethods: ApiDecoratorTarget[] = [];
  const methodLocs: Map<string, number> = new Map();

  methods.forEach(method => {
    const decorator = getDecorator(method.decorators, method);
    if (!decorator) {
      return;
    }

    // This information is later used to reorder the combination of
    // methods and properties, so that the order matches their original
    // locations in the component code.
    methodLocs.set(method.name, method.location.start);

    if (decorator.type === 'Api') {
      apiMethods.push(getDecoratedApiMethod(method));
    } else if (decorator.type === 'Wire') {
      wiredMethods.push(getDecoratedWiredMethod(method, decorator));
    }
  });

  return {
    wiredMethods,
    apiMethods,
    methodLocs
  };
};

const getDecoratedApiProperty = (prop: ClassProperty): ApiDecoratorTarget =>
  stripKeysWithUndefinedVals({
    name: prop.name,
    type: 'property' as const,
    value: dataPropertyToPropValue('api', prop.dataProperty)
  });

const getDecoratedWiredProperty = (prop: ClassProperty, decorator: WireDecorator): WireDecoratorTarget => {
  const { staticObj, params } = getWireParams(decorator);

  const adapter = {
    name: decorator.adapterId.localName,
    reference: decorator.adapterModule
  };

  return {
    name: prop.name,
    type: 'property',
    static: staticObj,
    params,
    // The old LWC metadata included an 'adapter' property, which
    // is not used by lightning-language-server and is not captured in
    // the WireDecoratorTarget type. But we've captured it here so that
    // the output exactly matches that of the old LWC compiler's metadata.
    adapter
  };
};

const getDecoratedTrackedProperty = (prop: ClassProperty): TrackDecoratorTarget => ({
  name: prop.name,
  type: 'property'
});

/**
 * In the old metadata, a single location was provided for a property. However,
 * in the new metadata, either 1 or 2 locations are provided, depending whether
 * the prop is defined as a getter/setter or just a normal value. To transform
 * the new metadata into the old, we choose here which location to report as
 * the "one true location" in the old metadata format.
 */
const getPropLoc = (prop: ClassProperty): number | undefined => {
  const dataPropLoc = prop.dataProperty?.location?.start;
  const getterLoc = prop.getter?.location?.start;
  const setterLoc = prop.setter?.location?.start;
  return [dataPropLoc, getterLoc, setterLoc].toSorted()[0];
};

const getDecoratedProperties = (
  properties: ClassProperty[]
): {
  wiredProperties: WireDecoratorTarget[];
  trackedProperties: TrackDecoratorTarget[];
  apiProperties: ApiDecoratorTarget[];
  propLocs: Map<string, number>;
} => {
  const wiredProperties: WireDecoratorTarget[] = [];
  const trackedProperties: TrackDecoratorTarget[] = [];
  const apiProperties: ApiDecoratorTarget[] = [];
  const propLocs: Map<string, number> = new Map();

  properties.forEach(prop => {
    const decorator = getDecorator(prop.decorators, prop);
    if (!decorator) {
      return;
    }

    propLocs.set(prop.name, getPropLoc(prop) ?? 0);

    if (decorator.type === 'Api') {
      apiProperties.push(getDecoratedApiProperty(prop));
    } else if (decorator.type === 'Track') {
      trackedProperties.push(getDecoratedTrackedProperty(prop));
    } else if (decorator.type === 'Wire') {
      wiredProperties.push(getDecoratedWiredProperty(prop, decorator));
    }
  });

  return {
    wiredProperties,
    trackedProperties,
    apiProperties,
    propLocs
  };
};

/**
 * In the old metadata, properties and methods were intermingled in a
 * single array, in the order they appeared in the original component
 * code. However, in the new metadata, properties and methods are surfaced
 * in separate data-structures. In order to map the new metadata to the old,
 * it is necessary to combine properties & methods in a single array and
 * then re-order by their original location in the code.
 *
 * However, their original locations are not present in the output
 * data-structure. So we collect the locations separately and then correlate
 * property/method names to their locations using this Map.
 */
const sortDecorators = <T extends { name: string }>(decorators: T[], locations: Map<string, number>): T[] =>
  decorators.concat().toSorted(byDecoratorLocation(locations));

const getDecorators = (classObj: Class): InternalDecorator[] => {
  const {
    apiMethods,
    wiredMethods,
    // Note: There is no such thing as a tracked method.
    methodLocs
  } = getDecoratedMethods(classObj.methods);
  const { wiredProperties, trackedProperties, apiProperties, propLocs } = getDecoratedProperties(classObj.properties);

  const allLocations: Map<string, number> = new Map([...methodLocs, ...propLocs]);

  const wire: InternalWireDecorator | null =
    wiredMethods.length > 0 || wiredProperties.length > 0
      ? {
          type: 'wire',
          targets: sortDecorators([...wiredProperties, ...wiredMethods], allLocations)
        }
      : null;
  const track: InternalTrackDecorator | null =
    trackedProperties.length > 0
      ? {
          type: 'track',
          targets: trackedProperties
        }
      : null;
  const api: InternalApiDecorator | null =
    apiMethods.length > 0 || apiProperties.length > 0
      ? {
          type: 'api',
          targets: sortDecorators([...apiProperties, ...apiMethods], allLocations)
        }
      : null;

  return [api, wire, track].filter((decorator): decorator is InternalDecorator => isNotNull(decorator));
};

const getExports = (lwcExports: LwcExport[]): InternalModuleExports[] =>
  lwcExports.flatMap((lwcExport): InternalModuleExports | InternalModuleExports[] => {
    if (lwcExport.namedExports) {
      return lwcExport.namedExports.map(
        (namedExport): InternalModuleExports =>
          namedExport.exportedName === '*'
            ? {
                type: 'ExportAllDeclaration' as const
              }
            : {
                type: 'ExportNamedDeclaration' as const,
                value: namedExport.exportedName
              }
      );
    } else if (lwcExport.defaultExport) {
      return {
        type: 'ExportDefaultDeclaration' as const
      };
    } else {
      // eslint-disable-next-line functional/no-throw-statements -- The synchronous metadata adapter rejects unsupported export shapes.
      throw new Error('Unimplemented: no support for ExportAllDeclaration');
    }
  });

/**
 * This function accepts metadata produced by @lwc/metadata's `collectBundleMetadata`
 * function, and returns metadata in a format equivalent to that provided by
 * ancient versions of the LWC compiler. That ancient metadata is used by the
 * LWC language server to analyze code in a user's IDE.
 */
export const mapLwcMetadataToInternal = (lwcMeta: ScriptFile): InternalMetadata => {
  const { mainClass, classes } = lwcMeta;
  const mainClassObj = mainClass
    ? classes.find(classObj => classObj.id === mainClass.refId)
    : classes.length === 1
      ? classes[0]
      : undefined;

  // If we are unable to identify the main class object from the provided metadata,
  // it will not be possible calculate decorators, members, etc.
  if (!mainClassObj) {
    return {
      decorators: [],
      classMembers: [],
      exports: []
    };
  }

  const defaultExport = lwcMeta.exports.find(exp => exp.defaultExport);
  const declarationLoc = externalToInternalLoc(defaultExport?.location ?? mainClassObj.location);

  const decorators = getDecorators(mainClassObj);
  const classMembers = getMembers(mainClassObj);
  const exports = getExports(lwcMeta.exports);

  const internalMeta: InternalMetadata = {
    decorators,
    classMembers,
    declarationLoc,
    doc: (mainClassObj?.__internal__doc ?? '').trim(),
    exports
  };

  return internalMeta;
};
