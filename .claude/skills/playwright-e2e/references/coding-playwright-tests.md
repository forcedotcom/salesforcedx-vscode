---
description: Writing Playwright tests (*.spec.ts)
---

# Coding Playwright Tests

## Reuse

Check playwright ext for reuse before creating utilities/PageObjects

## Structure

One test per file. Many steps allowed.

## Flow Recording and Screenshots

Use video for automatic test evidence; keep assertions as the pass/fail checks.

1. Disable competing full-session video: `use.video: 'off'` in web/container configs; `recordVideo: false` in `createDesktopTest`. Keep traces enabled; shared configs already disable runner and trace screenshots.
2. Complete fixture setup before recording: workbench/workspace readiness and fixture-specific preparation.
3. Await `recordTestSteps(page, testInfo, label, flow)` from `@salesforce/playwright-vscode-ext`; use `() => use(value)` for a fixture. Keep cleanup outside the callback so finalization and attachment precede cleanup and page teardown.

Fixture example: [playwright-vscode-ext — Recording after setup](../../../../packages/playwright-vscode-ext/README.md#recording-after-setup).

- Remove routine evidence-only screenshot calls from specs and shared setup/teardown helpers. Preserve assertions, waits, and test actions around those calls; video does not replace coverage.
- Preserve explicit screenshot APIs (`saveScreenshot`, `page.screenshot`, purpose-specific helpers). Diagnostic captures and product screenshot behavior remain valid; distinguish those from automatic test evidence before removing a call.
- Inspect attached flow videos when debugging; automatic test/trace screenshots are not expected. Frame extraction is optional analysis, not a reason to add screenshot calls back to tests.

## Waiting and Timing

- Never `waitForTimeout` - wait for specific page elements
- `page.waitForSelector()` - elements appear
- `expect(locator).toBeVisible()` - visibility (success signals / readiness that is not a `fill`/`click` target)
- `locator.fill()` / `locator.click()` already wait visible (+ editable for fill) — skip pre-`toBeVisible`/`toBeEditable`
- `waitForActiveQuickInputTextField` — only before `page.keyboard.type` / `locator.press` (e.g. `openFileByName`); not before `fill`/`click`
- `page.waitForLoadState()` - page state changes
- Don't use `page.waitForResponse()` - doesn't work in desktop/electron
- Don't use `networkidle` - not available on desktop/electron
- Use `test.step` to organize sequential tests

## Workspace API Version

Default `sourceApiVersion` in test fixtures is 64.0. Bump per-spec if deploying ESR metadata or features requiring higher API:

```ts
import { setWorkspaceApiVersion } from '…/utils/oasHelpers';
// In test setup:
await setWorkspaceApiVersion(workspaceDir, '66.0');
```

## File System and VS Code API

**NEVER use Node.js fs/path or VS Code API** unless test is desktop-only (`.headless.spec.ts` or desktop fixture only)

**For cross-platform (web + desktop) tests, use UI interactions:**

- **File opening:** `@salesforce/playwright-vscode-ext` exports two helpers. `openFileByName` (Quick Open / "Go to File…") works cross-platform but requires files to have been opened already (web limitation). `openFileFromExplorerTree` opens via Files Explorer tree; works on both web (when workspace is mounted) and desktop, handles compact folders transparently and scrolls files into view before interaction.
- `Control+Home`, `Control+s` - navigate and save
- `page.keyboard.type()` — `disableMonacoAutoClosing(page)` first (auto-bracket/quote duplication). Focus via `focusMonacoInput` ([editor selection](#commands-with-editor-selection))
- Monaco editor selectors — interact with editor

**Desktop-only tests** (`.headless.spec.ts` file naming or `createDesktopTest` fixture) may poll fs directly for durable success signals (e.g., `waitForEsrFile` checks on-disk artifacts) instead of flaky UI toast assertions.

**Desktop diagnostic tests (inspecting telemetry):** Custom fixtures poll on-disk telemetry artifacts (O11y spans + AppInsights-shaped events) for integration testing. Setup + read recipe: [SKILL — Telemetry inspection](../SKILL.md#telemetry-inspection-diagnostic-tests). Fixture example: `packages/salesforcedx-vscode-lightning/test/playwright/fixtures/telemetryFixtures.ts`.

## Web headless (`createHeadlessServer`)

- Virtual `folderPath` mount: Node `fs` does not see project files; use `folderUri` (`file://…`) or `.vscode/vscode-extension-test-disk-root.txt` (disk root) when services must resolve `SfProject` — see JSDoc on `packages/playwright-vscode-ext/src/web/createHeadlessServer.ts`
- Load extra extensions via `additionalExtensionDirs` (e.g. metadata for LWC create). **Web** `headlessServer`: metadata + apex-log only (no core/apex, desktop only). **Desktop** fixture: metadata + apex-log + apex + core (core required for apex-testing UI features).
- LWC LSP ready (`waitForLwcLspReady` in `salesforcedx-vscode-lwc` `test/playwright/utils/lwcUtils.ts`): **web** — `LWC Extension` output line `LWC Language Server: indexing complete`; **desktop** — Editor Language Status / legacy status text `Indexing complete` (language status item often missing on web)

## Container Specs

Container reuses workspace across specs; desktop isolates per-test. When specs modify settings via `upsertSettings`, reset them in `test.afterEach` when `isContainer` to prevent later specs inheriting changes:

```typescript
test.afterEach(async ({ page }) => {
  if (isContainer) {
    await upsertSettings(page, { 'setting.name': 'default-value' });
  }
});
```

**Metadata / file cleanup:** the container's workbench persists across specs, so a spec that creates throwaway classes or files records them and removes them in a container-only `test.afterEach` (metadata: `test/playwright/utils/containerCleanup.ts`):
- `cleanupContainerApexClasses(classNames)` — deletes from project + org with tracking; if the org delete fails (never deployed) it warns and removes the files anyway
- `cleanupContainerFiles(relativePaths)` — removes project-relative files (e.g. generated manifests)

Both need `CB_CONTAINER_NAME` / `CB_FIXTURE_CONTAINER_DIR`, published by the orchestrator. See docs/codeBuilderContainerParity.md "Shared-workbench cleanup".

## Virtualized DOM

VS Code API (tree views, editors, output panels) only contains visible DOM lines (rest not present until scrolled into view).

- **File opening in Explorer:** Use `openFileFromExplorerTree` (@salesforce/playwright-vscode-ext); handles compact folders transparently, waits for DOM attachment, then scrolls items into view before interaction.
- Don't rely on `scrollTo` - target element won't exist
- `scrollIntoViewIfNeeded` probably won't help
- **Tree item count:** Use `aria-setsize` (VS Code's tree model count) instead of `.count()` (DOM nodes). Reads full child count regardless of viewport. Pattern: `getByRole('treeitem', { level: 1 }).first().getAttribute('aria-setsize')`. See `OrgBrowserPage` helpers: `getRootTypeCount()`, `waitForRootTypeCount(expected)`, `getStableRootTypeCount()` (tolerates scroll/unmount race)
- **Monaco editors after `insertText`:** `page.keyboard.insertText(content)` leaves the cursor — and therefore Monaco's scroll position — at the end of the pasted content, so `.view-lines` no longer renders line 1. If you then assert `.view-lines` contains text from near the top of the file (e.g. an `@IsTest` annotation), press `Control+Home` first to scroll back to the start before checking.
- **Searching editor content beyond viewport:** `.view-lines` omits off-screen text. Use `find(page)` to open Find widget (searches full model). Pattern: `assertOpenEditorContainsText` (`salesforcedx-vscode-lwc/test/playwright/utils/lwcUtils.ts`). Supports `string` (literal) or `RegExp` (toggles regex checkbox).

## Modal Dialog Buttons

Desktop fixture sets `window.menuStyle: "custom"` (context menus stay in DOM on macOS; use shared context-menu helpers) and `window.dialogStyle: "custom"` when spec needs to click modal dialog buttons (routes `showWarningMessage`, etc. through VS Code's DOM renderer for Playwright automation).

**Dismiss async modals deterministically:** a `confirmOrThrow`/`showWarningMessage` modal that renders only after a network round-trip (e.g. the org-display sensitive-info prompt appears after an org SOQL query) must be dismissed with `clickModalDialogButton(page, buttonLabel, timeoutMs)`, NOT a blind `page.keyboard.press('Escape')`. Escape races the render: if it lands before the modal appears, the modal opens afterward and lingers, blocking the next command palette. `clickModalDialogButton` waits for the modal, then clicks. (Escape is still fine for dismissing quick-input pickers — those are already open when you press it.)

```typescript
// Good: waits for the async modal, then dismisses it
await selectOrgInPicker(page, alias);
await clickModalDialogButton(page, 'Cancel', 30_000);

// Bad: Escape races the modal render — the modal may open after and linger
await selectOrgInPicker(page, alias);
await page.keyboard.press('Escape');
```

## Selectors and Assertions

- Prefer `aria` (getByRole) over css selectors
- `expect` assertions need clear error messages. Import `expect` from playwright
- `playwright/expect-expect` error (`eslint.config.mjs`) — `test()`: `assert*`/`expect*`/`verify*` or a named helper. outer-helper `expect`: ignored
- `playwright/no-conditional-expect` error — `expect` outside conditionals (`if`, `catch`, `?:`, `&&`, `||`, `??`, `switch`). When branching on runtime conditions (e.g., `isContainer`), split into separate helpers: `const verifyDesktop = async () => { await expect(…) }` and `const verifyContainer = async () => { await expect(…) }`, then dispatch via `await (isContainer ? verifyContainer : verifyDesktop)()`. Keeps assertions unconditional while allowing environment-specific logic.
- Fail early, avoid fallbacks/retries
- Reusable locators belong in `locators.ts` - check before creating new ones

## Hover Tooltips on Windows

Clicking a tree item (e.g. a Test Explorer node) raises a Monaco hover widget (`.hover-contents`, e.g. `lwc1 (Not yet run)`). On Windows it lingers and **intercepts pointer events** on adjacent rows/buttons, so the next `.click()` times out with `subtree intercepts pointer events`. `keyboard.press('Escape')` does not reliably dismiss it.

Fix — force the clicks and retry the whole select → reveal → act sequence (the sanctioned exception to "avoid retries"). Each forced action must use the exact narrow suppression and rationale shown below:

```typescript
await testCase.scrollIntoViewIfNeeded();
await expect(async () => {
  // eslint-disable-next-line playwright/no-force-option -- Windows Test Explorer tooltip intercepts pointer events
  await testCase.click({ force: true });
  // eslint-disable-next-line playwright/no-force-option -- Windows Test Explorer tooltip intercepts pointer events
  await testCase.hover({ force: true });
  const runButton = testCase.getByRole('button', { name: /^Run Test/ });
  await runButton.waitFor({ state: 'visible', timeout: 3000 });
  // eslint-disable-next-line playwright/no-force-option -- Windows Test Explorer tooltip intercepts pointer events
  await runButton.click({ force: true });
}).toPass({ timeout: 30_000 });
```

Reference: `salesforcedx-vscode-lwc` `lwcRunTests.desktop.spec.ts` / `lwcDebugTests.desktop.spec.ts`.

## Commands and Shortcuts

- Use `f1` for commands, not meta-shift-P
- Use `Control` for all. No ControlOrMeta
- Debug Step Into: Alt+F11 in code-server, F11 on desktop — browser reserves F11 for fullscreen

## Native VS Code Commands

Native VS Code commands (`File: Save`, `View: Close All Editors`, `Select All`, `Paste`, `Go to Definition`, etc.) — use named wrappers in `packages/playwright-vscode-ext/src/pages/nativeCommands.ts` (exported from `src/index.ts`), NOT `executeCommandWithCommandPalette(page, '<literal>')`.

- `saveFile(page)`, `closeAllEditors(page)`, `selectAll(page)`, `goToDefinition(page, sel?, opts?)`, etc. — grep `nativeCommands.ts` for full list before adding a literal.
- Wrappers return same Promise → existing `.catch(() => {})` chains + palette/selection opts still work.
- Reserve `executeCommandWithCommandPalette` for extension/test-provider commands (`SFDX:`, `Testing:`, `Test:`) — NOT native.
- Native command with no wrapper yet? Add one to `nativeCommands.ts`, don't inline the literal.

## Commands and i18n

Prefer `package.nls.json` for command titles instead of hardcoded strings.

- Protects tests when command labels change or are localized
- Pattern: `import packageNls from '../../../package.nls.json'` (adjust path for package root)
- Use for `executeCommandWithCommandPalette`, `executeExplorerContextMenuCommand`, `executeEditorContextMenuCommand`, `verifyCommandExists`, and `waitForOutputChannelText` expectedText (e.g. `Ended ${packageNls.deploy_this_source_text}`)
- **Run-completion sentinels** (e.g., `Ended SFDX: Run Apex Tests`) are output-channel lines, not notifications: tests wait on them via `waitForOutputChannelText`. They're appended on success and failure, so they mean "run finished," not "run succeeded." Order relative to `showSuccessNotification` doesn't matter; it never blocks the caller, even when the toast has action buttons. A sentinel doesn't prove the TestRun ended; use `verifyNoTestRunInProgress` (see "Test Controller Native Surfaces" in SKILL.md).

## Commands with Editor Selection

Selection-guarded commands (debug/execute from selection) need the Monaco input focused and a selection. Keep both with `preserveSelection: true`.

`focusMonacoInput` DOM-focuses `.native-edit-context` or `textarea.inputarea`. Focusing `.view-lines` or `.monaco-editor` does not; keys hit whichever editor already had focus.

```typescript
import { EDITOR_WITH_URI, focusMonacoInput } from '@salesforce/playwright-vscode-ext';

const editor = page.locator(`${EDITOR_WITH_URI}[data-uri$="MyFile.apex"]`);
await focusMonacoInput(editor);
await page.keyboard.press('Control+a');

await executeCommandWithCommandPalette(page, commandTitle, undefined, {
  preserveSelection: true
});
```

Without `preserveSelection`: palette open blurs the editor, clears the selection, hides selection-guarded commands.

## Clicking Code Lenses

Use `clickCodeLens(page, text, opts?)` for code lens actions.

- Signature: `clickCodeLens(page, text, opts?: { timeout?: number })`
- **Apex callers** — pass longer timeout (e.g. `{ timeout: 180_000 }`) to account for Apex Language Server indexing
- Helper returns on first lens with visible text matching (whitespace-tolerant exact match)
- Limitation: can't disambiguate multiple lenses with identical labels in same file — caller must scope the search (e.g. navigate to specific line first)

## Output Panel and Debug Sessions

Debug sessions that open extension-specific output channels can hang or behave unexpectedly if a non-debug output panel is already visible. Before launching debug sessions, close the panel with `hidePanel(page)`.

```typescript
// Before debug session startup
await hidePanel(page);
await clickCodeLens(page, 'Debug'); // or run debug command
```

Use `ensureOutputPanelOpen(page)` to prepare output during setup; close before each debug trigger to prevent interference.

### Replay Debugger continuation

- Prepare replay source, workspace settings, and deployments before VS Code opens. Do not wait for a made-up full-workspace Apex LS ingestion state.
- A replay test must declare every expected intermediate breakpoint stop with a scenario-specific assertion (normally a call-stack frame). Do not probe with repeated Continue calls or treat a timeout as evidence that a session finished.
- Use `continueDebugSession(page, expectedStops)` from `@salesforce/playwright-vscode-ext`; pass `[]` when the initial pause should continue directly to session termination.
- Desktop tests use a Continue shortcut seeded in their per-test temporary `--user-data-dir` before VS Code starts. It targets `workbench.action.debug.continue`, is not F5, and never modifies the developer's VS Code profile. The helper may wait for the visible Continue action to be enabled as a debug-service readiness signal, but it must dispatch the shortcut without clicking or focusing that control.

**Commands with active editor context:** Commands gated by active-editor `when` clauses (e.g., `SFDX: Deploy This Source to Org`, `generateManifest` with no explorer selection) silently fail if the editor isn't focused. Output-panel operations (`ensureOutputPanelOpen`, `selectOutputChannel`, `clearOutputChannel`) shift focus away from the editor, so commands that need it must re-focus the editor first:

```typescript
// Output panel work shifts active view
await ensureOutputPanelOpen(page);
await selectOutputChannel(page, 'Output Channel');
await clearOutputChannel(page);

// Editor-context command now needs editor re-focused
const editor = page.locator(`[data-uri*="MyFile.apex"]`).first();
await editor.click(); // Re-focus the editor tab
await executeCommandWithCommandPalette(page, editorContextCommand);
```

**Output text with a variable gap:** don't put column spacing in `expectedText` (web filters by it literally; wrapped rows change whitespace). Filter by a plain substring, assert the rest with `expectedPattern`:

```typescript
await waitForOutputChannelText(page, {
  expectedText: 'Class.method',
  expectedPattern: /Class\.method\s+(?:\S+\s+)?Pass\b/
});
```

Apex per-method rows: `waitForApexMethodPassLine` (apex-testing `helpers/waitForApexRunOutputLine.ts`).

## Notifications and Toast Messages

Click notification action buttons IMMEDIATELY after the toast appears — palette/maximize ops hide toasts before deferred clicks.

- `waitForNotification(page, pattern, opts?)` — wait for notification matching regex; returns locator
- `acceptNotification(page, pattern, buttonName, opts?)` — wait for notification + click button (one-liner for immediate action)
- **Timing critical**: Command Palette open/close and maximized output panels hide toasts. Deferred capture/click fails.
- **Pattern**: Click notification action FIRST. Verify other UI state (output channel content) in a separate `test.step` AFTER.

Example:

```typescript
// Step 1: Run command, capture & click notification immediately
await acceptNotification(page, /pattern/, 'Action Name', { timeout: 60_000 });

// Step 2: Separate step to verify output channel after action completed
await test.step('verify output channel', async () => {
  await selectOutputChannel(page, 'Output Channel Name');
  await waitForOutputChannelText(page, { expectedText: 'expected text' });
});
```

Bad pattern (fails):

```typescript
// DON'T: palette/maximize between wait and click — toast disappears
const notif = await waitForNotification(page, /pattern/);
await executeCommandWithCommandPalette(page, CMD_TOGGLE_PANEL);
const button = notif.getByRole('button', { name: 'Action Name' });
await button.click(); // locator stale — button already hidden
```
