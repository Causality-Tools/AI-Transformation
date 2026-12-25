// Reads a backlog kept in a wiki: one heading for each story, with a line of facts under it. The format is written down
// on the project's own wiki, on Wiki Backlog. Where a story stands is worked out from its facts, never typed. Pure: the
// pages are passed in, so the tests need no disk.

import {
  MAX_DETAIL_CHARS,
  MAX_ITEMS,
  MAX_MILESTONES,
  ProviderError,
  type BacklogPage,
  type BacklogProvider,
  type BuiltMilestone,
  type Category,
  type ItemId,
  type WorkItem,
  type WorkItemDetail,
} from './provider.mts';

export interface WikiPage {
  /** The file's name in the wiki, with no ending: "Backlog-Engine", or "Backlog/Engine" in a folder. */
  name: string;
  text: string;
}

/** Which of the project file's wikis holds the backlog. */
export interface WikiTarget {
  id: string;
  /** Its folder, inside the project's own. */
  path: string;
}

/** Where the data comes from, in words. */
export const sourceOfWiki = (target: WikiTarget) => `Wiki, ${target.id}`;

export interface Story {
  id: string;
  title: string;
  page: string;
  /** The heading's line on its page, from 0. */
  line: number;
  milestone: string | null;
  /** Every fact as it is written, in its own order, but the milestone. */
  facts: string[];
  needs: string[];
  waits: string | null;
  then: string | null;
  /** Who is on it; empty when it says only that somebody is. */
  doing: string | null;
  done: string | null;
  /** Who has tried it, once what `then` names has happened. */
  checked: string | null;
  text: string;
  checks: string;
  /** Why where it stands cannot be worked out. */
  problem: string | null;
}

export interface Stories {
  /** In build order. */
  stories: Story[];
  /** What each milestone is called, by its number. */
  milestones: Map<string, string>;
}

const NUMBER = '[A-Z][A-Z0-9]{0,9}-\\d{1,6}';
const TITLE = new RegExp(`^(#{1,6})\\s+(${NUMBER})[\\s:]+(.*?)\\s*#*$`);
const HEADING = /^(#{1,6})\s+\S/;
const MILESTONE = /^M\d{1,3}$/;
const KEYED = /^(needs|waits for|then|doing|done|checked):\s*(.*)$/i;
const COMMITS = /^[0-9a-f]{7,40}(?:,\s*[0-9a-f]{7,40})*$/i;
/** A row of the table of epics: T-E01 holds the stories T-0101 to T-0199. */
const EPIC = /^\s*\|\s*\**([A-Z][A-Z0-9]*)-E(\d+)\**\s*\|/;
const NOTHING = /^(?:|[-–—]|none|nothing)$/i;
const CHECK = /^\s{0,3}(?:[-*+]|\d+[.)])\s+/;

const numbersIn = (text: string) => text.match(new RegExp(`\\b${NUMBER}\\b`, 'g')) ?? [];

/** The words alone: a link by its label, and nothing in bold. */
const plain = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .trim();

/** The lines of a page, with what is inside a code block or a comment left empty, so that no example is a story. */
function linesOf(text: string): string[] {
  const blank = (s: string) => s.replace(/[^\n]/g, '');
  let fence: string | undefined;
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/<!--(?!\s*\/?order\s*-->)[\s\S]*?-->/g, blank)
    .split('\n')
    .map((line) => {
      const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      if (fence) {
        if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = undefined;
        return '';
      }
      if (mark) fence = mark;
      return mark ? '' : line;
    });
}

/** How deep a heading is, written with # or underlined; 0 for any other line. */
function depth(lines: readonly string[], i: number): number {
  const marks = HEADING.exec(lines[i]!)?.[1];
  if (marks) return marks.length;
  const under = lines[i + 1];
  if (!lines[i]!.trim() || CHECK.test(lines[i]!) || /^\s*[|>]/.test(lines[i]!) || under === undefined) return 0;
  return /^=+\s*$/.test(under) ? 1 : /^-{3,}\s*$/.test(under) ? 2 : 0;
}

