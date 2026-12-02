/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { CompatibilityHost } from './compatibilityHost.js';
import type { LegacyServiceInstance, LegacyServices } from './legacyTypes.js';
import { makeLegacySdkLayerFor } from '@salesforce/vscode-services-effect-v3';
import * as Cause from 'effect/Cause';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Exit from 'effect/Exit';
import { identity } from 'effect/Function';
import * as Layer from 'effect/Layer';
import * as Logger from 'effect/Logger';
import * as Schema from 'effect/Schema';
import * as Scope from 'effect/Scope';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import { DefaultOrgInfoSchema, type DefaultOrgInfo } from './defaultOrgInfo.js';
import { completeHost, fromHostExit, makeLegacyHostOperations } from './legacyHostOperations.js';
import {
  ConfigFailureSchema,
  ConnectionFailureSchema,
  ProjectFailureSchema,
  ComponentSetFailureSchema,
  MetadataDescribeFailureSchema
} from './serviceErrors.js';
import {
  AliasService,
  ApexLogService,
  ConfigService,
  ConnectionService,
  FsService,
  ProjectService,
  ComponentSetService,
  MetadataDescribeService
} from './services.js';

class ApexLogBodyFetchError extends Schema.TaggedError<ApexLogBodyFetchError>()('ApexLogBodyFetchError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Unknown)
}) {}

class FsServiceError extends Schema.TaggedError<FsServiceError>()('FsServiceError', {
  cause: Schema.instanceOf(Error),
  message: Schema.String,
  function: Schema.String,
  filePath: Schema.String
}) {}

type LegacyBridgeServiceInstances =
  | LegacyServiceInstance<'ConnectionService'>
  | LegacyServiceInstance<'AliasService'>
  | LegacyServiceInstance<'ConfigService'>
  | LegacyServiceInstance<'ApexLogService'>
  | LegacyServiceInstance<'FsService'>
  | LegacyServiceInstance<'ProjectService'>
  | LegacyServiceInstance<'MetadataDescribeService'>
  | LegacyServiceInstance<'ComponentSetService'>;
type CreatedLegacyServices = {
  readonly services: {
    readonly SdkLayerFor: LegacyServices['SdkLayerFor'];
    readonly getSdkLayerConfigFromContext: LegacyServices['getSdkLayerConfigFromContext'];
    readonly ConnectionService: typeof ConnectionService;
    readonly AliasService: typeof AliasService;
    readonly ConfigService: typeof ConfigService;
    readonly ApexLogService: typeof ApexLogService;
    readonly FsService: typeof FsService;
    readonly ProjectService: typeof ProjectService & {
      readonly Default: Layer.Layer<LegacyServiceInstance<'ProjectService'>>;
    };
    readonly MetadataDescribeService: typeof MetadataDescribeService;
    readonly ComponentSetService: typeof ComponentSetService;
    readonly TargetOrgRef: LegacyServices['TargetOrgRef'];
    readonly prebuiltServicesDependencies: Context.Context<LegacyBridgeServiceInstances>;
    readonly prebuiltServicesLayer: Layer.Layer<LegacyBridgeServiceInstances>;
  };
  readonly dispose: () => Promise<void>;
};

