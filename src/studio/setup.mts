// What Complete Setup changes: which of the person's own VS Code settings, to what, and how Undo Setup puts them
// back. Pure, so it is tested without VS Code; setupService.mts does the reading and writing.
//
// Most of the look comes from the manifest's `configurationDefaults`, which a setting of the person's own always
// beats. Light or dark following cannot be such a default: VS Code would then draw our theme over one the person had
// chosen. So it is asked for, here.

import { THEME_LABEL } from '../design/colorTheme.mts';

export const TITLE = '${rootName}${separator}Causality Tools';

export type Part = 'colours' | 'title' | 'start';
export type SetupKey = (typeof WANTED)[number]['key'];

/** The settings a finished setup has. The order is the order they are written: following light or dark comes after
 *  the two themes it picks from, so the window changes colour once. */
export const WANTED = [
  { key: 'workbench.preferredDarkColorTheme', value: THEME_LABEL.dark, part: 'colours' },
  { key: 'workbench.preferredLightColorTheme', value: THEME_LABEL.light, part: 'colours' },
  { key: 'window.autoDetectColorScheme', value: true, part: 'colours' },
  { key: 'window.title', value: TITLE, part: 'title' },
  { key: 'workbench.startupEditor', value: 'none', part: 'start' },
] as const satisfies readonly { key: string; value: string | boolean; part: Part }[];

/** A setting as VS Code holds it: the person's own value, if any, and the default, extensions' defaults included. */
export interface Held {
  user?: unknown;
  byDefault?: unknown;
}
export type Read = (key: string) => Held;

/** One setting to write. An absent value means "not set", so the default applies. */
export interface Change {
  key: SetupKey;
  part: Part;
  before?: unknown;
  write?: unknown;
}

/** What setup wrote, and what was there before, kept until it is undone. */
export interface SetupRecord {
  v: 1;
  kept: { key: SetupKey; before?: unknown; wrote?: unknown }[];
}

const inForce = (held: Held) => (held.user !== undefined ? held.user : held.byDefault);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The settings still to change; none when setup has nothing to do. Someone using a high-contrast theme chose it to
 *  be able to read the screen, so their colours are left alone. */
export function plan(read: Read, highContrast: boolean): Change[] {
  return WANTED.filter((w) => !(highContrast && w.part === 'colours')).flatMap((w): Change[] => {
    const held = read(w.key);
    if (same(inForce(held), w.value)) return [];
    const change: Change = { key: w.key, part: w.part };
    if (held.user !== undefined) change.before = held.user;
    // When our value is already the default, clearing the person's own is enough and leaves nothing behind.
    if (!same(held.byDefault, w.value)) change.write = w.value;
    return [change];
  });
}

/** The themes the person would see replaced: the ones in force now that are not ours. */
export function replacedThemes(read: Read): string[] {
  const auto = inForce(read('window.autoDetectColorScheme')) === true;
  const keys = auto ? ['workbench.preferredDarkColorTheme', 'workbench.preferredLightColorTheme'] : ['workbench.colorTheme'];
  const ours: unknown[] = Object.values(THEME_LABEL);
  const names = keys.map((key) => inForce(read(key))).filter((n): n is string => typeof n === 'string' && !ours.includes(n));
  return [...new Set(names)].map((n) => n.slice(0, 60));
}

/** What the changes do, one sentence for each part, to show before they are made. */
export function describe(changes: readonly Change[], read: Read): string[] {
  const of = (part: Part) => changes.filter((c) => c.part === part);
  const lines: string[] = [];
  if (of('colours').length) {
    const replaced = replacedThemes(read);
    lines.push(`Use our colours, light or dark to match your computer${replaced.length ? `, in place of ${replaced.join(' and ')}` : ''}.`);
  }
  if (of('title').length) lines.push('Show the project’s name and “Causality Tools” in the title bar, in place of your own title.');
  if (of('start').length) lines.push('Open Home when nothing else is open, in place of the start page you chose.');
  return lines;
}

/** The record after writing `changes`. A setting an earlier setup wrote keeps its first `before`, unless the person
 *  has changed it since: then the value they chose is the one to put back. */
export function remember(earlier: SetupRecord | undefined, changes: readonly Change[]): SetupRecord {
  const now = new Set(changes.map((c) => c.key));
  const kept = (earlier?.kept ?? []).filter((k) => !now.has(k.key));
  for (const c of changes) {
    const entry: SetupRecord['kept'][number] = { key: c.key };
    if (c.before !== undefined) entry.before = c.before;
    if (c.write !== undefined) entry.wrote = c.write;
    kept.push(entry);
  }
  return { v: 1, kept };
}

/** What Undo writes: each setting that still holds what setup wrote goes back. One the person has changed since is
 *  theirs, and stays. */
export function undoPlan(record: SetupRecord, read: Read): { key: SetupKey; write?: unknown }[] {
  return record.kept
    .filter((k) => same(read(k.key).user, k.wrote))
    .map((k) => (k.before === undefined ? { key: k.key } : { key: k.key, write: k.before }))
    .reverse();
}

/** The stored record, or undefined if there is none or it is not one of ours. */
export function parseRecord(raw: unknown): SetupRecord | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const { v, kept } = raw as Record<string, unknown>;
  if (v !== 1 || !Array.isArray(kept)) return undefined;
  const keys: readonly string[] = WANTED.map((w) => w.key);
  if (!kept.every((k) => typeof k === 'object' && k !== null && keys.includes((k as { key: string }).key))) return undefined;
  return raw as SetupRecord;
}

/** Setup as Home shows it. */
export type SetupState =
  /** Not done: what Complete Setup would change, and why the last try failed, if it did. */
  | { status: 'pending'; changes: string[]; problem: string | null }
  /** Done, or nothing to do. `fresh` is true just after it was completed here. `note` is what the person should
   *  know: a folder's own settings that win, or a failed undo. */
  | { status: 'done'; canUndo: boolean; fresh: boolean; note: string | null };
