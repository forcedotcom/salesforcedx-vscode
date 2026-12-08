/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import type { SalesforceVSCodeServicesApi as SalesforceVSCodeServicesApiV3 } from '@salesforce/vscode-services';
import {
  ChannelService,
  ConnectionService,
  FsService,
  ProjectService,
  SettingsService,
  TargetOrgRef,
  type SalesforceVSCodeServicesApiV2
} from '@salesforce/vscode-services/v2';
import { createCompatibleConnectionServices } from '@salesforce/vscode-services-v3-compat';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as ManagedRuntime from 'effect/ManagedRuntime';
import * as Stream from 'effect/Stream';
import * as SubscriptionRef from 'effect/SubscriptionRef';
import * as vscode from 'vscode';
import { makeActivationHostLayers } from './activationHostLayers.js';
import { ActivationWatchersLayer } from './activationWatchers.js';
import { bootstrapServiceLayers } from './bootstrapLayers.js';
import { catalogServiceLayers } from './catalogLayers.js';
import { createCatalogRuntime } from './catalogRuntime.js';
import { ConnectionWatcherLayer } from './core/connectionWatchers.js';
import { LifecycleWarningsLayer } from './core/lifecycleWarningListener.js';
import { retrieveOnLoadEffect } from './core/retrieveOnLoad.js';
import { nls } from './messages/index.js';
import { annotateExtensionPackType } from './observability/extensionPackStatus.js';
import { redactSensitiveData } from './observability/redactSensitiveData.js';
import { seedTelemetryIdentities } from './observability/seedTelemetryIdentities.js';
import { ServicesSdkLayer } from './observability/spans.js';
import { OrgCatalogCloseWatcherLayer } from './orgCatalog/orgCatalogCloseWatcher.js';
import { OrgMetadataCatalogStore } from './orgCatalog/orgMetadataCatalogStore.js';
import { OrgMetadataDocumentProviderLayer } from './orgCatalog/orgMetadataDocumentProvider.js';
import { getServicesRuntime, setServicesRuntime } from './servicesRuntime.js';
import { WebFileSystemProviderLayer } from './virtualFsProvider/fileSystemSetup.js';
import { WebFileSystemProvider, WebFileSystemProviderNoopLayer } from './virtualFsProvider/webFileSystemProvider.js';
import { getErrorMessage, makeErrorHandlerServiceLayer } from './vscode/errorHandlerService.js';
import { setExtensionContext } from './vscode/extensionContext.js';
import { registerCommandWithRuntime } from './vscode/registerCommand.js';
import { runWebAuthEffect } from './vscode/runWebAuth.js';

export type SalesforceVSCodeServicesApi = SalesforceVSCodeServicesApiV3 & SalesforceVSCodeServicesApiV2;

type ActiveServices = {
  readonly deactivate: () => Promise<void>;
};

const activeServices: { value: ActiveServices | undefined } = { value: undefined };
// Build-time define must remain visible to esbuild for dead-code elimination.
// @effect-diagnostics-next-line effect/processEnv:off
const isWeb = process.env.ESBUILD_PLATFORM === 'web';

type ActivationLayer = ReturnType<typeof activationLayers>;
type ActivationRuntime = ManagedRuntime.ManagedRuntime<Layer.Success<ActivationLayer>, Layer.Error<ActivationLayer>>;

