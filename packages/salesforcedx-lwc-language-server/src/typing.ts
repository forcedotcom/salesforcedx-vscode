/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Arr from 'effect/Array';
import * as Effect from 'effect/Effect';
import { Xml } from 'effect/encoding';
import * as Match from 'effect/Match';
import { isString } from 'effect/Predicate';
import * as Stream from 'effect/Stream';
import * as path from 'node:path';

const metaRegex = new RegExp(/(?<name>[\w.-]+)\.(?<type>\w.+)-meta$/);

const getModulePath = (type: string, name: string): string =>
  Match.value(type).pipe(
    Match.when('asset', () => `@salesforce/contentAssetUrl/${name}`),
    Match.when('resource', () => `@salesforce/resourceUrl/${name}`),
    Match.when('messageChannel', () => `@salesforce/messageChannel/${name}__c`),
    Match.when('customLabel', () => `@salesforce/label/c.${name}`),
    Match.orElse(() => {
      // eslint-disable-next-line functional/no-throw-statements -- getDeclaration accepts a Typing from callers and rejects unsupported types synchronously.
      throw new Error(`${type} not supported`);
    })
  );

const declaration = (type: string, name: string): string => `declare module "${getModulePath(type, name)}" {
    var ${name}: string;
    export default ${name};
}`;

// Type definition for Typing data structure
export type Typing = {
  type: string;
  name: string;
  fileName: string;
};

// Allowed types constant
const ALLOWED_TYPES: string[] = ['asset', 'resource', 'messageChannel', 'customLabel'];

// Factory function to create Typing objects
export const createTyping = (attributes: { type: string; name: string }): Typing => {
  if (!ALLOWED_TYPES.includes(attributes.type)) {
    const errorMessage: string = `Cannot create a Typing with "${attributes.type}" type. Must be one of [${ALLOWED_TYPES.toString()}]`;
    // eslint-disable-next-line functional/no-throw-statements -- createTyping and fromMeta synchronously reject invalid metadata types.
    throw new Error(errorMessage);
  }

  return {
    type: attributes.type,
    name: attributes.name,
    fileName: `${attributes.name}.${attributes.type}.d.ts`
  };
};

// Utility function to create Typing from meta filename
export const fromMeta = (metaFilename: string): Typing => {
  const parsedPath = path.parse(metaFilename);
  const { name, type } = metaRegex.exec(parsedPath.name)?.groups ?? { name: '', type: '' };
  return createTyping({ name, type });
};

// Utility function to generate declarations from custom labels
export const declarationsFromCustomLabels = (xmlDocument: string | Buffer): Promise<string> => {
  // Preserve support for leading whitespace before the XML declaration.
  const xml = xmlDocument.toString().trimStart();
  if (xml.length === 0) {
    return Promise.resolve('');
  }

  return Stream.make(xml).pipe(
    Stream.pipeThroughChannel(Xml.decodeString({ namespaces: 'strict' })),
    Stream.pipeThroughChannel(Xml.elements(['{*}CustomLabels', '{*}labels', '{*}fullName'])),
    Stream.map(({ children }) => declaration('customLabel', Arr.filter(children, isString).join(''))),
    Stream.intersperse('\n'),
    Stream.mkString,
    Effect.runPromise
  );
};

// Utility function to get declaration for a Typing object
export const getDeclaration = (typing: Typing): string => declaration(typing.type, typing.name);
