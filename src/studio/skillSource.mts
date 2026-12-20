// Agent Skills: reads the skills Claude Code would find for the open project, the person's own, the team's, the skills
// library's on GitHub and ours, and keeps the tables up to date as they change. Switching on a skill the project does
// not have copies its folder into the project, after a yes the first time.
// The skills library is public on GitHub, so it is read with no sign-in, from GitHub's API and where GitHub serves its
// files (OpenLibrary). Only if GitHub will not answer that way, and the person has connected to GitHub, is it read
// through their own sign-in, with the fixed questions in githubClient.mts. Nothing else here contacts anything.

import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { plain, teamDir } from './claudeSource.mts';
import { network } from './accounts.mts';
import { GITHUB_PLACE, type GitHubAccounts } from './githubAccounts.mts';
import { ProviderError } from './provider.mts';
import { copySkill, hashSkill, replaceSkill, stageSkill } from './skillFiles.mts';
import { OpenLibrary, SkillLibrary, type Fetched, type Listing } from './skillLibrary.mts';
import type { ProjectSource } from './projectSource.mts';
import {
  LIBRARY_DIR,
  LOCAL_SETTINGS,
  MAX_PER_PLACE,
  MAX_SKILL_CHARS,
  NO_LIBRARY,
  NO_SKILLS,
  ORIGIN_FILE,
  SHARED_SETTINGS,
  SKILLS_DIR,
  SKILL_ID,
  compareRequest,
  driftOf,
  overridesOf,
  readOrigin,
  skillRows,
  createRequest,
  improveRequest,
  switched,
  type Found,
  type LibraryView,
  type Origin,
  type Place,
  type Source,
  type SkillRow,
  type SkillsState,
} from './skills.mts';
import { CLAUDE_EXTENSION, claudeLink } from './teamBrief.mts';

const PAUSE_MS = 300;
/** The start of the name under which a yes to copying is kept, followed by the project's folder. */
const AGREED = 'skills.copyAgreed:';

/** Where a copy came from, in words that follow "from". */
const NAMED: Record<Source, string> = { team: 'your team’s folder', library: 'the skills library', offered: 'AI Transformation', github: 'the skills library' };
/** Where a row that is offered would be copied from, to note beside the copy. */
const source = (row: SkillRow): { from: Source; id: string } | undefined => (row.place === 'project' || row.place === 'personal' ? undefined : { from: row.place, id: row.id });
/** Shows a skill of the library that is not copied yet, read only, from what was read of it. */
export const SKILL_SCHEME = 'ai-transformation-skill';

/** A skill fetched from the library into a folder of its own, ready to copy or compare, and how to take it away. */
interface Staged {
  dir: string;
  origin: Omit<Origin, 'hash'>;
  left: string[];
  done: () => Promise<void>;
}

const reason = (err: unknown) => String((err instanceof Error && err.message) || err).slice(0, 300);

export class SkillSource implements vscode.Disposable {
  readonly #project: ProjectSource;
  /** AI Transformation's own skills, in the extension's folder. */
  readonly #offered: string;
  readonly #changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.#changed.event;
  readonly #subscriptions: vscode.Disposable[];
  #watchers: vscode.Disposable[] = [];
  /** On the team's folder, which another setting can name at any time. */
  #teamWatchers: vscode.Disposable[] = [];
  #team: string | undefined;
  #folder: string | undefined;
  #started = false;
  #state: SkillsState = NO_SKILLS;
  #turn = 0;
  #timer: NodeJS.Timeout | undefined;
  /** Kept for this person in this VS Code workspace: the projects where they agreed that switching on copies. */
  readonly #kept: vscode.Memento;
  readonly #github: GitHubAccounts;
  /** The extension's own folder for this person, where a skill to compare is put. */
  readonly #storage: string;
  /** The skills library as last read, kept until it is read again or the project may not read it. */
  #listing: (Listing & { repo: string }) | undefined;
  #library: LibraryView = NO_LIBRARY;
  /** What was read of each SKILL.md in the library, by Git's name for it, so reading again fetches only what changed. */
  readonly #texts = new Map<string, string | null>();
  /** The GitHub sign-in last seen, so that connecting reads again a library that could not be read without it. */
  #signedIn = '';
  /** The project the library was last allowed for, and whether it was. */
  #allowed = '';
  #reading: AbortController | undefined;

