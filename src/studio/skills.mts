// Agent Skills: the Claude Code skills a project has, the person's own, the team's and ours, and which are switched
// off. Pure: it is given what was read and says what the table shows, or what a settings file should become.
//
// A skill is a folder holding SKILL.md. Claude Code finds them in the project's .claude/skills and in the person's own
// ~/.claude/skills (or under the folder CLAUDE_CONFIG_DIR names), and the person's own wins when both have one of the
// same name. A skill is switched off for one
// person in one project by `skillOverrides` in that project's .claude/settings.local.json, the file Claude Code's own
// /skills menu writes; .claude/settings.json can switch one off for everybody, and the local file wins.

/** Where a skill is: in the project, the person's own, in the team's folder (its .claude/skills, which Set Up Claude
 *  copies into every project, or its top-level skills folder, a library that is only offered), in the skills library
 *  on GitHub, or offered by AI Transformation. */
export const PLACES = ['project', 'personal', 'team', 'library', 'offered', 'github'] as const;
export type Place = (typeof PLACES)[number];

/** On; off; or limited, when a settings file gives Claude Code another of its choices, such as "name-only". */
export const SKILL_STATES = ['on', 'off', 'limited', 'notAdded'] as const;
export type SkillState = (typeof SKILL_STATES)[number];

export const SKILL_SETUPS = ['reading', 'noProject', 'restricted', 'ready'] as const;

/** A skill's folder name. Also what the webview sends back: never a path. */
export const SKILL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const SKILLS_DIR = '.claude/skills';
/** Where a skills library keeps its skills, at the top of its folder. */
export const LIBRARY_DIR = 'skills';
export const LOCAL_SETTINGS = '.claude/settings.local.json';
export const SHARED_SETTINGS = '.claude/settings.json';
/** The most skills read from one place. A skills library holds dozens. */
export const MAX_PER_PLACE = 200;
export const MAX_DESCRIPTION = 1000;
export const MAX_CATEGORY = 40;
export const MAX_SKILL_CHARS = 256 * 1024;
/** The most files, and bytes of them, one skill may have when it is copied. */
export const MAX_SKILL_FILES = 400;
export const MAX_SKILL_BYTES = 10 * 1024 * 1024;

/** Beside a copied skill's SKILL.md: where it was copied from and what it was then. It names no folder on anyone's
 *  computer, as it goes wherever the project's folder goes. */
export const ORIGIN_FILE = '.skill-origin.json';
const NOT_PART = new Set(['.DS_Store', '.git', '__pycache__', ORIGIN_FILE]);
/** Whether a file or folder of this name is no part of a skill: what a computer or Git keeps for itself, what Python
 *  leaves beside a script it has run, and our own note of where a copy came from. It is never copied, compared or taken
 *  away, so running a skill's script does not make a copy look changed. */
export const notPart = (name: string): boolean => NOT_PART.has(name) || /\.py[co]$/.test(name);
/** Where a skill can be copied from. */
export const SOURCES = ['team', 'library', 'offered', 'github'] as const;
export type Source = (typeof SOURCES)[number];
/** A copy against where it came from: the same; newer there; changed here; or both. */
export const DRIFTS = ['same', 'newer', 'changed', 'both'] as const;
export type Drift = (typeof DRIFTS)[number];
const HASH = /^[0-9a-f]{64}$/;
/** Git's own name for a commit or a folder: what it holds decides it. */
export const GIT_ID = /^[0-9a-f]{40}$/;
/** A repository on GitHub, as owner/name. */
export const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export interface Origin {
  from: Source;
  /** The skill's folder name where it came from. */
  id: string;
  /** What its files were when copied: one number for them all. */
  hash: string;
  /** For a copy from GitHub: the repository, the commit it was taken at, and Git's name for the skill's folder then,
   *  which changes whenever anything in it does. */
  repo?: string;
  commit?: string;
  tree?: string;
}

