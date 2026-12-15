// The Overview dashboard: a webview panel in the editor area. It loads only the bundled files in dist/webview,
// under a content security policy with a fresh nonce, and takes only the messages protocol.mts allows.

import * as vscode from 'vscode';
import { overviewState, wikiId, type WikiInfo } from './overview.mts';
import { PROTOCOL_VERSION, parseToExtension, type ToWebview } from './protocol.mts';
import { webviewHtml } from './webviewHtml.mts';

export const OVERVIEW_VIEW_TYPE = 'aiTransformation.overview';

/** What the Studio needs from the wiki viewer. */
export interface WikiApi {
  /** The wikis found, or undefined before the first search finishes. */
  list(): WikiInfo[] | undefined;
  /** When the wikis were last read, or undefined before the first read. */
  observedAt(): Date | undefined;
  onDidChange: vscode.Event<unknown>;
  openPage(file: string): Thenable<unknown>;
}

/** Opens a wiki's first page. The id is resolved here, against the wikis the extension found; a webview never names
 *  a file. */
export function openWiki(wiki: WikiApi, id: string): void {
  const target = (wiki.list() ?? []).find((_, i) => wikiId(i) === id);
  if (target?.home) void wiki.openPage(target.home);
  else void vscode.commands.executeCommand('aiTransformation.wiki.focus');
}

export class OverviewPanel {
  private static current: OverviewPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly wiki: WikiApi;
  private readonly disposables: vscode.Disposable[] = [];
  private sent = 0;

  static show(extensionUri: vscode.Uri, wiki: WikiApi): void {
    if (OverviewPanel.current) {
      OverviewPanel.current.panel.reveal();
      return;
    }
    const root = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
    const panel = vscode.window.createWebviewPanel(OVERVIEW_VIEW_TYPE, 'Overview', vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [root],
    });
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'studio.svg');
    OverviewPanel.current = new OverviewPanel(panel, root, wiki);
  }

  private constructor(panel: vscode.WebviewPanel, root: vscode.Uri, wiki: WikiApi) {
    this.panel = panel;
    this.wiki = wiki;
    panel.webview.html = webviewHtml(panel.webview, root, { title: 'Overview', bundle: 'overview' });
    this.disposables.push(
      panel.onDidDispose(() => this.dispose()),
      panel.webview.onDidReceiveMessage((raw) => this.receive(raw)),
      wiki.onDidChange(() => this.post()),
    );
  }

  private receive(raw: unknown): void {
    const message = parseToExtension(raw);
    if (!message) {
      console.warn('[ai-transformation] the Overview sent a message that was not allowed; it was ignored');
      return;
    }
    switch (message.type) {
      case 'overview.ready':
        this.post();
        break;
      case 'wiki.show':
        void vscode.commands.executeCommand('aiTransformation.wiki.focus');
        break;
      case 'demo.show':
        void vscode.commands.executeCommand('aiTransformation.openDemo');
        break;
      case 'wiki.open':
        openWiki(this.wiki, message.payload.wikiId);
        break;
    }
  }

  private post(): void {
    const folders = vscode.workspace.workspaceFolders;
    const message: ToWebview = {
      v: PROTOCOL_VERSION,
      requestId: `state-${++this.sent}`,
      type: 'overview.state',
      payload: overviewState({
        wikis: this.wiki.list(),
        workspace: vscode.workspace.name ?? folders?.[0]?.name,
        observedAt: this.wiki.observedAt(),
      }),
    };
    void this.panel.webview.postMessage(message);
  }

  private dispose(): void {
    OverviewPanel.current = undefined;
    for (const d of this.disposables.splice(0)) d.dispose();
  }
}
