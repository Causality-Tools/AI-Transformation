// The Studio: AI Transformation's own views, beside the Wiki Viewer. src/extension.js loads this bundle
// (dist/studio.js) inside a guard, so the wiki keeps working if it is missing or fails.

import * as vscode from 'vscode';
import { NavTree } from './navTree.mts';
import { OverviewPanel, type WikiApi } from './overviewPanel.mts';

export function activate(context: vscode.ExtensionContext, wiki: WikiApi): void {
  context.subscriptions.push(
    vscode.window.createTreeView('aiTransformation.nav', { treeDataProvider: new NavTree() }),
    vscode.commands.registerCommand('aiTransformation.openOverview', () => OverviewPanel.show(context.extensionUri, wiki)),
  );
}
