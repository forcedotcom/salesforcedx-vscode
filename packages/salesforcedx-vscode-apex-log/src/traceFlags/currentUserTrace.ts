/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { DefaultOrgInfo, TraceFlagItem } from '@salesforce/vscode-services/v2';
import * as Clock from 'effect/Clock';
import * as Effect from 'effect/Effect';

export const sameTraceTarget = (left: DefaultOrgInfo, right: DefaultOrgInfo) =>
  left.orgId === right.orgId && left.userId === right.userId;

export const findActiveUserTrace = Effect.fn('ApexLog.findActiveUserTrace')(function* (
  flags: readonly TraceFlagItem[],
  userId: string
) {
  const now = yield* Clock.currentTimeMillis;
  return flags.find(
    flag =>
      (flag.logType === 'DEVELOPER_LOG' || flag.logType === 'USER_DEBUG') &&
      flag.tracedEntityId?.slice(0, 15) === userId.slice(0, 15) &&
      (flag.startDate?.getTime() ?? now) <= now &&
      flag.expirationDate.getTime() > now
  );
});
