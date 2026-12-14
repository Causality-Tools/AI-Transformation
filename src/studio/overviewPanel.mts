// The Overview dashboard: a webview panel in the editor area. It loads only the bundled files in dist/webview,
// under a content security policy with a fresh nonce, and takes only the messages protocol.mts allows.

import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { overviewState, wikiId, type WikiInfo } from './overview.mts';
import { PROTOCOL_VERSION, parseToExtension, type ToWebview } from './protocol.mts';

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
    panel.webview.html = html(panel.webview, root);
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
      case 'wiki.open': {
        // The id is resolved here, against the wikis the extension found; the webview never names a file.
        const wikis = this.wiki.list() ?? [];
        const target = wikis.find((_, i) => wikiId(i) === message.payload.wikiId);
        if (target?.home) void this.wiki.openPage(target.home);
        else void vscode.commands.executeCommand('aiTransformation.wiki.focus');
        break;
      }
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

function html(webview: vscode.Webview, root: vscode.Uri): string {
  const nonce = randomBytes(16).toString('base64');
  const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, name)).toString();
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`,
    `img-src ${webview.cspSource}`,
    `font-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('tokens.css')}">
<link rel="stylesheet" href="${asset('overview.css')}">
<title>Overview</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${asset('overview.js')}"></script>
</body>
</html>`;
}
