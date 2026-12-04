/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { URI } from 'vscode-uri';

const parseUri = Option.liftThrowable((value: string) => URI.parse(value, true));
const NamespaceRootUriSchema = Schema.String.pipe(
  Schema.check(
    Schema.makeFilter(
      value =>
        /^[A-Za-z][A-Za-z\d+.-]*:\//.test(value) &&
        parseUri(value).pipe(
          Option.exists(uri => uri.path.startsWith('/') && uri.query.length === 0 && uri.fragment.length === 0)
        ),
      { message: 'Expected an absolute hierarchical directory URI without a query or fragment' }
    )
  )
);

/** Client-resolved namespace directories; the server never discovers project configuration. */
export const AuraMarkupConfigurationSchema = Schema.Struct({
  auraNamespaceRoots: Schema.Array(
    Schema.Struct({
      uri: NamespaceRootUriSchema,
      namespace: Schema.NonEmptyString
    })
  )
});

export type AuraMarkupConfiguration = Schema.Schema.Type<typeof AuraMarkupConfigurationSchema>;
