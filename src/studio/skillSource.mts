// Agent Skills: reads the skills Claude Code would find for the open project, the person's own, the team's and ours,
// and keeps the table up to date as they change. Adding a skill copies its folder into the project after a yes.
// Nothing here contacts anything or sends a request.

import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { copySkill, plain, teamDir } from './claudeSource.mts';
import type { ProjectSource } from './projectSource.mts';
import {
  LOCAL_SETTINGS,
  MAX_PER_PLACE,
  MAX_SKILL_CHARS,
  NO_SKILLS,
  SHARED_SETTINGS,
  SKILLS_DIR,
  SKILL_ID,
  overridesOf,
  skillRows,
  createRequest,
  improveRequest,
  switched,
  type Found,
  type Place,
  type SkillRow,
  type SkillsState,
} from './skills.mts';
import { CLAUDE_EXTENSION, claudeLink } from './teamBrief.mts';

const PAUSE_MS = 300;

const reason = (err: unknown) => String((err instanceof Error && err.message) || err).slice(0, 300);

export class SkillSource implements vscode.Disposable {
  readonly #project: ProjectSource;
  /** AI Transformation's own skills, in the extension's folder. */
  readonly #offered: string;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  #watchers: vscode.Disposable[] = [];
  #folder: string | undefined;
  #started = false;
  #state: SkillsState = NO_SKILLS;
  #turn = 0;
  #timer: NodeJS.Timeout | undefined;

