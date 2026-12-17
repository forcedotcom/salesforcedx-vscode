/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNull } from 'effect/Predicate';
import { type Page, type Locator, expect } from '@playwright/test';
import {
  activeQuickInputTextField,
  showExplorer,
  typingSpeed,
  waitForWorkspaceReady,
  TAB
} from '@salesforce/playwright-vscode-ext';

/**
 * Match a tree item's name before VS Code's ", has actions" suffix or a custom
 * field's " | type | details" label. Matches "CustomObject", not "CustomObjectTranslation".
 */
const exactTreeItemName = (name: string): RegExp =>
  new RegExp(`^${name.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:,| \\||$)`);

const enterMetadataTree = async (tree: Locator): Promise<void> => {
  // The first mounted root can be clipped by the virtual scroller. Click the next
  // root to establish row focus; focusing the tree container alone can leave it empty.
  const root = tree.getByRole('treeitem', { level: 1 }).nth(1);
  await expect(root, 'Focus entry row should be fully inside the Org Browser viewport').toBeInViewport({ ratio: 1 });
  await root.click();
  await expect(tree, 'Clicking a metadata type should establish row focus').toHaveAttribute(
    'aria-activedescendant',
    /\S+/
  );
};

const focusMetadataType = async (tree: Locator, metadataType: Locator, typeName: string): Promise<void> => {
  if (!(await tree.getAttribute('aria-activedescendant'))) {
    await enterMetadataTree(tree);
  }
  // PageDown can skip a row clipped at a viewport edge. Moving focus one row at a time
  // lets VS Code reveal it in its own virtual scroll state before the caller interacts.
  await tree.press('Home');
  await expect(tree, 'Home should leave a metadata row focused').toHaveAttribute('aria-activedescendant', /\S+/);
  let activeId = await tree.getAttribute('aria-activedescendant');
  while (activeId) {
    // A virtualized row may not be mounted yet; sample without waiting for it to appear.
    const matches = await metadataType.evaluateAll((rows, id) => rows.some(row => row.id === id), activeId);
    if (matches) return;

    await tree.press('ArrowDown');
    const nextId = await tree.getAttribute('aria-activedescendant');
    if (nextId === activeId) break;
    activeId = nextId;
  }
  throw new Error(`Org Browser focus stopped at ${activeId ?? 'no row'} before reaching ${typeName}`);
};

/** Click the retrieve metadata button for a tree item, returning true after a successful click. */
export const clickRetrieveButton = async (item: Locator): Promise<boolean> => {
  // First hover over the row to make action buttons visible
  await item.hover();

  // Find the retrieve button within this specific row
  const retrieveButton = item.locator('.action-label[aria-label="Retrieve Metadata"]').first();

  await expect(retrieveButton, 'Retrieve button should be visible').toBeVisible({ timeout: 3000 });
  // Keep Playwright's actionability checks: a forced click can target a row while VS Code is replacing
  // it during a tree refresh, causing the menu command to be invoked without its tree-item argument.
  await retrieveButton.click();
  return true;
};

/**
 * Page Object Model for the Org Browser extension in VS Code web
 * Encapsulates interactions with the Org Browser UI
 */
export class OrgBrowserPage {
  // Core elements
  public readonly page: Page;
  public readonly activityBarItem: Locator;
  public readonly sidebar: Locator;
  private readonly tree: Locator;

  constructor(page: Page) {
    this.page = page;

    // Core UI elements
    this.activityBarItem = page.locator('.activitybar a[aria-label*="Org Browser"]');
    this.sidebar = page.locator(
      '.sidebar, #workbench\\.parts\\.sidebar, [role="complementary"], .part.sidebar, .monaco-sidebar'
    );
    this.tree = this.sidebar.getByRole('tree', { name: 'Salesforce Org Browser', exact: true });
  }

  /** Wait for the project file system to be loaded in Explorer */
  public async waitForProject(): Promise<void> {
    // `waitForWorkspaceReady` looks for the `sfdx-project.json` tree item, which is only in the DOM
    // while the Explorer is the active sidebar view. The container specs share one long-lived
    // workbench and repeatedly switch the primary sidebar to the Org Browser view (or hide it), so
    // reveal the Explorer first — otherwise the check burns its full timeout waiting for a node that
    // cannot appear. Bounded well under the per-test cap so a genuine miss fails fast, not in minutes.
    await showExplorer(this.page).catch(() => {});
    await waitForWorkspaceReady(this.page, 30_000);
  }

