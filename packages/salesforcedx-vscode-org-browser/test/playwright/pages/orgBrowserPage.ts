/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNull } from 'effect/Predicate';
import { type Page, type Locator, errors, expect } from '@playwright/test';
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

  constructor(page: Page) {
    this.page = page;

    // Core UI elements
    this.activityBarItem = page.locator('.activitybar a[aria-label*="Org Browser"]');
    this.sidebar = page.locator(
      '.sidebar, #workbench\\.parts\\.sidebar, [role="complementary"], .part.sidebar, .monaco-sidebar'
    );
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

    // Trigger navigation to Org Browser and wait for the types response
    await Promise.all([
      this.activityBarItem.click(),
      expect(this.sidebar, 'Sidebar for Org Browser should be visible').toBeVisible({ timeout: 10_000 }),
      //  assert at least 5 top-level items are present
      expect(
        this.sidebar.getByRole('treeitem', { level: 1 }).nth(4),
        'Sidebar should have at least 5 metadata types'
      ).toBeVisible({ timeout: 60_000 })
    ]);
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

  /** Open the text-filter prompt and fill it, retrying if VS Code replaces the Quick Input widget. */
  public async fillTextFilter(value: string): Promise<void> {
    const input = activeQuickInputTextField(this.page);

    await expect(async () => {
      if (!(await input.isVisible().catch(() => false))) {
        const filterButton = this.page
          .locator('[aria-label="Filter by Type/Component"], [aria-label="Edit Filter (active)"]')
          .filter({ visible: true })
          .first();
        await expect(filterButton).toBeVisible({ timeout: 5000 });
        await filterButton.click();
      }

      await input.fill(value, { timeout: 3000 });
      await expect(input).toHaveValue(value, { timeout: 5000 });
    }).toPass({ timeout: 30_000, intervals: [250, 500, 1000] });
  }

  /** Fill and commit the text filter, retrying the complete interaction if its prompt closes early. */
  public async applyTextFilter(value: string): Promise<void> {
    const input = activeQuickInputTextField(this.page);

    await expect(async () => {
      await this.fillTextFilter(value);
      await input.press('Enter', { timeout: 3000 });
      await expect(input).toBeHidden({ timeout: 5000 });
    }).toPass({ timeout: 30_000, intervals: [250, 500, 1000] });
  }

  public async expandFolder(folderName: string, level?: number): Promise<void> {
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
    }).toPass({ timeout: 60_000, intervals: [1000, 2000, 3000] });
  }

  /** Page through the virtualized tree until the requested metadata type is fully inside its scroll viewport. */
  public async findMetadataType(typeName: string): Promise<Locator> {
    const tree = this.sidebar.getByRole('tree', { name: 'Salesforce Org Browser', exact: true });
    const treeViewport = tree.locator(':scope > .monaco-scrollable-element');
    // Match the exact type at aria-level 1, tolerant of trailing accessible-name
    // decorations (e.g. ", has actions") but not sibling types like
    // CustomObjectTranslation. See exactTreeItemName.
    const metadataType = tree.getByRole('treeitem', { level: 1, name: exactTreeItemName(typeName) }).first();

    const boxOrUndefined = async (locator: Locator) =>
      locator.boundingBox({ timeout: 250 }).catch((error: unknown) => {
        // The virtualized tree may not have mounted the row (or the tree itself) yet:
        // openOrgBrowser can return while the view still shows its loading placeholder.
        if (!(error instanceof errors.TimeoutError)) throw error;
        return undefined;
      });
    const getBoxes = async () => {
      const [rowBox, viewportBox] = await Promise.all([boxOrUndefined(metadataType), boxOrUndefined(treeViewport)]);
      // A mounted row can fit inside the sidebar while still being clipped by the tree viewport.
      return {
        rowBox,
        viewportBox,
        fullyInside: Boolean(
          rowBox &&
          viewportBox &&
          rowBox.x >= viewportBox.x &&
          rowBox.y >= viewportBox.y &&
          rowBox.x + rowBox.width <= viewportBox.x + viewportBox.width &&
          rowBox.y + rowBox.height <= viewportBox.y + viewportBox.height
        )
      };
    };
    const attrOrUndefined = async (locator: Locator, name: string) =>
      locator.getAttribute(name, { timeout: 250 }).catch((error: unknown) => {
        if (!(error instanceof errors.TimeoutError)) throw error;
        return undefined;
      });
    // VS Code rows carry data-index (their list index) and the tree's aria-activedescendant
    // is the focused row's id, whose trailing number is that same index.
    const indexFromId = (id: string | null | undefined): number | undefined => {
      const match = id?.match(/(\d+)$/);
      return match ? Number(match[1]) : undefined;
    };

    if ((await getBoxes()).fullyInside) {
      return metadataType;
    }

    await tree
      .getByRole('treeitem', {
        level: 1,
        includeHidden: true
      })
      .nth(1)
      .click();

    // Page through the virtualized tree: incremental search can retain a previous lookup's prefix.
    await tree.press('Home');
    // PageDown scrolls by exactly one viewport height, so a row clipped at one edge can jump
    // past the other without ever being fully inside at a sample point (seen in Code Builder),
    // and scrolling it in from Playwright does not stick against VS Code's own virtualized
    // scroller. Instead, once the row is mounted, step keyboard focus onto it: VS Code reveals
    // the focused row with its own scroll state, which then stays put for the caller's hover.
    let targetIndex: number | undefined;
    await expect
      .poll(
        async () => {
          const { rowBox, viewportBox, fullyInside } = await getBoxes();
          if (rowBox) {
            const [dataIndex, rowClass, activeDescendant] = await Promise.all([
              attrOrUndefined(metadataType, 'data-index'),
              attrOrUndefined(metadataType, 'class'),
              attrOrUndefined(tree, 'aria-activedescendant')
            ]);
            const parsedIndex = dataIndex === undefined || dataIndex === null ? undefined : Number(dataIndex);
            targetIndex = parsedIndex === undefined || Number.isNaN(parsedIndex) ? targetIndex : parsedIndex;
            const focused = (rowClass ?? '').split(/\s+/).includes('focused');
            if (fullyInside && focused) return true;
            const activeIndex = indexFromId(activeDescendant);
            if (targetIndex !== undefined && activeIndex !== undefined) {
              // Focused already (indices equal) but clipped: VS Code's reveal is still settling.
              if (activeIndex === targetIndex) return fullyInside;
              await tree.press(activeIndex < targetIndex ? 'ArrowDown' : 'ArrowUp');
              return false;
            }
            if (fullyInside) return true;
            if (viewportBox) {
              const rowBelow = rowBox.y + rowBox.height > viewportBox.y + viewportBox.height;
              await tree.press(rowBelow ? 'ArrowDown' : 'ArrowUp');
            }
            return false;
          }
          if (targetIndex !== undefined) {
            const activeIndex = indexFromId(await attrOrUndefined(tree, 'aria-activedescendant'));
            if (activeIndex !== undefined && activeIndex !== targetIndex) {
              await tree.press(activeIndex < targetIndex ? 'ArrowDown' : 'ArrowUp');
              return false;
            }
          }
          await tree.press('PageDown');
          return false;
        },
        {
          message: `${typeName} should be fully inside the Org Browser tree viewport`,
          timeout: 60_000,
          intervals: [100]
        }
      )
      .toBe(true);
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
