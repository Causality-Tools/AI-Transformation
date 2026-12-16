// New Project: from the addresses a person pastes to a project file, then its clones, then Claude. Addresses are typed
// into VS Code's own box and never reach a webview. Azure DevOps is asked only after the person signs in, and only for
// the names of what there is to choose from.

import { lstat, readFile, readdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import * as vscode from 'vscode';
import { readAddress, readAddresses, written, type Address } from './address.mts';
import type { AzureAccounts } from './azureAccounts.mts';
import { AzureDiscovery, type Offer } from './azureDiscovery.mts';
import type { ClaudeSource } from './claudeSource.mts';
import type { CloneSource } from './cloneSource.mts';
import { draft, originOf, type Chosen, type ChosenAzure, type ChosenGitHub } from './draft.mts';
import { PROJECT_FILE, type ProjectFile } from './projectFile.mts';
import type { ProjectSource } from './projectSource.mts';

/** The folder whose setting up goes on in the window that opens it. */
const NEXT = 'aiTransformation.newProject.next';
/** After this long, opening the folder is no longer part of it. */
const SOON_MS = 10 * 60_000;
const STEPS = 6;
/** A project with more repositories than this has none chosen for the person. */
const FEW = 8;
const title = (step: number) => `New Project (${step} of ${STEPS})`;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The person went back on it: nothing has been written. */
class Stopped extends Error {}
const must = <T,>(value: T | undefined): T => {
  if (value === undefined) throw new Stopped();
  return value;
};

/** One Azure DevOps project that was pasted, with what the addresses said about it. */
interface Wanted {
  organization: string;
  project: string;
  repositories: Set<string>;
  wikis: Set<string>;
  pipelines: Set<number>;
  team: string | undefined;
}

export class NewProject {
  readonly #memory: vscode.Memento;
  readonly #project: ProjectSource;
  readonly #accounts: AzureAccounts;
  readonly #clones: CloneSource;
  readonly #claude: ClaudeSource;
  #running = false;

  constructor(memory: vscode.Memento, project: ProjectSource, accounts: AzureAccounts, clones: CloneSource, claude: ClaudeSource) {
    this.#memory = memory;
    this.#project = project;
    this.#accounts = accounts;
    this.#clones = clones;
    this.#claude = claude;
  }

  async run(): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await this.#make();
    } catch (err) {
      if (err instanceof Stopped) return;
      console.error('[ai-transformation] New Project failed', err);
      void vscode.window.showErrorMessage(`The project could not be set up. ${String((err instanceof Error && err.message) || err).slice(0, 300)}`);
    } finally {
      this.#running = false;
    }
  }

  async #make(): Promise<void> {
    const folder = must(await pickFolder());
    const existing = (await readdir(folder)).find((f) => PROJECT_FILE.test(f));
    if (existing) {
      const open = 'Open It';
      if ((await vscode.window.showInformationMessage(`That folder already has a project file, ${existing}.`, open)) === open) await vscode.window.showTextDocument(vscode.Uri.file(join(folder, existing)));
      return;
    }
    const here = await clonesIn(folder);
    const addresses = must(await askAddresses(here));
    const wanted = together(addresses);
    const organisations = [...new Set([...wanted.map((w) => w.organization), ...addresses.flatMap((a) => (a.on === 'azure' && a.project === null ? [a.organization] : []))])];

    const azure: ChosenAzure[] = [];
    const absent: string[] = [];
    const teams: { label: string; azure: number; team: string | null; asked: boolean }[] = [];
    for (const organization of organisations) {
      const discovery = await this.#discovery(organization);
      const projects = wanted.filter((w) => w.organization.toLowerCase() === organization.toLowerCase());
      if (!projects.length) {
        if (!discovery) throw new Error('An organisation’s address needs a sign-in to list its projects. Paste a project’s address instead.');
        const names = await busy('Reading the projects…', (signal) => discovery.projects(signal));
        const picked = must(await vscode.window.showQuickPick(names, { title: title(3), placeHolder: `Which project in ${organization}?`, ignoreFocusOut: true }));
        projects.push(blank(organization, picked));
      }
      for (const w of projects) {
        const offer = discovery && (await this.#offer(discovery, w));
        azure.push(offer ? must(await choose(offer, w)) : asTyped(w));
        if (offer) absent.push(...notThere(offer, w));
        const at = azure.length - 1;
        if (offer?.teams.length) teams.push(...offer.teams.map((team) => ({ label: team, azure: at, team, asked: team.toLowerCase() === w.team?.toLowerCase() })));
        else teams.push({ label: w.team ?? 'Its default team', azure: at, team: w.team ?? null, asked: !!w.team });
      }
    }
    const backlog = azure.length ? await askBacklog(teams, azure) : null;
    const name = must(
      await vscode.window.showInputBox({
        title: title(5),
        prompt: 'The project’s name, as people will see it',
        value: azure[0]?.project ?? basename(folder),
        ignoreFocusOut: true,
        validateInput: (v) => (v.trim() && v.trim().length <= 100 ? undefined : 'Use 1 to 100 characters'),
      }),
    );
    const classification = must(await askClassification());
    const github = addresses.flatMap((a): ChosenGitHub[] => (a.on === 'github' ? [{ owner: a.owner, repository: a.repository, wiki: a.wiki }] : []));
    const chosen: Chosen = { name: name.trim(), classification, azure, github, backlog, here };
    const result = draft(chosen);
    if ('problem' in result) throw new Error(result.problem);
    await this.#write(folder, result, absent);
  }

  /** Azure DevOps as the person, or undefined to go by the addresses alone. */
  async #discovery(organization: string): Promise<AzureDiscovery | undefined> {
    // The sign-in VS Code has from before is still being looked for.
    for (let i = 0; i < 50 && this.#accounts.state(organization).status === 'checking'; i++) await sleep(100);
    while (!this.#accounts.access(organization)) {
      const sign = 'Sign In';
      const without = 'Go On Without';
      const note = this.#accounts.state(organization).note;
      const choice = await vscode.window.showInformationMessage(
        'Sign in to Azure DevOps to choose from a list?',
        {
          modal: true,
          detail: [...(note ? [note] : []), `It shows you what ${organization} has, so that you can tick what belongs to the project. VS Code keeps the sign-in, and nothing is changed there.`, 'Without it, only what you pasted is used.'].join('\n\n'),
        },
        sign,
        without,
      );
      if (choice === without) return undefined;
      if (choice !== sign) throw new Stopped();
      await this.#accounts.connectTo(organization);
    }
    return new AzureDiscovery(organization, this.#accounts.access(organization)!);
  }

  async #offer(discovery: AzureDiscovery, w: Wanted): Promise<Offer | undefined> {
    try {
      return await busy(`Reading what is in ${w.project}…`, (signal) => discovery.offer(w.project, signal));
    } catch (err) {
      if (err instanceof Stopped) throw err;
      const on = 'Go On Without a List';
      const choice = await vscode.window.showWarningMessage(`${(err as Error).message}`, { modal: true, detail: 'Only what you pasted would be used.' }, on);
      if (choice !== on) throw new Stopped();
      return undefined;
    }
  }

  async #write(folder: string, { project, text, fileName, leftOut }: { project: ProjectFile; text: string; fileName: string; leftOut: string[] }, absent: string[]): Promise<void> {
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const go = 'Make the Project';
    const choice = await vscode.window.showInformationMessage(
      `Make ${project.displayName}?`,
      {
        modal: true,
        detail: [
          `Writes ${fileName} in ${basename(folder)}, with ${[count(project.wikis.length, 'wiki', 'wikis'), count(project.repositories.length, 'repository', 'repositories'), ...(project.backlog ? ['a backlog'] : []), ...(project.pipelines ? [count(project.pipelines.length, 'pipeline', 'pipelines')] : [])].join(', ').replace(/, ([^,]*)$/, ' and $1')}. It holds addresses and no password.`,
          ...(leftOut.length ? [`Left out, because of characters a project file cannot hold: ${leftOut.join(', ').slice(0, 300)}.`] : []),
          ...(absent.length ? [`Not found in Azure DevOps with this account, so left out: ${absent.join(', ').slice(0, 300)}.`] : []),
          'Next you choose what to clone, and then set Claude up. You are asked before each.',
        ].join('\n\n'),
      },
      go,
    );
    if (choice !== go) throw new Stopped();
    await writeFile(join(folder, fileName), text, { flag: 'wx' });
    const open = vscode.workspace.workspaceFolders?.some((f) => f.uri.fsPath === folder);
    if (open) {
      await this.#continue();
      return;
    }
    await this.#memory.update(NEXT, { folder, at: Date.now() });
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: !!vscode.workspace.workspaceFolders?.length });
  }

  /** Goes on in the window that New Project opened. */
  async resume(): Promise<void> {
    const next = this.#memory.get<{ folder: string; at: number }>(NEXT);
    if (!next || !vscode.workspace.workspaceFolders?.some((f) => f.uri.fsPath === next.folder)) return;
    await this.#memory.update(NEXT, undefined);
    if (Date.now() - next.at < SOON_MS) await this.#continue();
  }

  async #continue(): Promise<void> {
    await vscode.commands.executeCommand('aiTransformation.openOverview');
    for (let i = 0; i < 50 && this.#project.found.status !== 'ready'; i++) await sleep(200);
    if (this.#project.found.status !== 'ready') return;
    await this.#clones.run();
    if (this.#project.found.project.classification !== 'restricted') await this.#claude.setUp();
  }
}

async function pickFolder(): Promise<string | undefined> {
  const open = vscode.workspace.workspaceFolders?.find((f) => f.uri.scheme === 'file')?.uri.fsPath;
  if (open) {
    const picked = await vscode.window.showQuickPick(
      [
        { label: `This folder: ${basename(open)}`, detail: 'Good when the project’s clones are in it already', here: true },
        { label: 'Another folder…', detail: 'An existing one, or a new one you make next', here: false },
      ],
      { title: title(1), placeHolder: 'One folder holds the whole project, so that you and Claude find everything in it', ignoreFocusOut: true },
    );
    if (!picked) return undefined;
    if (picked.here) return open;
  }
  const chosen = await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, title: 'The folder to hold the whole project', openLabel: 'Use This Folder' });
  return chosen?.[0]?.fsPath;
}

