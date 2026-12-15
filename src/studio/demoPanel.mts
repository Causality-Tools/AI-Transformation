// The demo panel: the made-up Project Atlas in its own editor tab, apart from the workspace Overview, so made-up
// and real data never share a screen. Its data comes only from the extension's own examples/demo-atlas folder.
// A wiki page opens in the Markdown preview; a source file opens read-only, served by DemoFiles.

import * as vscode from 'vscode';
import { DEMO_FOLDER, TARGET_ID, demoState, parseDemoProject, wikiPages, type DemoBuild } from './demo.mts';
import { Invalid } from './check.mts';
import type { WikiApi } from './overviewPanel.mts';
import { PROTOCOL_VERSION, parseFromDemo, type ToDemo } from './protocol.mts';
import { webviewHtml } from './webviewHtml.mts';

export const DEMO_VIEW_TYPE = 'aiTransformation.demo';
export const DEMO_SCHEME = 'ai-transformation-demo';

export type Loaded = { ok: true; build: DemoBuild } | { ok: false; error: string };

class Unreadable extends Error {}

/** The demo data, read once from the extension's folder and again only when Retry asks. */
export class DemoData {
  readonly root: vscode.Uri;
  private loading: Promise<Loaded> | undefined;

  constructor(extensionUri: vscode.Uri) {
    this.root = vscode.Uri.joinPath(extensionUri, ...DEMO_FOLDER.split('/'));
  }

  get(reload = false): Promise<Loaded> {
    if (reload || !this.loading) this.loading = this.read();
    return this.loading;
  }

  /** A path inside the demo folder. Callers pass only paths that check.mts's relPath accepted. */
  uri(path: string): vscode.Uri {
    return vscode.Uri.joinPath(this.root, ...path.split('/'));
  }

  private async text(path: string): Promise<string> {
    try {
      return new TextDecoder().decode(await vscode.workspace.fs.readFile(this.uri(path)));
    } catch {
      throw new Unreadable(`${path} could not be read from the demo folder`);
    }
  }

  private async read(): Promise<Loaded> {
    try {
      const project = parseDemoProject(await this.text('project.json'));
      if (!project.ok) return project;
      const pages = wikiPages(await this.text(`${project.value.wiki.path}/.order`));
      if (!pages.ok) return pages;
      const build = demoState(project.value, pages.value);
      for (const target of build.targets.values()) {
        try {
          await vscode.workspace.fs.stat(this.uri(target.path));
        } catch {
          return { ok: false, error: `${target.path} is missing from the demo folder` };
        }
      }
      return { ok: true, build };
    } catch (err) {
      if (err instanceof Invalid) return { ok: false, error: `project.json, ${err.message}` };
      if (err instanceof Unreadable) return { ok: false, error: err.message };
      throw err;
    }
  }
}

/** Opens what an opaque id names, if the loaded demo offered it. Returns whether anything opened. */
export async function openDemoTarget(data: DemoData, wiki: WikiApi, target: unknown): Promise<boolean> {
  if (typeof target !== 'string' || !TARGET_ID.test(target)) return false;
  const loaded = await data.get();
  const found = loaded.ok ? loaded.build.targets.get(target) : undefined;
  if (!found) return false;
  if (found.kind === 'page') {
    await wiki.openPage(data.uri(found.path).fsPath);
  } else {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: DEMO_SCHEME, path: `/${found.path}` }));
    await vscode.window.showTextDocument(doc, { preview: true });
  }
  return true;
}

/** Serves the demo's source files read-only: a document from a content provider cannot be edited or saved. */
export class DemoFiles implements vscode.TextDocumentContentProvider {
  private readonly data: DemoData;

  constructor(data: DemoData) {
    this.data = data;
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const path = uri.path.replace(/^\//, '');
    const loaded = await this.data.get();
    const offered = loaded.ok && [...loaded.build.targets.values()].some((t) => t.kind === 'file' && t.path === path);
    if (!offered) throw new Error('This is not a file of the demo project.');
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(this.data.uri(path)));
  }
}

export class DemoPanel {
  private static current: DemoPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly data: DemoData;
  private readonly open: (target: string) => Promise<boolean>;
  private readonly disposables: vscode.Disposable[] = [];
  private sent = 0;

  static show(extensionUri: vscode.Uri, data: DemoData, open: (target: string) => Promise<boolean>): void {
    if (DemoPanel.current) {
      DemoPanel.current.panel.reveal();
      return;
    }
    const root = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
    const panel = vscode.window.createWebviewPanel(DEMO_VIEW_TYPE, 'Demo project', vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [root],
    });
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'studio.svg');
    DemoPanel.current = new DemoPanel(panel, root, data, open);
  }

  private constructor(panel: vscode.WebviewPanel, root: vscode.Uri, data: DemoData, open: (target: string) => Promise<boolean>) {
    this.panel = panel;
    this.data = data;
    this.open = open;
    panel.webview.html = webviewHtml(panel.webview, root, { title: 'Demo project', bundle: 'demo' });
    this.disposables.push(
      panel.onDidDispose(() => this.dispose()),
      panel.webview.onDidReceiveMessage((raw) => this.receive(raw)),
    );
    void data.get().then((loaded) => this.title(loaded));
  }

  private receive(raw: unknown): void {
    const message = parseFromDemo(raw);
    if (!message) {
      console.warn('[ai-transformation] the demo panel sent a message that was not allowed; it was ignored');
      return;
    }
    switch (message.type) {
      case 'demo.ready':
        void this.post(false);
        break;
      case 'demo.retry':
        void this.post(true);
        break;
      case 'demo.open':
        void this.open(message.payload.target);
        break;
    }
  }

  private title(loaded: Loaded): void {
    // The tab always says demo, whatever the data calls the project.
    this.panel.title = loaded.ok ? `${loaded.build.state.name} (demo)` : 'Demo project';
  }

  private async post(reload: boolean): Promise<void> {
    const loaded = await this.data.get(reload);
    if (!loaded.ok) console.error(`[ai-transformation] the demo data could not be read: ${loaded.error}`);
    this.title(loaded);
    const requestId = `demo-${++this.sent}`;
    const message: ToDemo = loaded.ok
      ? { v: PROTOCOL_VERSION, requestId, type: 'demo.state', payload: loaded.build.state }
      : { v: PROTOCOL_VERSION, requestId, type: 'demo.error', payload: { message: loaded.error } };
    void this.panel.webview.postMessage(message);
  }

  private dispose(): void {
    DemoPanel.current = undefined;
    for (const d of this.disposables.splice(0)) d.dispose();
  }
}
