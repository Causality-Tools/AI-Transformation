// Clones the project's wikis and repositories that are not on this computer yet, through VS Code's own Git support. What
// is already there is never touched: each clone is made in a folder of its own and moved into place when it is whole.

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { cloneInto, exists } from './cloneInto.mts';
import { withBranch } from './draft.mts';
import { readSource } from './jsonSource.mts';
import type { Checkout } from './projectFile.mts';
import type { ProjectSource } from './projectSource.mts';

// The part of the Git extension's API (version 1) used here. Older versions of VS Code have no `clone`.
interface Repository {
  checkout(branch: string): Thenable<void>;
}
interface GitApi {
  clone?(address: vscode.Uri, options: { parentPath: vscode.Uri; postCloneAction: 'none' }): Thenable<vscode.Uri | null>;
  openRepository?(root: vscode.Uri): Thenable<Repository | null>;
}
interface GitExtension {
  enabled: boolean;
  getAPI(version: 1): GitApi;
}

type Part = Checkout & { list: 'wikis' | 'repositories' };
const PAUSE_MS = 300;
const reason = (err: unknown) => String((err as { stderr?: string })?.stderr || (err instanceof Error && err.message) || err).trim().replace(/\/\/[^/@\s]*@/g, '//').slice(-300);

export class CloneSource implements vscode.Disposable {
  readonly #project: ProjectSource;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  #missing = 0;
  #started = false;
  #working = false;
  #turn = 0;
  #timer: NodeJS.Timeout | undefined;

