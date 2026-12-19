// Sets Claude Code up for the open project: reads the files it needs as they are, shows what each would become, and
// writes them when the person says so. Nothing here contacts anything, starts the connector or sends a request.

import { constants } from 'node:fs';
import { copyFile, lstat, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { FILES, MAX_FILE_CHARS, NO_CLAUDE, SKILLS, TRY_IT, sights, steps, type ClaudeState, type Now, type Part, type Step, type TeamFolder } from './claude.mts';
import type { ProjectSource } from './projectSource.mts';
import { CLAUDE_EXTENSION, claudeLink } from './teamBrief.mts';

/** Holds what each file was and would be, for VS Code's own comparison to show. */
export const CLAUDE_SCHEME = 'ai-transformation-claude';
const SETTING = 'claude.teamFolder';
const PAUSE_MS = 300;
const MAX_SKILLS = 50;
const MAX_SKILL_FILES = 400;
const MAX_SKILL_BYTES = 10 * 1024 * 1024;

interface Plan {
  folder: string;
  now: Record<keyof typeof FILES, Now>;
  steps: Step[];
  /** The team's folder, and which of its skills to copy. */
  team: { dir: string; skills: string[] } | undefined;
}

const reason = (err: unknown) => String((err instanceof Error && err.message) || err).slice(0, 300);
const isWork = (s: Step) => s.state === 'missing' || s.state === 'old';

export class ClaudeSource implements vscode.Disposable {
  readonly #project: ProjectSource;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  readonly #shown = new Map<string, string>();
  #watchers: vscode.Disposable[] = [];
  #folder: string | undefined;
  #started = false;
  #state: ClaudeState = NO_CLAUDE;
  #turn = 0;
  #timer: NodeJS.Timeout | undefined;

  constructor(project: ProjectSource, repositories: { onDidChange: vscode.Event<unknown> }) {
    this.#project = project;
    const soon = () => this.#started && this.#soon();
    this.#subscriptions = [
      this.#changed,
      vscode.workspace.registerTextDocumentContentProvider(CLAUDE_SCHEME, { provideTextDocumentContent: (uri) => this.#shown.get(uri.path) ?? '' }),
      project.onDidChange(() => this.#started && this.#follow()),
      // A clone that has come or gone is seen by Git first.
      repositories.onDidChange(soon),
      vscode.extensions.onDidChange(soon),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration(`aiTransformation.${SETTING}`) && soon()),
    ];
  }

  state(): ClaudeState {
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
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), `{${[...Object.values(FILES), `${SKILLS}/*`].join(',')}}`));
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
    const team = !!teamDir();
    let state: ClaudeState = { ...NO_CLAUDE, installed, team, status: found.status === 'reading' ? 'reading' : 'noProject' };
    if (found.status === 'ready' && found.project.classification === 'restricted') state = { ...state, status: 'restricted' };
    else if (found.status === 'ready') {
      const plan = await this.#plan();
      const here = new Set<string>();
      for (const c of [...found.project.wikis, ...found.project.repositories]) if (await exists(join(found.folder, ...c.path.split('/'), '.git'))) here.add(c.id);
      if (plan) {
        state = {
          ...state,
          status: 'ready',
          sights: sights(found.project, plan.now.connection, here),
          steps: plan.steps.map(({ part, state: s, detail }) => ({ part, state: s, detail })),
        };
      }
    }
    if (turn !== this.#turn) return;
    this.#state = state;
    this.#changed.fire();
  }

  async #plan(): Promise<Plan | undefined> {
    const { found } = this.#project;
    if (found.status !== 'ready' || found.project.classification === 'restricted') return undefined;
    const { folder, project } = found;
    const now = Object.fromEntries(
      await Promise.all(Object.entries(FILES).map(async ([part, file]) => [part, await plain(folder, file)])),
    ) as Plan['now'];
    const dir = teamDir();
    // The team's own folder may be this very project, which then has nothing to give itself.
    const offer = dir && (await real(dir)) !== (await real(folder)) ? await readTeam(dir, folder) : undefined;
    const { steps: all } = steps({ project, fileName: basename(found.uri.fsPath), now, team: offer, windows: process.platform === 'win32' });
    return { folder, now, steps: all, team: offer && { dir: dir!, skills: offer.skills.filter((s) => !offer.have.includes(s)) } };
  }

  /** Set Up Claude: says what would change, shows it if asked, and writes it after a yes. Returns whether it wrote. */
  async setUp(): Promise<boolean> {
    await this.#project.reread();
    const { found } = this.#project;
    if (found.status !== 'ready') {
      const text = found.status === 'invalid' ? 'The project file has problems. Put them right first.' : 'Set up a project first. Claude is set up from its project file.';
      const go = found.status === 'invalid' ? 'Check Project File' : 'New Project';
      if ((await vscode.window.showInformationMessage(text, go)) === go) void vscode.commands.executeCommand(`aiTransformation.${found.status === 'invalid' ? 'checkProjectFile' : 'newProject'}`);
      return false;
    }
    if (found.project.classification === 'restricted') {
      void vscode.window.showWarningMessage('This project is marked restricted, so Claude Code is not set up for it.');
      return false;
    }
    const plan = await this.#plan();
    if (!plan) return false;
    const work = plan.steps.filter(isWork);
    const blocked = plan.steps.filter((s) => s.state === 'blocked');
    if (!work.length) {
      if (blocked.length) void vscode.window.showWarningMessage(blocked.map(line).join(' '));
      else await this.#offerTry('Claude is already set up for this project.');
      return false;
    }
    const see = 'See the Changes';
    const write = 'Write the Files';
    let choice: string | undefined = await vscode.window.showInformationMessage(
      `Set Claude Code up for ${found.project.displayName}?`,
      {
        modal: true,
        detail: [
          ...work.map(line),
          ...(blocked.length ? [`Left alone:\n${blocked.map(line).join('\n')}`] : []),
          'Claude Code sends what it reads to Anthropic, through your own Claude account.',
          ...(found.project.classification === 'client-confidential' ? ['This project is marked client confidential. Check that you may use Claude on it.'] : []),
        ].join('\n\n'),
      },
      write,
      see,
    );
    if (choice === see) {
      await this.#show(plan);
      choice = await vscode.window.showInformationMessage('Write these files for Claude Code?', write, 'Cancel');
    }
    if (choice !== write) return false;
    try {
      const problem = await this.#write(plan);
      if (problem) {
        void vscode.window.showWarningMessage(problem);
        return false;
      }
    } catch (err) {
      console.error('[ai-transformation] setting Claude up failed', err);
      void vscode.window.showErrorMessage(`Not everything could be written. ${reason(err)}`);
      return false;
    } finally {
      await this.#read();
    }
    await this.#offerTry(
      plan.steps.some((s) => s.part === 'connection')
        ? 'Claude is set up. Start a new conversation: Claude Code asks once to approve the Azure DevOps connection, and the first use opens a browser to sign in.'
        : 'Claude is set up. Start a new conversation for it to read the files.',
    );
    return true;
  }

  /** VS Code's own comparison, one file under another. */
  async #show(plan: Plan): Promise<void> {
    this.#shown.clear();
    const turn = `/${Date.now()}`;
    const files = plan.steps.filter((s) => s.text !== undefined && s.part !== 'skills').map((s) => {
      const file = FILES[s.part as keyof typeof FILES];
      const now = plan.now[s.part as keyof typeof FILES];
      const at = (side: string, text: string) => {
        const path = `${turn}/${side}/${file}`;
        this.#shown.set(path, text);
        return vscode.Uri.from({ scheme: CLAUDE_SCHEME, path });
      };
      return [vscode.Uri.file(join(plan.folder, file)), at('now', 'text' in now ? (now.text ?? '') : ''), at('then', s.text!)];
    });
    if (files.length) await vscode.commands.executeCommand('vscode.changes', 'What Claude Code would be given', files);
  }

  /** Writes what was shown, and only over what was read: a file changed since is left for another look. */
  async #write(plan: Plan): Promise<string | undefined> {
    const todo = plan.steps.filter((s) => s.text !== undefined).map((s) => ({ ...s, file: FILES[s.part as keyof typeof FILES], was: plan.now[s.part as keyof typeof FILES] }));
    for (const { file, was } of todo) {
      const now = await plain(plan.folder, file);
      if (JSON.stringify(now) !== JSON.stringify(was)) return `${file} has changed since you were shown it, so nothing was written. Set Claude up again to see it as it is now.`;
    }
    for (const { file, was, text } of todo) {
      const at = join(plan.folder, file);
      await mkdir(dirname(at), { recursive: true });
      await writeFile(at, text!, { flag: 'text' in was && was.text === null ? 'wx' : 'w' });
    }
    const { team } = plan;
    if (team?.skills.length) {
      for (const skill of team.skills) await copySkill(join(team.dir, SKILLS, skill), join(plan.folder, SKILLS, skill));
    }
    return undefined;
  }

  async #offerTry(text: string): Promise<void> {
    if (!vscode.extensions.getExtension(CLAUDE_EXTENSION)) {
      if (await vscode.window.showInformationMessage(`${text} The Claude Code extension is not in this VS Code.`, 'Show Claude Code')) this.getClaude();
      return;
    }
    if (await vscode.window.showInformationMessage(text, 'Check It in Claude Code')) await this.tryIt();
  }

  /** Opens Claude Code with a request that checks the setup, for the person to send. */
  async tryIt(): Promise<void> {
    if (!vscode.extensions.getExtension(CLAUDE_EXTENSION)) return this.getClaude();
    const opened = await vscode.env.openExternal(vscode.Uri.parse(claudeLink(vscode.env.uriScheme, TRY_IT), true));
    if (!opened) void vscode.window.showWarningMessage('Claude Code did not open. Open it yourself, and ask what it can see of this project.');
  }

  getClaude(): void {
    void vscode.env.openExternal(vscode.Uri.parse(`${vscode.env.uriScheme}:extension/${CLAUDE_EXTENSION}`));
  }

  /** Chooses the folder with the team's own briefing and skills, or stops using one. It is kept in the person's settings. */
  async chooseTeam(): Promise<void> {
    const config = vscode.workspace.getConfiguration('aiTransformation');
    if (teamDir()) {
      const other = 'Choose Another';
      const stop = 'Stop Using It';
      const choice = await vscode.window.showInformationMessage('A team folder is in use.', { modal: true, detail: `${teamDir()}\n\nWhat was copied from it stays.` }, other, stop);
      if (!choice) return;
      if (choice === stop) return void (await config.update(SETTING, undefined, vscode.ConfigurationTarget.Global));
    }
    const picked = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      title: 'The folder with your team’s ORG_BRIEFING.md and .claude/skills, or a skills library',
      openLabel: 'Use This Folder',
    });
    const dir = picked?.[0]?.fsPath;
    if (!dir) return;
    const offer = await readTeam(dir, dir);
    if (!offer.briefing && !offer.skills.length && !(await isLibrary(dir))) {
      void vscode.window.showWarningMessage('That folder has no ORG_BRIEFING.md, no .claude/skills and no skills folder of its own, so there is nothing to take from it.');
      return;
    }
    await config.update(SETTING, dir, vscode.ConfigurationTarget.Global);
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#turn++;
    for (const d of [...this.#watchers, ...this.#subscriptions]) d.dispose();
  }
}

