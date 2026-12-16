// Signs in to Azure DevOps through VS Code's own Microsoft account support, once for each organisation, for every card
// that reads from it. VS Code keeps the sign-in: the token is asked for at each call, sent to Azure DevOps and nowhere
// else, and never stored, logged or shown. Nothing is contacted until the person presses Connect.

import * as vscode from 'vscode';
import { tenantOf, type Access, type Fetch } from './azureClient.mts';
import type { ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS } from './projectSchema.mts';
import type { ProjectSource } from './projectSource.mts';
import { ProviderError } from './provider.mts';

const MICROSOFT = 'microsoft';
/** Azure DevOps, as Microsoft's sign-in knows it. The person's own rights there still decide what can be read. */
const SCOPE = '499b84ac-1321-427f-aa17-267ca6975798/.default';
/** Organisations the person has connected, each with its directory. Neither is a secret. */
const CONNECTED = 'aiTransformation.azureDevOps.connected';

const network: Fetch = (url, init) => fetch(url, init);

export interface AccountState {
  status: 'out' | 'checking' | 'in';
  /** Why signing in did not work, if it was tried. */
  note: string | null;
  /** Goes up at each sign-in, so that what another account read is never kept. */
  turn: number;
}

/** The organisations a project's parts are in. Azure DevOps does not mind capitals in a name. */
export function organizationsOf(project: ProjectFile): string[] {
  const found = new Map<string, string>();
  for (const p of Object.values(project.providers)) if (p.type === AZURE_DEVOPS && !found.has(p.organization.toLowerCase())) found.set(p.organization.toLowerCase(), p.organization);
  return [...found.values()];
}

export class AzureAccounts implements vscode.Disposable {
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
        if (e.provider.id === MICROSOFT && !this.#signingIn) void this.#accountsChanged();
      }),
    ];
  }

  /** Where an organisation stands. The first call looks for the sign-in VS Code already has, without asking anyone. */
  state(organization: string): AccountState {
    const key = organization.toLowerCase();
    const known = this.#states.get(key);
    if (known) return known;
    const remembered = this.#tenants()[key] !== undefined;
    const first: AccountState = { status: remembered ? 'checking' : 'out', note: null, turn: 0 };
    this.#states.set(key, first);
    if (remembered) void this.#check(key);
    return first;
  }

  /** Whether any of the project's organisations is connected. */
  get connected(): boolean {
    return this.#organizations().some((o) => this.state(o).status === 'in');
  }

  #organizations(): string[] {
    const { found } = this.#project;
    return found.status === 'ready' ? organizationsOf(found.project) : [];
  }

  #set(key: string, change: Partial<AccountState>): void {
    const before = this.#states.get(key) ?? { status: 'out', note: null, turn: 0 };
    this.#states.set(key, { ...before, ...change });
    this.#changed.fire();
  }

  #tenants(): Record<string, string> {
    return this.#memory.get<Record<string, string>>(CONNECTED) ?? {};
  }

  #scopes(tenant: string | undefined): string[] {
    return tenant ? [SCOPE, `VSCODE_TENANT:${tenant}`] : [SCOPE];
  }

  #session(key: string): Promise<vscode.AuthenticationSession | undefined> {
    return Promise.resolve(vscode.authentication.getSession(MICROSOFT, this.#scopes(this.#tenants()[key]), { silent: true })).catch(() => undefined);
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
    const tenants = this.#tenants();
    await Promise.all([...this.#states.keys()].filter((key) => tenants[key] !== undefined).map((key) => this.#check(key)));
  }

  /** Connect, or Use another account: VS Code asks the person to sign in, and to let this extension use it. One press
   *  covers each organisation the project is in. */
  async connect(otherAccount = false): Promise<void> {
    if (this.#signingIn) return;
    this.#signingIn = true;
    try {
      for (const organization of this.#organizations()) {
        if (!otherAccount && this.state(organization).status === 'in') continue;
        if (!(await this.#signIn(organization, otherAccount))) return;
      }
    } finally {
      this.#signingIn = false;
    }
  }

  async #signIn(organization: string, otherAccount: boolean): Promise<boolean> {
    const key = organization.toLowerCase();
    try {
      const tenant = await tenantOf(organization, network);
      await vscode.authentication.getSession(MICROSOFT, this.#scopes(tenant), { createIfNone: true, clearSessionPreference: otherAccount });
      await this.#memory.update(CONNECTED, { ...this.#tenants(), [key]: tenant ?? '' });
      this.#set(key, { status: 'in', note: null, turn: this.state(organization).turn + 1 });
      return true;
    } catch (err) {
      const reason = String((err instanceof Error && err.message) || err).slice(0, 600);
      this.#set(key, { status: 'out', note: /cancel|did not consent/i.test(reason) ? 'Signing in was cancelled.' : `Signing in did not work. ${reason}` });
      return false;
    }
  }

  /** Forgets the project's connections, so what was read is dropped. The account stays in VS Code's Accounts menu. */
  async disconnect(): Promise<void> {
    const left = this.#tenants();
    const keys = this.#organizations().map((o) => o.toLowerCase());
    await this.#memory.update(CONNECTED, Object.fromEntries(Object.entries(left).filter(([key]) => !keys.includes(key))));
    for (const key of keys) this.#set(key, { status: 'out', note: null });
  }

  /** How a provider reaches an organisation as the person. */
  access(organization: string): Access {
    const key = organization.toLowerCase();
    const { turn } = this.state(organization);
    // A refusal that arrives after someone has signed in again is not about them.
    const out = (note: string) => this.#states.get(key)?.turn === turn && this.#states.get(key)?.status === 'in' && this.#set(key, { status: 'out', note });
    return {
      fetch: network,
      refused: out,
      token: async () => {
        // VS Code renews it when it is about to run out.
        const session = await this.#session(key);
        if (session) return session.accessToken;
        const message = 'You are signed out of the Microsoft account. Connect again.';
        out(message);
        throw new ProviderError('signedOut', message);
      },
    };
  }

  dispose(): void {
    for (const d of this.#subscriptions) d.dispose();
  }
}