const activationEffect = (context: vscode.ExtensionContext, runtime: ActivationRuntime) =>
  Effect.gen(function* () {
    yield* ChannelService.use(channel => channel.appendToChannel('Salesforce Services extension is activating!'));

    yield* registerCommandWithRuntime(runtime)('sf.internal.showOrgMetadataCatalogState', () =>
      Effect.gen(function* () {
        const [catalogStore, fs] = yield* Effect.all([OrgMetadataCatalogStore, FsService]);
        const { orgId } = yield* TargetOrgRef.pipe(Effect.flatMap(SubscriptionRef.get));
        if (!orgId) {
          yield* Effect.sync(() => {
            void vscode.window.showInformationMessage(nls.localize('org_metadata_catalog_no_default_org'));
          });
          return;
        }
        const snapshotUri = yield* catalogStore.getSnapshotUri(orgId);
        if (!(yield* fs.fileOrFolderExists(snapshotUri))) {
          yield* Effect.sync(() => {
            void vscode.window.showInformationMessage(nls.localize('org_metadata_catalog_state_missing'));
          });
          return;
        }
        yield* fs.showTextDocument(snapshotUri, { preview: false });
      }).pipe(
        Effect.withSpan('OrgMetadataCatalog.showPersistedState'),
        Effect.catch(error =>
          Effect.sync(() => {
            void vscode.window.showErrorMessage(
              nls.localize('org_metadata_catalog_state_open_failed', getErrorMessage(error))
            );
          })
        )
      )
    );

    if (
      context.extensionMode === vscode.ExtensionMode.Development ||
      context.extensionMode === vscode.ExtensionMode.Test
    ) {
      yield* registerCommandWithRuntime(runtime)('sf.internal.testRedactingConsoleLogger', () =>
        Effect.logInfo('runtime logger test 00D000000000000!playwright-secret')
      );
    }

    yield* ProjectService.use(service => service.isSalesforceProject());
    const internalDev = yield* SettingsService.use(service => service.getInternalDev());
    yield* Effect.promise(() => vscode.commands.executeCommand('setContext', 'sf:internal_dev', internalDev));
    yield* Effect.promise(() =>
      vscode.commands.executeCommand('setContext', 'sf:code_builder_enabled', process.env.CODE_BUILDER === 'true')
    );
  }).pipe(Effect.withSpan('activation:salesforcedx-vscode-services'));

/** Subscribe before checking: manifest creation during the initial check must not be missed. */
const waitForSalesforceProject = Effect.gen(function* () {
  const project = yield* ProjectService;
  const changes = yield* Stream.toPull(project.projectConfigChanges);
  if (yield* project.isSalesforceProject()) return;
  yield* changes.pipe(Effect.andThen(project.isSalesforceProject()), Effect.repeat({ while: opened => !opened }));
}).pipe(Effect.scoped);

/** Start connections only after the owning runtime's telemetry and redaction are installed. */
const startRuntimeWork = (runtime: ActivationRuntime) => {
  runtime.runFork(
    Effect.gen(function* () {
      if (!isWeb) yield* waitForSalesforceProject;
      yield* Effect.all(
        [
          ConnectionService.use(service => service.getConnection()).pipe(Effect.catch(() => Effect.void)),
          annotateExtensionPackType,
          ...(isWeb ? [retrieveOnLoadEffect()] : [])
        ],
        { concurrency: 'unbounded', discard: true }
      );
    })
  );
};

const activationLayers = (host: ReturnType<typeof makeActivationHostLayers>) => {
  const fileSystemLayer = isWeb ? WebFileSystemProviderLayer : WebFileSystemProviderNoopLayer;
  const initializeProjectWork = Layer.build(
    Layer.mergeAll(
      ActivationWatchersLayer,
      ConnectionWatcherLayer,
      OrgCatalogCloseWatcherLayer,
      OrgMetadataDocumentProviderLayer
    )
  );
  // Keep the public API and existing project/file publishers available outside a project.
  // Only eager project work waits; once started it belongs to the normal activation scope.
  const projectWork = Layer.effectDiscard(
    Effect.gen(function* () {
      if (isWeb || (yield* ProjectService.use(project => project.isSalesforceProject()))) {
        yield* initializeProjectWork;
      } else {
        yield* waitForSalesforceProject.pipe(Effect.andThen(initializeProjectWork), Effect.forkScoped);
      }
    })
  );
  const domain = Layer.mergeAll(projectWork, LifecycleWarningsLayer).pipe(Layer.provideMerge(catalogServiceLayers));
  const errors = makeErrorHandlerServiceLayer(host.errorHandlerMessages).pipe(Layer.provideMerge(domain));
  const hosted = errors.pipe(Layer.provideMerge(host.layer));
  return ServicesSdkLayer().pipe(
    Layer.provideMerge(hosted),
    Layer.provideMerge(fileSystemLayer),
    Layer.provideMerge(bootstrapServiceLayers)
  );
};

