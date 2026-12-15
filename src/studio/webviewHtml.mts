// The page every Studio webview loads: only its bundled script and stylesheets from dist/webview, under a content
// security policy with a fresh nonce. No inline styles, no other origins.

import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

/** The Causality Tools mark for a panel's tab, in the colours that show on a dark and on a light tab. */
export function tabIcon(extensionUri: vscode.Uri): { dark: vscode.Uri; light: vscode.Uri } {
  const mark = (kind: string) => vscode.Uri.joinPath(extensionUri, 'media', `mark-${kind}.svg`);
  return { dark: mark('dark'), light: mark('light') };
}

export function webviewHtml(webview: vscode.Webview, root: vscode.Uri, page: { title: string; bundle: string }): string {
  const nonce = randomBytes(16).toString('base64');
  const asset = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(root, name)).toString();
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`,
    `img-src ${webview.cspSource}`,
    `font-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');
  const title = page.title.replace(/[<>&"]/g, '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${asset('tokens.css')}">
<link rel="stylesheet" href="${asset(`${page.bundle}.css`)}">
<title>${title}</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" src="${asset(`${page.bundle}.js`)}"></script>
</body>
</html>`;
}
