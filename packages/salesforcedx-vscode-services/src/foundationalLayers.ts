/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import * as Layer from 'effect/Layer';
import { AliasServiceLayer } from './core/alias.js';
import { ConfigServiceLayer } from './core/configService.js';
import { orgLayers } from './core/defaultOrgRef.js';
import { HostFileWatcherLayer } from './core/hostFileWatcher.js';
import { FileChangePubSubLayer, SettingsChangePubSubLayer } from './vscode/changePubSubs.js';
import { FileWatcherLayer } from './vscode/fileWatcherService.js';
import { FsServiceLayer } from './vscode/fsService.js';
import { SettingsServiceLayer } from './vscode/settingsService.js';
import { SettingsWatcherLayer } from './vscode/settingsWatcherService.js';
import { WorkspaceServiceLayer } from './vscode/workspaceService.js';

const workspaceAndOrg = Layer.mergeAll(WorkspaceServiceLayer, orgLayers);
const config = ConfigServiceLayer.pipe(Layer.provide(workspaceAndOrg));
const alias = AliasServiceLayer.pipe(Layer.provide(FsServiceLayer));
const events = Layer.mergeAll(FileChangePubSubLayer, SettingsChangePubSubLayer);

/** Stable layer graph, not a runtime: later slices reuse these exact values and their memoized dependencies. */
export const foundationalLayers = Layer.mergeAll(
  workspaceAndOrg,
  config,
  alias,
  FsServiceLayer,
  SettingsServiceLayer,
  HostFileWatcherLayer,
  events
);

/** Requires the owning host's WebFileSystemProvider getter and ChannelService. */
export const foundationalWatcherLayers = Layer.mergeAll(FileWatcherLayer, SettingsWatcherLayer).pipe(
  Layer.provideMerge(foundationalLayers)
);
