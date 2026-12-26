/*
 * Copyright (c) 2026, salesforce.com, inc.
 * All rights reserved.
 * Licensed under the BSD 3-Clause license.
 * For full license text, see LICENSE.txt file in the repo root or https://opensource.org/licenses/BSD-3-Clause
 */

import * as path from 'node:path';
import * as vscode from 'vscode';
import { URI } from 'vscode-uri';
import { BaseWorkspaceContext } from '../../src/baseContext';
import { findLwcNamespaceRoots } from './namespaceUtils';

export class WorkspaceContext extends BaseWorkspaceContext {
  /**
   * @returns string list of all lwc and aura namespace roots
   */
  protected async findNamespaceRootsUsingType(): Promise<{ lwc: string[]; aura: string[] }> {
    const roots: { lwc: string[]; aura: string[] } = {
      lwc: [],
      aura: []
    };
    switch (this.type) {
      case 'SFDX':
        // For SFDX workspaces, check for both lwc and aura directories
        await this.workspaceRoots.reduce(async (previous, root) => {
          await previous;
          const forceAppPath = path.join(root, 'force-app', 'main', 'default');
          const utilsPath = path.join(root, 'utils', 'meta');
          const registeredEmptyPath = path.join(root, 'registered-empty-folder', 'meta');

          if (
            await vscode.workspace.fs
              .stat(URI.file(path.join(forceAppPath, 'lwc')))
              .then(stat => stat.type === vscode.FileType.Directory)
          ) {
            roots.lwc.push(path.join(forceAppPath, 'lwc'));
          }
          if (
            await vscode.workspace.fs
              .stat(URI.file(path.join(utilsPath, 'lwc')))
              .then(stat => stat.type === vscode.FileType.Directory)
          ) {
            roots.lwc.push(path.join(utilsPath, 'lwc'));
          }
          if (
            await vscode.workspace.fs
              .stat(URI.file(path.join(registeredEmptyPath, 'lwc')))
              .then(stat => stat.type === vscode.FileType.Directory)
          ) {
            roots.lwc.push(path.join(registeredEmptyPath, 'lwc'));
          }
          if (
            await vscode.workspace.fs
              .stat(URI.file(path.join(forceAppPath, 'aura')))
              .then(stat => stat.type === vscode.FileType.Directory)
          ) {
            roots.aura.push(path.join(forceAppPath, 'aura'));
          }
        }, Promise.resolve());
        return roots;
      case 'CORE_ALL': {
        // optimization: search only inside project/modules/
        const projects = await vscode.workspace.fs.readDirectory(URI.file(this.workspaceRoots[0]));
        await projects.reduce(async (previous, [project]) => {
          await previous;
          const modulesDir = path.join(this.workspaceRoots[0], project, 'modules');
          if (
            await vscode.workspace.fs.stat(URI.file(modulesDir)).then(stat => stat.type === vscode.FileType.Directory)
          ) {
            roots.lwc.push(...(await findLwcNamespaceRoots(modulesDir, this.fileSystemAccessor, 2)));
          }
        }, Promise.resolve());
        return roots;
      }
      case 'CORE_PARTIAL':
        // optimization: search only inside modules/
        await this.workspaceRoots.reduce(async (previous, ws) => {
          await previous;
          const modulesDir = path.join(ws, 'modules');
          if (
            await vscode.workspace.fs.stat(URI.file(modulesDir)).then(stat => stat.type === vscode.FileType.Directory)
          ) {
            roots.lwc.push(...(await findLwcNamespaceRoots(path.join(ws, 'modules'), this.fileSystemAccessor, 2)));
          }
        }, Promise.resolve());
        return roots;
      case 'STANDARD':
      case 'STANDARD_LWC':
      case 'MONOREPO':
      case 'UNKNOWN': {
        const depth = this.type === 'MONOREPO' ? 8 : 6;
        roots.lwc.push(...(await findLwcNamespaceRoots(this.workspaceRoots[0], this.fileSystemAccessor, depth)));
        return roots;
      }
    }
    return roots;
  }
}
