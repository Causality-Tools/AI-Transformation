// Finds the project file of the open folder. Only the top of each workspace folder is looked at, never below it, so the
// made-up example inside a clone of this repository is not taken for someone's project.

import { basename } from 'node:path';
import * as vscode from 'vscode';
import { MAX_PROJECT_FILE_CHARS, PROJECT_FILE, checkProject, type ProjectFile } from './projectFile.mts';
import { backlogHost } from './backlogPlace.mts';
import type { ProjectView } from './overview.mts';

export type Found =
  | { status: 'reading' | 'none' }
  | { status: 'several'; count: number }
  | { status: 'invalid'; uri: vscode.Uri; problems: number }
  | { status: 'ready'; uri: vscode.Uri; folder: string; project: ProjectFile };

const PATTERN = '*.ai-project.json';

export class ProjectSource implements vscode.Disposable {
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  #watchers: vscode.Disposable[] = [];
  #found: Found = { status: 'reading' };
  #turn = 0;
  #latest: Promise<void> = Promise.resolve();
  #timer: NodeJS.Timeout | undefined;

  constructor() {
    this.#subscriptions = [this.#changed, vscode.workspace.onDidChangeWorkspaceFolders(() => this.#watch())];
    this.#watch();
  }

  get found(): Found {
    return this.#found;
  }

  /** The project as a webview may see it: no path and no address. */
  view(): ProjectView {
    const f = this.#found;
    if (f.status === 'ready') return { status: 'ready', name: f.project.displayName, classification: f.project.classification, backlog: backlogHost(f.project) };
    if (f.status === 'invalid') return { status: 'invalid', problems: f.problems };
    if (f.status === 'several') return { status: 'several', count: f.count };
    return { status: 'none' };
  }

  #watch(): void {
    for (const w of this.#watchers.splice(0)) w.dispose();
    const soon = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void this.#read(), 200);
    };
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, PATTERN));
      this.#watchers.push(watcher, watcher.onDidCreate(soon), watcher.onDidChange(soon), watcher.onDidDelete(soon));
    }
    void this.#read();
  }

  /** Reads the file again now, for something about to act on it just after it was written: the watcher comes later. */
  async reread(): Promise<void> {
    let mine = this.#read();
    for (;;) {
      await mine;
      // A newer reading that began meanwhile is the one that counts.
      if (mine === this.#latest) return;
      mine = this.#latest;
    }
  }

  #read(): Promise<void> {
    return (this.#latest = this.#readOnce());
  }

  async #readOnce(): Promise<void> {
    const turn = ++this.#turn;
    const found = await this.#find();
    if (turn !== this.#turn) return;
    this.#found = found;
    this.#changed.fire();
  }

  async #find(): Promise<Found> {
    const files: { uri: vscode.Uri; folder: vscode.Uri }[] = [];
    for (const { uri: folder } of vscode.workspace.workspaceFolders ?? []) {
      if (folder.scheme !== 'file') continue;
      try {
        for (const [name, type] of await vscode.workspace.fs.readDirectory(folder)) {
          if (type & vscode.FileType.File && PROJECT_FILE.test(name)) files.push({ uri: vscode.Uri.joinPath(folder, name), folder });
        }
      } catch {
        // A folder that cannot be read has no project to offer.
      }
    }
    const [only, ...others] = files;
    if (!only) return { status: 'none' };
    if (others.length) return { status: 'several', count: files.length };
    try {
      const { size } = await vscode.workspace.fs.stat(only.uri);
      // A character is at most three bytes here; the checker applies the exact limit.
      if (size > MAX_PROJECT_FILE_CHARS * 3) return { status: 'invalid', uri: only.uri, problems: 1 };
      const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(only.uri));
      const { project, problems } = checkProject(text);
      return project
        ? { status: 'ready', uri: only.uri, folder: only.folder.fsPath, project }
        : { status: 'invalid', uri: only.uri, problems: problems.length };
    } catch (err) {
      console.error(`[ai-transformation] ${basename(only.uri.path)} could not be read`, err);
      return { status: 'invalid', uri: only.uri, problems: 1 };
    }
  }

  /** Opens the project file that needs attention, for Check Project File. */
  async open(): Promise<void> {
    if (this.#found.status === 'invalid' || this.#found.status === 'ready') await vscode.window.showTextDocument(this.#found.uri, { preview: false });
  }

  dispose(): void {
    clearTimeout(this.#timer);
    for (const d of [...this.#watchers, ...this.#subscriptions]) d.dispose();
  }
}