  /** Open the Org Browser by clicking its activity bar item */
  public async openOrgBrowser(): Promise<void> {
    await this.waitForProject();
    await expect(this.activityBarItem, 'Activity bar item for Org Browser should be visible').toBeVisible({
      timeout: 15_000
    });

    await this.activityBarItem.click();
    await expect(
      this.tree.getByRole('treeitem', { level: 1 }).nth(4),
      'Org Browser should have at least 5 metadata types'
    ).toBeVisible({ timeout: 60_000 });
  }

  /**
   * True root-level type count via `aria-setsize` — VS Code sets this from the tree
   * model's full child count for the level, so it reflects the type list after the
   * provider's own filtering regardless of which rows are currently scrolled into view.
   * A DOM node count under-counts once the list exceeds the viewport, since virtualized
   * rows outside it are absent from the DOM entirely (not merely hidden).
   */
  public async getRootTypeCount(): Promise<number> {
    const firstRootItem = this.sidebar.getByRole('treeitem', { level: 1 }).first();
    if ((await firstRootItem.count()) === 0) return 0;
    const setSize = await firstRootItem.getAttribute('aria-setsize');
    return isNull(setSize) ? 0 : Number(setSize);
  }

  /** Poll {@link getRootTypeCount} until it reaches `expected` (the tree re-fetches asynchronously after a filter toggle). */
  public async waitForRootTypeCount(expected: number, timeout = 10_000): Promise<void> {
    await expect.poll(() => this.getRootTypeCount(), { timeout }).toBe(expected);
  }

  /**
   * Snapshot the current root type count, tolerating the moment right after
   * `openOrgBrowser`/`expandFolder` where the previously-visible row can be
   * unmounted (virtualized list scroll) before the next row settles — a
   * `getRootTypeCount()` sampled exactly then would read 0 even though the
   * type list itself is non-empty.
   */
  public async getStableRootTypeCount(timeout = 10_000): Promise<number> {
    await expect.poll(() => this.getRootTypeCount(), { timeout }).toBeGreaterThan(0);
    return this.getRootTypeCount();
  }

  private get textFilterInput(): Locator {
    return activeQuickInputTextField(this.page).and(this.page.getByPlaceholder(/^Search names \(Broker or Apex\*\)/));
  }

  private async openTextFilter(): Promise<void> {
    await this.sidebar.getByRole('button', { name: /^(Filter by Type\/Component|Edit Filter \(active\))$/ }).click();
  }

  /** Open once: a second click while the extension host is busy can queue another picker that clears the filter. */
  public async fillTextFilter(value: string): Promise<void> {
    const input = this.textFilterInput;
    await this.openTextFilter();
    await input.fill(value);
    await expect(input).toHaveValue(value);
  }

  /** Commit without waiting for the debounced preview. */
  public async applyTextFilter(value: string): Promise<void> {
    await this.fillTextFilter(value);
    const input = this.textFilterInput;
    await input.press('Enter');
    await expect(input).toBeHidden({ timeout: 10_000 });
  }

  /** Reopen without editing: the initial value comes from the extension host's applied filter. */
  public async expectCommittedTextFilter(value: string): Promise<void> {
    await this.openTextFilter();
    const input = this.textFilterInput;
    await expect(input).toHaveValue(value);
    await input.press('Escape');
    await expect(input).toBeHidden();
  }

