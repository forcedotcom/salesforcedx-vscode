/*
 * Copyright (c) 2021, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import type { CodeCoverageResult, PerClassCoverage } from './apiTypes';
import type { ApexOperationError, ApexResponseDecodeError } from '../effect/schema/errors';
import type { Connection } from '@salesforce/core';
import * as Effect from 'effect/Effect';
import * as Result from 'effect/Result';
import * as Schema from 'effect/Schema';
import { getAggregateCodeCoverage, getOrgWideCoverage, getPerClassCodeCoverage } from '../effect/codeCoverage';
import { ApexClassOrTriggerIdSchema } from '../effect/schema/coverage';
import { ApexClassId } from '../effect/schema/salesforceId';

const runCoverage = async <A>(
  operation: Effect.Effect<A, ApexOperationError | ApexResponseDecodeError>
): Promise<A> => {
  const result = await operation.pipe(Effect.result, Effect.runPromise);
  // Preserve plain Promise rejection messages rather than exposing a FiberFailure prefix to CLI callers.
  if (Result.isFailure(result)) {
    const message = result.failure.message.includes('CoverageLineCount')
      ? 'Coverage line counts must be non-negative integers'
      : result.failure.message;
    throw new Error(message);
  }
  return result.success;
};

/** Promise adapter; retrieval and normalization belong to the Effect API. */
export class CodeCoverage {
  constructor(public readonly connection: Connection) {}

  public async getOrgWideCoverage(): Promise<string> {
    return runCoverage(getOrgWideCoverage(this.connection));
  }

  public async getPerClassCodeCoverage(
    apexTestClassSet: ReadonlySet<string>
  ): Promise<Map<string, PerClassCoverage[]>> {
    const perClass = await runCoverage(
      getPerClassCodeCoverage(
        this.connection,
        new Set([...apexTestClassSet].map(id => Schema.decodeUnknownSync(ApexClassId)(id)))
      )
    );
    return new Map(
      [...perClass].map(([key, items]) => [
        key,
        items.map(item => ({
          ...item,
          apexClassOrTriggerId: String(item.apexClassOrTriggerId),
          apexTestClassId: String(item.apexTestClassId)
        }))
      ])
    );
  }

  public async getAggregateCodeCoverage(apexClassIdSet: ReadonlySet<string>): Promise<{
    codeCoverageResults: CodeCoverageResult[];
    totalLines: number;
    coveredLines: number;
  }> {
    const aggregate = await runCoverage(
      getAggregateCodeCoverage(
        this.connection,
        new Set([...apexClassIdSet].map(id => Schema.decodeUnknownSync(ApexClassOrTriggerIdSchema)(id)))
      )
    );
    return {
      ...aggregate,
      codeCoverageResults: aggregate.codeCoverageResults.map(item => ({ ...item, apexId: String(item.apexId) }))
    };
  }
}