/** The skills library on GitHub, as it was last read: when, and whether it could be. Nothing of it is a secret, and
 *  none of it names a folder. */
export const LIBRARY_STATES = ['off', 'reading', 'ready', 'failed'] as const;
export interface LibraryView {
  /** Off for a project that is not set up or is restricted; otherwise read with no sign-in, as it is public. */
  status: (typeof LIBRARY_STATES)[number];
  /** When it was last read, or when reading it last failed. */
  at: string | null;
  /** Why it could not be read, or why signing in did not work. */
  problem: string | null;
}

/** A skill as it was read: its folder name and the text of its SKILL.md. */
export interface Found {
  id: string;
  text: string | null;
  /** For a project's skill: the text of its origin file, if it has one, and what its files are now. */
  origin?: string | null;
  hash?: string | null;
}

/** One of a skill's files: its path inside the skill's folder, with `/`, and its text. */
export interface SkillFile {
  path: string;
  text: string;
}

export const HOWS = ['changed', 'added', 'removed'] as const;
export interface FileChange {
  path: string;
  how: (typeof HOWS)[number];
}

/** What an update would change in a copy: the version it has and the one there now, the files that differ, and what its
 *  own scripts can be asked that they could not before, or no longer can. */
export interface Change {
  from: string | null;
  to: string | null;
  /** The first of the files that differ, and how many more do. */
  files: FileChange[];
  more: number;
  /** A script by its name, such as `check.py`, or one option of it, such as `check.py --next`. */
  commands: { added: string[]; removed: string[] };
}
/** The most files, and commands of each kind, that are named, and how much of a name. */
export const MAX_CHANGED = 12;
export const MAX_PATH = 120;
export const MAX_COMMAND = 140;

export interface SkillRow {
  place: Place;
  id: string;
  /** The name Claude Code knows it by: the one in SKILL.md, or else its folder's. */
  name: string;
  description: string | null;
  /** The kind of task, from `metadata: category:` at the top of SKILL.md, or null where it gives none. */
  category: string | null;
  state: SkillState;
  /** The value a settings file gives it, when that is neither on nor off. */
  setting: string | null;
  /** A project skill that the person's own skill of the same name takes the place of. */
  usedInstead: boolean;
  /** For a project's skill that was copied in: where from, and how the two compare now (null when that cannot be told). */
  copied: Source | null;
  drift: Drift | null;
  /** For a copy that is only newer where it came from: what an update would change, once that has been read. */
  change: Change | null;
}

export interface SkillsState {
  status: (typeof SKILL_SETUPS)[number];
  /** Whether the Claude Code extension is in this VS Code. */
  installed: boolean;
  rows: SkillRow[];
  /** Why a settings file could not be read, so the switches are not shown as they may not be. */
  problem: string | null;
  library: LibraryView;
}

export const NO_LIBRARY: LibraryView = { status: 'off', at: null, problem: null };
export const NO_SKILLS: SkillsState = { status: 'reading', installed: false, rows: [], problem: null, library: NO_LIBRARY };

/** The name, description and category at the top of a SKILL.md, between two `---` lines. Plain, quoted and folded (`>`,
 *  `|`) values are read, and one level of fields under a key such as `metadata`; anything else is left out rather than
 *  guessed at. */
export function readSkill(text: string | null): { name: string | null; description: string | null; category: string | null } {
  const values = topOf(text);
  const name = values.name && SKILL_ID.test(values.name) ? values.name : null;
  const description = values.description ? values.description.replace(/\s+/g, ' ').trim().slice(0, MAX_DESCRIPTION) || null : null;
  const category = (values['metadata.category'] ?? values.category ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CATEGORY) || null;
  return { name, description, category };
}

const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,19}$/;
/** The version at the top of a SKILL.md, from `metadata: version:` or a plain `version:`, or null where it gives none. */
export function versionOf(text: string | null): string | null {
  const values = topOf(text);
  const version = values['metadata.version'] ?? values.version ?? '';
  return VERSION.test(version) ? version : null;
}

