/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type SalesforceId } from '@salesforce/effect-schemas/branded';
import { create, type Session, update } from '@salesforce/sf-core';
import * as Effect from 'effect/Effect';
import { isNotUndefined } from 'effect/Predicate';
import * as Schema from 'effect/Schema';

const SessionIdPrefix = Schema.String.check(Schema.isStartingWith('07a'));

class UnexpectedApexDebuggerSessionIdError extends Schema.TaggedError<UnexpectedApexDebuggerSessionIdError>()(
  'UnexpectedApexDebuggerSessionIdError',
  { message: Schema.String }
) {}

export class SessionService {
  private userFilter = '';
  private requestFilter = '';
  private entryFilter = '';
  private sessionId?: SalesforceId;

  public withUserFilter(filter?: string): SessionService {
    this.userFilter = filter ?? '';
    return this;
  }

  public withRequestFilter(filter?: string): SessionService {
    this.requestFilter = filter ?? '';
    return this;
  }

  public withEntryFilter(filter?: string): SessionService {
    this.entryFilter = filter ?? '';
    return this;
  }

  public isConnected(): boolean {
    return isNotUndefined(this.sessionId);
  }

  public getSessionId(): SalesforceId | undefined {
    return this.sessionId;
  }

  public async start(session: Session): Promise<SalesforceId> {
    const sessionId = await create(session, {
      sObject: 'ApexDebuggerSession',
      tooling: true,
      fields: {
        UserIdFilter: this.userFilter,
        EntryPointFilter: this.entryFilter,
        RequestTypeFilter: this.requestFilter
      }
    }).pipe(
      Effect.map(({ id }) => id),
      Effect.filterOrFail(
        id => Schema.is(SessionIdPrefix)(id),
        id => new UnexpectedApexDebuggerSessionIdError({ message: `Unexpected ApexDebuggerSession ID: ${id}` })
      ),
      Effect.tapErrorTag('UnexpectedApexDebuggerSessionIdError', () => Effect.sync(() => this.forceStop())),
      Effect.runPromise
    );
    this.sessionId = sessionId;
    return sessionId;
  }

  public async stop(session: Session, sessionId: SalesforceId): Promise<SalesforceId> {
    const { id } = await update(session, {
      sObject: 'ApexDebuggerSession',
      tooling: true,
      recordId: sessionId,
      fields: { Status: 'Detach' }
    }).pipe(Effect.runPromise);
    this.forceStop();
    return id;
  }

  public forceStop(): void {
    this.sessionId = undefined;
  }
}