const NAMES: Record<Part, string> = { ...FILES, skills: SKILLS };
const line = (s: Step) => `${NAMES[s.part]}: ${s.detail}`;

const real = (path: string) => realpath(path).catch(() => undefined);
const exists = (path: string) => lstat(path).then(() => true, () => false);
/** Only the person's own settings can name it: a folder someone else made must not. */
export function teamDir(): string | undefined {
  const value = vscode.workspace.getConfiguration('aiTransformation').inspect<string>(SETTING)?.globalValue;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** One of the files as it is. A link is left alone, as writing to it would change a file somewhere else. */
export async function plain(folder: string, file: string): Promise<Now> {
  const parts = file.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const info = await lstat(join(folder, ...parts.slice(0, i))).catch(() => undefined);
    if (!info) return { text: null };
    if (info.isSymbolicLink()) return { problem: 'It is a link to another place, so it is left alone.' };
    if (i === parts.length && !info.isFile()) return { problem: 'It is not a file, so it is left alone.' };
    if (i < parts.length && !info.isDirectory()) return { problem: 'Its folder is not a folder, so it is left alone.' };
    if (i === parts.length && info.size > MAX_FILE_CHARS) return { problem: 'It is far larger than expected, so it is left alone.' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await readFile(join(folder, ...parts))) };
  } catch (err) {
    return { problem: `It could not be read. ${reason(err)}` };
  }
}