  public async expandFolder(folderName: string, level?: number, expectedChild?: Locator): Promise<void> {
    const folderItem = (
      level
        ? this.sidebar.getByRole('treeitem', { name: exactTreeItemName(folderName), level })
        : this.sidebar.getByRole('treeitem', { name: exactTreeItemName(folderName) })
    ).first();

    // A catalog-backed expansion can briefly collapse again when its first discovery
    // snapshot is empty. Re-drive the twistie until a completed discovery leaves the
    // node expanded instead of waiting forever on the result of a single click.
    await expect(async () => {
      await expect(folderItem, `${folderName} should be visible`).toBeVisible({ timeout: 5000 });
      if ((await folderItem.getAttribute('aria-expanded')) !== 'true') {
        await folderItem.locator('.monaco-tl-twistie').click({ timeout: 5000 });
      }
      await expect(folderItem, `${folderName} should be expanded`).toHaveAttribute('aria-expanded', 'true', {
        timeout: 5000
      });
      await expect(folderItem.locator('.monaco-tl-twistie'), `${folderName} should finish loading`).not.toContainClass(
        'codicon-tree-item-loading',
        { timeout: 10_000 }
      );
      if (expectedChild) {
        // The loading decoration can be absent before discovery starts. Wait for a real child.
        await expectedChild.waitFor({ state: 'visible', timeout: 5000 });
      }
    }).toPass({ timeout: 60_000, intervals: [1000, 2000, 3000] });
  }

  /** Reveal the requested root metadata type in the virtualized tree. */
  public async findMetadataType(typeName: string): Promise<Locator> {
    const metadataType = this.tree.getByRole('treeitem', { level: 1, name: exactTreeItemName(typeName) });

    await focusMetadataType(this.tree, metadataType, typeName);
    await expect(metadataType, `${typeName} should be fully inside the Org Browser viewport`).toBeInViewport({
      ratio: 1
    });
    return metadataType;
  }

  /**
   * Get a specific metadata item under its parent at the requested tree depth.
   * @param metadataType The parent row name (e.g., 'CustomObject', 'Broker__c')
   * @param itemName The child row name (e.g., 'Broker__c', 'Email__c')
   * @param level The child's aria level (defaults to 2)
   * @returns The locator for the metadata item
   */
  public async getMetadataItem(metadataType: string, itemName: string, level = 2): Promise<Locator> {
    // All metadata items are at aria-level >= 2 (metadata types are level 1)
    const metadataItem = this.sidebar.getByRole('treeitem', { level, name: exactTreeItemName(itemName) });

    // Check if already visible
    if (await metadataItem.first().isVisible({ timeout: 1000 })) {
      return metadataItem.first();
    }

    // Focus the expanded parent before type-ahead. Catalog refreshes can replace the
    // focused row, so retry both expansion and navigation until the requested child
    // is present in the virtualized tree.
    await expect(async () => {
      await this.expandFolder(metadataType, level - 1);
      const parent = this.sidebar
        .getByRole('treeitem', { level: level - 1, name: exactTreeItemName(metadataType) })
        .first();
      await parent.focus();
      await this.page.waitForTimeout(1000);
      await this.page.keyboard.type(itemName, { delay: typingSpeed });
      await expect(
        metadataItem.first(),
        `Metadata item "${itemName}" should be available under "${metadataType}" after discovery`
      ).toBeVisible({ timeout: 5000 });
    }).toPass({ timeout: 60_000, intervals: [1000, 2000, 3000] });
    return metadataItem.first();
  }

  /**
   * Force-refresh a metadata type by clicking its "Refresh Type" toolbar button. This re-queries the
   * CURRENT default org for that type's component list (the underlying command invalidates the cache
   * with `consistency: 'refresh'`). Used after switching the default org so the tree re-targets the
   * new org instead of serving the previous org's cached listing.
   */
  public async refreshMetadataType(typeName: string): Promise<void> {
    const typeItem = await this.findMetadataType(typeName);
    await typeItem.hover();
    const refreshButton = typeItem.locator('.action-label[aria-label="Refresh Type"]').first();
    await expect(refreshButton, 'Refresh Type button should be visible').toBeVisible({ timeout: 5000 });
    await refreshButton.click();
  }

  // TODO: pass in a file name you expect.  Or have a new method that just waits for that element to be visible
  /**
   * Wait for any file to open in the editor
   * @param timeout Maximum time to wait in milliseconds
   * throws if no file opens
   */
  public async waitForFileToOpenInEditor(timeout = 10_000): Promise<void> {
    await this.page
      .locator(TAB)
      .filter({
        hasNotText: /Welcome|Walkthrough|Get Started|Settings/
      })
      .first()
      .waitFor({ state: 'visible', timeout });
  }
}
