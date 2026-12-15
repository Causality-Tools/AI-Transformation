// Signs in to Azure DevOps through VS Code's own Microsoft account support, and feeds the Backlog card. VS Code keeps
// the sign-in: the token is asked for at each call, sent to Azure DevOps and nowhere else, and never stored, logged or
// shown. Nothing is contacted until the person presses Connect once for that organisation.

import * as vscode from 'vscode';
import { AzureBacklog, itemUrl, tenantOf, type Fetch, type Target } from './azureDevOps.mts';
import { BacklogFeed, type BacklogState, type ItemState } from './backlog.mts';
import { AZURE_DEVOPS } from './projectSchema.mts';
import type { ProjectSource } from './projectSource.mts';
import { ProviderError } from './provider.mts';

const MICROSOFT = 'microsoft';
/** Azure DevOps, as Microsoft's sign-in knows it. The person's own rights there still decide what can be read. */
const SCOPE = '499b84ac-1321-427f-aa17-267ca6975798/.default';
/** Organisations the person has connected, each with its directory. Neither is a secret. */
const CONNECTED = 'aiTransformation.azureDevOps.connected';
const STALE_MS = 5 * 60_000;

const network: Fetch = (url, init) => fetch(url, init);

export class BacklogSource implements vscode.Disposable {
  readonly #project: ProjectSource;
  readonly #memory: vscode.Memento;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #feed = new BacklogFeed(() => this.#changed.fire());
  readonly #subscriptions: vscode.Disposable[];
  #target: Target | undefined;
  #started = false;
  #signingIn = false;

  constructor(project: ProjectSource, memory: vscode.Memento) {
    this.#project = project;
    this.#memory = memory;
    this.#subscriptions = [
      this.#changed,
      project.onDidChange(() => this.#started && this.#follow()),
      vscode.authentication.onDidChangeSessions((e) => {
        if (e.provider.id === MICROSOFT && this.#started && !this.#signingIn) void this.#accountsChanged();
      }),
    ];
  }

  /** The last reading. The first call starts it, so a window that never opens the Overview asks for nothing. */
  state(): BacklogState {
    if (!this.#started) {
      this.#started = true;
      this.#follow();
    }
    return this.#feed.state;
  }

  get #key(): string {
    return this.#target?.organization.toLowerCase() ?? '';
  }

  #tenants(): Record<string, string> {
    return this.#memory.get<Record<string, string>>(CONNECTED) ?? {};
  }

  /** Takes up the project's backlog, when it is not the one already shown. */
  #follow(): void {
    const { found } = this.#project;
    if (found.status === 'reading') return;
    const backlog = found.status === 'ready' ? found.project.backlog : undefined;
    const provider = backlog && found.status === 'ready' ? found.project.providers[backlog.provider] : undefined;
    const target: Target | undefined =
      provider?.type === AZURE_DEVOPS
        ? { organization: provider.organization, project: provider.project, ...(backlog?.team ? { team: backlog.team } : {}) }
        : undefined;
    if (!target) {
      this.#target = undefined;
      this.#feed.absent(found.status === 'ready' ? 'notListed' : 'noProject');
      return;
    }
    if (JSON.stringify(target) === JSON.stringify(this.#target)) return;
    this.#target = target;
    if (this.#tenants()[this.#key] === undefined) this.#feed.signedOut(this.#source(target));
    else {
      this.#feed.starting(this.#source(target));
      void this.#resume();
    }
  }

  #source = (target: Target) => `Azure DevOps, ${target.project}`;

  #scopes(tenant: string | undefined): string[] {
    return tenant ? [SCOPE, `VSCODE_TENANT:${tenant}`] : [SCOPE];
  }

  /** The sign-in VS Code already has for this, without asking the person anything. */
  async #signedIn(scopes: string[]): Promise<boolean> {
    return !!(await Promise.resolve(vscode.authentication.getSession(MICROSOFT, scopes, { silent: true })).catch(() => undefined));
  }

  async #resume(): Promise<void> {
    const target = this.#target;
    if (!target) return;
    const scopes = this.#scopes(this.#tenants()[this.#key]);
    const signedIn = await this.#signedIn(scopes);
    if (target !== this.#target) return;
    if (signedIn) await this.#read(target, scopes);
    else this.#feed.signedOut(this.#source(target));
  }

  /** Someone signed in or out, here or in another window. A sign-out drops what was read; nothing else is read again,
   *  since VS Code also says this when it only renews a sign-in. */
  async #accountsChanged(): Promise<void> {
    const target = this.#target;
    const tenant = this.#tenants()[this.#key];
    if (!target || tenant === undefined) return;
    const signedIn = await this.#signedIn(this.#scopes(tenant));
    if (target !== this.#target) return;
    const out = this.#feed.state.status === 'signedOut';
    if (signedIn && out) await this.#resume();
    else if (!signedIn && !out) this.#feed.signedOut(this.#source(target));
  }

  /** Connect, or Use another account: VS Code asks the person to sign in, and to let this extension use it. */
  async connect(otherAccount = false): Promise<void> {
    const target = this.#target;
    if (!target || this.#signingIn) return;
    this.#signingIn = true;
    try {
      const tenant = await tenantOf(target.organization, network);
      const scopes = this.#scopes(tenant);
      await vscode.authentication.getSession(MICROSOFT, scopes, { createIfNone: true, clearSessionPreference: otherAccount });
      if (target !== this.#target) return;
      await this.#memory.update(CONNECTED, { ...this.#tenants(), [this.#key]: tenant ?? '' });
      await this.#read(target, scopes);
    } catch (err) {
      if (target !== this.#target) return;
      const reason = String((err instanceof Error && err.message) || err).slice(0, 600);
      this.#feed.signedOut(this.#source(target), /cancel/i.test(reason) ? 'Signing in was cancelled.' : `Signing in did not work. ${reason}`);
    } finally {
      this.#signingIn = false;
    }
  }

  #read(target: Target, scopes: string[]): Promise<void> {
    const token = async () => {
      // VS Code renews it when it is about to run out.
      const session = await vscode.authentication.getSession(MICROSOFT, scopes, { silent: true });
      if (!session) throw new ProviderError('signedOut', 'You are signed out of the Microsoft account. Connect again.');
      return session.accessToken;
    };
    return this.#feed.connect(new AzureBacklog(target, { token, fetch: network }));
  }

  /** Forgets the connection and what was read. The account itself stays in VS Code's Accounts menu. */
  async disconnect(): Promise<void> {
    const { [this.#key]: _, ...others } = this.#tenants();
    await this.#memory.update(CONNECTED, others);
    if (this.#target) this.#feed.signedOut(this.#source(this.#target));
  }

  refresh(): void {
    void this.#feed.refresh();
  }

  /** The Overview is in view again. */
  shown(): void {
    this.#feed.refreshAfter(STALE_MS);
  }

  item(id: number): Promise<ItemState | undefined> {
    return this.#feed.item(id);
  }

  /** Opens a listed item's page in the person's browser. The address is made here, from the project file. */
  browse(id: number): void {
    const { state } = this.#feed;
    if (this.#target && state.status === 'ready' && state.items.some((w) => w.id === id)) {
      void vscode.env.openExternal(vscode.Uri.parse(itemUrl(this.#target, id), true));
    }
  }

  dispose(): void {
    this.#feed.dispose();
    for (const d of this.#subscriptions) d.dispose();
  }
}