const SKILL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

async function readTeam(dir: string, folder: string): Promise<TeamFolder> {
  const briefing = await plain(dir, FILES.briefing);
  const names = async (root: string) => {
    const found = await readdir(join(root, SKILLS), { withFileTypes: true }).catch(() => []);
    return found.filter((e) => e.isDirectory() && SKILL.test(e.name)).map((e) => e.name).sort().slice(0, MAX_SKILLS);
  };
  const skills = [];
  for (const name of await names(dir)) if (await exists(join(dir, SKILLS, name, 'SKILL.md'))) skills.push(name);
  const have = [];
  for (const name of skills) if (await exists(join(folder, SKILLS, name))) have.push(name);
  return { briefing: 'text' in briefing ? briefing.text : null, skills, have };
}

/** Whether a folder keeps skills as a library does: each in its own folder under a top-level `skills`. Those are
 *  offered in Agent Skills and copied one at a time; Set Up Claude never copies them. */
async function isLibrary(dir: string): Promise<boolean> {
  const found = await readdir(join(dir, 'skills'), { withFileTypes: true }).catch(() => []);
  for (const e of found.slice(0, 400)) if (SKILL.test(e.name) && (await exists(join(dir, 'skills', e.name, 'SKILL.md')))) return true;
  return false;
}

/** Copies a skill's plain files. Links are not followed, and nothing already there is replaced. */
export async function copySkill(from: string, to: string): Promise<void> {
  let files = 0;
  let bytes = 0;
  const copy = async (a: string, b: string): Promise<void> => {
    await mkdir(b, { recursive: true });
    for (const e of await readdir(a, { withFileTypes: true })) {
      if (e.name === '.DS_Store' || e.name === '.git') continue;
      if (e.isDirectory()) await copy(join(a, e.name), join(b, e.name));
      else if (e.isFile()) {
        bytes += (await lstat(join(a, e.name))).size;
        if (++files > MAX_SKILL_FILES || bytes > MAX_SKILL_BYTES) throw new Error(`The skill “${basename(from)}” is far larger than expected, so it was not copied whole.`);
        await copyFile(join(a, e.name), join(b, e.name), constants.COPYFILE_EXCL);
      }
    }
  };
  await copy(from, to);
}