/** The clones at the top of a folder, by what their own settings say. */
async function clonesIn(folder: string): Promise<Chosen['here']> {
  const found: Chosen['here'] = [];
  for (const name of (await readdir(folder)).slice(0, 500)) {
    const config = join(folder, name, '.git', 'config');
    const info = await lstat(config).catch(() => undefined);
    if (!info?.isFile() || info.size > 256 * 1024) continue;
    const remote = originOf(await readFile(config, 'utf8').catch(() => ''));
    if (remote) found.push({ folder: name, remote });
  }
  return found;
}

async function askAddresses(here: Chosen['here']): Promise<Address[] | undefined> {
  const known = here.flatMap(({ remote }) => {
    const a = readAddress(remote);
    return typeof a === 'string' ? [] : [written(a)];
  });
  const typed = await vscode.window.showInputBox({
    title: title(2),
    prompt: known.length
      ? `${known.length === 1 ? 'The clone' : `The ${known.length} clones`} in this folder ${known.length === 1 ? 'is' : 'are'} here already. Add any others, with spaces between them.`
      : 'Paste Azure DevOps and GitHub addresses, with spaces between them: a project, repository, wiki, board or pipeline',
    placeHolder: 'https://dev.azure.com/organisation/project https://github.com/owner/repository',
    value: known.join(' '),
    valueSelection: known.length ? [known.join(' ').length, known.join(' ').length] : undefined,
    ignoreFocusOut: true,
    validateInput: (value) => {
      const { found, problem } = readAddresses(value);
      return problem ?? (found.length ? undefined : 'Paste at least one address');
    },
  });
  return typed === undefined ? undefined : readAddresses(typed).found;
}

