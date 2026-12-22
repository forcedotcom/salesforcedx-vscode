/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
export {
  setupConsoleMonitoring,
  setupNetworkMonitoring,
  filterErrors,
  filterNetworkErrors,
  waitForVSCodeWorkbench,
  waitForQuickInputFirstOption,
  selectFirstQuickInputOption,
  selectQuickInputOption,
  selectQuickInputOptionByTyping,
  closeWelcomeTabs,
  dismissSignInWalkthroughDialog,
  closeSettingsTab,
  waitForWorkspaceReady,
  typingSpeed,
  isDesktop,
  isMacDesktop,
  isWindowsDesktop,
  validateNoCriticalErrors
} from './utils/helpers';

export {
  removeAllDebugLevels,
  ensureSecondarySideBarHidden,
  waitForExtensionsActivated,
  closeWorkspaceToEmptyWindow,
  prepareNoFolderOpenForPaletteTests,
  disableMonacoAutoClosing
} from './utils/workflows';

export { activeQuickInputWidget, activeQuickInputTextField } from './utils/quickInput';

export {
  createFileWithContents,
  createApexClass,
  deployCurrentSourceToOrg,
  openFileByName,
  openFileFromExplorerTree,
  editAndSaveOpenFile as editOpenFile,
  replaceLineInOpenFile,
  goToLineCol,
  setupMinimalOrgAndAuth,
  setupNonTrackingOrgAndAuth,
  setupLogoutTestOrgAndAuth,
  createAndDeployApexTestClass
} from './utils/fileHelpers';

export { focusMonacoInput } from './utils/focusMonacoInput';

export { DEBUG_CONTINUE_COMMAND, DEBUG_CONTINUE_KEYBINDING, DEBUG_CONTINUE_SHORTCUT } from './utils/debugKeybindings';

export { readJsonlFiles, parseJsonlLines } from './utils/jsonl';

export {
  WORKBENCH,
  EDITOR,
  EDITOR_WITH_URI,
  DIRTY_EDITOR,
  ORG_METADATA_EDITOR,
  QUICK_INPUT_WIDGET,
  QUICK_INPUT_LIST_ROW,
  TAB,
  TAB_CLOSE_BUTTON,
  STATUS_BAR_ITEM_LABEL,
  APEX_TRACE_FLAG_STATUS_BAR,
  NOTIFICATION_LIST_ITEM,
  SETTINGS_SEARCH_INPUT,
  CONTEXT_MENU,
  EXPLORER_INLINE_INPUT,
  CODELENS_ITEM
} from './utils/locators';

export {
  CODE_BUILDER_WEB_SECTION,
  INSTANCE_URL_KEY,
  ACCESS_TOKEN_KEY,
  API_VERSION_KEY,
  SESSION_CONTEXT_KEY
} from './constants';

export { SPANS_DIR, readAllSpanRows, waitForSpanRows } from './utils/spanFiles';
export type { SpanRow } from './utils/spanFiles';
export { redactText, redactValue } from './utils/redaction';

export { createDreamhouseOrg, DREAMHOUSE_ORG_ALIAS } from './orgs/dreamhouseScratchOrgSetup';
export { createMinimalOrg, MINIMAL_ORG_ALIAS } from './orgs/minimalScratchOrgSetup';
export { createThrowawayOrg, THROWAWAY_ORG_ALIAS } from './orgs/logoutThrowawayOrgSetup';
export {
  createNonTrackingOrg,
  createLogoutTestOrg,
  NON_TRACKING_ORG_ALIAS,
  LOGOUT_TEST_ORG_ALIAS,
  HUB_ORG_ALIAS
} from './orgs/nonTrackingScratchOrgSetup';
export { getTargetDevHub } from './orgs/devHub';
export { execAsync, env } from './orgs/shared';

// Pages
export { upsertScratchOrgAuthFieldsToSettings, openSettingsUI, upsertSettings } from './pages/settings';

export {
  executeCommandById,
  executeCommandWithCommandPalette,
  openCommandPalette,
  verifyCommandDoesNotExist,
  verifyCommandExists
} from './pages/commands';
export type { OpenCommandPaletteOptions } from './pages/commands';

export {
  focusOnFilesExplorer,
  revealActiveFileInExplorer,
  newUntitledTextFile,
  saveFile,
  clearAllNotifications,
  closeAllEditors,
  showExplorer,
  reloadWindow,
  goToFile,
  goToLineColumn,
  selectAll,
  selectToBracket,
  paste,
  focusOnProblemsView,
  goToDefinition,
  focusActiveEditorGroup,
  find,
  hidePanel,
  clearOutput,
  closeEditor,
  insertSnippet,
  showRunningExtensions,
  hideSecondarySideBar,
  closeWorkspace
} from './pages/nativeCommands';

export { executeEditorContextMenuCommand, executeExplorerContextMenuCommand } from './pages/contextMenu';

export { clickModalDialogButton } from './pages/dialogs';

