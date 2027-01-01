/*
 * Copyright (c) 2027, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */
import { isNotUndefined, isUndefined } from 'effect/Predicate';
import * as vscode from 'vscode';
import { nls } from '../messages';

type OrgBrowserTreeItemKind =
  /** a normal metadata type */
  | 'type'
  /** a metadata type that has a folder (Dashboard, Document, EmailTemplate, Report) */
  | 'folderType'
  /** a folder in one of the folder types*/
  | 'folder'
  /** a component that can be retrieved, the lowest level of the tree */
  | 'component'
  /** a custom object (so that its fields can be displayed and retrieved*/
  | 'customObject';

export type OrgBrowserFilePresence = 'present' | 'absent' | 'unknown';

export const toOrgBrowserFilePresence = (
  inWorkspace: boolean | undefined,
  workspacePresenceAvailable: boolean | undefined
): OrgBrowserFilePresence | undefined => {
  if (workspacePresenceAvailable === false) return 'unknown';
  if (isUndefined(inWorkspace)) return undefined;
  return inWorkspace ? 'present' : 'absent';
};

type OrgBrowserTreeItemInputs = {
  kind: OrgBrowserTreeItemKind;
  /** Metadata Type that you could use to retrieve the node */
  xmlName: string;
  folderName?: string;
  componentName?: string;
  // The label to display in the tree
  label: string;
  /** The node name searched by an unstructured Org Browser search. */
  searchName?: string;
  /** Workspace presence for a component; omitted for metadata-type roots. */
  filePresence?: OrgBrowserFilePresence;
  /** Whether the component is present in the active org */
  orgPresent?: boolean;
  namespace?: string;
};

// Types that have folders
const FOLDER_TYPES = new Set(['Dashboard', 'Document', 'EmailTemplate', 'Report']);
export const isFolderType = (xmlName: string): boolean => FOLDER_TYPES.has(xmlName);

export class OrgBrowserTreeItem extends vscode.TreeItem {
  public readonly kind: OrgBrowserTreeItemKind;
  /** Metadata Type that you could use to retrieve the node */
  public readonly xmlName: string;
  public readonly folderName?: string;
  /** the name of the component that you could use to retrieve the node.  One of the [xmlName] */
  public readonly componentName?: string;
  public readonly namespace?: string;
  public readonly searchName: string;
  public readonly filePresence?: OrgBrowserFilePresence;
  public readonly orgPresent?: boolean;

  constructor(inputs: OrgBrowserTreeItemInputs) {
    super(
      inputs.label,
      inputs.kind === 'component' ? vscode.TreeItemCollapsibleState.None : vscode.TreeItemCollapsibleState.Collapsed
    );
    this.namespace = inputs.namespace;
    this.searchName = inputs.searchName ?? inputs.label;
    this.kind = inputs.kind;
    this.xmlName = inputs.xmlName;
    this.folderName = inputs.folderName;
    this.componentName = inputs.componentName;
    this.filePresence = inputs.filePresence;
    this.orgPresent = inputs.orgPresent;

    if (isNotUndefined(inputs.filePresence)) {
      this.iconPath = getIconPath(inputs.filePresence);
    }

    if (inputs.filePresence === 'unknown') {
      const unavailableDescription = nls.localize('workspace_presence_unavailable_tooltip');
      this.tooltip = unavailableDescription;
      this.accessibilityInformation = {
        role: 'treeitem',
        label: `${inputs.label}, ${unavailableDescription}`
      };
    }

    // Set context value for menu contributions
    this.contextValue = inputs.kind;

    this.id = calculateId(inputs);
  }
}
export const getIconPath = (filePresence: OrgBrowserFilePresence): vscode.ThemeIcon => {
  switch (filePresence) {
    case 'present':
      return new vscode.ThemeIcon('pass-filled');
    case 'absent':
      return new vscode.ThemeIcon('circle-large-outline');
    case 'unknown':
      return new vscode.ThemeIcon('question');
  }
};

/** folder node with the fields needed to list its components */
export const isFolderNode = (
  n: OrgBrowserTreeItem
): n is OrgBrowserTreeItem & { xmlName: string; folderName: string } =>
  n.kind === 'folder' && Boolean(n.xmlName) && Boolean(n.folderName);

/** node whose children are folders (a folderType, or a type that happens to be a folder type) */
export const isFolderListingNode = (n: OrgBrowserTreeItem): boolean =>
  n.kind === 'folderType' || (n.kind === 'type' && isFolderType(n.xmlName));

const calculateId = (inputs: OrgBrowserTreeItemInputs): string => {
  // top-level types
  if (inputs.kind === 'type' || inputs.kind === 'folderType') {
    return inputs.xmlName;
  }
  if (inputs.kind === 'customObject' || inputs.kind === 'component') {
    return `${inputs.xmlName}:${inputs.componentName}`;
  }
  if (inputs.kind === 'folder') {
    return `${inputs.xmlName}:${inputs.folderName}`;
  }

  return `${inputs.xmlName}:${inputs.folderName}:${inputs.componentName}`;
};
