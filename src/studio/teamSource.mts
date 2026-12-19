// Status (once called Team Skills): asks Claude Code for a report and reads what it wrote. The extension writes the instructions and opens
// Claude Code with the request filled in; the person reads it and sends it. Nothing here contacts anything.
//
// Reports name people, so their folder carries a .gitignore that keeps all of it out of any repository it sits in.

import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { ProjectSource } from './projectSource.mts';
import type { RepositorySource } from './repositorySource.mts';
import {
  BRIEF_FILE,
  MAX_REPORTS,
  MAX_REPORT_CHARS,
  PAGE_FILE,
  REPORT_FILE,
  REPORT_ID,
  TEAM_FOLDER,
  askedAt,
  folderName,
  readReport,
  type Read,
  type ReportRow,
  type ReportState,
  type TeamState,
} from './team.mts';
import { CLAUDE_EXTENSION, addresses, brief, claudeLink, request, requestAgain, twoDays, type Ask, type Period } from './teamBrief.mts';

/** Says which report a person checked, by its fingerprint. */
const CHECK_FILE = 'checked.json';
const PAUSE_MS = 400;

interface Entry {
  row: ReportRow;
  dir: string;
  read: Read | undefined;
  print: string | undefined;
}

export class TeamSource implements vscode.Disposable {
  readonly #project: ProjectSource;
  readonly #repositories: RepositorySource;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  #watchers: vscode.Disposable[] = [];
  #root: string | undefined;
  #entries: Entry[] = [];
  #started = false;
  #turn = 0;
  #timer: NodeJS.Timeout | undefined;

  constructor(project: ProjectSource, repositories: RepositorySource) {
    this.#project = project;
    this.#repositories = repositories;
    this.#subscriptions = [this.#changed, project.onDidChange(() => this.#started && this.#follow())];
  }

