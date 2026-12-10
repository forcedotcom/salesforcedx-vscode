/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import { type Disposable, type StatusBarItem, window } from 'vscode';
import { nls } from '../messages';

export class StatusBarToggle implements Disposable {
  private static readonly toggleCodeCovCommand = 'sf.apex.toggle.colorizer';
  private static readonly showIcon = '$(three-bars)';
  private static readonly hideIcon = '$(tasklist)';
  private static readonly toolTip = nls.localize('colorizer_statusbar_hover_text');
  private isEnabled: boolean;
  private statusBarItem: StatusBarItem;

  constructor(highlightingEnabled = false) {
    this.isEnabled = highlightingEnabled;
    this.statusBarItem = window.createStatusBarItem();
    this.statusBarItem.command = StatusBarToggle.toggleCodeCovCommand;
    this.statusBarItem.text = this.isEnabled ? StatusBarToggle.hideIcon : StatusBarToggle.showIcon;
    this.statusBarItem.tooltip = StatusBarToggle.toolTip;
    this.statusBarItem.show();
  }

  public get isHighlightingEnabled(): boolean {
    return this.isEnabled;
  }

  public toggle(active: boolean) {
    this.isEnabled = active;
    this.statusBarItem.text = active ? StatusBarToggle.hideIcon : StatusBarToggle.showIcon;
  }

  public dispose() {
    this.statusBarItem.dispose();
  }
}