  constructor(project: ProjectSource, extensionUri: vscode.Uri) {
    this.#project = project;
    this.#offered = join(extensionUri.fsPath, 'skills');
    const soon = () => this.#started && this.#soon();
    const personal = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(personalDir()), 'skills/**'));
    this.#subscriptions = [
      this.#changed,
      personal,
      personal.onDidCreate(soon),
      personal.onDidChange(soon),
      personal.onDidDelete(soon),
      project.onDidChange(() => this.#started && this.#follow()),
      vscode.extensions.onDidChange(soon),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('aiTransformation.claude.teamFolder') && soon()),
    ];
  }

  state(): SkillsState {
    if (!this.#started) {
      this.#started = true;
      this.#follow();
    }
    return this.#state;
  }

  #follow(): void {
    const { found } = this.#project;
    const folder = found.status === 'ready' ? found.folder : undefined;
    if (folder !== this.#folder) {
      for (const w of this.#watchers.splice(0)) w.dispose();
      this.#folder = folder;
      if (folder) {
        const pattern = `{${SKILLS_DIR}/**,${SHARED_SETTINGS},${LOCAL_SETTINGS}}`;
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), pattern));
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
    const { found } = this.#project;
    const installed = !!vscode.extensions.getExtension(CLAUDE_EXTENSION);
    let state: SkillsState = { ...NO_SKILLS, installed, status: found.status === 'reading' ? 'reading' : 'noProject' };
    if (found.status === 'ready' && found.project.classification === 'restricted') state = { ...state, status: 'restricted' };
    else if (found.status === 'ready') {
      const { folder } = found;
      const team = teamDir();
      const [project, personal, fromTeam, offered, shared, local] = await Promise.all([
        skillsIn(folder),
        skillsIn(personalDir(), 'skills'),
        team ? skillsIn(team) : [],
        skillsIn(this.#offered, ''),
        plain(folder, SHARED_SETTINGS),
        plain(folder, LOCAL_SETTINGS),
      ]);
      const text = (now: typeof shared) => ('text' in now ? now.text : null);
      const problem = 'problem' in local ? `${LOCAL_SETTINGS}: ${local.problem}` : 'problem' in shared ? `${SHARED_SETTINGS}: ${shared.problem}` : null;
      const read = overridesOf(text(shared), text(local));
      state = {
        ...state,
        status: 'ready',
        rows: skillRows({ project, personal, team: fromTeam, offered, overrides: 'overrides' in read ? read.overrides : {} }),
        problem: problem ?? ('problem' in read ? read.problem : null),
      };
    }
    if (turn !== this.#turn) return;
    this.#state = state;
    this.#changed.fire();
  }

  /** The row the webview means, only if it is one being shown. */
  #row(place: Place, id: string): SkillRow | undefined {
    return this.#state.rows.find((r) => r.place === place && r.id === id);
  }

  /** Where a skill's folder is. Only for a row being shown. */
  #dir(row: SkillRow): string | undefined {
    const { found } = this.#project;
    switch (row.place) {
      case 'project':
        return found.status === 'ready' ? join(found.folder, ...SKILLS_DIR.split('/'), row.id) : undefined;
      case 'personal':
        return join(personalDir(), 'skills', row.id);
      case 'team': {
        const team = teamDir();
        return team && join(team, ...SKILLS_DIR.split('/'), row.id);
      }
      case 'offered':
        return join(this.#offered, row.id);
    }
  }

  /** Copies a team's or our skill into the project, after a yes. Returns whether it did. */
  async add(place: Place, id: string): Promise<boolean> {
    const row = this.#row(place, id);
    const { found } = this.#project;
    if (!row || row.state !== 'notAdded' || found.status !== 'ready' || found.project.classification === 'restricted') return false;
    const from = this.#dir(row);
    if (!from) return false;
    const add = 'Add to Project';
    const choice = await vscode.window.showInformationMessage(
      `Add the skill “${row.name}” to ${found.project.displayName}?`,
      {
        modal: true,
        detail: `It is copied into ${SKILLS_DIR}/${row.id}, where Claude Code finds it. Nothing there is replaced. Everyone who opens the project's folder gets it.`,
      },
      add,
    );
    if (choice !== add) return false;
    try {
      await copySkill(from, join(found.folder, ...SKILLS_DIR.split('/'), row.id));
      return true;
    } catch (err) {
      void vscode.window.showErrorMessage(`The skill could not be added. ${reason(err)}`);
      return false;
    } finally {
      await this.#read();
    }
  }

  /** Switches a skill off or on for this person in this project, in the file Claude Code's own /skills menu writes.
   *  Returns whether it wrote. */
  async switch(place: Place, id: string, off: boolean): Promise<boolean> {
    const row = this.#row(place, id);
    const { found } = this.#project;
    if (!row || (row.place !== 'project' && row.place !== 'personal') || found.status !== 'ready' || found.project.classification === 'restricted') return false;
    const { folder } = found;
    const [shared, local] = await Promise.all([plain(folder, SHARED_SETTINGS), plain(folder, LOCAL_SETTINGS)]);
    const problem = 'problem' in local ? `${LOCAL_SETTINGS}: ${local.problem}` : 'problem' in shared ? `${SHARED_SETTINGS}: ${shared.problem}` : undefined;
    const next = problem ? undefined : switched('text' in shared ? shared.text : null, 'text' in local ? local.text : null, row.name, off);
    const why = problem ?? (next && 'problem' in next ? next.problem : undefined);
    if (!next || 'problem' in next) {
      void vscode.window.showWarningMessage(`The skill was not switched ${off ? 'off' : 'on'}. ${why ?? ''}`.trim());
      return false;
    }
    try {
      const at = join(folder, ...LOCAL_SETTINGS.split('/'));
      await mkdir(dirname(at), { recursive: true });
      await writeFile(at, next.text, { flag: 'text' in local && local.text === null ? 'wx' : 'w' });
      return true;
    } catch (err) {
      void vscode.window.showErrorMessage(`The skill was not switched ${off ? 'off' : 'on'}. ${reason(err)}`);
      return false;
    } finally {
      await this.#read();
    }
  }

  /** Opens Claude Code with a request to improve one of the project's or the person's own skills, for them to send. */
  async improve(place: Place, id: string): Promise<void> {
    const row = this.#row(place, id);
    if (!row || (row.place !== 'project' && row.place !== 'personal') || !this.#open()) return;
    await ask(improveRequest(row, movedDir()));
  }

  /** Opens Claude Code with a request to write a new skill for the project, for the person to send. */
  async create(): Promise<void> {
    if (this.#open()) await ask(createRequest());
  }

  /** Whether Claude Code may be asked about this project's skills. */
  #open(): boolean {
    const { found } = this.#project;
    if (found.status !== 'ready' || found.project.classification === 'restricted') return false;
    if (vscode.extensions.getExtension(CLAUDE_EXTENSION)) return true;
    void vscode.window.showWarningMessage('Asking Claude about a skill needs the Claude Code extension, which is not installed or is turned off.', 'Show Claude Code').then((choice) => {
      if (choice) void vscode.env.openExternal(vscode.Uri.parse(`${vscode.env.uriScheme}:extension/${CLAUDE_EXTENSION}`));
    });
    return false;
  }

  /** Opens a skill's SKILL.md: to edit, when it is the project's or the person's own; to read, otherwise. */
  async open(place: Place, id: string): Promise<void> {
    const row = this.#row(place, id);
    const dir = row && this.#dir(row);
    if (!row || !dir) return;
    const uri = vscode.Uri.file(join(dir, 'SKILL.md'));
    if (row.place === 'project' || row.place === 'personal') await vscode.window.showTextDocument(uri, { preview: false });
    else await vscode.commands.executeCommand('markdown.showPreview', uri);
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#turn++;
    for (const d of [...this.#watchers, ...this.#subscriptions]) d.dispose();
  }
}

/** Claude Code with the request in its prompt box. The link cannot send it: the person reads it and sends it. */
async function ask(prompt: string): Promise<void> {
  const opened = await vscode.env.openExternal(vscode.Uri.parse(claudeLink(vscode.env.uriScheme, prompt), true));
  if (!opened) void vscode.window.showWarningMessage('Claude Code did not open. Open it yourself, and ask it about the skill.');
}

/** The folder Claude Code was told to keep a person's own things in, if it was: CLAUDE_CONFIG_DIR, as Claude Code reads it. */
const movedDir = (): string | undefined => process.env.CLAUDE_CONFIG_DIR?.trim() || undefined;

/** Where a person's own skills folder is: under ~/.claude, or under the folder CLAUDE_CONFIG_DIR names. */
const personalDir = (): string => movedDir() ?? join(homedir(), '.claude');

/** The skills in a folder's .claude/skills, or in the folder itself when `under` is empty: each a folder holding
 *  SKILL.md. A folder that is a link is followed, as Claude Code follows it; one that is not there gives none. */
async function skillsIn(root: string, under = SKILLS_DIR): Promise<Found[]> {
  const dir = under ? join(root, ...under.split('/')) : root;
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => SKILL_ID.test(n)).sort().slice(0, MAX_PER_PLACE);
  const found: Found[] = [];
  for (const id of names) {
    const file = join(dir, id, 'SKILL.md');
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) continue;
    const text = info.size > MAX_SKILL_CHARS ? null : await readFile(file, 'utf8').catch(() => null);
    found.push({ id, text });
  }
  return found;
}

