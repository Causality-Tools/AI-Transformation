// Keeps one card's feed on the open project and the person's sign-in: what to read comes from the project file, and
// anything read is dropped when the project, the account or its access changes.

import * as vscode from 'vscode';
import type { Accounts } from './accounts.mts';
import type { Feed, Live } from './feed.mts';
import type { ProjectFile } from './projectFile.mts';
import type { ProjectSource } from './projectSource.mts';

const STALE_MS = 5 * 60_000;

export interface Plan<Provider> {
  /** What will be read. When it changes, reading starts again from nothing. */
  reads: unknown;
  source: string;
  /** The sign-ins it uses. One of them is enough to start; with none, it reads at once. */
  signIns: { accounts: Accounts; place: string }[];
  provider: () => Provider;
}

export class LiveSource<Provider extends { readonly source: string }, Shown extends object, Card extends Feed<Provider, Shown>> implements vscode.Disposable {
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  protected readonly feed: Card;
  readonly #project: ProjectSource;
  readonly #plan: (project: ProjectFile) => Plan<Provider> | undefined;
  readonly #subscriptions: vscode.Disposable[];
  #started = false;
  #following: string | undefined;

  constructor(
    project: ProjectSource,
    accounts: readonly Accounts[],
    feed: (changed: () => void) => Card,
    /** What the project file says to read; undefined when it names none of it. */
    plan: (project: ProjectFile) => Plan<Provider> | undefined,
  ) {
    this.#project = project;
    this.feed = feed(() => this.#changed.fire());
    this.#plan = plan;
    const follow = () => this.#started && this.#follow();
    this.#subscriptions = [this.#changed, project.onDidChange(follow), ...accounts.map((a) => a.onDidChange(follow))];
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
    const accounts = plan?.signIns.map((s) => s.accounts.state(s.place)) ?? [];
    const out = accounts.length > 0 && accounts.every((a) => a.status === 'out');
    // A sign-in that did not work changes nothing for what another one is reading.
    const following = JSON.stringify([found.status === 'ready', plan?.reads, plan?.source, accounts.map((a) => [a.status, a.turn, out && a.note])]);
    if (following === this.#following) return;
    this.#following = following;
    if (!plan) this.feed.absent(found.status === 'ready' ? 'notListed' : 'noProject');
    else if (accounts.some((a) => a.status === 'checking')) this.feed.starting(plan.source);
    else if (out) this.feed.signedOut(plan.source, accounts.find((a) => a.note)?.note ?? null);
    else void this.feed.connect(plan.provider());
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
