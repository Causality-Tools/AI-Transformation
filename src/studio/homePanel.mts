// Home: the Causality Tools mark and the ways in, in the editor area. It fills an empty window by itself and makes
// way when something opens; homeMove in home.mts decides. The same page rules as the other panels: bundled files
// only, under a content security policy, and only the messages protocol.mts allows.

import * as vscode from 'vscode';
import { homeMove, homeState, type Scene } from './home.mts';
import { openWiki, type WikiApi } from './overviewPanel.mts';
import { PROTOCOL_VERSION, parseFromHome, type ToHome } from './protocol.mts';
import type { Setup } from './setupService.mts';
import { webviewHtml } from './webviewHtml.mts';

export const HOME_VIEW_TYPE = 'aiTransformation.home';
/** Closing one tab and opening another arrive as separate events; the pause lets a swap settle. */
const SETTLE_MS = 200;
/** The extension can start before VS Code has brought back the tabs from last time. */
const START_MS = 600;

export class Home implements vscode.Disposable {
  private readonly extensionUri: vscode.Uri;
  private readonly wiki: WikiApi;
  private readonly setup: Setup;
  private readonly disposables: vscode.Disposable[] = [];
  private panel: vscode.WebviewPanel | undefined;
  private byItself = false;
  private dismissed = false;
  private timer: NodeJS.Timeout | undefined;
  private sent = 0;

  constructor(extensionUri: vscode.Uri, wiki: WikiApi, setup: Setup) {
    this.extensionUri = extensionUri;
    this.wiki = wiki;
    this.setup = setup;
    this.disposables.push(
      vscode.window.tabGroups.onDidChangeTabs(() => this.later()),
      vscode.window.tabGroups.onDidChangeTabGroups(() => this.later()),
      wiki.onDidChange(() => this.post()),
      setup.onDidChange(() => this.post()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.post()),
    );
    this.later(START_MS);
  }

  get isOpen(): boolean {
    return !!this.panel;
  }

  /** Opens Home because the person asked, or brings it forward. */
  show(): void {
    this.byItself = false;
    if (this.panel) this.panel.reveal();
    else this.open(false);
  }

  private later(ms = SETTLE_MS): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.consider(), ms);
  }

  private consider(): void {
    const isHome = (tab: vscode.Tab) =>
      tab.input instanceof vscode.TabInputWebview && tab.input.viewType.endsWith(HOME_VIEW_TYPE);
    const others = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((tab) => !isHome(tab)).length;
    if (others > 0) this.dismissed = false;
    const scene: Scene = {
      others,
      home: !this.panel ? 'closed' : this.byItself ? 'opened by itself' : 'opened by hand',
      dismissed: this.dismissed,
      automatic: vscode.workspace.getConfiguration('aiTransformation').get('home.openAutomatically') !== false,
    };
    switch (homeMove(scene)) {
      case 'open':
        this.byItself = true;
        this.open(true);
        break;
      case 'close': {
        const panel = this.panel;
        this.panel = undefined;
        panel?.dispose();
        break;
      }
    }
  }

  private open(preserveFocus: boolean): void {
    const root = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    const panel = vscode.window.createWebviewPanel(
      HOME_VIEW_TYPE,
      'Home',
      { viewColumn: vscode.ViewColumn.Active, preserveFocus },
      { enableScripts: true, localResourceRoots: [root] },
    );
    this.panel = panel;
    const mark = (kind: string) => vscode.Uri.joinPath(this.extensionUri, 'media', `mark-${kind}.svg`);
    panel.iconPath = { dark: mark('dark'), light: mark('light') };
    panel.webview.html = webviewHtml(panel.webview, root, { title: 'Home', bundle: 'home' });
    const receiving = panel.webview.onDidReceiveMessage((raw) => this.receive(raw));
    panel.onDidDispose(() => {
      receiving.dispose();
      // Closed here, `panel` was already forgotten; still set, the person closed it.
      if (this.panel !== panel) return;
      this.panel = undefined;
      this.dismissed = true;
    });
  }

  private receive(raw: unknown): void {
    const message = parseFromHome(raw);
    if (!message) {
      console.warn('[ai-transformation] Home sent a message that was not allowed; it was ignored');
      return;
    }
    const run = (command: string) => void vscode.commands.executeCommand(command);
    switch (message.type) {
      case 'home.ready':
        return this.post();
      case 'overview.show':
        return run('aiTransformation.openOverview');
      case 'demo.show':
        return run('aiTransformation.openDemo');
      case 'wiki.show':
        return run('aiTransformation.wiki.focus');
      case 'wiki.open':
        return openWiki(this.wiki, message.payload.wikiId);
      case 'folder.open':
        return run('vscode.openFolder');
      case 'setup.complete':
        return run('aiTransformation.completeSetup');
      case 'setup.undo':
        return run('aiTransformation.undoSetup');
    }
  }

  private post(): void {
    if (!this.panel) return;
    const message: ToHome = {
      v: PROTOCOL_VERSION,
      requestId: `home-${++this.sent}`,
      type: 'home.state',
      payload: homeState({
        workspace: vscode.workspace.name,
        wikis: this.wiki.list(),
        setup: this.setup.state(),
      }),
    };
    void this.panel.webview.postMessage(message);
  }

  dispose(): void {
    clearTimeout(this.timer);
    for (const d of this.disposables.splice(0)) d.dispose();
    const panel = this.panel;
    this.panel = undefined;
    panel?.dispose();
  }
}
