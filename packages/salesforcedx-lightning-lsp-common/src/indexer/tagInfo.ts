/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { type Location } from 'vscode-languageserver';
import { type ClassMember } from '../decorators';
import { attributeMarkdown, type AttributeInfo } from './attributeInfo';

type TagType = 'STANDARD' | 'SYSTEM' | 'CUSTOM';

// Type definition for TagInfo data structure
export type TagInfo = {
  file: string | null;
  type: TagType;
  lwc: boolean;
  attributes: AttributeInfo[];
  location?: Location;
  documentation?: string;
  name?: string;
  namespace?: string;
  properties?: ClassMember[];
  methods?: ClassMember[];
};

// Utility function to get hover information
export const getHover = (tagInfo: TagInfo, hideComponentLibraryLink?: boolean): string | null => {
  const link =
    hideComponentLibraryLink || tagInfo.type === 'CUSTOM' ? '' : `${getComponentLibraryLink(tagInfo.name)}\n`;
  const attributes = tagInfo.attributes.map(info => `${attributeMarkdown(info)}\n`).join('');
  const methods = tagInfo.methods?.filter(m => m.decorator === 'api') ?? [];
  const methodsMarkdown =
    methods.length > 0
      ? `${tagInfo.documentation}\n### Methods\n${methods.map(info => `${getMethodMarkdown(info)}\n`).join('')}`
      : '';
  return `${tagInfo.documentation}\n${link}### Attributes\n${attributes}${methodsMarkdown}`;
};

// Utility function to get component library link
export const getComponentLibraryLink = (name: TagInfo['name']): string =>
  `[View in Component Library](https://developer.salesforce.com/docs/component-library/bundle/${name})`;

// Utility function to get method markdown
const getMethodMarkdown = (method: ClassMember): string => {
  if (method.name && method.doc) {
    return `* **${method.name}()**: ${method.doc}`;
  }

  if (method.name) {
    return `* **${method.name}()**`;
  }

  return '';
};