const blank = (organization: string, project: string): Wanted => ({ organization, project, repositories: new Set(), wikis: new Set(), pipelines: new Set(), team: undefined });

/** What was pasted, by Azure DevOps project. */
function together(addresses: readonly Address[]): Wanted[] {
  const found = new Map<string, Wanted>();
  for (const a of addresses) {
    if (a.on !== 'azure' || a.project === null) continue;
    const key = `${a.organization}/${a.project}`.toLowerCase();
    const w = found.get(key) ?? blank(a.organization, a.project);
    found.set(key, w);
    if (a.what === 'pipeline') w.pipelines.add(a.id);
    else if (a.what === 'repository') w.repositories.add(a.name!);
    else if (a.what === 'wiki') w.wikis.add(a.name!);
    else if (a.what === 'team') w.team = a.name!;
  }
  return [...found.values()];
}

const asTyped = (w: Wanted): ChosenAzure => ({
  organization: w.organization,
  project: w.project,
  wikis: [...w.wikis].map((name) => ({ name, branch: 'wikiMaster' })),
  repositories: [...w.repositories].map((name) => ({ name, branch: 'main' })),
  pipelines: [...w.pipelines].map((id) => ({ id, name: `Pipeline ${id}` })),
});

/** One list to tick: what was pasted is ticked already, and everything when there is little of it. */
async function choose(offer: Offer, w: Wanted): Promise<ChosenAzure | undefined> {
  const same = (set: Set<string>, name: string) => [...set].some((s) => s.toLowerCase() === name.toLowerCase());
  type Item = vscode.QuickPickItem & { take?: (into: ChosenAzure) => void };
  const heading = (label: string): Item => ({ label, kind: vscode.QuickPickItemKind.Separator });
  const some = w.repositories.size > 0;
  const items: Item[] = [
    ...(offer.wikis.length ? [heading('Wikis')] : []),
    ...offer.wikis.map((x): Item => ({ label: x.name, description: 'wiki', picked: true, take: (c) => c.wikis.push(x) })),
    ...(offer.repositories.length ? [heading('Repositories')] : []),
    ...offer.repositories.map((x): Item => ({ label: x.name, description: 'repository', picked: some ? same(w.repositories, x.name) : offer.repositories.length <= FEW, take: (c) => c.repositories.push(x) })),
    ...(offer.pipelines.length ? [heading('Pipelines: tick none to show those that build the repositories')] : []),
    ...offer.pipelines.map((x): Item => ({ label: x.name, description: 'pipeline', picked: w.pipelines.has(x.id), take: (c) => c.pipelines.push(x) })),
  ];
  const into: ChosenAzure = { organization: w.organization, project: offer.project, wikis: [], repositories: [], pipelines: [] };
  if (!items.length) return into;
  const picked = await vscode.window.showQuickPick(items, { canPickMany: true, title: title(3), placeHolder: `What in ${offer.project} belongs to this project?`, ignoreFocusOut: true, matchOnDescription: true });
  if (!picked) return undefined;
  for (const p of picked) p.take?.(into);
  return into;
}