/** The facts, from a line all in italics with " · " between them; undefined when it is not such a line. */
function factsIn(line: string | undefined): string[] | undefined {
  const inside = /^([*_])(?![*_\s])(.*[^\s*_])\s*\1$/.exec(line?.trim() ?? '')?.[2];
  const facts = inside
    ?.split(/\s+·\s+/)
    .map((f) => f.trim())
    .filter(Boolean);
  return facts?.some((f) => MILESTONE.test(f) || KEYED.test(f) || /^(?:Must|Should|Could|[SML])$/.test(f)) ? facts : undefined;
}

function toStory(page: string, line: number, id: string, title: string, body: readonly string[]): Story {
  const first = body.findIndex((l) => l.trim());
  const facts = factsIn(body[first]);
  const keyed = new Map<string, string>();
  for (const f of facts ?? []) {
    const [, key, value] = KEYED.exec(f) ?? [];
    if (key) keyed.set(key.toLowerCase(), value!.trim());
  }
  const fact = (key: string) => keyed.get(key) ?? null;
  const needs = fact('needs') ?? '';
  const done = fact('done');
  const problem = !facts
    ? 'The line of facts under its title cannot be read'
    : !NOTHING.test(needs) && !numbersIn(needs).length
      ? 'What it needs is not a story’s number'
      : done !== null && !COMMITS.test(done)
        ? 'Done, but it names no commit'
        : fact('checked') !== null && done === null
          ? 'Checked, but not done'
          : null;

  // A check is a list entry, with any lines set in under it; everything else is the story itself.
  const text: string[] = [];
  const checks: string[] = [];
  let inCheck = false;
  for (const l of body.slice(facts ? first + 1 : 0)) {
    if (CHECK.test(l)) inCheck = true;
    else if (!/^\s+\S/.test(l)) inCheck = false;
    if (inCheck) checks.push(l.replace(CHECK, '- '));
    else text.push(l);
  }
  return {
    id,
    title: plain(title),
    page,
    line,
    milestone: facts?.find((f) => MILESTONE.test(f)) ?? null,
    facts: facts?.filter((f) => !MILESTONE.test(f)) ?? [],
    needs: numbersIn(needs),
    waits: fact('waits for') || null,
    then: fact('then') || null,
    doing: fact('doing'),
    done,
    checked: fact('checked'),
    text: plain(text.join('\n').replace(/\n{3,}/g, '\n\n')),
    checks: plain(checks.join('\n')),
    problem,
  };
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Every story on the pages, in build order: the list between the `order` marks, then the rest as they are written. */
export function readStories(pages: readonly WikiPage[]): Stories {
  const found = new Map<string, Story>();
  const milestones = new Map<string, string>();
  const order: string[] = [];
  const epics = new Set<string>();
  const main = (p: WikiPage) => (p.name === 'Backlog' ? 0 : 1);
  for (const page of [...pages].sort((a, b) => main(a) - main(b) || byName(a.name, b.name))) {
    const lines = linesOf(page.text);
    let ordering = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const mark = /^\s*<!--\s*(\/?)order\s*-->/.exec(line);
      if (mark) ordering = !mark[1];
      // A row's first number is its own story; the others are what that story needs.
      if (ordering && (/^\s*\|/.test(line) || CHECK.test(line))) order.push(...numbersIn(line).slice(0, 1));
      const [, milestone, name] = /^\s*\|\s*\**(M\d{1,3})\**\s*\|\s*([^|]*?)\s*\|/.exec(line) ?? [];
      if (milestone && name && !milestones.has(milestone)) milestones.set(milestone, plain(name));

      const [, letters, figures] = (page.name === 'Backlog' && EPIC.exec(line)) || [];
      if (letters) epics.add(`${letters}-${figures}`);

      const [, marks, id, title] = TITLE.exec(line) ?? [];
      if (!id) continue;
      let end = i + 1;
      while (end < lines.length && !(depth(lines, end) && depth(lines, end) <= marks!.length)) end++;
      const twice = found.get(id);
      if (twice) twice.problem = 'Two stories have this number';
      else found.set(id, toStory(page.name, i, id, title!, lines.slice(i + 1, end)));
    }
  }
  // A number whose letters have no epics at all, such as GH-214, needs none.
  const lettered = new Set([...epics].map((e) => e.split('-')[0]));
  for (const s of found.values()) {
    if (lettered.has(s.id.split('-')[0]!) && !epics.has(s.id.slice(0, -2))) s.problem ??= 'Its epic is not in the table of epics on Backlog';
  }
  const place = new Map([...new Set(order)].map((id, i) => [id, i]));
  const at = (s: Story) => place.get(s.id) ?? Infinity;
  // Equal places keep the order they are written in.
  const stories = [...found.values()].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
  return { stories, milestones };
}

