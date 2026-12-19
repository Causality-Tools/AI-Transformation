// Agent Skills: the Claude Code skills a project has, the person's own, the team's and ours, and which are switched
// off. Pure: it is given what was read and says what the table shows, or what a settings file should become.
//
// A skill is a folder holding SKILL.md. Claude Code finds them in the project's .claude/skills and in the person's own
// ~/.claude/skills (or under the folder CLAUDE_CONFIG_DIR names), and the person's own wins when both have one of the
// same name. A skill is switched off for one
// person in one project by `skillOverrides` in that project's .claude/settings.local.json, the file Claude Code's own
// /skills menu writes; .claude/settings.json can switch one off for everybody, and the local file wins.

/** Where a skill is: in the project, the person's own, in the team's folder (its .claude/skills, which Set Up Claude
 *  copies into every project, or its top-level skills folder, a library that is only offered), or offered by AI
 *  Transformation. */
export const PLACES = ['project', 'personal', 'team', 'library', 'offered'] as const;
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
export const MAX_PER_PLACE = 50;
export const MAX_DESCRIPTION = 1000;
export const MAX_CATEGORY = 40;
export const MAX_SKILL_CHARS = 256 * 1024;

/** A skill as it was read: its folder name and the text of its SKILL.md. */
export interface Found {
  id: string;
  text: string | null;
}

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
}

export interface SkillsState {
  status: (typeof SKILL_SETUPS)[number];
  /** Whether the Claude Code extension is in this VS Code. */
  installed: boolean;
  rows: SkillRow[];
  /** Why a settings file could not be read, so the switches are not shown as they may not be. */
  problem: string | null;
}

export const NO_SKILLS: SkillsState = { status: 'reading', installed: false, rows: [], problem: null };

/** The name, description and category at the top of a SKILL.md, between two `---` lines. Plain, quoted and folded (`>`,
 *  `|`) values are read, and one level of fields under a key such as `metadata`; anything else is left out rather than
 *  guessed at. */
export function readSkill(text: string | null): { name: string | null; description: string | null; category: string | null } {
  const none = { name: null, description: null, category: null };
  if (text === null) return none;
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return none;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
  if (end < 0) return none;
  const values: Record<string, string> = {};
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
  const name = values.name && SKILL_ID.test(values.name) ? values.name : null;
  const description = values.description ? values.description.replace(/\s+/g, ' ').trim().slice(0, MAX_DESCRIPTION) || null : null;
  const category = (values['metadata.category'] ?? values.category ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_CATEGORY) || null;
  return { name, description, category };
}

function unquote(value: string): string {
  if (/^"(?:[^"\\]|\\.)*"$/.test(value)) return value.slice(1, -1).replace(/\\(.)/g, '$1');
  if (/^'(?:[^']|'')*'$/.test(value)) return value.slice(1, -1).replace(/''/g, "'");
  return value;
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
export function skillRows(input: { project: Found[]; personal: Found[]; team: Found[]; library: Found[]; offered: Found[]; overrides: Record<string, string> }): SkillRow[] {
  const rows: SkillRow[] = [];
  const named = (place: Place, f: Found) => {
    const { name, description, category } = readSkill(f.text);
    return { place, id: f.id, name: name ?? f.id, description, category };
  };
  const project = input.project.map((f) => named('project', f));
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
  for (const s of personal) rows.push({ ...s, ...switched(s.name), usedInstead: false });
  const offered = new Set<string>();
  for (const place of ['team', 'library', 'offered'] as const) {
    for (const f of input[place]) {
      const s = named(place, f);
      if (here.has(f.id) || here.has(s.name) || offered.has(f.id)) continue;
      offered.add(f.id);
      rows.push({ ...s, state: 'notAdded', setting: null, usedInstead: false });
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