const makeLegacyServices = Effect.fn('V3Compatibility.makeLegacyServices')(function* (host: CompatibilityHost) {
  const operations = yield* makeLegacyHostOperations();
  const fromHost = operations.run;
  const orgRef = yield* SubscriptionRef.make<DefaultOrgInfo>({});

  const getConnection = Effect.fn('V3Compatibility.getConnection')(function* (username?: string) {
    return yield* fromHost(
      signal => host.getConnection(username, signal),
      Schema.decodeUnknownSync(ConnectionFailureSchema)
    );
  });
  const getAliasesFromUsername = Effect.fn('V3Compatibility.getAliasesFromUsername')(function* (username: string) {
    return yield* fromHost(signal => host.getAliasesFromUsername(username, signal), identity<never>);
  });
  const getTargetOrg = Effect.fn('V3Compatibility.getTargetOrg')(function* () {
    return yield* fromHost(signal => host.getTargetOrg(signal), Schema.decodeUnknownSync(ConfigFailureSchema));
  });
  const TargetOrgRef = Effect.fn('V3Compatibility.TargetOrgRef')(function* () {
    return yield* operations.isClosed.pipe(
      Effect.flatMap(closed => (closed ? Effect.interrupt : Effect.succeed(orgRef)))
    );
  });
  const apexLogService = ApexLogService.of({
    listLogs: (limit, options) =>
      fromHost(
        signal => host.listLogs(limit, options, signal),
        error => new Cause.UnknownException(new Error(error.message))
      ),
    getLogBody: logId =>
      fromHost(
        signal => host.getLogBody(logId, signal),
        error => new ApexLogBodyFetchError({ message: error.message, cause: new Error(error.message) })
      )
  });
  const fsService = FsService.of({
    safeWriteFile: (filePath, content) =>
      fromHost(
        signal => host.safeWriteFile(filePath.toString(), content, signal),
        error =>
          new FsServiceError({
            cause: new Error(error.message),
            message: error.message,
            function: error.function ?? 'safeWriteFile',
            filePath: error.filePath ?? filePath.toString()
          })
      )
  });
  const projectService = ProjectService.of({
    getSfProject: () => fromHost(signal => host.getSfProject(signal), Schema.decodeUnknownSync(ProjectFailureSchema))
  });
  class BoundProjectService extends ProjectService {
    public static readonly Default = Layer.succeed(ProjectService, projectService);
  }
  const metadataDescribeService = MetadataDescribeService.of({
    describeCustomObject: (name, expectedOrgId) =>
      fromHost(
        signal => host.describeCustomObject(name, expectedOrgId, signal),
        Schema.decodeUnknownSync(MetadataDescribeFailureSchema)
      )
  });
  const componentSetService = ComponentSetService.of({
    getComponentSetFromProjectDirectories: options =>
      fromHost(
        signal => host.getComponentSetFromProjectDirectories(options, signal),
        Schema.decodeUnknownSync(ComponentSetFailureSchema)
      )
  });

  // Acquisition stays masked until the stop handle is registered, including startup cancellation.
  yield* Effect.acquireRelease(
    Effect.promise(() =>
      completeHost(() =>
        host.subscribeOrgChanges(snapshot =>
          Schema.decodeUnknown(DefaultOrgInfoSchema)(snapshot).pipe(
            Effect.flatMap(org =>
              operations.isClosed.pipe(
                Effect.flatMap(closed => (closed ? Effect.void : SubscriptionRef.set(orgRef, org)))
              )
            ),
            Effect.orDie,
            // This separate V3 runner cannot inherit V4's masked commit acknowledgment.
            Effect.uninterruptible,
            Effect.runPromise
          )
        )
      )
    ).pipe(Effect.flatMap(exit => fromHostExit(exit, identity<never>))),
    stop =>
      operations.close.pipe(
        Effect.ensuring(
          Effect.promise(() => completeHost(stop)).pipe(Effect.flatMap(exit => fromHostExit(exit, identity<never>)))
        )
      )
  );

  const context = Context.make(ConnectionService, ConnectionService.of({ getConnection })).pipe(
    Context.add(AliasService, AliasService.of({ getAliasesFromUsername })),
    Context.add(ConfigService, ConfigService.of({ getTargetOrg })),
    Context.add(ApexLogService, apexLogService),
    Context.add(FsService, fsService),
    Context.add(ProjectService, projectService),
    Context.add(MetadataDescribeService, metadataDescribeService),
    Context.add(ComponentSetService, componentSetService)
  );
  return {
    SdkLayerFor: makeLegacySdkLayerFor(host),
    getSdkLayerConfigFromContext: host.getSdkLayerConfigFromContext,
    ConnectionService,
    AliasService,
    ConfigService,
    ApexLogService,
    FsService,
    ProjectService: BoundProjectService,
    MetadataDescribeService,
    ComponentSetService,
    TargetOrgRef,
    prebuiltServicesDependencies: context,
    prebuiltServicesLayer: Layer.succeedContext(context).pipe(
      Layer.merge(
        Logger.replace(Logger.defaultLogger, Logger.stringLogger.pipe(Logger.map(host.redact), Logger.withConsoleLog))
      )
    )
  };
});

/** Imperative ownership boundary: close this V3 scope before disposing the owning V4 runtime. */
export const createLegacyServices = (host: CompatibilityHost, signal?: AbortSignal): Promise<CreatedLegacyServices> =>
  (signal?.aborted
    ? Effect.interrupt
    : Effect.uninterruptibleMask(restore =>
        Effect.gen(function* () {
          const scope = yield* Scope.make();
          // All concurrent/repeated disposals await the same completion, including finalizer defects.
          const close = yield* Effect.cached(Scope.close(scope, Exit.void));
          return yield* makeLegacyServices(host).pipe(
            Scope.extend(scope),
            restore,
            Effect.onExit(exit => (Exit.isFailure(exit) ? close : Effect.void)),
            Effect.map(services => ({ services, dispose: () => Effect.runPromise(close) }))
          );
        })
      )
  ).pipe(effect => Effect.runPromise(effect, { signal }));
