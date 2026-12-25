// Changes which backlog a project file names, and nothing else in it: the rest of the text, its spacing and its line
// ends stay as the person wrote them. A provider is only ever added, never taken out, as other parts may use it. Pure,
// so the tests can hold it.

import { free } from './draft.mts';
import { isObj, type Obj } from './http.mts';
import { checkProject, type ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS } from './projectSchema.mts';

export type Backlog = NonNullable<ProjectFile['backlog']>;

/** What the person chose: one repository's issues on GitHub, the Backlog pages of one of the file's wikis, or a team in an
 *  Azure DevOps project (null: its default). */
export type BacklogChoice = { on: 'github'; repository: string } | { on: 'wiki'; wiki: string } | { on: 'azure'; organization: string; project: string; team: string | null };

/** One change to the text as it was: what goes from `start` to `end`. */
export interface Change {
  start: number;
  end: number;
  put: string;
}

/** The new text, the changes that make it, for an editor, and the provider added, if one was. */
export type Edited = { text: string; changes: Change[]; backlog: Backlog | null; provider: string | null } | { problem: string };

const UNSAFE = 'The project file could not be changed safely here. Change “backlog” in it by hand.';

/** The project file's text with the backlog chosen, or with none when `choice` is null. */
export function withBacklog(text: string, choice: BacklogChoice | null): Edited {
  const { project, problems } = checkProject(text);
  if (!project || problems.length) return { problem: 'The project file has problems. Fix them, then choose a backlog.' };
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  let backlog: Backlog | null = null;
  let provider: { key: string; value: Obj } | null = null;
  if (choice?.on === 'github') {
    const repository = project.repositories.find((r) => r.id === choice.repository);
    if (!repository) return { problem: 'That repository is no longer in the project file.' };
    backlog = { provider: repository.provider, repository: repository.id };
  } else if (choice?.on === 'wiki') {
    const wiki = project.wikis.find((w) => w.id === choice.wiki);
    if (!wiki) return { problem: 'That wiki is no longer in the project file.' };
    backlog = { provider: wiki.provider, wiki: wiki.id };
  } else if (choice) {
    const known = Object.entries(project.providers).find(([, p]) => p.type === AZURE_DEVOPS && same(p.organization, choice.organization) && same(p.project, choice.project));
    const key = known?.[0] ?? free('ado', new Set(Object.keys(project.providers).map((k) => k.toLowerCase())));
    if (!known) provider = { key, value: { type: AZURE_DEVOPS, organization: choice.organization, project: choice.project } };
    backlog = { provider: key, ...(choice.team ? { team: choice.team } : {}) };
  }

  // What the file must hold afterwards: the person's own, with only these changed.
  const expected = JSON.parse(text) as Obj;
  if (backlog) expected.backlog = backlog;
  else delete expected.backlog;
  if (provider) (expected.providers as Obj)[provider.key] = provider.value;

  const changes = changesTo(text, backlog, provider);
  // From the end, so that each change leaves the places of the others as they were.
  const edited = changes && [...changes].sort((a, b) => b.start - a.start).reduce((t, c) => t.slice(0, c.start) + c.put + t.slice(c.end), text);
  if (!changes || edited === undefined || !alike(JSON.parse(edited), expected)) return { problem: UNSAFE };
  const after = checkProject(edited).problems;
  if (after.length) return { problem: `That backlog cannot be written in a project file. ${after[0]!.message}` };
  return { text: edited, changes, backlog, provider: provider?.key ?? null };
}

// ——— The text, as it is written ———

interface Member {
  key: string;
  keyStart: number;
  valueStart: number;
  valueEnd: number;
}

const skip = (text: string, i: number) => {
  while (i < text.length && ' \t\r\n'.includes(text[i]!)) i++;
  return i;
};

/** Where the string that opens at `i` ends, just past its closing quote; -1 if it does not. */
function stringEnd(text: string, i: number): number {
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') j++;
    else if (text[j] === '"') return j + 1;
  }
  return -1;
}