  constructor(project: ProjectSource, extensionUri: vscode.Uri, kept: vscode.Memento, github: GitHubAccounts, storage: vscode.Uri) {
    this.#project = project;
    this.#kept = kept;
    this.#github = github;
    this.#storage = storage.fsPath;
    // Parked: the extension ships no skills now, as AI Transformation's own are in the skills library. A copy whose note
    // says it came from here is still read as one.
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
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('aiTransformation.claude.teamFolder') && this.#started && this.#follow()),
      github.onDidChange(() => this.#started && this.#signIn()),
      vscode.workspace.registerTextDocumentContentProvider(SKILL_SCHEME, {
        provideTextDocumentContent: (uri) => this.#listing?.skills.find((k) => uri.path === `/${k.id}/SKILL.md`)?.text ?? '',
      }),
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
    // The library is read again only for another project, or one whose restriction changed.
    const allowed = `${folder ?? ''}:${this.#mayRead()}`;
    const again = allowed !== this.#allowed;
    this.#allowed = allowed;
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
    const team = folder ? teamDir() : undefined;
    if (team !== this.#team) {
      for (const w of this.#teamWatchers.splice(0)) w.dispose();
      this.#team = team;
      if (team) {
        // So a copy says it is behind as soon as the library it came from changes.
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(team), `{${SKILLS_DIR}/**,${LIBRARY_DIR}/**}`));
        const soon = () => this.#soon();
        this.#teamWatchers = [watcher, watcher.onDidCreate(soon), watcher.onDidChange(soon), watcher.onDidDelete(soon)];
      }
    }
    if (again) this.#readLibrary();
    void this.#read();
  }

