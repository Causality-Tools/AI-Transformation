// One kind of account, such as Microsoft or GitHub, through VS Code's own support for it. VS Code keeps the sign-in: the
// token is asked for at each call, sent to the one host it is for, and never stored, logged or shown. Nothing is
// contacted until the person presses Connect.

import * as vscode from 'vscode';
import type { Access, Fetch } from './http.mts';
import type { ProjectFile } from './projectFile.mts';
import type { ProjectSource } from './projectSource.mts';
import { ProviderError } from './provider.mts';

export const network: Fetch = (url, init) => fetch(url, init);

export interface AccountState {
  status: 'out' | 'checking' | 'in';
  /** Why signing in did not work, if it was tried. */
  note: string | null;
  /** Goes up at each sign-in, so that what another account read is never kept. */
  turn: number;
}

/** `place` is what one sign-in covers: an organisation, or a whole website. */
export abstract class Accounts implements vscode.Disposable {
  /** VS Code's name for this kind of account. */
  protected abstract readonly provider: string;
  protected abstract readonly called: string;
  /** Where the places the person has connected are kept, each with a word about it. Neither is a secret. */
  protected abstract readonly kept: string;
  readonly #project: ProjectSource;
  readonly #memory: vscode.Memento;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  readonly #states = new Map<string, AccountState>();
  #signingIn = false;

  constructor(project: ProjectSource, memory: vscode.Memento) {
    this.#project = project;
    this.#memory = memory;
    this.#subscriptions = [
      this.#changed,
      vscode.authentication.onDidChangeSessions((e) => {
        if (e.provider.id === this.provider && !this.#signingIn) void this.#accountsChanged();
      }),
    ];
  }

  /** The places a project needs a sign-in for. Capitals in a name do not matter. */
  protected abstract places(project: ProjectFile): string[];
  /** What to ask for, given the word kept about the place. */
  protected abstract scopes(word: string | undefined): string[];
  /** The word to keep about a place, found out just before signing in to it. */
  protected prepare(_place: string): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }

  /** Where a place stands. The first call looks for the sign-in VS Code already has, without asking anyone. */
  state(place: string): AccountState {
    const key = place.toLowerCase();
    const known = this.#states.get(key);
    if (known) return known;
    const remembered = this.#words()[key] !== undefined;
    const first: AccountState = { status: remembered ? 'checking' : 'out', note: null, turn: 0 };
    this.#states.set(key, first);
    if (remembered) void this.#check(key);
    return first;
  }

  /** Whether any of the project's places is connected. */
  get connected(): boolean {
    return this.#places().some((p) => this.state(p).status === 'in');
  }

  /** Why signing in did not work, if it was tried. */
  get note(): string | null {
    return this.#places().map((p) => this.state(p).note).find((n) => n !== null) ?? null;
  }

  #places(): string[] {
    const { found } = this.#project;
    return found.status === 'ready' ? this.places(found.project) : [];
  }

  #set(key: string, change: Partial<AccountState>): void {
    const before = this.#states.get(key) ?? { status: 'out', note: null, turn: 0 };
    this.#states.set(key, { ...before, ...change });
    this.#changed.fire();
  }

  #words(): Record<string, string> {
    return this.#memory.get<Record<string, string>>(this.kept) ?? {};
  }

  #session(key: string): Promise<vscode.AuthenticationSession | undefined> {
    return Promise.resolve(vscode.authentication.getSession(this.provider, this.scopes(this.#words()[key] || undefined), { silent: true })).catch(() => undefined);
  }

  /** The sign-in VS Code already has for this. Someone who was signed out is signed in again; nothing is read again for
   *  someone who still is, since VS Code also says accounts changed when it only renews a sign-in. */
  async #check(key: string): Promise<void> {
    const before = this.#states.get(key);
    const signedIn = !!(await this.#session(key));
    // Something newer happened meanwhile, such as Connect or Disconnect.
    if (this.#states.get(key) !== before || !before) return;
    if (signedIn && before.status !== 'in') this.#set(key, { status: 'in', note: null, turn: before.turn + 1 });
    else if (!signedIn && before.status !== 'out') this.#set(key, { status: 'out', note: null });
  }

  /** Someone signed in or out, here or in another window. */
  async #accountsChanged(): Promise<void> {
    const words = this.#words();
    await Promise.all([...this.#states.keys()].filter((key) => words[key] !== undefined).map((key) => this.#check(key)));
  }

  /** Connect, or Use another account: VS Code asks the person to sign in, and to let this extension use it. One press
   *  covers each place the project needs. */
  async connect(otherAccount = false): Promise<void> {
    if (this.#signingIn) return;
    this.#signingIn = true;
    try {
      for (const place of this.#places()) {
        if (!otherAccount && this.state(place).status === 'in') continue;
        if (!(await this.#signIn(place, otherAccount))) return;
      }
    } finally {
      this.#signingIn = false;
    }
  }

  /** Signs in to one place that no project file names yet. Returns whether it worked. */
  async connectTo(place: string): Promise<boolean> {
    if (this.#signingIn) return false;
    this.#signingIn = true;
    try {
      return await this.#signIn(place, !!this.state(place).note);
    } finally {
      this.#signingIn = false;
    }
  }

  async #signIn(place: string, otherAccount: boolean): Promise<boolean> {
    const key = place.toLowerCase();
    try {
      const word = await this.prepare(place);
      await vscode.authentication.getSession(this.provider, this.scopes(word), { createIfNone: true, clearSessionPreference: otherAccount });
      await this.#memory.update(this.kept, { ...this.#words(), [key]: word ?? '' });
      this.#set(key, { status: 'in', note: null, turn: this.state(place).turn + 1 });
      return true;
    } catch (err) {
      const reason = String((err instanceof Error && err.message) || err).slice(0, 600);
      this.#set(key, { status: 'out', note: /cancel|did not consent/i.test(reason) ? 'Signing in was cancelled.' : `Signing in did not work. ${reason}` });
      return false;
    }
  }

  /** Forgets the project's connections, so what was read is dropped. The account stays in VS Code's Accounts menu. */
  async disconnect(): Promise<void> {
    const keys = this.#places().map((p) => p.toLowerCase());
    await this.#memory.update(this.kept, Object.fromEntries(Object.entries(this.#words()).filter(([key]) => !keys.includes(key))));
    for (const key of keys) this.#set(key, { status: 'out', note: null });
  }

  /** How a provider reaches a place as the person, or undefined when it is not connected. */
  access(place: string): Access | undefined {
    const key = place.toLowerCase();
    const { status, turn } = this.state(place);
    if (status !== 'in') return undefined;
    // A refusal that arrives after someone has signed in again is not about them.
    const out = (note: string) => this.#states.get(key)?.turn === turn && this.#states.get(key)?.status === 'in' && this.#set(key, { status: 'out', note });
    return {
      fetch: network,
      refused: out,
      token: async () => {
        // VS Code renews it when it is about to run out.
        const session = await this.#session(key);
        if (session) return session.accessToken;
        const message = `You are signed out of the ${this.called} account. Connect again.`;
        out(message);
        throw new ProviderError('signedOut', message);
      },
    };
  }

  dispose(): void {
    for (const d of this.#subscriptions) d.dispose();
  }
}
