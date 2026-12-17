/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Effect from 'effect/Effect';
import * as os from 'node:os';
import { env, UIKind } from 'vscode';

export const isInternalUser = (uiKindString: string | undefined): string | undefined => {
  if (uiKindString !== 'Desktop') return undefined;
  return (os.hostname() ?? '').endsWith('internal.salesforce.com') ? 'true' : 'false';
};

const getCPUs = (): string => {
  const cpus = os.cpus();
  return cpus[0] ? `${cpus[0].model}(${cpus.length} x ${cpus[0].speed})` : 'unknown';
};

const desktopSpanAttributes = Effect.sync(() => {
  if (env?.uiKind !== UIKind.Desktop) return {};
  return {
    'common.isInternal': isInternalUser('Desktop'),
    'common.platformversion': os.release().replace(/^(\d+)(\.\d+)?(\.\d+)?(.*)/, '$1$2$3'),
    'common.systemmemory': `${(os.totalmem() / (1024 * 1024 * 1024)).toFixed(2)} GB`,
    'common.cpus': getCPUs()
  };
}).pipe(Effect.cached, Effect.runSync);

export const getDesktopSpanAttributes = () => Effect.runSync(desktopSpanAttributes);
