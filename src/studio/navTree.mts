// The Studio navigation: one row per section. A live section runs its command; a planned one says it is not
// available yet and does nothing.

import * as vscode from 'vscode';
import { SECTIONS, type Section } from './sections.mts';

export class NavTree implements vscode.TreeDataProvider<Section> {
  getChildren(element?: Section): Section[] {
    return element ? [] : [...SECTIONS];
  }

  getTreeItem(section: Section): vscode.TreeItem {
    const item = new vscode.TreeItem(section.label, vscode.TreeItemCollapsibleState.None);
    item.id = `section:${section.id}`;
    if (section.availability === 'live') {
      item.iconPath = new vscode.ThemeIcon(section.icon);
      item.tooltip = section.detail;
      if (section.command) item.command = { command: section.command, title: section.label };
    } else {
      item.iconPath = new vscode.ThemeIcon(section.icon, new vscode.ThemeColor('disabledForeground'));
      item.description = 'Not available yet';
      item.tooltip = `${section.detail} Not available yet.`;
    }
    return item;
  }
}