export {
  ensureOutputPanelOpen,
  selectOutputChannel,
  clearOutputChannel,
  waitForOutputChannelText,
  waitForOutputChannelPredicate,
  outputChannelContains,
  countOutputChannelOptions,
  captureOutputChannelDetails
} from './pages/outputChannel';

export {
  ensureProblemsViewOpen,
  getProblemsCount,
  expectProblemsCount,
  expectProblemsCountAtLeast
} from './pages/problems';

export {
  waitForRunApexTestsProgressNotificationGone,
  waitForNotification,
  acceptNotification
} from './pages/notifications';

export { clickCodeLens } from './pages/codeLens';

export {
  DEBUG_TOOLBAR,
  DEBUG_CALL_STACK,
  DEBUG_VARIABLES,
  assertDebugToolbarVisible,
  showRunAndDebugView,
  getCallStackRows,
  openVariablesView,
  expandAllVariableScopes,
  getVariableRow,
  expandNestedVariable,
  continueDebugSession,
  continuePausedDebugSession,
  stopDebugSession,
  activateEditorTab
} from './pages/debug';

export {
  clickOrgPickerStatusBar,
  expectOrgPickerStatusBar,
  expectOrgPickerActionItems,
  expectOrgPickerListsOrg,
  selectOrgInPicker,
  switchDefaultOrgViaPicker
} from './pages/statusBar';

export { webviewActiveFrame, hasTitle, hasContent } from './pages/webview';
export type { ActiveFrameMatcher } from './pages/webview';

export {
  TEST_EXPLORER_PANEL,
  TEST_EXPLORER_TREE_ITEM,
  focusAndTypeInFilter,
  clearFilter,
  verifyNoTestRunInProgress
} from './pages/testExplorer';

export { resetContainerWorkbench } from './pages/containerWorkbench';

// Shared
export { recordTestSteps } from './shared/recordTestSteps';
export { saveScreenshot } from './shared/screenshotUtils';
export { getVideoName, startVideoRecording } from './shared/videoUtils';

// Fixtures
export { createEmptyTestWorkspace, createTestWorkspace } from './fixtures/desktopWorkspace';
export { createDesktopTest } from './fixtures/createDesktopTest';
export { createContainerTest } from './fixtures/createContainerTest';
export { flowTest } from './fixtures/flowFixtures';
export { prepareVsixExtensions } from './fixtures/vsixExtensions';
export type {
  PreparedVsixExtension,
  PreparedVsixExtensions,
  PrepareVsixExtensionsOptions
} from './fixtures/vsixExtensions';
export type { WorkerFixtures, TestFixtures } from './fixtures/desktopFixtureTypes';

// Web
export { createHeadlessServer, setupSignalHandlers } from './web/createHeadlessServer';

// Apex helpers
export { openAnonymousApexScript } from './utils/apexScript';

// Config factories
export { createWebConfig } from './config/createWebConfig';
export { createDesktopConfig } from './config/createDesktopConfig';
export { downloadDesktopVSCode } from './config/desktopVSCode';
export { createContainerConfig } from './config/createContainerConfig';

// Code Builder e2e — content/version gate + Manifest (see docs/plans/code-builder-e2e-toolkit.md)
export {
  computeExtensionDigest,
  resolveEntrypoint,
  resolveExtensionRoot,
  UnresolvableEntrypointError
} from './codeBuilder/digest';
export type { ExtensionDigest } from './codeBuilder/digest';
export { makeManifest, readManifest, writeManifest } from './codeBuilder/manifest';
export type { Manifest, ManifestEntry } from './codeBuilder/manifest';
export { verifyExtensions, assertVerified, OVERRIDES_DIR, RUNTIME_EXT_DIR } from './codeBuilder/verify';
export type { VerifyOptions, VerifyResult, VerifyEntryResult } from './codeBuilder/verify';
export { swap, defaultExtract } from './codeBuilder/swap';
export type { SwapOptions, ExtractZip } from './codeBuilder/swap';
export { pull, run, restart, teardown, CONTAINER_PORT } from './codeBuilder/lifecycle';
export type {
  ContainerHandle,
  Mount,
  RunSpec,
  ReadinessOptions,
  ReadinessProbe,
  LifecycleOptions
} from './codeBuilder/lifecycle';
export { resolveOrgBootEnv, bootEnvToDockerArgs } from './codeBuilder/auth';
export type { BootEnv, ResolveOrgBootEnvOptions } from './codeBuilder/auth';
export { seedWorkspace, FIXTURE_MOUNT_PATH } from './codeBuilder/seed';
export type { SeedOptions } from './codeBuilder/seed';
export { defaultRunner } from './codeBuilder/runner';
export type { CommandRunner } from './codeBuilder/runner';
export { removePathsInContainer, deleteSourceInContainer, CONTAINER_USER } from './codeBuilder/fixtureCleanup';
export type { RemovePathsInContainerOptions, DeleteSourceInContainerOptions } from './codeBuilder/fixtureCleanup';
