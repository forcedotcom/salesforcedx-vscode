/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { type Location } from 'vscode-languageserver';

export type AttributeInfo = {
  name: string;
  documentation: string;
  memberType: MemberType | undefined;
  decorator: DecoratorType | undefined;
  type: string;
  location?: Location;
  detail?: string;
};

export type MemberType = 'PROPERTY' | 'METHOD';

export type DecoratorType = 'API' | 'TRACK';

/** Attribute documentation is displayed only with a type. */
export const attributeMarkdown = ({
  name,
  type,
  documentation
}: Pick<AttributeInfo, 'name'> & Partial<Pick<AttributeInfo, 'type' | 'documentation'>>): string => {
  if (!name) return '';
  if (!type) return `* **${name}**`;
  return `* **${name}**: *${type}*${documentation ? ` ${documentation}` : ''}`;
};
