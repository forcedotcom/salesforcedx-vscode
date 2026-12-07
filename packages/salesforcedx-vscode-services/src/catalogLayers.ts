/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Layer from 'effect/Layer';
import { ApexLogServiceLayer } from './core/apexLogService.js';
import { ApexTestServiceLayer } from './core/apexTestService.js';
import { connectionLayers } from './core/connectionLayers.js';
import { ConnectionWatcherLayer } from './core/connectionWatchers.js';
import { ExecuteAnonymousServiceLayer } from './core/executeAnonymousService.js';
import { LightningComponentServiceLayer } from './core/lightningComponentService.js';
import {
  ActiveMetadataOperationRefLayer,
  MetadataChangeNotificationServiceLayer,
  OrgMetadataCatalogChangePubSubLayer
} from './core/metadataChangeNotificationService.js';
import { MetadataDeleteServiceLayer } from './core/metadataDeleteService.js';
import { MetadataDeployServiceLayer } from './core/metadataDeployService.js';
import { MetadataDescribeServiceLayer } from './core/metadataDescribeService.js';
import { MetadataOperationNotificationsLayer } from './core/metadataOperationNotifications.js';
import { MetadataRetrieveServiceLayer } from './core/metadataRetrieveService.js';
import { projectLayers } from './core/projectLayers.js';
import { QueryServiceLayer } from './core/queryService.js';
import { SourceTrackingServiceLayer } from './core/sourceTrackingService.js';
import { TemplateServiceLayer } from './core/templateService.js';
import { TraceFlagServiceLayer } from './core/traceFlagService.js';
import { TransmogrifierServiceLayer } from './core/transmogrifierService.js';
import { OrgCatalogDocumentsLayer } from './orgCatalog/orgCatalogDocuments.js';
import { OrgCatalogInventoryLayer } from './orgCatalog/orgCatalogInventory.js';
import { OrgCatalogRemoteRetrieveLayer } from './orgCatalog/orgCatalogRemoteRetrieve.js';
import { OrgCatalogRemoteSourceLayer } from './orgCatalog/orgCatalogRemoteSource.js';
import { OrgCatalogStateLayer } from './orgCatalog/orgCatalogState.js';
import { OrgCatalogTreeProjectionLayer } from './orgCatalog/orgCatalogTreeProjection.js';
import { OrgCatalogWorkspaceLayer } from './orgCatalog/orgCatalogWorkspace.js';
import { OrgMetadataCatalogLayer } from './orgCatalog/orgMetadataCatalog.js';
import { OrgMetadataCatalogRecorderLayer } from './orgCatalog/orgMetadataCatalogRecorder.js';
import { OrgMetadataCatalogStoreLayer } from './orgCatalog/orgMetadataCatalogStore.js';
import { OrgMetadataDocumentProviderLayer } from './orgCatalog/orgMetadataDocumentProvider.js';
import { OrgMetadataShadowStoreLayer } from './orgCatalog/orgMetadataShadowStore.js';
import { OrgSemanticArtifactPersistenceLayer } from './orgCatalog/orgSemanticArtifactPersistence.js';
import { OrgSemanticArtifactStoreLayer } from './orgCatalog/orgSemanticArtifactStore.js';
import { terminalPlatformLayer } from './terminal/terminalService.js';
import { ChannelServiceLayer } from './vscode/channelService.js';
import { EditorServiceLayer } from './vscode/editorService.js';
import { ExtensionsServiceLayer } from './vscode/extensionsService.js';
import { MediaServiceLayer } from './vscode/mediaService.js';
import { PromptServiceLayer } from './vscode/prompts/promptService.js';

const connections = connectionLayers.pipe(Layer.provideMerge(ChannelServiceLayer));
const projects = projectLayers.pipe(Layer.provideMerge(connections));
const stores = Layer.mergeAll(
  OrgMetadataCatalogStoreLayer,
  OrgMetadataShadowStoreLayer,
  OrgSemanticArtifactStoreLayer,
  TransmogrifierServiceLayer,
  MetadataChangeNotificationServiceLayer,
  ActiveMetadataOperationRefLayer,
  OrgMetadataCatalogChangePubSubLayer
).pipe(Layer.provideMerge(projects));
const state = OrgCatalogStateLayer.pipe(Layer.provideMerge(stores));
const recorder = OrgMetadataCatalogRecorderLayer.pipe(Layer.provideMerge(state));
const descriptions = Layer.mergeAll(MetadataDescribeServiceLayer, OrgSemanticArtifactPersistenceLayer).pipe(
  Layer.provideMerge(recorder)
);
const tracking = SourceTrackingServiceLayer.pipe(Layer.provideMerge(descriptions));
const operationNotifications = MetadataOperationNotificationsLayer.pipe(Layer.provideMerge(tracking));
const nativeReaders = Layer.mergeAll(QueryServiceLayer, MetadataRetrieveServiceLayer).pipe(
  Layer.provideMerge(operationNotifications)
);
export const catalogReaderLayers = OrgCatalogRemoteRetrieveLayer.pipe(Layer.provideMerge(nativeReaders));
const workspaceInventory = OrgCatalogWorkspaceLayer.pipe(Layer.provideMerge(catalogReaderLayers));
const inventory = OrgCatalogInventoryLayer.pipe(Layer.provideMerge(workspaceInventory));
const catalogInventoryLayers = OrgCatalogTreeProjectionLayer.pipe(Layer.provideMerge(inventory));
const remoteDocuments = OrgCatalogRemoteSourceLayer.pipe(Layer.provideMerge(catalogInventoryLayers));
const catalogDocumentLayers = OrgCatalogDocumentsLayer.pipe(Layer.provideMerge(remoteDocuments));
export const catalogLayers = OrgMetadataCatalogLayer.pipe(Layer.provideMerge(catalogDocumentLayers));
const metadataOperations = Layer.mergeAll(
  MetadataDeployServiceLayer,
  MetadataDeleteServiceLayer,
  LightningComponentServiceLayer
).pipe(Layer.provideMerge(catalogLayers));
/** Public service implementations; project activation owns their background work separately. */
export const catalogServiceLayers = Layer.mergeAll(
  ApexLogServiceLayer,
  ApexTestServiceLayer,
  EditorServiceLayer,
  ExecuteAnonymousServiceLayer,
  ExtensionsServiceLayer,
  MediaServiceLayer,
  PromptServiceLayer,
  TemplateServiceLayer,
  TraceFlagServiceLayer,
  terminalPlatformLayer
).pipe(Layer.provideMerge(metadataOperations));

export const catalogProviderLayers = Layer.mergeAll(OrgMetadataDocumentProviderLayer, ConnectionWatcherLayer).pipe(
  Layer.provideMerge(catalogServiceLayers)
);
