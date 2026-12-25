// Choose a Backlog, from the Backlog page: which backlog the project file names, chosen from lists rather than typed.
// GitHub's repositories and the wikis come from the project file, with nothing asked of a host. Azure DevOps is asked, as the person,
// only for the names of its projects and teams. The file changes only after a yes, as an edit in VS Code, and only in
// "backlog" and, when a new Azure DevOps project is chosen, one new provider.

import { basename } from 'node:path';
import * as vscode from 'vscode';
import { readAddress } from './address.mts';
import type { AzureAccounts } from './azureAccounts.mts';
import { AzureDiscovery } from './azureDiscovery.mts';
import { withBacklog, type BacklogChoice, type Change } from './backlogEdit.mts';
import { backlogOf, type BacklogPlace } from './backlogPlace.mts';
import { githubTargets, type GitHubTarget } from './githubPulls.mts';
import { checkProject, type ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS } from './projectSchema.mts';
import type { ProjectSource } from './projectSource.mts';

const TITLE = 'Choose a Backlog';

/** The person went back on it: nothing has been written. */
class Stopped extends Error {}
const must = <T,>(value: T | undefined): T => {
  if (value === undefined) throw new Stopped();
  return value;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export class BacklogChooser {
  readonly #project: ProjectSource;
  readonly #azure: AzureAccounts;
  #running = false;

  constructor(project: ProjectSource, azure: AzureAccounts) {
    this.#project = project;
    this.#azure = azure;
  }

  choose(): Promise<void> {
    return this.#once(() => this.#choose());
  }

  remove(): Promise<void> {
    return this.#once(() => this.#remove());
  }

  async #once(work: () => Promise<void>): Promise<void> {
    if (this.#running) return;
    this.#running = true;
    try {
      await work();
    } catch (err) {
      if (err instanceof Stopped) return;
      console.error('[ai-transformation] Choose a Backlog failed', err);
      void vscode.window.showErrorMessage(`The backlog was not changed. ${String((err instanceof Error && err.message) || err).slice(0, 300)}`);
    } finally {
      this.#running = false;
    }
  }

  async #choose(): Promise<void> {
    const file = await this.#file();
    if (!file) return;
    const now = backlogOf(file.project);
    const onGitHub = githubTargets(file.project);
    const { wikis } = file.project;
    const kind = onGitHub.length || wikis.length
      ? must(
          await vscode.window.showQuickPick(
            [
              { label: 'Azure DevOps', detail: 'A team’s current sprint in an Azure DevOps project', value: 'azure' as const },
              ...(onGitHub.length ? [{ label: 'GitHub', detail: 'One repository’s issues, with the open milestone due next as the sprint', value: 'github' as const }] : []),
              ...(wikis.length ? [{ label: 'A wiki', detail: 'Stories on the Backlog pages of one of the project’s wikis, read from this computer', value: 'wiki' as const }] : []),
            ],
            { title: TITLE, placeHolder: 'Where is the backlog?', ignoreFocusOut: true },
          ),
        ).value
      : 'azure';
    const choice = kind === 'github' ? await pickRepository(onGitHub, now) : kind === 'wiki' ? await pickWiki(wikis, now) : await this.#pickTeam(file.project, now);
    const edited = withBacklog(file.document.getText(), choice);
    if ('problem' in edited) throw new Error(edited.problem);
    if (!edited.changes.length || edited.text === file.document.getText()) {
      void vscode.window.showInformationMessage('That is the backlog already.');
      return;
    }
    const repository = choice.on === 'github' ? onGitHub.find((t) => t.label === choice.repository) : undefined;
    const what = choice.on === 'github' ? `the issues of ${repository?.owner}/${repository?.name}` : choice.on === 'wiki' ? `the wiki “${choice.wiki}”` : `${choice.team ?? 'the default team'} in ${choice.project}`;
    const go = now ? 'Change the Backlog' : 'Choose This Backlog';
    const name = basename(file.document.uri.fsPath);
    const answer = await vscode.window.showInformationMessage(
      `${now ? 'Change the backlog to' : 'Show the backlog of'} ${what}?`,
      {
        modal: true,
        detail: [
          `Writes “backlog” in ${name}${edited.provider && choice.on === 'azure' ? `, and adds ${choice.project} in ${choice.organization} to its providers as “${edited.provider}”` : ''}. Nothing else in the file changes.`,
          'It is only read from there, never changed.',
        ].join('\n\n'),
      },
      go,
    );
    if (answer !== go) return;
    await this.#write(file, edited.changes);
  }

  async #remove(): Promise<void> {
    const file = await this.#file();
    if (!file) return;
    if (!file.project.backlog) {
      void vscode.window.showInformationMessage('The project file names no backlog.');
      return;
    }
    const edited = withBacklog(file.document.getText(), null);
    if ('problem' in edited) throw new Error(edited.problem);
    const go = 'Remove It';
    const answer = await vscode.window.showWarningMessage(
      'Remove the backlog from the project file?',
      {
        modal: true,
        detail: `Takes “backlog” out of ${basename(file.document.uri.fsPath)}, and nothing else: its provider stays, as other parts may use it. The Backlog page then offers to choose one.`,
      },
      go,
    );
    if (answer !== go) return;
    await this.#write(file, edited.changes);
  }

  /** The project file as it is now, if it can be changed. */
  async #file(): Promise<{ document: vscode.TextDocument; version: number; project: ProjectFile } | undefined> {
    const found = this.#project.found;
    const open = 'Open It';
    const fix = async (uri: vscode.Uri) => {
      if ((await vscode.window.showWarningMessage('The project file has problems. Fix them, then choose a backlog.', open)) === open) await vscode.window.showTextDocument(uri);
    };
    if (found.status === 'several') {
      void vscode.window.showWarningMessage(`This folder has ${found.count} project files. Keep one, then choose a backlog.`);
      return undefined;
    }
    if (found.status === 'invalid') {
      await fix(found.uri);
      return undefined;
    }
    if (found.status !== 'ready') {
      void vscode.window.showInformationMessage('This folder has no project file yet. New Project makes one.');
      return undefined;
    }
    const document = await vscode.workspace.openTextDocument(found.uri);
    if (document.isDirty) {
      if ((await vscode.window.showWarningMessage('The project file has changes that are not saved. Save them, then choose a backlog.', open)) === open) await vscode.window.showTextDocument(document);
      return undefined;
    }
    const { project, problems } = checkProject(document.getText());
    if (!project || problems.length) {
      await fix(found.uri);
      return undefined;
    }
    return { document, version: document.version, project };
  }

  async #write({ document, version }: { document: vscode.TextDocument; version: number }, changes: readonly Change[]): Promise<void> {
    if (document.version !== version || document.isDirty) throw new Error('The project file changed meanwhile. Choose again.');
    const edit = new vscode.WorkspaceEdit();
    for (const c of changes) edit.replace(document.uri, new vscode.Range(document.positionAt(c.start), document.positionAt(c.end)), c.put);
    if (!(await vscode.workspace.applyEdit(edit))) throw new Error('VS Code did not make the change.');
    if (!(await document.save())) throw new Error('VS Code could not save the project file. The change is in its editor, not saved.');
    await this.#project.reread();
  }

  /** A team in an Azure DevOps project: the organisation, then its project, then the team, each from a list. */
  async #pickTeam(project: ProjectFile, now: BacklogPlace | undefined): Promise<BacklogChoice> {
    const known: string[] = [];
    for (const p of Object.values(project.providers)) if (p.type === AZURE_DEVOPS && !known.some((k) => same(k, p.organization))) known.push(p.organization);
    const ANOTHER = { label: 'Another organisation…', detail: 'Paste an address in it', organization: '' };
    const picked =
      known.length === 0
        ? ANOTHER
        : must(
            await vscode.window.showQuickPick([...known.map((organization) => ({ label: organization, detail: 'In the project file', organization })), ANOTHER], {
              title: TITLE,
              placeHolder: 'Which Azure DevOps organisation?',
              ignoreFocusOut: true,
            }),
          );
    const organization = picked.organization || (await askOrganisation());
    const discovery = await this.#discovery(organization);
    const projects = await busy('Reading the projects…', (signal) => discovery.projects(signal));
    if (!projects.length) throw new Error(`This account sees no project in ${organization}.`);
    const nowIn = now?.host === 'azure' && same(now.target.organization, organization) ? now.target : undefined;
    const inFile = Object.values(project.providers).flatMap((p) => (p.type === AZURE_DEVOPS && same(p.organization, organization) ? [p.project] : []));
    const rank = (name: string) => (nowIn && same(nowIn.project, name) ? 0 : inFile.some((p) => same(p, name)) ? 1 : 2);
    const chosenProject = must(
      await vscode.window.showQuickPick(
        [...projects].sort((a, b) => rank(a) - rank(b)).map((name) => ({ label: name, description: rank(name) === 0 ? 'the backlog now' : rank(name) === 1 ? 'in the project file' : '' })),
        { title: TITLE, placeHolder: `Which project in ${organization}?`, ignoreFocusOut: true },
      ),
    ).label;
    const { project: name, teams } = await busy(`Reading the teams of ${chosenProject}…`, (signal) => discovery.teams(chosenProject, signal));
    if (!teams.length) return { on: 'azure', organization, project: name, team: null };
    const team = must(
      await vscode.window.showQuickPick(
        teams.map((t, i) => ({
          label: t,
          description: [i === 0 && 'its default team', nowIn && same(nowIn.project, name) && nowIn.team && same(nowIn.team, t) && 'the backlog now'].filter(Boolean).join(', '),
        })),
        { title: TITLE, placeHolder: `Whose backlog in ${name}?`, ignoreFocusOut: true },
      ),
    ).label;
    return { on: 'azure', organization, project: name, team };
  }

  /** Azure DevOps as the person. Choosing needs its lists, so there is no going on without it. */
  async #discovery(organization: string): Promise<AzureDiscovery> {
    // The sign-in VS Code has from before is still being looked for.
    for (let i = 0; i < 50 && this.#azure.state(organization).status === 'checking'; i++) await sleep(100);
    while (!this.#azure.access(organization)) {
      const sign = 'Sign In';
      const note = this.#azure.state(organization).note;
      const choice = await vscode.window.showInformationMessage(
        'Sign in to Azure DevOps to choose from a list?',
        { modal: true, detail: [...(note ? [note] : []), `It shows you the projects and teams in ${organization}. VS Code keeps the sign-in, and nothing is changed there.`].join('\n\n') },
        sign,
      );
      if (choice !== sign) throw new Stopped();
      await this.#azure.connectTo(organization);
    }
    return new AzureDiscovery(organization, this.#azure.access(organization)!);
  }
}