  constructor(project: ProjectSource, repositories: { onDidChange: vscode.Event<unknown> }) {
    this.#project = project;
    const soon = () => {
      if (!this.#started) return;
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => void this.#read(), PAUSE_MS);
    };
    this.#subscriptions = [this.#changed, project.onDidChange(soon), repositories.onDidChange(soon)];
  }

  /** How many of the project's parts are not on this computer. The first call starts looking. */
  get missing(): number {
    if (!this.#started) {
      this.#started = true;
      void this.#read();
    }
    return this.#missing;
  }

  async #read(): Promise<void> {
    const turn = ++this.#turn;
    const count = (await this.#find()).length;
    if (turn !== this.#turn || count === this.#missing) return;
    this.#missing = count;
    this.#changed.fire();
  }

  async #find(): Promise<Part[]> {
    const { found } = this.#project;
    if (found.status !== 'ready') return [];
    const parts = (['wikis', 'repositories'] as const).flatMap((list) => found.project[list].map((c): Part => ({ ...c, list })));
    const here = await Promise.all(parts.map((p) => exists(join(found.folder, ...p.path.split('/')))));
    return parts.filter((_, i) => !here[i]);
  }

  /** Clone What Is Missing: asks which, then clones them one after another. Returns whether the person went ahead. */
  async run(): Promise<boolean> {
    if (this.#working) return false;
    await this.#project.reread();
    const { found } = this.#project;
    if (found.status !== 'ready') {
      void vscode.window.showInformationMessage('This needs a project file without problems at the top of the open folder.');
      return false;
    }
    const missing = await this.#find();
    if (!missing.length) {
      void vscode.window.showInformationMessage('Everything in the project file is on this computer already.');
      return false;
    }
    const git = await gitApi();
    if (!git) {
      void vscode.window.showWarningMessage('VS Code’s Git support is off, or Git is not installed, so nothing can be cloned.');
      return false;
    }
    if (!git.clone) {
      void vscode.window.showWarningMessage('Cloning from here needs a newer VS Code. Update it, then try again.');
      return false;
    }
    const picked = await vscode.window.showQuickPick(
      missing.map((part) => ({
        label: part.id,
        description: part.list === 'wikis' ? 'wiki' : 'repository',
        detail: `Into ${part.path}`,
        picked: part.required !== false,
        part,
      })),
      { canPickMany: true, ignoreFocusOut: true, title: 'Clone What Is Missing', placeHolder: 'Choose what to put on this computer. You can add the rest later.' },
    );
    if (!picked?.length) return false;
    this.#working = true;
    try {
      await this.#clone(git, found.folder, picked.map((p) => p.part));
    } finally {
      this.#working = false;
      // VS Code does not say which files came with a folder that was moved into place, so a new wiki is looked for here.
      await vscode.commands.executeCommand('wikiViewer.refresh');
      await this.#read();
    }
    return true;
  }

  async #clone(git: GitApi, folder: string, parts: Part[]): Promise<void> {
    const problems: string[] = [];
    const branches: { part: Part; actual: string }[] = [];
    let done = 0;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Cloning the project', cancellable: true }, async (progress, token) => {
      for (const [i, part] of parts.entries()) {
        if (token.isCancellationRequested) break;
        progress.report({ message: `${i + 1} of ${parts.length}: ${part.id}` });
        try {
          const dir = await cloneInto(folder, part.path, async (parent) => (await git.clone!(vscode.Uri.parse(part.remote, true), { parentPath: vscode.Uri.file(parent), postCloneAction: 'none' }))?.fsPath);
          if (!dir) break;
          done++;
          const actual = await onBranch(git, dir, part.branch);
          if (actual) branches.push({ part, actual });
        } catch (err) {
          console.error(`[ai-transformation] ${part.id} could not be cloned`);
          problems.push(`${part.id}: ${reason(err)}`);
        }
      }
    });
    const left = parts.length - done - problems.length;
    const text = [`Cloned ${done} of ${parts.length}.`, ...(left ? [`${left} not started.`] : []), ...problems].join(' ');
    if (problems.length) {
      void vscode.window.showWarningMessage(`${text} Check that you can open it in a browser, and that Git can sign in.`, 'Show Git’s Log').then((c) => c && vscode.commands.executeCommand('git.showOutput'));
    } else void vscode.window.setStatusBarMessage(text, 10_000);
    if (branches.length) await this.#offerBranches(branches);
  }

  /** The project file names a branch that is not there: the one the clone is on can go in its place. Asked in a dialog,
   *  since what comes next waits for the answer. */
  async #offerBranches(wrong: { part: Part; actual: string }[]): Promise<void> {
    const { found } = this.#project;
    const fix = 'Put It Right';
    const choice = await vscode.window.showInformationMessage(
      wrong.length === 1 ? 'Put one branch right in the project file?' : `Put ${wrong.length} branches right in the project file?`,
      { modal: true, detail: wrong.map(({ part, actual }) => `${part.id} has no branch “${part.branch}”. It is on “${actual}”.`).join('\n') },
      fix,
    );
    if (choice !== fix || found.status !== 'ready') return;
    const file = found.uri.fsPath;
    let text = await readFile(file, 'utf8');
    for (const { part, actual } of wrong) {
      const after = withBranch(text, readSource(text).find([part.list, found.project[part.list].findIndex((c) => c.id === part.id), 'branch']).start, actual);
      if (!after) return void vscode.window.showWarningMessage('The project file is not written as expected. Change the branch in it yourself.');
      text = after;
    }
    await writeFile(file, text);
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#turn++;
    for (const d of this.#subscriptions) d.dispose();
  }
}

async function gitApi(): Promise<GitApi | undefined> {
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  const git = await extension?.activate();
  return git?.enabled ? git.getAPI(1) : undefined;
}

/** Moves a new clone to the branch the project file names. Returns the branch it is on when there is no such branch. */
async function onBranch(git: GitApi, dir: string, branch: string): Promise<string | undefined> {
  const now = /^ref: refs\/heads\/(\S+)/.exec(await readFile(join(dir, '.git', 'HEAD'), 'utf8').catch(() => ''))?.[1];
  if (!now || now === branch) return undefined;
  try {
    const repository = await git.openRepository?.(vscode.Uri.file(dir));
    if (!repository) return now;
    await repository.checkout(branch);
    return undefined;
  } catch {
    return now;
  }
}
