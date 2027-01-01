/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { ActiveMetadataOperationRef } from './activeMetadataOperationRef.js';
import { AliasService } from './aliasService.js';
import { ApexLogService } from './apexLogService.js';
import { ApexTestService } from './apexTestService.js';
import { ChannelService } from './channelService.js';
import { ComponentSetService } from './componentSetService.js';
import { ConfigService } from './configService.js';
import { ConnectionService } from './connectionService.js';
import { EditorService } from './editorService.js';
import { ExecuteAnonymousService } from './executeAnonymousService.js';
import { FileChangePubSub } from './fileChangePubSub.js';
import { FsService } from './fsService.js';
import { HostFileWatcher } from './hostFileWatcher.js';
import { LightningComponentService } from './lightningComponentService.js';
import { MediaService } from './mediaService.js';
import { MetadataChangeNotificationService } from './metadataChangeNotificationService.js';
import { MetadataDeleteService } from './metadataDeleteService.js';
import { MetadataDeployService } from './metadataDeployService.js';
import { MetadataDescribeService } from './metadataDescribeService.js';
import { MetadataRegistryService } from './metadataRegistryService.js';
import { MetadataRetrieveService } from './metadataRetrieveService.js';
import { OrgMetadataCatalog } from './orgMetadataCatalog.js';
import { OrgMetadataCatalogChangePubSub } from './orgMetadataCatalogChangePubSub.js';
import { ProjectService } from './projectService.js';
import { PromptService } from './promptService.js';
import { QueryService } from './queryService.js';
import { RecordService } from './recordService.js';
import { SettingsChangePubSub } from './settingsChangePubSub.js';
import { SettingsService } from './settingsService.js';
import { SourceTrackingService } from './sourceTrackingService.js';
import { TargetOrgRef } from './targetOrgRef.js';
import { TemplateService } from './templateService.js';
import { TerminalService } from './terminalService.js';
import { TraceFlagService } from './traceFlagService.js';
import { TransmogrifierService } from './transmogrifierService.js';
import { WorkspaceService } from './workspaceService.js';

/** Explicit customer-facing keys, shared by the API type and the owning graph's Context projection. */
export const publicServiceKeys = {
  ActiveMetadataOperationRef,
  AliasService,
  ApexLogService,
  ApexTestService,
  ChannelService,
  ComponentSetService,
  ConfigService,
  ConnectionService,
  EditorService,
  ExecuteAnonymousService,
  FileChangePubSub,
  FsService,
  HostFileWatcher,
  LightningComponentService,
  MediaService,
  MetadataChangeNotificationService,
  MetadataDescribeService,
  MetadataDeployService,
  MetadataDeleteService,
  MetadataRegistryService,
  MetadataRetrieveService,
  OrgMetadataCatalog,
  OrgMetadataCatalogChangePubSub,
  ProjectService,
  PromptService,
  QueryService,
  RecordService,
  SettingsChangePubSub,
  SettingsService,
  SourceTrackingService,
  TargetOrgRef,
  TemplateService,
  TerminalService,
  TraceFlagService,
  TransmogrifierService,
  WorkspaceService
} as const;
export type PublicServices = (typeof publicServiceKeys)[keyof typeof publicServiceKeys]['Identifier'];