/** The fields between the two `---` lines at the top of a SKILL.md, one under another as `outer.inner`. */
function topOf(text: string | null): Record<string, string> {
  const values: Record<string, string> = {};
  if (text === null) return values;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return values;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) return values;
  for (let i = 1; i < end; i++) {
    const m = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(lines[i]!);
    if (!m) continue;
    const [, key, raw] = m as unknown as [string, string, string];
    const more: string[] = [];
    while (i + 1 < end && /^\s+\S/.test(lines[i + 1]!)) more.push(lines[++i]!.trim());
    let value = raw.trim();
    const field = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/;
    if (!value && more.length && more.every((l) => field.test(l))) {
      for (const l of more) {
        const [, k, v] = field.exec(l) as unknown as [string, string, string];
        values[`${key}.${k}`] = unquote(v.trim());
      }
      continue;
    }
    if (/^[>|][+-]?$/.test(value)) value = more.join(' ');
    else if (more.length && !/^["']/.test(value)) value = [value, ...more].join(' ');
    else value = unquote(value);
    values[key] = value;
  }
  return values;
}

/** The start of a long description, for a table of many skills: its first sentence, or a cut at a word when that is
 *  long too. Null when the description is short enough to show whole. */
export function shortly(description: string, most = 160): string | null {
  if (description.length <= most) return null;
  const end = description.search(/[.!?](\s|$)/);
  const first = end >= 0 ? description.slice(0, end + 1) : description;
  if (first.length <= most) return first;
  const cut = description.slice(0, most);
  const at = cut.lastIndexOf(' ');
  return `${cut.slice(0, at > most / 2 ? at : most).replace(/[\s,;:(-]+$/, '')}…`;
}

/** Whether a skill matches what was typed to find it: every word, in its name, description or category, whatever the case. */
export function matches(row: Pick<SkillRow, 'name' | 'description' | 'category'>, typed: string): boolean {
  const text = `${row.name} ${row.description ?? ''} ${row.category ?? ''}`.toLowerCase();
  return typed.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

function unquote(value: string): string {
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) return value.slice(1, -1).replace(/\\(.)/g, '$1');
  if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

export function originText(origin: Origin): string {
  const { from, id, hash, repo, commit, tree } = origin;
  return `${JSON.stringify(from === 'github' ? { from, id, hash, repo, commit, tree } : { from, id, hash }, null, 2)}\n`;
}

/** What an origin file says, or null when it is not one of ours as written. */
export function readOrigin(text: string | null | undefined): Origin | null {
  if (text === null || text === undefined) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  if (!isObj(parsed)) return null;
  const from = SOURCES.find((s) => s === parsed.from);
  const { id, hash, repo, commit, tree } = parsed;
  if (!from || typeof id !== 'string' || !SKILL_ID.test(id) || typeof hash !== 'string' || !HASH.test(hash)) return null;
  if (from !== 'github') return { from, id, hash };
  const git = (x: unknown): x is string => typeof x === 'string' && GIT_ID.test(x);
  return typeof repo === 'string' && REPO.test(repo) && git(commit) && git(tree) ? { from, id, hash, repo, commit, tree } : null;
}

/** How a copy compares with where it came from, given what each is now. `source` is null when it is no longer
 *  offered; `copy` is null when the copy could not be read, and then nothing is said. For a copy from GitHub, `source`
 *  is Git's name for the skill's folder there now, which is compared with the one it had when copied. */
export function driftOf(origin: Origin, copy: string | null, source: string | null): Drift | null {
  if (copy === null) return null;
  const then = origin.from === 'github' ? origin.tree : origin.hash;
  if (origin.from !== 'github' && copy === source) return 'same';
  const changed = copy !== origin.hash;
  const newer = source !== null && source !== then;
  return changed ? (newer ? 'both' : 'changed') : newer ? 'newer' : 'same';
}

/** The files that differ between a skill as it is here and as it is where it came from, by name. The same text with the
 *  other line endings is the same file. */
export function filesChanged(here: readonly SkillFile[], there: readonly SkillFile[]): FileChange[] {
  const lined = (files: readonly SkillFile[]) => new Map(files.map((f) => [f.path, f.text.replace(/\r\n/g, '\n')]));
  const [a, b] = [lined(here), lined(there)];
  const out: FileChange[] = [];
  for (const path of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    if (!a.has(path)) out.push({ path, how: 'added' });
    else if (!b.has(path)) out.push({ path, how: 'removed' });
    else if (a.get(path) !== b.get(path)) out.push({ path, how: 'changed' });
  }
  return out;
}

const SCRIPT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.(?:py|sh|bash|zsh|ps1|rb|pl|[cm]?[jt]s)$/;
/** An `--option`, but not a colour or size a script writes into a web page: `--ink: #123` or `var(--ink)`. */
const OPTION = /(?<![\w-]|var\()--[a-z][a-z0-9]*(?:-[a-z0-9]+)*(?![\w-]|\s*:)/g;
/** What a person or Claude can type to run a skill's own scripts: each script's name, and each `--option` its text
 *  mentions. Only scripts are read: a skill's pages also name the options of other tools. */
export function commandsOf(files: readonly SkillFile[]): Map<string, Set<string>> {
  const commands = new Map<string, Set<string>>();
  for (const f of files) {
    const script = f.path.split('/').at(-1)!;
    if (!SCRIPT.test(script)) continue;
    const options = commands.get(script) ?? new Set<string>();
    for (const m of f.text.matchAll(OPTION)) if (m[0].length <= 50) options.add(m[0]);
    commands.set(script, options);
  }
  return commands;
}

/** What an update would change. A script that is new or gone is named once, without its options. */
export function changeOf(here: readonly SkillFile[], there: readonly SkillFile[]): Change {
  const files = filesChanged(here, there);
  const top = (all: readonly SkillFile[]) => versionOf(all.find((f) => f.path === 'SKILL.md')?.text ?? null);
  const [was, is] = [commandsOf(here), commandsOf(there)];
  const only = (a: Map<string, Set<string>>, b: Map<string, Set<string>>) =>
    [...a.keys()].sort().flatMap((script) => (b.has(script) ? [...a.get(script)!].filter((o) => !b.get(script)!.has(o)).sort().map((o) => `${script} ${o}`) : [script])).slice(0, MAX_CHANGED);
  return { from: top(here), to: top(there), files: files.slice(0, MAX_CHANGED).map((f) => ({ ...f, path: f.path.slice(0, MAX_PATH) })), more: Math.max(0, files.length - MAX_CHANGED), commands: { added: only(is, was), removed: only(was, is) } };
}

/** The two versions in words, such as "0.1 to 0.2", or null where they do not say. */
export const versions = (c: Change | null): string | null => (c?.from && c.to && c.from !== c.to ? `${c.from} to ${c.to}` : null);
export const commandsChanged = (c: Change | null): boolean => !!c && c.commands.added.length + c.commands.removed.length > 0;
/** Commands as a list in words, a script named once for the options of it that follow: "check.py --next, --free". */
export const commandList = (commands: readonly string[]): string =>
  commands.map((c, i) => (c.includes(' ') && commands[i - 1]?.startsWith(`${c.split(' ')[0]} `) ? c.split(' ')[1]! : c)).join(', ');

/** The files that differ, in words: "Changed: SKILL.md, scripts/check.py. New: references/form.md." Empty for none. */
export function filesSaid({ files, more }: Change): string {
  const said = ([['changed', 'Changed'], ['added', 'New'], ['removed', 'No longer there']] as const).flatMap(([how, word]) => {
    const some = files.filter((f) => f.how === how).map((f) => f.path);
    return some.length ? [`${word}: ${some.join(', ')}.`] : [];
  });
  return [...said, ...(more ? [`${more} more ${more === 1 ? 'file differs' : 'files differ'}.`] : [])].join(' ');
}
/** The commands that differ, in the same words. */
export const commandsSaid = ({ commands: { added, removed } }: Change): string =>
  [added.length ? `New commands: ${commandList(added)}.` : '', removed.length ? `Commands no longer there: ${commandList(removed)}.` : ''].filter(Boolean).join(' ');

/** What is newer, for the notice when a project opens: short, as a notice is. */
export function newerNotice(rows: readonly Pick<SkillRow, 'name' | 'change'>[]): string {
  const said = (r: Pick<SkillRow, 'name' | 'change'>) => r.name + (versions(r.change) ? ` (${versions(r.change)})` : '');
  if (rows.length === 1) return `A skill of this project has a newer version in the skills library: ${said(rows[0]!)}.`;
  return `${rows.length} skills of this project have newer versions in the skills library: ${rows.slice(0, 6).map(said).join(', ')}${rows.length > 6 ? `, and ${rows.length - 6} more` : ''}.`;
}

/** The most skills, and commands of each kind, that one request lists, so that it stays short. */
const MAX_ASKED = 6;
/** The request that asks Claude Code to find what this project's own pages say of commands that an update changed. */
export function pagesRequest(updated: readonly { id: string; name: string; change: Change }[]): string {
  const all = updated.filter((u) => commandsChanged(u.change));
  const asked = all.slice(0, MAX_ASKED);
  const some = (commands: string[]) => commandList(commands.slice(0, MAX_ASKED)) + (commands.length > MAX_ASKED ? ', and more' : '');
  const lines = asked.map(({ id, name, change }) => {
    const { added, removed } = change.commands;
    const v = versions(change);
    return [`- "${name}", in ${SKILLS_DIR}/${id}${v ? `, ${v}` : ''}.`, removed.length && `No longer there: ${some(removed)}.`, added.length && `New: ${some(added)}.`].filter(Boolean).join(' ');
  });
  if (all.length > asked.length) lines.push(`- And ${all.slice(MAX_ASKED).map((u) => u.name).join(', ')}.`.slice(0, 600));
  return [
    `${asked.length === 1 ? 'This Claude Code skill was' : 'These Claude Code skills were'} just updated in this project, and what can be asked of ${asked.length === 1 ? 'its' : 'their'} scripts changed:`,
    lines.join('\n'),
    `Read ${asked.length === 1 ? 'its' : 'each'} SKILL.md and the start of its scripts for what each command does now: one that kept its name may do something else. Then find where this project's own pages speak of these commands, or do by hand what a new one does: CLAUDE.md, handoffs, wiki pages, notes and tools. Keep to this project's rules on what may be opened, and leave ${SKILLS_DIR} alone.`,
    'List each place, what it says now and what it should say, and ask me which to change. Change nothing until I say so.',
  ].join('\n\n');
}

/** The request that asks Claude Code to compare a copied skill with where it came from, when both have changed. `from`
 *  is a folder on this computer holding what it came from as it is now, and `now` what to record once compared: what
 *  that folder's files are, and for a copy from GitHub, the commit and Git's name for the folder. */
export function compareRequest(row: Pick<SkillRow, 'id' | 'name'>, from: string, now: Pick<Origin, 'hash' | 'commit' | 'tree'>): string {
  const here = `${SKILLS_DIR}/${row.id}`;
  const set = (['hash', 'commit', 'tree'] as const).filter((k) => now[k]).map((k) => `"${k}" to "${now[k]}"`);
  return [
    `The Claude Code skill "${row.name}", in ${here}, was copied from ${from}. Both have changed since.`,
    `First compare the two folders and tell me in a few lines what differs, and which changes are mine. Then ask me what to take. Change nothing until I say so, nothing outside ${here}, and never the folder it came from.`,
    `When I say it is done, record that the two were compared: in ${here}/${ORIGIN_FILE}, set ${set.length > 1 ? `${set.slice(0, -1).join(', ')} and ${set.at(-1)}` : set[0]}, and change nothing else in that file.`,
  ].join('\n\n');
}

/** What `skillOverrides` says, from the shared settings and then the local ones, which win. */
export function overridesOf(shared: string | null, local: string | null): { overrides: Record<string, string> } | { problem: string } {
  const overrides: Record<string, string> = {};
  for (const [file, text] of [
    [SHARED_SETTINGS, shared],
    [LOCAL_SETTINGS, local],
  ] as const) {
    if (text === null) continue;
    const read = settingsOf(text, file);
    if ('problem' in read) return read;
    const o = read.settings.skillOverrides;
    if (o === undefined) continue;
    if (!isObj(o)) return { problem: `${file} has a skillOverrides that is not a list of names, so the switches are not shown.` };
    for (const [k, v] of Object.entries(o)) if (typeof v === 'string') overrides[k] = v;
  }
  return { overrides };
}

/** The local settings with one skill's switch set: `off`, `on`, or null to leave it to the shared settings and Claude Code.
 *  Everything else in the file is kept. */
export function withOverride(local: string | null, name: string, value: 'on' | 'off' | null): { text: string } | { problem: string } {
  const read = local === null ? { settings: {} } : settingsOf(local, LOCAL_SETTINGS);
  if ('problem' in read) return read;
  const settings = { ...read.settings };
  const was = settings.skillOverrides;
  if (was !== undefined && !isObj(was)) return { problem: `${LOCAL_SETTINGS} has a skillOverrides that is not a list of names, so it was left alone.` };
  const overrides: Record<string, unknown> = { ...(was ?? {}) };
  if (value) overrides[name] = value;
  else delete overrides[name];
  if (Object.keys(overrides).length) settings.skillOverrides = overrides;
  else delete settings.skillOverrides;
  return { text: `${JSON.stringify(settings, null, 2)}\n` };
}

/** What makes a good skill, for Claude to keep to when it writes or improves one. Written for the request, so short. */
const GOOD_SKILL = [
  'Keep to Claude Code\'s own guidance on skills (https://code.claude.com/docs/en/skills):',
  '- The top of SKILL.md has a name (lowercase letters, numbers and hyphens) and a description that says what the skill does and when to use it, in words a request would use.',
  '- Keep SKILL.md short and plain; put long reference material in files beside it, and steps that must always run the same way in scripts.',
  '- Say what the skill must never do, and where it must stop and ask me.',
  '- Nothing private: no keys, passwords, personal data or client names.',
].join('\n');

/** The request that asks Claude Code to improve one skill. The person reads it, and sends it or not. `own` is the
 *  person's own Claude Code folder when it is not ~/.claude. */
export function improveRequest(row: Pick<SkillRow, 'place' | 'id' | 'name'>, own = '~/.claude'): string {
  const file = row.place === 'personal' ? `${own}/skills/${row.id}/SKILL.md` : `${SKILLS_DIR}/${row.id}/SKILL.md`;
  return [
    `Help me improve the Claude Code skill "${row.name}", in ${file} and the files beside it.`,
    'First read it, tell me in a few lines what it does well and what could be better, and ask me what I want changed. Change nothing until I say so, and nothing outside that folder.',
    GOOD_SKILL,
  ].join('\n\n');
}

/** The request that asks Claude Code to write a new skill for this project. */
export function createRequest(): string {
  return [
    `Help me write a new Claude Code skill for this project, in its own folder under ${SKILLS_DIR}/.`,
    'First ask me what task it is for, what a good result looks like, and an example or two of how I would ask for it. Then propose its name and description before writing anything, and write nothing outside that folder.',
    GOOD_SKILL,
  ].join('\n\n');
}

/** The local settings after switching skills on or off, given both files as they are: one change to the file, however
 *  many skills. */
export function switched(shared: string | null, local: string | null, names: readonly string[], off: boolean): { text: string } | { problem: string } {
  const fromShared = overridesOf(shared, null);
  if ('problem' in fromShared) return fromShared;
  const both = overridesOf(shared, local);
  if ('problem' in both) return both;
  let text = local;
  for (const name of names) {
    const next = withOverride(text, name, switchTo(off, fromShared.overrides[name]));
    if ('problem' in next) return next;
    text = next.text;
  }
  return text === null ? { problem: 'No skill was named.' } : { text };
}

/** What to write locally to switch a skill on or off, given what the shared settings say of it: switching on clears the
 *  local switch, unless the shared settings would then keep it off. */
export function switchTo(off: boolean, shared: string | undefined): 'on' | 'off' | null {
  if (off) return 'off';
  return shared === undefined || shared === 'on' ? null : 'on';
}

/** The rows of the table: the project's skills, the person's own, then those that could be added. */
export function skillRows(input: {
  project: Found[];
  personal: Found[];
  team: Found[];
  library: Found[];
  /** The skills library on GitHub. */
  github?: Found[];
  offered: Found[];
  overrides: Record<string, string>;
  /** What the files of a skill that was copied from are now, by `<source>/<folder>`. */
  hashes?: Record<string, string>;
  /** What an update would change in a project's copy, by its folder. */
  changes?: Record<string, Change>;
}): SkillRow[] {
  const rows: SkillRow[] = [];
  const named = (place: Place, f: Found) => {
    const { name, description, category } = readSkill(f.text);
    return { place, id: f.id, name: name ?? f.id, description, category };
  };
  const none = { copied: null, drift: null, change: null };
  const copy = (f: Found): Pick<SkillRow, 'copied' | 'drift' | 'change'> => {
    const origin = readOrigin(f.origin);
    if (!origin) return none;
    const drift = driftOf(origin, f.hash ?? null, input.hashes?.[`${origin.from}/${origin.id}`] ?? null);
    return { copied: origin.from, drift, change: (drift === 'newer' && input.changes?.[f.id]) || null };
  };
  // A copy is listed under its source's category while the source is read: where it came from, or else the skills
  // library, where AI Transformation's own skills now are.
  const sourceCategory = (f: Found): string | null => {
    const origin = readOrigin(f.origin);
    if (!origin) return null;
    for (const place of [origin.from, 'github'] as const) {
      const source = input[place]?.find((s) => s.id === origin.id);
      const category = source && readSkill(source.text).category;
      if (category) return category;
    }
    return null;
  };
  const project = input.project.map((f) => {
    const row = { ...named('project', f), ...copy(f) };
    return { ...row, category: sourceCategory(f) ?? row.category };
  });
  const personal = input.personal.map((f) => named('personal', f));
  const mine = new Set(personal.map((s) => s.name));
  const here = new Set([...input.project.map((f) => f.id), ...project.map((s) => s.name)]);
  const switched = (name: string): Pick<SkillRow, 'state' | 'setting'> => {
    const value = input.overrides[name];
    if (value === undefined || value === 'on') return { state: 'on', setting: null };
    if (value === 'off') return { state: 'off', setting: null };
    return { state: 'limited', setting: value.slice(0, 40) };
  };
  for (const s of project) rows.push({ ...s, ...switched(s.name), usedInstead: mine.has(s.name) });
  for (const s of personal) rows.push({ ...s, ...switched(s.name), usedInstead: false, ...none });
  const offered = new Set<string>();
  for (const place of ['team', 'library', 'github', 'offered'] as const) {
    for (const f of input[place] ?? []) {
      const s = named(place, f);
      if (here.has(f.id) || here.has(s.name) || offered.has(f.id)) continue;
      offered.add(f.id);
      rows.push({ ...s, state: 'notAdded', setting: null, usedInstead: false, ...none });
    }
  }
  return rows;
}

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);

function settingsOf(text: string, file: string): { settings: Obj } | { problem: string } {
  if (!text.trim()) return { settings: {} };
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (isObj(parsed)) return { settings: parsed };
  } catch {
    // Said below.
  }
  return { problem: `${file} is not plain JSON, so it was left alone.` };
}
