// The Studio: AI Transformation's own views, beside the Wiki Viewer. src/extension.js loads this bundle
// (dist/studio.js) inside a guard, so the wiki keeps working if it is missing or fails.

import * as vscode from 'vscode';
import { DEMO_SCHEME, DemoData, DemoFiles, DemoPanel, openDemoTarget } from './demoPanel.mts';
import { NavTree } from './navTree.mts';
import { OverviewPanel, type WikiApi } from './overviewPanel.mts';

export function activate(context: vscode.ExtensionContext, wiki: WikiApi): void {
  const demo = new DemoData(context.extensionUri);
  const open = (target: unknown) => openDemoTarget(demo, wiki, target);
  context.subscriptions.push(
    vscode.window.createTreeView('aiTransformation.nav', { treeDataProvider: new NavTree() }),
    vscode.commands.registerCommand('aiTransformation.openOverview', () => OverviewPanel.show(context.extensionUri, wiki)),
    vscode.commands.registerCommand('aiTransformation.openDemo', () => DemoPanel.show(context.extensionUri, demo, open)),
    // Not in the manifest, so not in the Command Palette: the demo panel's own route to open what it offers, by
    // opaque id only. The host tests use it to follow the same route.
    vscode.commands.registerCommand('aiTransformation.demo.openTarget', open),
    vscode.workspace.registerTextDocumentContentProvider(DEMO_SCHEME, new DemoFiles(demo)),
  );
}