async function pickRepository(targets: readonly GitHubTarget[], now: BacklogPlace | undefined): Promise<BacklogChoice> {
  const picked = must(
    await vscode.window.showQuickPick(
      targets.map((t) => ({ label: `${t.owner}/${t.name}`, description: now?.host === 'github' && now.target.label === t.label ? 'the backlog now' : '', id: t.label })),
      { title: TITLE, placeHolder: 'Whose issues? The project file’s repositories on GitHub', ignoreFocusOut: true },
    ),
  );
  return { on: 'github', repository: picked.id };
}

async function pickWiki(wikis: ProjectFile['wikis'], now: BacklogPlace | undefined): Promise<BacklogChoice> {
  const picked = must(
    await vscode.window.showQuickPick(
      wikis.map((w) => ({ label: w.id, description: now?.host === 'wiki' && now.target.id === w.id ? 'the backlog now' : '', detail: w.path })),
      { title: TITLE, placeHolder: 'Which wiki has the Backlog pages?', ignoreFocusOut: true },
    ),
  );
  return { on: 'wiki', wiki: picked.label };
}

async function askOrganisation(): Promise<string> {
  const read = (v: string) => {
    const a = readAddress(v.trim());
    return typeof a === 'string' ? a : a.on === 'azure' ? a : 'Paste an Azure DevOps address';
  };
  const typed = must(
    await vscode.window.showInputBox({
      title: TITLE,
      prompt: 'Paste an address in the organisation: its own, a project’s or a board’s',
      placeHolder: 'https://dev.azure.com/organisation',
      ignoreFocusOut: true,
      validateInput: (v) => {
        const a = read(v);
        return typeof a === 'string' ? a : undefined;
      },
    }),
  );
  const a = read(typed);
  if (typeof a === 'string') throw new Stopped();
  return a.organization;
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
