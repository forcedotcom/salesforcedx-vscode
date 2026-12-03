/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { TemplateType } from '@salesforce/templates';
import {
  ApexLogService,
  ExtensionContextService,
  ExtensionContextServiceLayer,
  ErrorHandlerService,
  NotificationModeService,
  ORG_METADATA_SCHEME,
  TraceFlagItemStruct,
  UserCancellationError,
  FsService,
  ProjectService,
  MetadataDescribeService,
  ComponentSetService,
  publicServiceKeys,
  type SalesforceVSCodeServicesApiV2,
  OrgId,
  type PublicServices
} from '@salesforce/vscode-services/v2';
import type { CompatibilityHost, HostExit } from '@salesforce/vscode-services-v3-compat/host';
import * as Effect from 'effect/Effect';
import type * as Layer from 'effect/Layer';
import * as OtlpExporter from 'effect/observability/OtlpExporter';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import { createConnectionRuntime, encodeCompatibilityExit } from './core/connectionRuntime.js';
import { OrgChanges } from './core/defaultOrgRef.js';
import { makePreventOrgChanges } from './core/targetOrgGuard.js';
import { getLegacyTelemetrySender } from './observability/legacyTelemetrySender.js';
import { getLocalLogsEndpoint, getLocalTracesEnabled, getLogLevel } from './observability/localTracing.js';
import { getSdkLayerConfigFromContext } from './observability/sdkLayerConfig.js';
import { SdkLayerFor } from './observability/spans.js';
import { nodeSdkConfigurationFor } from './observability/spansNode.js';
import { webSdkConfigurationFor } from './observability/spansWeb.js';
import { clearServicesRuntime } from './servicesRuntime.js';
import { makeChannelServiceLayer } from './vscode/channelService.js';
import {
  getErrorMessage,
  makeErrorHandlerServiceLayer,
  type ErrorHandlerMessages
} from './vscode/errorHandlerService.js';
import { makeNotificationModeServiceLayer } from './vscode/notificationModeService.js';
import { registerCommandWithRuntime } from './vscode/registerCommand.js';

/** The existing owner acquires one graph; its customer Context explicitly excludes all private implementation keys. */
export const createCatalogRuntime = async <R, E = never>(
  layer: Layer.Layer<PublicServices | OrgChanges | R, E>,
  redact: CompatibilityHost['redact'],
  errorHandlerMessages: ErrorHandlerMessages,
  orgChangedMessage: (orgId: OrgId) => string,
  signal?: AbortSignal,
  memoMap?: Layer.MemoMap
) => {
  const owner = await createConnectionRuntime(layer, redact, signal, Object.values(publicServiceKeys), memoMap);
  const changes = owner.runtime.runSync(OrgChanges);
  const runCompatibility = <A, OperationError, D, Requirements extends PublicServices>(
    program: Effect.Effect<A, OperationError, Requirements>,
    input: AbortSignal,
    encode: (error: OperationError) => D
  ): Promise<HostExit<A, D>> =>
    owner.runtime.runPromiseExit(program, { signal: input }).then(exit => encodeCompatibilityExit(exit, encode));
  const host: CompatibilityHost = {
    ...owner.host,
    getSdkLayerConfigFromContext,
    getSdkConfiguration: config => {
      const minimumLogLevel = getLogLevel();
      return {
        // Build-time constant; esbuild removes the other platform's SDK/exporters.
        // @effect-diagnostics-next-line effect/processEnv:off
        ...(process.env.ESBUILD_PLATFORM === 'web'
          ? owner.runtime.runSync(webSdkConfigurationFor(config))
          : owner.runtime.runSync(nodeSdkConfigurationFor(config)).config),
        minimumLogLevel: minimumLogLevel === 'Warn' ? 'Warning' : minimumLogLevel,
        localLogsEndpoint: getLocalTracesEnabled() ? getLocalLogsEndpoint() : undefined
      };
    },
    getSfProject: input =>
      runCompatibility(
        ProjectService.use(service => service.getSfProject()),
        input,
        error => error
      ),
    getComponentSetFromProjectDirectories: (options, input) =>
      runCompatibility(
        ComponentSetService.use(service => service.getComponentSetFromProjectDirectories(options)),
        input,
        error => error
      ),
    describeCustomObject: (name, expectedOrgId, input) =>
      runCompatibility(
        MetadataDescribeService.use(service =>
          service.describeCustomObject(
            name,
            expectedOrgId === undefined ? undefined : Schema.decodeUnknownSync(OrgId)(expectedOrgId)
          )
        ),
        input,
        error => error
      ),
    listLogs: (limit, options, input) =>
      runCompatibility(
        ApexLogService.use(service =>
          service.listLogs(
            limit,
            options
              ? {
                  ...(options.userId === undefined ? {} : { userId: options.userId }),
                  ...(options.userIds === undefined ? {} : { userIds: [...options.userIds] }),
                  ...(options.operationContains === undefined ? {} : { operationContains: options.operationContains }),
                  ...(options.startTimeAfter === undefined ? {} : { startTimeAfter: options.startTimeAfter })
                }
              : undefined
          )
        ),
        input,
        error => ({ message: getErrorMessage(error) })
      ),
    getLogBody: (logId, input) =>
      runCompatibility(
        ApexLogService.use(service => service.getLogBody(logId)),
        input,
        error => ({ message: getErrorMessage(error) })
      ),
    safeWriteFile: (filePath, content, input) =>
      runCompatibility(
        FsService.use(service => service.safeWriteFile(filePath, content)),
        input,
        error => ({ message: getErrorMessage(error), function: 'safeWriteFile', filePath })
      )
  };
  const close = async (): Promise<HostExit<void, never>> => {
    await owner.runtime.runPromise(
      Effect.serviceOption(OtlpExporter.Flusher).pipe(
        Effect.flatMap(Option.match({ onNone: () => Effect.void, onSome: flusher => flusher.flush }))
      )
    );
    return owner.close();
  };
  // Exporter shutdown can use the shared runtime until its owning graph finishes disposing.
  const dispose = async () => {
    // eslint-disable-next-line functional/no-try-statements -- Clear the publication after native graph cleanup, including cleanup failure.
    try {
      return await owner.dispose();
    } finally {
      clearServicesRuntime(owner.runtime);
    }
  };
  const services = {
    ...owner.v2.services,
    ...publicServiceKeys,
    ORG_METADATA_SCHEME,
    TraceFlagItemStruct,
    UserCancellationError,
    TemplateType,
    ClearDefaultOrgRef: () => changes.clear,
    preventOrgChanges: makePreventOrgChanges(orgChangedMessage),
    ExtensionContextService,
    ExtensionContextServiceLayer,
    ErrorHandlerService,
    ChannelServiceLayer: makeChannelServiceLayer,
    ErrorHandlerServiceLayer: makeErrorHandlerServiceLayer(errorHandlerMessages),
    getErrorMessage,
    getSdkLayerConfigFromContext,
    getLegacyTelemetrySender,
    SdkLayerFor,
    registerCommandWithRuntime,
    NotificationModeService,
    NotificationModeServiceLayer: makeNotificationModeServiceLayer
  } satisfies SalesforceVSCodeServicesApiV2['v2']['services'];

  return {
    ...owner,
    host,
    close,
    dispose,
    v2: {
      services
    }
  };
};
