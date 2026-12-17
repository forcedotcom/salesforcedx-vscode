/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as SecureRandom from 'effect/crypto/SecureRandom';
import * as Layer from 'effect/Layer';
import { orgLayers } from './core/defaultOrgRef.js';
import { MetadataRegistryServiceLayer } from './core/metadataRegistryService.js';
import { IndexedDBStorageServiceShared } from './virtualFsProvider/indexedDbStorage.js';
import { ChannelServiceLayer } from './vscode/channelService.js';
import { SettingsServiceLayer } from './vscode/settingsService.js';
import { WorkspaceServiceLayer } from './vscode/workspaceService.js';

/** Same registry layer identity is provided during web bootstrap and retained by the full graph. */
export const MetadataRegistryWorkspaceLayer = MetadataRegistryServiceLayer.pipe(
  Layer.provideMerge(WorkspaceServiceLayer)
);

/** Stable, network-free services needed by ordered activation bootstrap. */
export const bootstrapServiceLayers = Layer.mergeAll(
  SecureRandom.layerWebCrypto,
  ChannelServiceLayer,
  WorkspaceServiceLayer,
  orgLayers,
  SettingsServiceLayer,
  MetadataRegistryWorkspaceLayer,
  IndexedDBStorageServiceShared
);