  /** Whether the skills library may be read here: for a project that is set up and not restricted. */
  #mayRead(): boolean {
    const { found } = this.#project;
    return found.status === 'ready' && found.project.classification !== 'restricted';
  }

  /** Reads the library for a project that may read it, with no sign-in; forgets it for one that may not. */
  #readLibrary(): void {
    if (this.#mayRead()) return void this.refresh();
    this.#reading?.abort();
    this.#listing = undefined;
    this.#library = NO_LIBRARY;
  }

  /** Connecting to GitHub reads again a library that could not be read without a sign-in. */
  #signIn(): void {
    const { status, turn } = this.#github.state(GITHUB_PLACE);
    const now = `${status}:${turn}`;
    if (now === this.#signedIn) return;
    this.#signedIn = now;
    if (status === 'in' && this.#library.status === 'failed') void this.refresh();
  }

  /** Reads the skills library again. What was read before stays shown if this fails, with when and why it failed. */
  async refresh(): Promise<void> {
    if (!this.#mayRead()) return;
    this.#reading?.abort();
    const reading = (this.#reading = new AbortController());
    this.#library = { status: 'reading', at: null, problem: null };
    void this.#read();
    try {
      const listing = await this.#list(reading.signal);
      if (reading.signal.aborted) return;
      this.#listing = listing;
      this.#library = { status: 'ready', at: new Date().toISOString(), problem: null };
    } catch (err) {
      if (reading.signal.aborted) return;
      // Only a reason worded for the person reaches the page; anything else could name a folder.
      const problem = err instanceof ProviderError ? err.message : 'The skills library could not be read this time. Try again in a few minutes.';
      this.#library = { status: 'failed', at: new Date().toISOString(), problem };
    }
    await this.#read();
  }

  /** The library with no sign-in; through the person's own only if GitHub will not answer without one and they have
   *  connected to GitHub. */
  async #list(signal: AbortSignal): Promise<Listing & { repo: string }> {
    const open = new OpenLibrary(network, this.#texts);
    try {
      return { ...(await open.list(signal)), repo: open.repo };
    } catch (err) {
      const access = this.#viaSignIn(err);
      if (!access) throw err;
      const library = new SkillLibrary(access);
      return { ...(await library.list(signal)), repo: library.repo };
    }
  }

  /** The person's GitHub sign-in, for a read GitHub would not answer without one: too many from this computer, or a
   *  library no longer public. */
  #viaSignIn(err: unknown) {
    const asks = err instanceof ProviderError && (err.failure === 'busy' || err.failure === 'notFound');
    return asks ? this.#github.access(GITHUB_PLACE) : undefined;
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
      const [project, personal, fromTeam, library, offered, shared, local] = await Promise.all([
        skillsIn(folder, SKILLS_DIR, true),
        skillsIn(personalDir(), 'skills'),
        team ? skillsIn(team) : [],
        team ? skillsIn(team, LIBRARY_DIR) : [],
        skillsIn(this.#offered, ''),
        plain(folder, SHARED_SETTINGS),
        plain(folder, LOCAL_SETTINGS),
      ]);
      const text = (now: typeof shared) => ('text' in now ? now.text : null);
      const problem = 'problem' in local ? `${LOCAL_SETTINGS}: ${local.problem}` : 'problem' in shared ? `${SHARED_SETTINGS}: ${shared.problem}` : null;
      const read = overridesOf(text(shared), text(local));
      const hashes: Record<string, string> = {};
      for (const f of project) {
        const origin = readOrigin(f.origin);
        if (origin?.from === 'github') {
          // A copy from GitHub is behind when Git's name for its folder there has changed.
          const tree = this.#treeOf(origin);
          if (tree) hashes[`github/${origin.id}`] = tree;
          continue;
        }
        const from = origin && this.#source(origin.from, origin.id);
        const hash = from ? await hashSkill(from) : null;
        if (origin && hash) hashes[`${origin.from}/${origin.id}`] = hash;
      }
      state = {
        ...state,
        status: 'ready',
        rows: skillRows({ project, personal, team: fromTeam, library, github: this.#listing?.skills ?? [], offered, overrides: 'overrides' in read ? read.overrides : {}, hashes }),
        problem: problem ?? ('problem' in read ? read.problem : null),
        library: this.#library,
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
      default:
        return this.#source(row.place, row.id);
    }
  }

  /** Where a skill that can be copied from is: in the team's folder, its library, or our own. One in the skills library
   *  on GitHub has no folder here until it is fetched. */
  #source(from: Source, id: string): string | undefined {
    const team = teamDir();
    if (from === 'github') return undefined;
    if (from === 'offered') return join(this.#offered, id);
    return team && (from === 'team' ? join(team, ...SKILLS_DIR.split('/'), id) : join(team, LIBRARY_DIR, id));
  }

  /** Git's name for a copied skill's folder in the library as last read, if it came from that library and is there. */
  #treeOf(origin: Origin): string | undefined {
    const listing = this.#listing;
    return listing && origin.repo === listing.repo ? listing.skills.find((k) => k.id === origin.id)?.tree : undefined;
  }

  /** Fetches a skill of the library, as last read, into a folder of its own: under `into`, or a new one in the
   *  computer's temporary folder. */
  async #fetch(id: string, into?: string): Promise<Staged> {
    const listing = this.#listing;
    const tree = listing?.skills.find((k) => k.id === id)?.tree;
    if (!listing || !tree) throw new Error('The skills library is not read now. Read it again.');
    const signal = AbortSignal.timeout(60_000);
    // A library read through the sign-in is fetched through it too; one read without, through it only if GitHub asks.
    const viaSignIn = async (err: unknown): Promise<Fetched> => {
      const access = listing.files ? this.#viaSignIn(err) : this.#github.access(GITHUB_PLACE);
      if (!access) throw err;
      return new SkillLibrary(access).skill(listing.commit, id, signal);
    };
    const { files, left } = listing.files
      ? await new OpenLibrary(network, this.#texts).skill(listing, id, signal).catch(viaSignIn)
      : await viaSignIn(new Error('The skills library was read with a GitHub sign-in. Connect to GitHub again, or read it again.'));
    const root = into ?? (await mkdtemp(join(tmpdir(), 'ai-transformation-skill-')));
    if (into) await rm(into, { recursive: true, force: true });
    const dir = join(root, id);
    const done = () => rm(root, { recursive: true, force: true });
    try {
      await stageSkill(files, dir);
    } catch (err) {
      await done();
      throw err;
    }
    return { dir, origin: { from: 'github', id, repo: listing.repo, commit: listing.commit, tree }, left, done: into ? async () => {} : done };
  }

  /** Copies a skill the project does not have into it: from its folder, or fetched from the library. */
  async #copyIn(row: SkillRow, to: string): Promise<void> {
    if (row.place !== 'github') {
      const from = this.#dir(row);
      if (!from) throw new Error('Its folder is not known.');
      return copySkill(from, to, source(row));
    }
    const staged = await this.#fetch(row.id);
    try {
      await copySkill(staged.dir, to, staged.origin);
    } finally {
      await staged.done();
    }
    if (staged.left.length) void vscode.window.showInformationMessage(`“${row.name}” was copied without what is not text: ${staged.left.slice(0, 5).join(', ')}${staged.left.length > 5 ? ', and more' : ''}.`);
  }

  /** Brings a copied skill up to date with where it came from, after a yes. Only one whose files are still what was
   *  copied: one changed here is compared, not written over. Returns whether it wrote. */
  async update(place: Place, id: string): Promise<boolean> {
    const row = this.#row(place, id);
    const { found } = this.#project;
    if (!row || row.place !== 'project' || row.drift !== 'newer' || !row.copied || found.status !== 'ready' || found.project.classification === 'restricted') return false;
    const to = join(found.folder, ...SKILLS_DIR.split('/'), row.id);
    const go = 'Update';
    const choice = await vscode.window.showInformationMessage(
      `Update the skill “${row.name}” from ${NAMED[row.copied]}?`,
      {
        modal: true,
        detail: `Its files in ${SKILLS_DIR}/${row.id} are made the same as the ones there now. They have not changed here since they were copied, so nothing of yours is lost. Its switch stays as it is.`,
      },
      go,
    );
    if (choice !== go) return false;
    try {
      const note = await plain(to, ORIGIN_FILE);
      const origin = readOrigin('text' in note ? note.text : null);
      const from = origin && this.#source(origin.from, origin.id);
      const theirs = origin?.from === 'github' ? this.#treeOf(origin) : from && (await hashSkill(from));
      const mine = await hashSkill(to);
      if (!origin || !theirs || driftOf(origin, mine, theirs) !== 'newer') {
        void vscode.window.showWarningMessage('The skill has changed since the table was read, so it was left as it is.');
        return false;
      }
      if (origin.from !== 'github') await replaceSkill(from!, to, { from: origin.from, id: origin.id });
      else {
        const staged = await this.#fetch(origin.id);
        try {
          await replaceSkill(staged.dir, to, staged.origin);
        } finally {
          await staged.done();
        }
      }
      return true;
    } catch (err) {
      void vscode.window.showErrorMessage(`The skill was not updated. ${reason(err)}`);
      return false;
    } finally {
      await this.#read();
    }
  }

  /** Opens Claude Code with a request to compare a copied skill with where it came from, when both have changed. */
  async compare(place: Place, id: string): Promise<void> {
    const row = this.#row(place, id);
    const { found } = this.#project;
    if (!row || row.place !== 'project' || row.drift !== 'both' || found.status !== 'ready' || !this.#open()) return;
    const note = await plain(join(found.folder, ...SKILLS_DIR.split('/'), row.id), ORIGIN_FILE);
    const origin = readOrigin('text' in note ? note.text : null);
    if (origin?.from === 'github') {
      // Put where Claude Code can read it, and kept until the next comparison of the same skill.
      try {
        const staged = await this.#fetch(origin.id, join(this.#storage, 'skill-compare', origin.id));
        const hash = await hashSkill(staged.dir);
        if (hash) return ask(compareRequest(row, staged.dir, { hash, commit: staged.origin.commit, tree: staged.origin.tree }));
      } catch (err) {
        void vscode.window.showWarningMessage(`The skill could not be fetched from the skills library to compare. ${reason(err)}`);
        return;
      }
    }
    const from = origin && this.#source(origin.from, origin.id);
    const now = from && (await hashSkill(from));
    if (from && now) await ask(compareRequest(row, from, { hash: now }));
    else void vscode.window.showWarningMessage('Where the skill was copied from could not be read, so there is nothing to compare it with.');
  }

  /** Whether the person agrees that switching on copies into the project. Asked once for each project. */
  async #agreed(row: SkillRow, folder: string, project: string): Promise<boolean> {
    const key = `${AGREED}${folder}`;
    if (this.#kept.get(key) === true) return true;
    const go = 'Switch On';
    const choice = await vscode.window.showInformationMessage(
      `Switch on the skill “${row.name}” in ${project}?`,
      {
        modal: true,
        detail: `It is copied into ${SKILLS_DIR}/${row.id}, where Claude Code finds it. Nothing there is replaced. Everyone who opens the project's folder gets it. Switching it off again is yours alone, and keeps the files.\n\nYou are asked this once for the project: after it, switching on copies without asking.`,
      },
      go,
    );
    if (choice !== go) return false;
    await this.#kept.update(key, true);
    return true;
  }

  /** Switches a skill off or on for this person in this project, in the file Claude Code's own /skills menu writes.
   *  One the project does not have yet is copied in first. Returns whether anything was written. */
  async switch(place: Place, id: string, off: boolean): Promise<boolean> {
    const row = this.#row(place, id);
    const { found } = this.#project;
    if (!row || found.status !== 'ready' || found.project.classification === 'restricted') return false;
    const { folder } = found;
    try {
      if (row.state === 'notAdded') {
        if (off || !(await this.#agreed(row, folder, found.project.displayName))) return false;
        try {
          await this.#copyIn(row, join(folder, ...SKILLS_DIR.split('/'), row.id));
        } catch (err) {
          void vscode.window.showErrorMessage(`The skill was not switched on. ${reason(err)}`);
          return false;
        }
        // A switch left from an earlier copy of the same name would keep the new one off.
        const left = await this.#set(folder, [row.name], false, true);
        if (left === false) void vscode.window.showWarningMessage(`The skill “${row.name}” was copied, and a settings file still keeps it off.`);
        return true;
      }
      return (await this.#set(folder, [row.name], off, false)) === true;
    } finally {
      await this.#read();
    }
  }

  /** Switches every skill of one category off or on, as one change to the local settings. On copies in those the
   *  project does not have, after a yes each time. A skill set to another of Claude Code's choices is left as it is, and
   *  so is one installed directly, which is in a table of its own. */
  async switchAll(category: string, off: boolean): Promise<boolean> {
    const { found } = this.#project;
    if (found.status !== 'ready' || found.project.classification === 'restricted') return false;
    const { folder } = found;
    const direct = (r: SkillRow) => r.place === 'personal' || (r.place === 'project' && r.copied === null);
    const rows = this.#state.rows.filter((r) => (r.category ?? '') === category && !direct(r));
    const mine = rows.filter((r) => r.place === 'project' || r.place === 'personal');
    const names = new Set(mine.filter((r) => r.state === (off ? 'on' : 'off')).map((r) => r.name));
    const copies = off ? [] : rows.filter((r) => r.state === 'notAdded');
    if (!names.size && !copies.length) return false;
    try {
      if (copies.length) {
        const go = 'Switch On';
        const some = copies.slice(0, 12).map((r) => r.name).join(', ') + (copies.length > 12 ? ', and more' : '');
        const choice = await vscode.window.showInformationMessage(
          `Switch on ${names.size + copies.length === 1 ? 'the 1 skill' : `all ${names.size + copies.length} skills`} of ${category || 'no category'} in ${found.project.displayName}?`,
          {
            modal: true,
            detail: `${copies.length === 1 ? '1 is' : `${copies.length} are`} copied into ${SKILLS_DIR}, where Claude Code finds them: ${some}. Nothing there is replaced. Everyone who opens the project's folder gets them.\n\nClaude Code reads the description of every skill that is on at the start of each session, so switch on what you use.`,
          },
          go,
        );
        if (choice !== go) return false;
      }
      const failed: string[] = [];
      const wait = names.size > 0;
      for (const row of copies) {
        try {
          await this.#copyIn(row, join(folder, ...SKILLS_DIR.split('/'), row.id));
          names.add(row.name);
        } catch (err) {
          failed.push(`${row.name}: ${reason(err)}`);
        }
      }
      if (failed.length) void vscode.window.showErrorMessage(`${failed.length === 1 ? '1 skill was' : `${failed.length} skills were`} not copied. ${failed.slice(0, 5).join(' ')}`.slice(0, 900));
      // Copies need a write only where a settings file still says something of one of them.
      const wrote = names.size ? await this.#set(folder, [...names], off, !wait) : undefined;
      return wrote === true || copies.length > failed.length;
    } finally {
      await this.#read();
    }
  }

  /** Writes the switches of some skills to the local settings, in one go. With `only`, writes only where a settings
   *  file says something of one of them now. True when written, undefined when there was nothing to write, false
   *  (having said why) when it could not be. */
  async #set(folder: string, names: string[], off: boolean, only: boolean): Promise<boolean | undefined> {
    const [shared, local] = await Promise.all([plain(folder, SHARED_SETTINGS), plain(folder, LOCAL_SETTINGS)]);
    const problem = 'problem' in local ? `${LOCAL_SETTINGS}: ${local.problem}` : 'problem' in shared ? `${SHARED_SETTINGS}: ${shared.problem}` : undefined;
    const sharedText = 'text' in shared ? shared.text : null;
    const localText = 'text' in local ? local.text : null;
    const now = problem ? undefined : overridesOf(sharedText, localText);
    if (only && now && 'overrides' in now && names.every((n) => now.overrides[n] === undefined || now.overrides[n] === 'on')) return undefined;
    const next = problem ? undefined : switched(sharedText, localText, names, off);
    const why = problem ?? (next && 'problem' in next ? next.problem : undefined);
    const what = names.length === 1 ? 'The skill was' : 'The skills were';
    if (!next || 'problem' in next) {
      void vscode.window.showWarningMessage(`${what} not switched ${off ? 'off' : 'on'}. ${why ?? ''}`.trim());
      return false;
    }
    try {
      const at = join(folder, ...LOCAL_SETTINGS.split('/'));
      await mkdir(dirname(at), { recursive: true });
      await writeFile(at, next.text, { flag: localText === null ? 'wx' : 'w' });
      return true;
    } catch (err) {
      void vscode.window.showErrorMessage(`${what} not switched ${off ? 'off' : 'on'}. ${reason(err)}`);
      return false;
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
    if (row?.place === 'github') {
      await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.from({ scheme: SKILL_SCHEME, path: `/${row.id}/SKILL.md` }));
      return;
    }
    const dir = row && this.#dir(row);
    if (!row || !dir) return;
    const uri = vscode.Uri.file(join(dir, 'SKILL.md'));
    if (row.place === 'project' || row.place === 'personal') await vscode.window.showTextDocument(uri, { preview: false });
    else await vscode.commands.executeCommand('markdown.showPreview', uri);
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#reading?.abort();
    this.#turn++;
    for (const d of [...this.#watchers, ...this.#teamWatchers, ...this.#subscriptions]) d.dispose();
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
async function skillsIn(root: string, under = SKILLS_DIR, copies = false): Promise<Found[]> {
  const dir = under ? join(root, ...under.split('/')) : root;
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => SKILL_ID.test(n)).sort().slice(0, MAX_PER_PLACE);
  const found: Found[] = [];
  for (const id of names) {
    const file = join(dir, id, 'SKILL.md');
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) continue;
    const text = info.size > MAX_SKILL_CHARS ? null : await readFile(file, 'utf8').catch(() => null);
    const note = copies ? await plain(join(dir, id), ORIGIN_FILE) : undefined;
    const origin = note && 'text' in note ? note.text : null;
    found.push(readOrigin(origin) ? { id, text, origin, hash: await hashSkill(join(dir, id)) } : { id, text });
  }
  return found;
}

