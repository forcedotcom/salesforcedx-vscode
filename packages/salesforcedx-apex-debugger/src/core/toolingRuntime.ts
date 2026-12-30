/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { Sessions } from '@salesforce/sf-core';
import {
  AliasesLayer,
  DpopLayer,
  FileLockLayer,
  JwtRs256Layer,
  SandboxAffiliationsLayer,
  SdkUserAgentLayer,
  ServicesLayer,
  SfCipherLayer,
  SfdxHomeLayer,
  SfProjectLayer
} from '@salesforce/sf-core/node';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Scope from 'effect/Scope';
import { debuggerConfigLayer } from './debuggerConfig';
import { toolingHttpLayer } from './toolingHttpLayer';

export const toolingSessionsLayer = (proxyUrl?: string) =>
  Sessions.layer.pipe(
    Layer.provide([
      toolingHttpLayer(proxyUrl),
      SdkUserAgentLayer,
      ServicesLayer,
      SfCipherLayer,
      SfdxHomeLayer,
      FileLockLayer.pipe(Layer.provide(ServicesLayer)),
      JwtRs256Layer,
      DpopLayer
    ])
  );

export const makeToolingRuntime = (projectPath: string, proxyUrl?: string) =>
  ManagedRuntime.make(
    Layer.mergeAll(
      toolingSessionsLayer(proxyUrl),
      debuggerConfigLayer(projectPath),
      AliasesLayer,
      SandboxAffiliationsLayer,
      SfProjectLayer,
      ServicesLayer,
      SfCipherLayer,
      SfdxHomeLayer,
      Layer.effect(Scope.Scope, Effect.scope)
    )
  );
