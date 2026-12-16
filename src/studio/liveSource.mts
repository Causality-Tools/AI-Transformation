// Keeps one card's feed on the open project and the person's sign-in: what to read comes from the project file, and
// anything read is dropped when the project, the account or its access changes.

import * as vscode from 'vscode';
import type { Access } from './azureClient.mts';
import type { AzureAccounts } from './azureAccounts.mts';
import type { Feed, Live } from './feed.mts';
import type { ProjectFile } from './projectFile.mts';
import type { ProjectSource } from './projectSource.mts';

const STALE_MS = 5 * 60_000;

export interface Plan<Provider> {
  /** What will be read. When it changes, reading starts again from nothing. */
  reads: unknown;
  source: string;
  organizations: string[];
  /** `access` gives undefined for an organisation the person has not connected. */
  provider: (access: (organization: string) => Access | undefined) => Provider;
}

export class LiveSource<Provider extends { readonly source: string }, Shown extends object, Card extends Feed<Provider, Shown>> implements vscode.Disposable {
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  protected readonly feed: Card;
  readonly #project: ProjectSource;
  readonly #accounts: AzureAccounts;
  readonly #plan: (project: ProjectFile) => Plan<Provider> | undefined;
  readonly #subscriptions: vscode.Disposable[];
  #started = false;
  #following: string | undefined;

  constructor(
    project: ProjectSource,
    accounts: AzureAccounts,
    feed: (changed: () => void) => Card,
    /** What the project file says to read; undefined when it names none of it. */
    plan: (project: ProjectFile) => Plan<Provider> | undefined,
  ) {
    this.#project = project;
    this.#accounts = accounts;
    this.feed = feed(() => this.#changed.fire());
    this.#plan = plan;
    const follow = () => this.#started && this.#follow();
    this.#subscriptions = [this.#changed, project.onDidChange(follow), accounts.onDidChange(follow)];
  }

  /** The last reading. The first call starts it, so a window that never opens the Overview asks for nothing. */
  state(): Live<Shown> {
    if (!this.#started) {
      this.#started = true;
      this.#follow();
    }
    return this.feed.state;
  }

  #follow(): void {
    const { found } = this.#project;
    if (found.status === 'reading') return;
    const plan = found.status === 'ready' ? this.#plan(found.project) : undefined;
    const accounts = plan?.organizations.map((o) => this.#accounts.state(o)) ?? [];
    const following = JSON.stringify([found.status === 'ready', plan?.reads, plan?.source, accounts]);
    if (following === this.#following) return;
    this.#following = following;
    if (!plan) this.feed.absent(found.status === 'ready' ? 'notListed' : 'noProject');
    else if (accounts.some((a) => a.status === 'checking')) this.feed.starting(plan.source);
    else if (accounts.every((a) => a.status === 'out')) this.feed.signedOut(plan.source, accounts.find((a) => a.note)?.note ?? null);
    else void this.feed.connect(plan.provider((o) => (this.#accounts.state(o).status === 'in' ? this.#accounts.access(o) : undefined)));
  }

  refresh(): void {
    void this.feed.refresh();
  }

  /** The Overview is in view again. */
  shown(): void {
    this.feed.refreshAfter(STALE_MS);
  }

  dispose(): void {
    this.feed.dispose();
    for (const d of this.#subscriptions) d.dispose();
  }
}
