// The Claude page's list of what Claude Code is told: found by told.mts, kept up to date while files change, opened in
// VS Code's own editor, and deleted to the Trash after a yes. Nothing here sends anything anywhere.

import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import * as vscode from 'vscode';
import type { ProjectSource } from './projectSource.mts';
import { MEMORY_INDEX, NO_TOLD, managedFile, withoutMemoryLine, type ToldState } from './told.mts';
import { findTold, type Found } from './toldFind.mts';

const PAUSE_MS = 300;
const reason = (err: unknown) => String((err instanceof Error && err.message) || err).slice(0, 300);

/** The person's own Claude Code folder: the one CLAUDE_CONFIG_DIR names, as Claude Code reads it, or ~/.claude. */
export const configDir = (): string => process.env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude');

export class ToldSource implements vscode.Disposable {
  readonly #project: ProjectSource;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  #watchers: vscode.Disposable[] = [];
  #watching = '';
  #found = new Map<string, Found>();
  #state: ToldState = NO_TOLD;
  #started = false;
  #turn = 0;
  #timer: NodeJS.Timeout | undefined;

  constructor(project: ProjectSource) {
    this.#project = project;
    const soon = () => this.#started && this.#soon();
    this.#subscriptions = [
      this.#changed,
      project.onDidChange(soon),
      vscode.workspace.onDidChangeWorkspaceFolders(soon),
      vscode.workspace.onDidSaveTextDocument((d) => d.uri.scheme === 'file' && d.fileName.toLowerCase().endsWith('.md') && soon()),
    ];
  }

  state(): ToldState {
    if (!this.#started) {
      this.#started = true;
      void this.#read();
    }
    return this.#state;
  }

  refresh(): void {
    this.#started = true;
    void this.#read();
  }

  /** Opens the file in VS Code's own editor, as any other. */
  async open(id: string): Promise<void> {
    const f = this.#found.get(id);
    if (f) await vscode.window.showTextDocument(vscode.Uri.file(f.path), { preview: false });
  }

  /** After a yes, moves the file to the Trash, or deletes it when VS Code's Trash is off. A memory's line in MEMORY.md goes too, so Claude is not sent to it. */
  async delete(id: string): Promise<void> {
    const f = this.#found.get(id);
    if (!f?.canDelete) return;
    if (vscode.workspace.textDocuments.some((d) => d.uri.scheme === 'file' && d.uri.fsPath === f.path && d.isDirty)) {
      void vscode.window.showWarningMessage(`${f.name} has changes that are not saved. Save or undo them, then delete it.`);
      return;
    }
    const indexPath = f.kind === 'memory' ? join(dirname(f.path), MEMORY_INDEX) : undefined;
    const index = indexPath ? await vscode.workspace.openTextDocument(vscode.Uri.file(indexPath)).then((d) => d, () => undefined) : undefined;
    if (index?.isDirty) {
      void vscode.window.showWarningMessage(`${MEMORY_INDEX} has changes that are not saved. Save or undo them, then delete the memory.`);
      return;
    }
    const lined = index && withoutMemoryLine(index.getText(), basename(f.path)).removed > 0;
    // VS Code's own setting says whether a delete goes to the Trash; it does unless the person switched that off.
    const trash = vscode.workspace.getConfiguration('files').get<boolean>('enableTrash', true);
    const detail = [
      trash ? 'It goes to the Trash, so it can be put back.' : 'It is deleted for good: VS Code’s Trash is switched off (files.enableTrash).',
      'Claude Code no longer reads it from its next session.',
      lined ? `Its line in ${MEMORY_INDEX} is taken out too.` : '',
      f.by ? `${f.by} still names it with @.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    const yes = trash ? 'Move to Trash' : 'Delete';
    if ((await vscode.window.showWarningMessage(`Delete ${f.name}?`, { modal: true, detail }, yes)) !== yes) return;
    try {
      await vscode.workspace.fs.delete(vscode.Uri.file(f.path), { useTrash: trash });
    } catch (err) {
      void vscode.window.showErrorMessage(`${f.name} could not be ${trash ? 'moved to the Trash' : 'deleted'}: ${reason(err)}`);
      return;
    }
    if (index && !index.isDirty) {
      // Worked out again now, in case Claude wrote to it while the question was open.
      const { text, removed } = withoutMemoryLine(index.getText(), basename(f.path));
      if (removed) {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(index.uri, new vscode.Range(index.positionAt(0), index.positionAt(index.getText().length)), text);
        if ((await vscode.workspace.applyEdit(edit)) && !(await index.save())) void vscode.window.showWarningMessage(`${MEMORY_INDEX} could not be saved.`);
      }
    }
    this.refresh();
  }

  #soon(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#read(), PAUSE_MS);
  }

  #folder(): { folder: string; clones: { name: string; path: string }[] } | undefined {
    const { found } = this.#project;
    if (found.status === 'ready') {
      const clones = [...found.project.repositories, ...found.project.wikis].map((c) => ({ name: c.id, path: join(found.folder, ...c.path.split('/')) }));
      return { folder: found.folder, clones };
    }
    const open = vscode.workspace.workspaceFolders?.find((f) => f.uri.scheme === 'file');
    return open && { folder: open.uri.fsPath, clones: [] };
  }

  async #read(): Promise<void> {
    const turn = ++this.#turn;
    const at = this.#folder();
    if (!at) {
      this.#show(turn, new Map(), { status: 'ready', open: false, files: [], cut: false });
      return;
    }
    const config = configDir();
    const { files, cut } = await findTold({ ...at, config, home: homedir(), managed: managedFile(process.platform) }).catch(() => ({ files: [], cut: false }));
    if (turn !== this.#turn) return;
    this.#watch(at.folder, config, files);
    const shown = files.map(({ path: _, ...f }) => f);
    this.#show(turn, new Map(files.map((f) => [f.id, f])), { status: 'ready', open: true, files: shown, cut });
  }

  #show(turn: number, found: Map<string, Found>, state: ToldState): void {
    if (turn !== this.#turn) return;
    this.#found = found;
    this.#state = state;
    this.#changed.fire();
  }

  /** Watches the workspace, the person's own folders and the memory folders: each by itself, never the whole of
   *  ~/.claude, where Claude Code writes all the time. */
  #watch(folder: string, config: string, files: Found[]): void {
    const memory = [...new Set(files.filter((f) => f.group === 'memory').map((f) => dirname(f.path)))];
    const key = [folder, config, ...memory].join('\n');
    if (key === this.#watching) return;
    this.#watching = key;
    for (const w of this.#watchers.splice(0)) w.dispose();
    const soon = () => this.#soon();
    const on = (base: string, glob: string) => {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(base), glob));
      this.#watchers.push(w, w.onDidCreate(soon), w.onDidChange(soon), w.onDidDelete(soon));
    };
    on(folder, '**/{CLAUDE.md,CLAUDE.local.md,.claude/**/*.md}');
    on(config, 'CLAUDE.md');
    for (const d of ['rules', 'agents', 'commands', 'output-styles']) on(join(config, d), '**/*.md');
    for (const d of memory) on(d, '*.md');
  }

  dispose(): void {
    clearTimeout(this.#timer);
    for (const d of [...this.#watchers, ...this.#subscriptions]) d.dispose();
  }
}