  state(): TeamState {
    if (!this.#started) {
      this.#started = true;
      this.#follow();
    }
    const { found } = this.#project;
    const classification = found.status === 'ready' ? found.project.classification : null;
    const assess = !this.#root ? 'noFolder' : classification === 'restricted' ? 'restricted' : 'ready';
    return { assess, classification, reports: this.#entries.map((e) => e.row) };
  }

  /** Reports live beside the project file, or at the top of the first folder when there is none. */
  #follow(): void {
    const { found } = this.#project;
    const first = vscode.workspace.workspaceFolders?.find((f) => f.uri.scheme === 'file')?.uri.fsPath;
    const top = found.status === 'ready' ? found.folder : first;
    const root = top && join(top, TEAM_FOLDER);
    if (root !== this.#root || !this.#watchers.length) {
      for (const w of this.#watchers.splice(0)) w.dispose();
      this.#root = root;
      this.#entries = [];
      if (top) {
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(top), `{${TEAM_FOLDER},${TEAM_FOLDER}/**}`));
        const soon = () => this.#soon();
        this.#watchers = [watcher, watcher.onDidCreate(soon), watcher.onDidChange(soon), watcher.onDidDelete(soon)];
      }
    }
    void this.#read();
  }

  #soon(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => void this.#read(), PAUSE_MS);
  }

  async #read(): Promise<void> {
    const turn = ++this.#turn;
    const root = this.#root;
    const names = root ? await readdir(root).catch(() => [] as string[]) : [];
    const ids = names.filter((n) => REPORT_ID.test(n)).sort().reverse().slice(0, MAX_REPORTS);
    const entries = (await Promise.all(ids.map((id) => entry(join(root!, id), id)))).filter((e) => e !== undefined);
    if (turn !== this.#turn) return;
    this.#entries = entries;
    this.#changed.fire();
  }

  #entry(id: string): Entry | undefined {
    return this.#entries.find((e) => e.row.id === id);
  }

  /** One report's content, for the Overview. */
  report(id: string): ReportState | undefined {
    const read = this.#entry(id)?.read;
    return read && { id, ...read };
  }

  /** Opens the full report in the person's browser: it is a page with its own script, so it never runs in VS Code. */
  openPage(id: string): void {
    const e = this.#entry(id);
    if (e?.row.page) void vscode.env.openExternal(vscode.Uri.file(join(e.dir, PAGE_FILE)));
  }

  showFolder(id: string): void {
    const e = this.#entry(id);
    if (e) void vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(join(e.dir, BRIEF_FILE)));
  }

  /** A person says they have checked this report, or takes that back. It holds for the report as it is now. */
  async setChecked(id: string, checked: boolean): Promise<void> {
    const e = this.#entry(id);
    if (!e?.print) return;
    const file = join(e.dir, CHECK_FILE);
    try {
      if (checked) await writeFile(file, `${JSON.stringify({ checkedAt: new Date().toISOString(), sha256: e.print }, null, 2)}\n`);
      else await rm(file, { force: true });
    } catch (err) {
      void vscode.window.showErrorMessage(`That could not be saved beside the report. ${reason(err)}`);
    }
    await this.#read();
  }

  /** Opens Claude Code again for a report that never came, or that could not be read. */
  async askAgain(id: string): Promise<void> {
    const e = this.#entry(id);
    if (!e || this.state().assess !== 'ready' || !(await haveClaude())) return;
    await openClaude(e.dir, requestAgain(e.dir, e.row.problem));
  }

  /** Assess Team: what to read and how far back, then the instructions, then Claude Code with the request ready. */
  async assess(): Promise<void> {
    const { assess, classification } = this.state();
    // The repositories are read for this too, if the Overview has not been opened yet.
    this.#repositories.state();
    if (assess === 'noFolder') {
      void vscode.window.showInformationMessage('Open a folder first. The report is kept in it.');
      return;
    }
    if (assess === 'restricted') {
      void vscode.window.showWarningMessage('This project is marked restricted, so its repositories are not given to Claude Code.');
      return;
    }
    if (!(await haveClaude())) return;
    const what = await pickRepositories(this.#repositories);
    if (!what) return;
    const period = await pickPeriod();
    if (!period) return;
    const go = await vscode.window.showInformationMessage(
      'Ask Claude Code for a team skills report?',
      {
        modal: true,
        detail: [
          'Claude Code sends what it reads to Anthropic, through your own Claude account.',
          ...(classification === 'client-confidential' ? ['This project is marked client confidential. Check that you may share it.'] : []),
          'The report rates named people on limited evidence, and no person has checked it. Do not use it for pay, hiring or performance decisions.',
          'Nothing is sent yet: you read the request in Claude Code and send it yourself.',
        ].join('\n\n'),
      },
      'Open Claude Code',
    );
    const root = this.#root;
    if (go !== 'Open Claude Code' || !root || this.state().assess !== 'ready') return;
    const { found } = this.#project;
    const now = new Date();
    try {
      const dir = await newFolder(root, folderName(now));
      const ask: Ask = {
        project: found.status === 'ready' ? found.project.displayName : (vscode.workspace.name ?? 'this workspace'),
        ...what,
        period,
        dir,
        today: folderName(now).slice(0, 10),
      };
      await writeFile(join(dir, BRIEF_FILE), brief(ask));
      await this.#read();
      await openClaude(dir, request(ask));
    } catch (err) {
      console.error('[ai-transformation] asking for a team report failed', err);
      void vscode.window.showErrorMessage(`The instructions could not be written. ${reason(err)}`);
    }
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#turn++;
    for (const d of [...this.#watchers, ...this.#subscriptions]) d.dispose();
  }
}

const reason = (err: unknown) => String((err instanceof Error && err.message) || err).slice(0, 300);

/** A plain file's text, unless it is missing, too big, or a link to somewhere else. */
async function plainFile(file: string, max: number): Promise<string | undefined> {
  const info = await lstat(file).catch(() => undefined);
  if (!info?.isFile()) return undefined;
  // Over the limit in bytes may still be within it in characters; four to one is the most UTF-8 can differ by.
  return info.size > max * 4 ? ' '.repeat(max + 1) : readFile(file, 'utf8').catch(() => undefined);
}

async function entry(dir: string, id: string): Promise<Entry | undefined> {
  const at = askedAt(id);
  if (!at || !(await lstat(dir).catch(() => undefined))?.isDirectory()) return undefined;
  const [text, asked, page, mark] = await Promise.all([
    plainFile(join(dir, REPORT_FILE), MAX_REPORT_CHARS),
    lstat(join(dir, BRIEF_FILE)).catch(() => undefined),
    lstat(join(dir, PAGE_FILE)).catch(() => undefined),
    plainFile(join(dir, CHECK_FILE), 1000),
  ]);
  if (text === undefined && !asked) return undefined;
  const read = text === undefined ? undefined : readReport(text);
  const print = read?.report ? createHash('sha256').update(text!).digest('hex') : undefined;
  return {
    dir,
    read,
    print,
    row: {
      id,
      askedAt: at,
      status: !read ? 'waiting' : read.report ? 'ready' : 'unreadable',
      title: read?.report?.title ?? null,
      people: read?.report?.people.length ?? 0,
      checkedAt: print ? checkedAt(mark, print) : null,
      page: page?.isFile() ?? false,
      problem: read?.problem ?? null,
    },
  };
}

function checkedAt(mark: string | undefined, print: string): string | null {
  try {
    const m = JSON.parse(mark ?? 'null') as { checkedAt?: unknown; sha256?: unknown } | null;
    if (m?.sha256 !== print || typeof m.checkedAt !== 'string') return null;
    return new Date(m.checkedAt).toISOString();
  } catch {
    return null;
  }
}

/** A new folder for one report. The ignore file comes first, so nothing in it is ever up for a commit. */
async function newFolder(root: string, name: string): Promise<string> {
  await mkdir(root, { recursive: true });
  await writeFile(join(root, '.gitignore'), '# Team skills reports name people. Keep them out of every repository.\n*\n');
  for (const id of [name, ...Array.from({ length: 9 }, (_, i) => `${name}-${i + 1}`)]) {
    try {
      const dir = join(root, id);
      await mkdir(dir);
      return dir;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
  throw new Error('Ten reports were asked for in this minute. Try again in the next one.');
}

async function haveClaude(): Promise<boolean> {
  if (vscode.extensions.getExtension(CLAUDE_EXTENSION)) return true;
  const choice = await vscode.window.showWarningMessage('Status uses the Claude Code extension, which is not installed or is turned off.', 'Show Claude Code');
  if (choice) void vscode.env.openExternal(vscode.Uri.parse(`${vscode.env.uriScheme}:extension/${CLAUDE_EXTENSION}`));
  return false;
}

/** The instructions in a tab, and Claude Code in another with the request filled in. */
async function openClaude(dir: string, prompt: string): Promise<void> {
  await vscode.window.showTextDocument(vscode.Uri.file(join(dir, BRIEF_FILE)), { preview: false });
  const opened = await vscode.env.openExternal(vscode.Uri.parse(claudeLink(vscode.env.uriScheme, prompt), true));
  if (!opened) void vscode.window.showWarningMessage('Claude Code did not open. The instructions are in brief.md: ask Claude Code to follow that file.');
}

async function pickRepositories(source: RepositorySource): Promise<Pick<Ask, 'folders' | 'addresses'> | undefined> {
  // Git may still be opening them, when this is the first thing asked of it.
  for (let i = 0; i < 25 && source.state().status === 'reading'; i++) await new Promise((r) => setTimeout(r, 200));
  const folders = source.folders();
  type Item = vscode.QuickPickItem & { folder?: { label: string; dir: string } };
  const other: Item = { label: 'Other GitHub repositories…', detail: 'Type or paste their addresses next' };
  const items: Item[] = [...folders.map((folder) => ({ label: folder.label, description: 'on this computer', picked: true, folder })), other];
  const picked = folders.length
    ? await vscode.window.showQuickPick(items, { canPickMany: true, title: 'Assess Team (1 of 2): whose work?', placeHolder: 'Choose the repositories to read', ignoreFocusOut: true })
    : [other];
  if (!picked?.length) return undefined;
  const chosen = { folders: picked.flatMap((p) => (p.folder ? [p.folder] : [])), addresses: [] as string[] };
  if (!picked.includes(other)) return chosen;
  const typed = await vscode.window.showInputBox({
    title: 'Assess Team (1 of 2): which GitHub repositories?',
    prompt: 'One or more addresses, with spaces between them',
    placeHolder: 'https://github.com/example-org/team-a https://github.com/example-org/team-b',
    ignoreFocusOut: true,
    validateInput: (value) => {
      const { found, bad } = addresses(value);
      if (bad !== undefined) return `“${bad}” is not an address such as https://github.com/owner/name`;
      return found.length ? undefined : 'Type at least one address';
    },
  });
  return typed === undefined ? undefined : { ...chosen, addresses: addresses(typed).found };
}

async function pickPeriod(): Promise<Period | undefined> {
  const ago = (days: number) => folderName(new Date(Date.now() - days * 86_400_000)).slice(0, 10);
  const picked = await vscode.window.showQuickPick(
    [
      { label: 'The whole history', from: null },
      { label: 'The last 30 days', from: ago(30) },
      { label: 'The last 90 days', from: ago(90) },
      { label: 'The last year', from: ago(365) },
      { label: 'Between two days…', from: undefined },
    ],
    { title: 'Assess Team (2 of 2): over what period?', ignoreFocusOut: true },
  );
  if (!picked) return undefined;
  if (picked.from !== undefined) return { from: picked.from, to: null };
  const typed = await vscode.window.showInputBox({
    title: 'Assess Team (2 of 2): between which days?',
    prompt: 'The first day, then the last',
    placeHolder: '2026-12-09 2026-12-11',
    ignoreFocusOut: true,
    validateInput: (value) => (twoDays(value) ? undefined : 'Type two days as YYYY-MM-DD, the first one first'),
  });
  return typed === undefined ? undefined : twoDays(typed);
}