/** Build the web filesystem first; a shared memo map gives bootstrap and the provider graph one service graph. */
export const activate = async (context: vscode.ExtensionContext): Promise<SalesforceVSCodeServicesApi> => {
  setExtensionContext(context);
  const memoMap = Layer.makeMemoMapUnsafe();
  const host = makeActivationHostLayers(context);
  const fileSystemLayer = isWeb ? WebFileSystemProviderLayer : WebFileSystemProviderNoopLayer;
  const bootstrapLayer = Layer.mergeAll(host.layer, fileSystemLayer).pipe(Layer.provideMerge(bootstrapServiceLayers));
  const bootstrapRuntime = ManagedRuntime.make(bootstrapLayer, { memoMap });

  // eslint-disable-next-line functional/no-try-statements -- VS Code activation must await bootstrap cleanup before restoring its original rejection.
  try {
    // Build-time define must remain visible to esbuild for dead-code elimination.
    // @effect-diagnostics-next-line effect/processEnv:off
    if (isWeb && process.env.ESBUILD_WEB_CONFIG) await Effect.runPromise(runWebAuthEffect());
    if (isWeb) await bootstrapRuntime.runPromise(WebFileSystemProvider);
    if (isWeb && vscode.workspace.getConfiguration('files').get<boolean>('autoSave', false)) {
      await Promise.resolve(
        vscode.workspace.getConfiguration('files').update('autoSave', 'off', vscode.ConfigurationTarget.Global)
      );
    }
    await bootstrapRuntime.runPromise(seedTelemetryIdentities());

    const layer = activationLayers(host);
    const compatible = await createCompatibleConnectionServices(async () => {
      const owner = await createCatalogRuntime(
        layer,
        redactSensitiveData,
        host.errorHandlerMessages,
        host.orgChangedMessage,
        undefined,
        memoMap
      );
      const runtime = owner.runtime;
      setServicesRuntime(runtime);
      // eslint-disable-next-line functional/no-try-statements -- Failed activation must unpublish and dispose the acquired graph before rejecting.
      try {
        await runtime.runPromise(activationEffect(context, runtime));
        startRuntimeWork(runtime);
        return owner;
      } catch (error) {
        await owner.dispose();
        // eslint-disable-next-line functional/no-throw-statements -- Preserve the original activation rejection.
        throw error;
      }
    });

    const deactivateServices = async () => {
      const runtime = await Effect.runPromise(getServicesRuntime());
      await runtime.runPromise(Effect.log('Salesforce Services extension is deactivating!'));
      await runtime.runPromise(
        ChannelService.use(channel => channel.appendToChannel('Salesforce Services extension is deactivating!'))
      );
      // eslint-disable-next-line functional/no-try-statements -- The bootstrap scope must close after owner teardown, even if it fails.
      try {
        await compatible.dispose();
      } finally {
        await bootstrapRuntime.dispose();
      }
    };
    activeServices.value = { deactivate: deactivateServices };
    const api: SalesforceVSCodeServicesApi = compatible;
    return api;
  } catch (error) {
    await bootstrapRuntime.dispose();
    // eslint-disable-next-line functional/no-throw-statements -- Preserve the original activation rejection.
    throw error;
  }
};

export const deactivate = async (): Promise<void> => {
  const active = activeServices.value;
  activeServices.value = undefined;
  if (active) await active.deactivate();
};
