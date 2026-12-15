// Reads the repositories through VS Code's own Git extension and its public API. It never runs Git itself, and asks for
// nothing that writes, fetches or pushes. Nothing starts until the Overview first asks.

import { realpath } from 'node:fs/promises';
import { basename, join } from 'node:path';
import * as vscode from 'vscode';
import type { ProjectSource } from './projectSource.mts';
import { READING, repositoriesState, type RepoListed, type RepoSeen, type RepositoriesState } from './repositories.mts';

// The part of the Git extension's API (version 1) used here.
interface Change {
  uri: vscode.Uri;
}
interface GitRepository {
  rootUri: vscode.Uri;
  state: {
    HEAD?: { name?: string; commit?: string; upstream?: unknown; ahead?: number; behind?: number };
    remotes: { fetchUrl?: string; pushUrl?: string }[];
    mergeChanges: Change[];
    indexChanges: Change[];
    workingTreeChanges: Change[];
    untrackedChanges?: Change[];
    onDidChange: vscode.Event<void>;
  };
}
interface GitApi {
  state: 'uninitialized' | 'initialized';
  onDidChangeState: vscode.Event<string>;
  repositories: GitRepository[];
  onDidOpenRepository: vscode.Event<GitRepository>;
  onDidCloseRepository: vscode.Event<GitRepository>;
  openRepository?(root: vscode.Uri): Thenable<GitRepository | null>;
}
interface GitExtension {
  enabled: boolean;
  onDidChangeEnablement: vscode.Event<boolean>;
  getAPI(version: 1): GitApi;
}

const real = (dir: string) => realpath(dir).catch(() => null);
const PAUSE_MS = 200;

export class RepositorySource implements vscode.Disposable {
  readonly #project: ProjectSource;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  readonly #repositories = new Map<GitRepository, vscode.Disposable>();
  /** Folders already offered to Git, so one it will not open is not offered again and again. */
  readonly #offered = new Set<string>();
  /** Of those, the ones Git has not answered for yet. */
  readonly #opening = new Set<string>();
  #git: GitApi | 'off' | undefined;
  #apiEvents: vscode.Disposable[] = [];
  #started = false;
  #state: RepositoriesState = READING;
  #folders: { label: string; dir: string }[] = [];
  #timer: NodeJS.Timeout | undefined;
  #turn = 0;

  constructor(project: ProjectSource) {
    this.#project = project;
    this.#subscriptions = [this.#changed, project.onDidChange(() => this.#started && this.#soon())];
  }

  /** The last reading. The first call starts it. */
  state(): RepositoriesState {
    if (!this.#started) {
      this.#started = true;
      void this.#start();
    }
    return this.#state;
  }

  /** The repositories shown as ready, with their folders. For the extension only: a folder never reaches a webview. */
  folders(): readonly { label: string; dir: string }[] {
    return this.#folders;
  }

  async #start(): Promise<void> {
    try {
      const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
      const git = extension && (await extension.activate());
      if (git) this.#subscriptions.push(git.onDidChangeEnablement(() => this.#attach(git)));
      this.#attach(git);
    } catch (err) {
      console.error('[ai-transformation] VS Code’s Git support did not start', err);
      this.#attach(undefined);
    }
  }

  #attach(git: GitExtension | undefined): void {
    for (const d of [...this.#apiEvents.splice(0), ...this.#repositories.values()]) d.dispose();
    this.#repositories.clear();
    this.#offered.clear();
    this.#git = 'off';
    if (git?.enabled) {
      const api = git.getAPI(1);
      this.#git = api;
      this.#apiEvents = [
        api.onDidChangeState(() => this.#soon()),
        api.onDidOpenRepository((r) => this.#follow(r)),
        api.onDidCloseRepository((r) => {
          this.#repositories.get(r)?.dispose();
          this.#repositories.delete(r);
          this.#soon();
        }),
      ];
      for (const r of api.repositories) this.#follow(r);
    }
    this.#soon();
  }

  #follow(repository: GitRepository): void {
    if (!this.#repositories.has(repository)) this.#repositories.set(repository, repository.state.onDidChange(() => this.#soon()));
    this.#soon();
  }

  #soon(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#read(), PAUSE_MS);
  }

  async #read(): Promise<void> {
    const turn = ++this.#turn;
    const git = this.#git;
    if (git === undefined || this.#project.found.status === 'reading') return;
    const ready = git !== 'off' && git.state === 'initialized';
    const listed = ready ? await this.#listed(git) : undefined;
    const observedAt = new Date();
    const seen = ready ? (await Promise.all([...this.#repositories.keys()].map(describe))).filter((s) => s !== undefined) : [];
    if (turn !== this.#turn) return;
    // The first reading waits for Git to open the project's clones, rather than say for a moment that it has not.
    if (ready && this.#opening.size && this.#state.status === 'reading') return;
    this.#state = repositoriesState({ status: git === 'off' ? 'off' : ready ? 'ready' : 'reading', seen, listed, observedAt });
    const dirs = new Map((listed ?? []).map((l) => [l.id, l.dir]));
    this.#folders = listed
      ? this.#state.items.flatMap((r) => (r.status === 'ready' ? [{ label: r.label, dir: dirs.get(r.label)! }] : []))
      : seen.map(({ label, dir }) => ({ label, dir }));
    this.#changed.fire();
  }

  /** The project's own list, with its folders found on disk. A clone Git has not opened yet is offered to it, as opening
   *  its folder would. */
  async #listed(git: GitApi): Promise<RepoListed[] | undefined> {
    const found = this.#project.found;
    if (found.status !== 'ready') return undefined;
    const open = new Set(await Promise.all(git.repositories.map((r) => real(r.rootUri.fsPath))));
    return Promise.all(
      found.project.repositories.map(async (r): Promise<RepoListed> => {
        const folder = join(found.folder, ...r.path.split('/'));
        const dir = await real(folder);
        // Only a folder that is itself a clone: Git would otherwise open whatever repository is above it.
        if (dir && !open.has(dir) && !this.#offered.has(dir) && (await real(join(dir, '.git')))) {
          this.#offered.add(dir);
          this.#opening.add(dir);
          void Promise.resolve(git.openRepository?.(vscode.Uri.file(dir)))
            .catch(() => {})
            .then(() => {
              this.#opening.delete(dir);
              this.#soon();
            });
        }
        return { id: r.id, remote: r.remote, required: r.required !== false, dir };
      }),
    );
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#turn++;
    for (const d of [...this.#apiEvents, ...this.#repositories.values(), ...this.#subscriptions]) d.dispose();
  }
}

async function describe({ rootUri, state }: GitRepository): Promise<RepoSeen | undefined> {
  const dir = await real(rootUri.fsPath);
  if (!dir) return undefined;
  const { HEAD } = state;
  // A file both staged and changed again is one changed file.
  const files = [state.indexChanges, state.workingTreeChanges, state.mergeChanges, state.untrackedChanges ?? []].flat();
  return {
    dir,
    label: basename(rootUri.fsPath),
    branch: HEAD?.name ?? null,
    commit: HEAD?.commit?.slice(0, 8) ?? null,
    changes: new Set(files.map((c) => c.uri.toString())).size,
    conflicts: state.mergeChanges.length,
    ahead: HEAD?.upstream ? (HEAD.ahead ?? 0) : null,
    behind: HEAD?.upstream ? (HEAD.behind ?? 0) : null,
    remotes: state.remotes.flatMap((r) => [r.fetchUrl, r.pushUrl]).filter((u) => u !== undefined),
  };
}