export interface Standing {
  category: Category;
  state: string;
}

/** Where every story stands. `resolved` is in test: built, with something left that only a person or the real thing can show. */
export function standings(stories: readonly Story[]): Map<string, Standing> {
  const all = new Map(stories.map((s) => [s.id, s]));
  const built = (id: string) => {
    const s = all.get(id);
    return !!s && s.done !== null && !s.problem;
  };
  const stands = (s: Story): Standing => {
    if (s.problem) return { category: 'unknown', state: s.problem };
    if (s.done !== null) return s.then && !s.checked ? { category: 'resolved', state: `In test: ${s.then}` } : { category: 'completed', state: 'Done' };
    const missing = s.needs.filter((n) => !all.has(n));
    if (missing.length) return { category: 'unknown', state: `Needs ${missing.join(', ')}, which is not in the backlog` };
    if (s.doing !== null) return { category: 'inProgress', state: 'In progress' };
    if (s.waits) return { category: 'proposed', state: `Waits for ${s.waits}` };
    const needs = s.needs.filter((n) => !built(n));
    return { category: 'proposed', state: needs.length ? `Needs ${needs.join(', ')}` : 'Ready' };
  };
  return new Map(stories.map((s) => [s.id, stands(s)]));
}

const isBuilt = (s: Standing) => s.category === 'completed' || s.category === 'resolved';
const rank = (milestone: string) => Number(milestone.slice(1));

/** The stories nobody can build yet: they wait for somebody, or need one that does. One in hand, or to put right, is not. */
function heldStories(stories: readonly Story[], standing: ReadonlyMap<string, Standing>): Set<string> {
  const all = new Map(stories.map((s) => [s.id, s]));
  const held = new Map<string, boolean>();
  const isHeld = (id: string): boolean => {
    const known = held.get(id);
    if (known !== undefined) return known;
    // Set first, so that stories needing each other in a ring do not go round for ever.
    held.set(id, false);
    const s = all.get(id);
    const is = !!s && standing.get(id)!.category === 'proposed' && (!!s.waits || s.needs.some(isHeld));
    held.set(id, is);
    return is;
  };
  return new Set(stories.map((s) => s.id).filter(isHeld));
}

export interface Progress {
  milestone: string;
  /** Stories that can still be built, or are being built, or have a line to put right. */
  toBuild: number;
  toTry: number;
  waiting: number;
}

/** What is left in each milestone, in order. One with nothing left to build is built, whatever still waits for a person. */
export function progress(stories: readonly Story[], standing: ReadonlyMap<string, Standing>): Progress[] {
  const held = heldStories(stories, standing);
  return [...new Set(stories.flatMap((s) => s.milestone ?? []))]
    .sort((a, b) => rank(a) - rank(b))
    .map((milestone) => {
      const left = stories.filter((s) => s.milestone === milestone && standing.get(s.id)!.category !== 'completed');
      const toTry = left.filter((s) => standing.get(s.id)!.category === 'resolved').length;
      const waiting = left.filter((s) => held.has(s.id)).length;
      return { milestone, toBuild: left.length - toTry - waiting, toTry, waiting };
    });
}