/** What was pasted but is not among what there is, by name. */
function notThere(offer: Offer, w: Wanted): string[] {
  const has = (list: { name: string }[], name: string) => list.some((x) => x.name.toLowerCase() === name.toLowerCase());
  return [...[...w.wikis].filter((n) => !has(offer.wikis, n)), ...[...w.repositories].filter((n) => !has(offer.repositories, n)), ...[...w.pipelines].filter((id) => !offer.pipelines.some((p) => p.id === id)).map((id) => `pipeline ${id}`)];
}

async function askBacklog(teams: { label: string; azure: number; team: string | null; asked: boolean }[], azure: readonly ChosenAzure[]): Promise<Chosen['backlog']> {
  const items = [
    ...[...teams].sort((a, b) => Number(b.asked) - Number(a.asked)).map((t) => ({ label: t.label, description: `team in ${azure[t.azure]!.project}`, value: { azure: t.azure, team: t.team } as Chosen['backlog'] })),
    { label: 'No backlog', description: 'leave it out', value: null as Chosen['backlog'] },
  ];
  return must(await vscode.window.showQuickPick(items, { title: title(4), placeHolder: 'Whose backlog should be shown?', ignoreFocusOut: true })).value;
}

async function askClassification(): Promise<ProjectFile['classification'] | undefined> {
  const picked = await vscode.window.showQuickPick(
    [
      { label: 'Internal', detail: 'Claude is told to keep it inside the organisation', value: 'internal' as const },
      { label: 'Client confidential', detail: 'Claude is told to keep the client out of pages, commits and searches', value: 'client-confidential' as const },
      { label: 'Restricted', detail: 'Claude is not set up, and Team Skills is off', value: 'restricted' as const },
    ],
    { title: title(6), placeHolder: 'How confidential is it?', ignoreFocusOut: true },
  );
  return picked?.value;
}

/** Shows that something is being read, and lets the person stop it. */
function busy<T>(text: string, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  return Promise.resolve(
    vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: text, cancellable: true }, async (_, token) => {
      const stop = new AbortController();
      token.onCancellationRequested(() => stop.abort());
      try {
        return await work(stop.signal);
      } catch (err) {
        if (stop.signal.aborted) throw new Stopped();
        throw err;
      }
    }),
  );
}
