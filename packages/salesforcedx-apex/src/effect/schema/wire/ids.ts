/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as WireId from '@salesforce/effect-schemas/ids';
import * as Schema from 'effect/Schema';
import * as LocalId from '../salesforceId.js';

// Wire suffixes are stricter than user input. Keep the existing decoded brands for callers.
export const ApexClassId = WireId.ApexClassId.pipe(Schema.decodeTo(Schema.toType(LocalId.ApexClassId)));
export const ApexLogId = WireId.ApexLogId.pipe(Schema.decodeTo(Schema.toType(LocalId.ApexLogId)));
export const ApexTestQueueItemId = WireId.ApexTestQueueItemId.pipe(
  Schema.decodeTo(Schema.toType(LocalId.ApexTestQueueItemId))
);
export const ApexTestSuiteId = WireId.ApexTestSuiteId.pipe(Schema.decodeTo(Schema.toType(LocalId.ApexTestSuiteId)));
export const DebugLevelId = WireId.DebugLevelId.pipe(Schema.decodeTo(Schema.toType(LocalId.DebugLevelId)));
export const TraceFlagId = WireId.TraceFlagId.pipe(Schema.decodeTo(Schema.toType(LocalId.TraceFlagId)));
export const SalesforceId = WireId.SalesforceId.pipe(Schema.decodeTo(Schema.toType(LocalId.SalesforceId)));
export const UserId = WireId.UserId.pipe(Schema.decodeTo(Schema.toType(LocalId.UserId)));