function valueEnd(text: string, i: number): number {
  if (text[i] === '"') return stringEnd(text, i);
  if (text[i] !== '{' && text[i] !== '[') {
    let j = i;
    while (j < text.length && !',}] \t\r\n'.includes(text[j]!)) j++;
    return j > i ? j : -1;
  }
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const c = text[j]!;
    if (c === '"') {
      const end = stringEnd(text, j);
      if (end < 0) return -1;
      j = end - 1;
    } else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return j + 1;
    }
  }
  return -1;
}

/** The members of the object that opens at `at`, by where they are written. */
function members(text: string, at: number): Member[] | undefined {
  if (text[at] !== '{') return undefined;
  const found: Member[] = [];
  let i = skip(text, at + 1);
  if (text[i] === '}') return found;
  for (;;) {
    if (text[i] !== '"') return undefined;
    const keyEnd = stringEnd(text, i);
    if (keyEnd < 0) return undefined;
    const colon = skip(text, keyEnd);
    if (text[colon] !== ':') return undefined;
    const valueStart = skip(text, colon + 1);
    const end = valueEnd(text, valueStart);
    if (end < 0) return undefined;
    found.push({ key: JSON.parse(text.slice(i, keyEnd)) as string, keyStart: i, valueStart, valueEnd: end });
    i = skip(text, end);
    if (text[i] === '}') return found;
    if (text[i] !== ',') return undefined;
    i = skip(text, i + 1);
  }
}

/** An object on one line, as the project file's own small ones are. */
const inline = (value: Obj) => `{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }`;

/** What goes before a new member written after `after`: a new line, indented as it is, or a space when it is on a line
 *  with others. */
function gap(text: string, after: Member, eol: string): string {
  const lineStart = text.lastIndexOf('\n', after.keyStart - 1) + 1;
  const indent = text.slice(lineStart, after.keyStart);
  return /^[ \t]*$/.test(indent) ? `${eol}${indent}` : ' ';
}

function changesTo(text: string, backlog: Backlog | null, provider: { key: string; value: Obj } | null): Change[] | undefined {
  const top = members(text, skip(text, 0));
  if (!top?.length) return undefined;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const changes: Change[] = [];
  if (provider) {
    const providers = top.find((m) => m.key === 'providers');
    const inside = providers && members(text, providers.valueStart);
    if (!providers || !inside) return undefined;
    const last = inside.at(-1);
    const entry = `${JSON.stringify(provider.key)}: ${inline(provider.value)}`;
    if (last) changes.push({ start: last.valueEnd, end: last.valueEnd, put: `,${gap(text, last, eol)}${entry}` });
    else changes.push({ start: providers.valueStart, end: providers.valueEnd, put: `{ ${entry} }` });
  }
  const old = top.find((m) => m.key === 'backlog');
  if (backlog && old) changes.push({ start: old.valueStart, end: old.valueEnd, put: inline(backlog) });
  else if (backlog) {
    const after = top.find((m) => m.key === 'repositories') ?? top.at(-1)!;
    changes.push({ start: after.valueEnd, end: after.valueEnd, put: `,${gap(text, after, eol)}"backlog": ${inline(backlog)}` });
  } else if (old) {
    const i = top.indexOf(old);
    const before = top[i - 1];
    const next = top[i + 1];
    if (before) changes.push({ start: before.valueEnd, end: old.valueEnd, put: '' });
    else if (next) changes.push({ start: old.keyStart, end: next.keyStart, put: '' });
    else changes.push({ start: old.keyStart, end: old.valueEnd, put: '' });
  }
  return changes;
}

/** The same data, whatever order its fields are written in. */
function alike(a: unknown, b: unknown): boolean {
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => alike(x, b[i]));
  if (isObj(a)) return isObj(b) && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => Object.hasOwn(b, k) && alike(a[k], b[k]));
  return Object.is(a, b);
}
