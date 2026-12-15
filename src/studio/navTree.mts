// The Studio navigation: one row per section, under a Complete Setup row while setup is still to do. A live section
// runs its command; a planned one says it is not available yet and does nothing.

import * as vscode from 'vscode';
import { SECTIONS, type Section } from './sections.mts';
import type { Setup } from './setupService.mts';

const SETUP = 'setup';
type Row = typeof SETUP | Section;

export class NavTree implements vscode.TreeDataProvider<Row>, vscode.Disposable {
  private readonly setup: Setup;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly listening: vscode.Disposable;

  constructor(setup: Setup) {
    this.setup = setup;
    this.listening = setup.onDidChange(() => this.changed.fire());
  }

  getChildren(element?: Row): Row[] {
    if (element) return [];
    return this.setup.state().status === 'pending' ? [SETUP, ...SECTIONS] : [...SECTIONS];
  }

  getTreeItem(row: Row): vscode.TreeItem {
    if (row === SETUP) return this.setupRow();
    const item = new vscode.TreeItem(row.label, vscode.TreeItemCollapsibleState.None);
    item.id = `section:${row.id}`;
    if (row.availability === 'live') {
      item.iconPath = new vscode.ThemeIcon(row.icon);
      item.tooltip = row.detail;
      if (row.command) item.command = { command: row.command, title: row.label };
    } else {
      item.iconPath = new vscode.ThemeIcon(row.icon, new vscode.ThemeColor('disabledForeground'));
      item.description = 'Not available yet';
      item.tooltip = `${row.detail} Not available yet.`;
    }
    return item;
  }

  private setupRow(): vscode.TreeItem {
    const state = this.setup.state();
    const item = new vscode.TreeItem('Complete Setup', vscode.TreeItemCollapsibleState.None);
    item.id = SETUP;
    item.iconPath = new vscode.ThemeIcon('wand', new vscode.ThemeColor('textLink.foreground'));
    item.description = 'One click';
    item.tooltip = [...(state.status === 'pending' ? state.changes : []), 'Undo Setup puts your settings back.'].join('\n');
    item.command = { command: 'aiTransformation.completeSetup', title: 'Complete Setup' };
    return item;
  }

  dispose(): void {
    this.listening.dispose();
    this.changed.dispose();
  }
}