/** The milestone being built: the first with something to build; with none, the first where a story still waits. */
export const currentMilestone = (all: readonly Progress[]): string | null =>
  (all.find((m) => m.toBuild) ?? all.find((m) => m.waiting) ?? all.at(-1))?.milestone ?? null;

const short = (text: string, max = 400) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const named = (milestone: string, names: ReadonlyMap<string, string>) => short([milestone, names.get(milestone)].filter(Boolean).join(': '));

const toItem = (s: Story, { category, state }: Standing): WorkItem => ({
  id: s.id,
  type: 'Story',
  title: short(s.title) || 'Untitled',
  state: short(state),
  category,
  assignedTo: s.doing ? short(s.doing) : null,
});

export class WikiBacklog implements BacklogProvider {
  readonly source: string;
  readonly #pages: (signal: AbortSignal) => Promise<WikiPage[]>;

  constructor(target: WikiTarget, pages: (signal: AbortSignal) => Promise<WikiPage[]>) {
    this.source = sourceOfWiki(target);
    this.#pages = pages;
  }

  async backlog(signal: AbortSignal): Promise<BacklogPage> {
    const { stories, milestones } = readStories(await this.#pages(signal));
    if (!stories.length) {
      throw new ProviderError('notFound', 'No story was found on this wiki’s Backlog pages. A story is a heading with its number, such as “### T-0101 Its title”, and a line of facts under it.');
    }
    const standing = standings(stories);
    const milestonesLeft = progress(stories, standing);
    const now = currentMilestone(milestonesLeft);
    const built = milestonesLeft
      .filter((m) => !m.toBuild && (m.toTry || m.waiting))
      .map(({ milestone, toTry, waiting }): BuiltMilestone => ({ name: named(milestone, milestones), toTry, waiting }));
    const shown = stories.filter((s) => {
      const { category } = standing.get(s.id)!;
      if (now === null) return category !== 'completed';
      if (s.milestone === now || category === 'inProgress' || category === 'unknown') return true;
      // Left behind by the work, waiting for somebody: said, rather than lost from sight.
      return !isBuilt(standing.get(s.id)!) && (s.milestone === null || rank(s.milestone) < rank(now));
    });
    return {
      sprint: now === null ? null : { name: named(now, milestones), start: null, end: null },
      items: shown.slice(0, MAX_ITEMS).map((s) => toItem(s, standing.get(s.id)!)),
      more: shown.length > MAX_ITEMS,
      built: built.slice(0, MAX_MILESTONES),
    };
  }

  async item(id: ItemId, signal: AbortSignal): Promise<WorkItemDetail> {
    const { stories, milestones } = readStories(await this.#pages(signal));
    const story = stories.find((s) => s.id === id);
    if (!story) throw new ProviderError('notFound', 'This story is no longer on the wiki’s Backlog pages.');
    return {
      ...toItem(story, standings(stories).get(story.id)!),
      iteration: story.milestone ? named(story.milestone, milestones) : '',
      area: short(story.page.replace(/-/g, ' '), 1000),
      tags: story.facts.slice(0, 100).map((f) => short(f)),
      parent: null,
      changedAt: null,
      description: story.text.slice(0, MAX_DETAIL_CHARS),
      criteria: story.checks.slice(0, MAX_DETAIL_CHARS),
      cut: story.text.length > MAX_DETAIL_CHARS || story.checks.length > MAX_DETAIL_CHARS,
    };
  }

  /** Where a story is written: its page and line, as they are now. */
  async place(id: ItemId, signal: AbortSignal): Promise<{ page: string; line: number } | undefined> {
    const story = readStories(await this.#pages(signal)).stories.find((s) => s.id === id);
    return story && { page: story.page, line: story.line };
  }
}
