// The messages between the extension and its webviews. Both sides parse every message with these functions and
// drop anything that does not match exactly: unknown types, extra fields, wrong shapes or oversized messages.
// There is deliberately no message that names a command, a file, a setting or a URL. Home may ask for setup to be
// completed or undone, and the Overview for one of three looks; what those change is fixed in setup.mts.

import {
  ID,
  Invalid,
  bool,
  count,
  day,
  fail,
  fields,
  instant,
  list,
  nullable,
  oneOf,
  text,
  token,
} from './check.mts';
import {
  CATEGORIES,
  PR_STATUSES,
  REVIEWS,
  RUN_RESULTS,
  STAGE_RESULTS,
  TARGET_ID,
  type DemoState,
  type Link,
} from './demo.mts';
import type { ItemState } from './backlog.mts';
import { PARTS, PART_STATES, REACHES, SETUPS, SIGHTS, type ClaudeState } from './claude.mts';
import { ABSENCES, MAX_UNREAD, type Live } from './feed.mts';
import type { HomeState } from './home.mts';
import type { OverviewState, ProjectView, SectionCard, WikiSummary } from './overview.mts';
import { CLASSIFICATIONS } from './projectSchema.mts';
import { BACKLOG_HOSTS, CATEGORIES as KINDS, FAILURES, MAX_DETAIL_CHARS, MAX_ITEMS, MAX_MILESTONES, STORY_ID, type ItemId } from './provider.mts';
import { HOSTS, MAX_CHECKS, MAX_LINKED, MAX_PULLS, MAX_REVIEWERS, PULL_STATUSES, REVIEW_STATES, VOTES, type PullState } from './pulls.mts';
import { MAX_PIPELINES, MAX_RUNS, MAX_STAGES, OUTCOMES, REASONS, type RunState } from './pipelines.mts';
import { GIT_STATUSES, MAX_REPOSITORIES, REPO_STATUSES, type RepositoriesState } from './repositories.mts';
import { LOOKS, type Look, type SetupState } from './setup.mts';
import { ASSESS, MAX, MAX_REPORTS, MOST, REPORT_ID, REPORT_STATUSES, reportId, teamReport, type ReportState, type TeamState } from './team.mts';
import { MAX_TOLD, MAX_TOLD_DESCRIPTION, MAX_TOLD_NAME, TOLD_GROUPS, TOLD_ID, TOLD_KINDS, TOLD_WHEN, type ToldState } from './told.mts';
import { DRIFTS, HOWS, LIBRARY_STATES, MAX_CATEGORY, MAX_CHANGED, MAX_COMMAND, MAX_DESCRIPTION, MAX_PATH, MAX_PER_PLACE, MAX_SKILL_FILES, PLACES, SKILL_ID, SKILL_SETUPS, SKILL_STATES, SOURCES, type Place, type SkillsState } from './skills.mts';

export const PROTOCOL_VERSION = 1;
const MAX_MESSAGE_CHARS = 64 * 1024;
/** The Overview's state can hold a whole sprint and every list beside it. */
const MAX_STATE_CHARS = 2 * 1024 * 1024;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const WIKI_ID = /^w\d{1,4}$/;
/** A row in a list of live data, by the place the extension gave it. */
export const ROW_KEY = /^[a-z]\d{1,3}-\d{1,10}$/;

interface Envelope<T extends string> {
  v: typeof PROTOCOL_VERSION;
  requestId: string;
  type: T;
}

const OVERVIEW_ACTIONS = [
  'overview.ready',
  'wiki.show',
  'demo.show',
  'project.check',
  'project.new',
  'project.clone',
  'repositories.show',
  'azure.connect',
  'azure.otherAccount',
  'azure.disconnect',
  'github.connect',
  'github.otherAccount',
  'github.disconnect',
  'backlog.refresh',
  'backlog.choose',
  'backlog.remove',
  'pulls.refresh',
  'pipelines.refresh',
  'team.assess',
  'claude.setUp',
  'claude.try',
  'claude.get',
  'claude.team',
  'skills.create',
  'skills.refresh',
  'skills.updateAll',
  'told.refresh',
] as const;
export type OverviewAction = (typeof OVERVIEW_ACTIONS)[number];

/** What can be done with one team report: read it, open its page or folder, ask for it again, or say it was checked. */
const REPORT_ACTIONS = ['team.report', 'team.page', 'team.folder', 'team.again', 'team.check', 'team.uncheck'] as const;
export type ReportAction = (typeof REPORT_ACTIONS)[number];

/** What can be done with one skill in the table: open its SKILL.md, switch it off or on (on copies in one the project
 *  does not have), ask Claude Code to improve it, see what differs where an unchanged copy came from and bring it up to
 *  date with that, or ask Claude Code to compare a changed copy with it. */
const SKILL_ACTIONS = ['skills.open', 'skills.off', 'skills.on', 'skills.improve', 'skills.changes', 'skills.update', 'skills.compare'] as const;
export type SkillAction = (typeof SKILL_ACTIONS)[number];

/** Every skill of one category, on or off. The category is all that is named: which skills is worked out by the
 *  extension, from the rows it is showing. An empty category means the skills that give none. */
const CATEGORY_ACTIONS = ['skills.allOn', 'skills.allOff'] as const;
export type CategoryAction = (typeof CATEGORY_ACTIONS)[number];

/** One file of what Claude is told: open it in VS Code's own editor, or delete it to the Trash after a yes. It is named
 *  by an id the extension gave it, never by its path. */
const TOLD_ACTIONS = ['told.open', 'told.delete'] as const;
export type ToldAction = (typeof TOLD_ACTIONS)[number];

/** What can be done with one row of a list: read what is behind it, open its own page in the browser, or open the file
 *  in the person's clone that describes a run's pipeline. */
const ROW_ACTIONS = ['pulls.pull', 'pulls.browse', 'pipelines.run', 'pipelines.browse', 'pipelines.file'] as const;
export type RowAction = (typeof ROW_ACTIONS)[number];

/** From the Overview to the extension. `repositories.show` opens VS Code's Source Control view. */
export type ToExtension =
  | Envelope<OverviewAction>
  /** An item in the list now: its details, or its page at the provider in the browser; a story's, in the editor. */
  | (Envelope<'backlog.item' | 'backlog.browse'> & { payload: { id: ItemId } })
  | (Envelope<RowAction> & { payload: { key: string } })
  | (Envelope<ReportAction> & { payload: { report: string } })
  | (Envelope<SkillAction> & { payload: { place: Place; id: string } })
  | (Envelope<CategoryAction> & { payload: { category: string } })
  | (Envelope<ToldAction> & { payload: { id: string } })
  | (Envelope<'look.pick'> & { payload: { look: Look } })
  | (Envelope<'wiki.open'> & { payload: { wikiId: string } })
  /** The page now shown, so the editor's title can name it. */
  | (Envelope<'screen.shown'> & { payload: { screen: Screen } });

/** The Studio's pages, one for each row of the side bar that opens the Studio editor. */
export const SCREENS = ['overview', 'repositories', 'backlog', 'pulls', 'pipelines', 'claude', 'skills', 'team'] as const;
export type Screen = (typeof SCREENS)[number];

/** From the extension to the Overview. */
export type ToWebview =
  | (Envelope<'overview.state'> & { payload: OverviewState })
  | (Envelope<'item.state'> & { payload: ItemState })
  | (Envelope<'pull.state'> & { payload: PullState })
  | (Envelope<'run.state'> & { payload: RunState })
  | (Envelope<'report.state'> & { payload: ReportState })
  | (Envelope<'screen.show'> & { payload: { screen: Screen } });

/** From the demo panel to the extension. */
export type FromDemo =
  | Envelope<'demo.ready'>
  | Envelope<'demo.retry'>
  | (Envelope<'demo.open'> & { payload: { target: string } });

/** From the extension to the demo panel: the made-up project, or why it could not be read. */
export type ToDemo =
  | (Envelope<'demo.state'> & { payload: DemoState })
  | (Envelope<'demo.error'> & { payload: { message: string } });

const HOME_ACTIONS = [
  'home.ready',
  'overview.show',
  'demo.show',
  'wiki.show',
  'folder.open',
  'project.new',
  'setup.complete',
  'setup.undo',
] as const;

/** From Home to the extension. */
export type FromHome = Envelope<(typeof HOME_ACTIONS)[number]> | (Envelope<'wiki.open'> & { payload: { wikiId: string } });

/** From the extension to Home. */
export type ToHome = Envelope<'home.state'> & { payload: HomeState };

type Obj = Record<string, unknown>;

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const hasOnly = (o: Obj, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));
const isText = (x: unknown, max = 200): x is string => typeof x === 'string' && x.length <= max;
const isItemId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) < 2 ** 31;
/** The same, or a story's number in a wiki. */
const isBacklogId = (x: unknown): x is ItemId => isItemId(x) || (typeof x === 'string' && STORY_ID.test(x));
const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

function tooBig(raw: unknown, max: number): boolean {
  try {
    return JSON.stringify(raw).length > max;
  } catch {
    return true;
  }
}

function envelope(raw: unknown, payload: boolean, max = MAX_MESSAGE_CHARS): raw is Obj & Envelope<string> {
  return (
    isObj(raw) &&
    !tooBig(raw, max) &&
    hasOnly(raw, payload ? ['v', 'requestId', 'type', 'payload'] : ['v', 'requestId', 'type']) &&
    raw.v === PROTOCOL_VERSION &&
    typeof raw.requestId === 'string' &&
    REQUEST_ID.test(raw.requestId)
  );
}

export function parseToExtension(raw: unknown): ToExtension | undefined {
  if (!isObj(raw)) return undefined;
  const action = OVERVIEW_ACTIONS.find((a) => a === raw.type);
  if (action) return envelope(raw, false) ? { v: PROTOCOL_VERSION, requestId: raw.requestId, type: action } : undefined;
  const onReport = REPORT_ACTIONS.find((a) => a === raw.type);
  if (onReport) {
    if (!envelope(raw, true)) return undefined;
    const p = raw.payload;
    if (!isObj(p) || !hasOnly(p, ['report']) || typeof p.report !== 'string' || !REPORT_ID.test(p.report)) return undefined;
    return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: onReport, payload: { report: p.report } };
  }
  const onSkill = SKILL_ACTIONS.find((a) => a === raw.type);
  if (onSkill) {
    if (!envelope(raw, true)) return undefined;
    const p = raw.payload;
    if (!isObj(p) || !hasOnly(p, ['place', 'id']) || typeof p.id !== 'string' || !SKILL_ID.test(p.id)) return undefined;
    const place = PLACES.find((x) => x === p.place);
    return place && { v: PROTOCOL_VERSION, requestId: raw.requestId, type: onSkill, payload: { place, id: p.id } };
  }
  const onCategory = CATEGORY_ACTIONS.find((a) => a === raw.type);
  if (onCategory) {
    if (!envelope(raw, true)) return undefined;
    const p = raw.payload;
    if (!isObj(p) || !hasOnly(p, ['category']) || typeof p.category !== 'string' || p.category.length > MAX_CATEGORY || /[\u0000-\u001f\u007f]/.test(p.category)) return undefined;
    return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: onCategory, payload: { category: p.category } };
  }
  const onTold = TOLD_ACTIONS.find((a) => a === raw.type);
  if (onTold) {
    if (!envelope(raw, true)) return undefined;
    const p = raw.payload;
    if (!isObj(p) || !hasOnly(p, ['id']) || typeof p.id !== 'string' || !TOLD_ID.test(p.id)) return undefined;
    return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: onTold, payload: { id: p.id } };
  }
  const onRow = ROW_ACTIONS.find((a) => a === raw.type);
  if (onRow) {
    if (!envelope(raw, true)) return undefined;
    const p = raw.payload;
    if (!isObj(p) || !hasOnly(p, ['key']) || typeof p.key !== 'string' || !ROW_KEY.test(p.key)) return undefined;
    return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: onRow, payload: { key: p.key } };
  }
  switch (raw.type) {
    case 'wiki.open':
      return wikiOpen(raw);
    case 'backlog.item':
    case 'backlog.browse': {
      if (!envelope(raw, true)) return undefined;
      const p = raw.payload;
      if (!isObj(p) || !hasOnly(p, ['id']) || !isBacklogId(p.id)) return undefined;
      return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: raw.type as 'backlog.item' | 'backlog.browse', payload: { id: p.id } };
    }
    case 'screen.shown': {
      if (!envelope(raw, true)) return undefined;
      const p = raw.payload;
      const screen = isObj(p) && hasOnly(p, ['screen']) ? SCREENS.find((x) => x === p.screen) : undefined;
      return screen && { v: PROTOCOL_VERSION, requestId: raw.requestId, type: 'screen.shown', payload: { screen } };
    }
    case 'look.pick': {
      if (!envelope(raw, true)) return undefined;
      const p = raw.payload;
      const look = isObj(p) && hasOnly(p, ['look']) ? LOOKS.find((l) => l === p.look) : undefined;
      return look && { v: PROTOCOL_VERSION, requestId: raw.requestId, type: 'look.pick', payload: { look } };
    }
    default:
      return undefined;
  }
}

function wikiOpen(raw: Obj): (Envelope<'wiki.open'> & { payload: { wikiId: string } }) | undefined {
  if (!envelope(raw, true)) return undefined;
  const p = raw.payload;
  if (!isObj(p) || !hasOnly(p, ['wikiId']) || typeof p.wikiId !== 'string' || !WIKI_ID.test(p.wikiId)) return undefined;
  return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: 'wiki.open', payload: { wikiId: p.wikiId } };
}

/** Checks a message from Home. */
export function parseFromHome(raw: unknown): FromHome | undefined {
  if (!isObj(raw)) return undefined;
  if (raw.type === 'wiki.open') return wikiOpen(raw);
  const type = HOME_ACTIONS.find((a) => a === raw.type);
  return type && envelope(raw, false) ? { v: PROTOCOL_VERSION, requestId: raw.requestId, type } : undefined;
}

function wiki(x: unknown): x is WikiSummary {
  return (
    isObj(x) &&
    hasOnly(x, ['id', 'label', 'kind', 'pages', 'hasHome']) &&
    typeof x.id === 'string' &&
    WIKI_ID.test(x.id) &&
    isText(x.label, 500) &&
    (x.kind === 'github' || x.kind === 'ado') &&
    isCount(x.pages) &&
    typeof x.hasHome === 'boolean'
  );
}

const wikisOrNull = (x: unknown): x is WikiSummary[] | null =>
  x === null || (Array.isArray(x) && x.length <= 100 && x.every(wiki));

function section(x: unknown): x is SectionCard {
  return (
    isObj(x) &&
    hasOnly(x, ['id', 'label', 'availability', 'detail']) &&
    isText(x.id, 40) &&
    isText(x.label) &&
    (x.availability === 'live' || x.availability === 'unavailable') &&
    isText(x.detail, 500)
  );
}

function project(x: unknown): x is ProjectView {
  if (!isObj(x)) return false;
  switch (x.status) {
    case 'none':
      return hasOnly(x, ['status']);
    case 'several':
      return hasOnly(x, ['status', 'count']) && isCount(x.count);
    case 'invalid':
      return hasOnly(x, ['status', 'problems']) && isCount(x.problems);
    case 'ready':
      return (
        hasOnly(x, ['status', 'name', 'classification', 'backlog']) &&
        isText(x.name) &&
        CLASSIFICATIONS.some((c) => c === x.classification) &&
        (x.backlog === null || BACKLOG_HOSTS.some((h) => h === x.backlog))
      );
    default:
      return false;
  }
}

const BRANCH_NAME = /^[^\p{C}]{1,300}$/u;

const repositories = (x: unknown): x is RepositoriesState =>
  passes(() => {
    const o = fields(x, 'repositories', ['status', 'observedAt', 'from', 'items']);
    oneOf(o.status, 'status', GIT_STATUSES);
    nullable(o.observedAt, 'observedAt', instant);
    oneOf(o.from, 'from', ['project', 'window']);
    list(o.items, 'items', MAX_REPOSITORIES, (v, at) => {
      const r = fields(v, at, ['id', 'label', 'status', 'required', 'branch', 'commit', 'changes', 'conflicts', 'ahead', 'behind']);
      token(r.id, `${at}.id`, /^r\d{1,2}$/);
      text(r.label, `${at}.label`, 300);
      oneOf(r.status, `${at}.status`, REPO_STATUSES);
      bool(r.required, `${at}.required`);
      nullable(r.branch, `${at}.branch`, (b, a) => token(b, a, BRANCH_NAME));
      nullable(r.commit, `${at}.commit`, (c, a) => token(c, a, /^[0-9a-f]{7,40}$/));
      for (const k of ['changes', 'conflicts']) count(r[k], `${at}.${k}`);
      for (const k of ['ahead', 'behind']) nullable(r[k], `${at}.${k}`, (n, a) => count(n, a));
    });
  });

/** Runs a throwing check as a yes or no. */
function passes(check: () => void): boolean {
  try {
    check();
    return true;
  } catch (err) {
    if (err instanceof Invalid) return false;
    throw err;
  }
}

/** Text from a provider: any characters, but no longer than it should be. */
const words = (x: unknown, at: string, max = 400) => {
  if (!isText(x, max)) fail(at, `expected text of at most ${max} characters`);
};
const itemId = (x: unknown, at: string) => {
  if (!isItemId(x)) fail(at, 'expected a work item’s number');
};
const backlogId = (x: unknown, at: string) => {
  if (!isBacklogId(x)) fail(at, 'expected a work item’s number, or a story’s');
};
const ITEM = ['id', 'type', 'title', 'state', 'category', 'assignedTo'];
function workItem(w: Obj, at: string): void {
  backlogId(w.id, `${at}.id`);
  for (const k of ['type', 'title', 'state']) words(w[k], `${at}.${k}`);
  oneOf(w.category, `${at}.category`, KINDS);
  nullable(w.assignedTo, `${at}.assignedTo`, (s, a) => words(s, a));
}

const LIVE_FIELDS = {
  absent: ['status', 'why'],
  signedOut: ['status', 'source', 'note'],
  reading: ['status', 'source'],
  failed: ['status', 'source', 'failure', 'message'],
  ready: ['status', 'source', 'observedAt', 'refreshing', 'outOfDate'],
} as const;

/** One card's live data: the same five states for every card, and what a reading holds checked by `shown`. */
const live = (x: unknown, name: string, keys: readonly string[], shown: (o: Obj) => void): boolean =>
  passes(() => {
    const status = oneOf(isObj(x) ? x.status : undefined, `${name}.status`, Object.keys(LIVE_FIELDS) as Live<object>['status'][]);
    const o = fields(x, name, status === 'ready' ? [...LIVE_FIELDS.ready, ...keys] : LIVE_FIELDS[status]);
    if (status === 'absent') {
      oneOf(o.why, 'why', ABSENCES);
      return;
    }
    words(o.source, 'source', 1000);
    if (status === 'signedOut') nullable(o.note, 'note', (n, a) => words(n, a, 1000));
    if (status === 'failed') {
      oneOf(o.failure, 'failure', FAILURES);
      words(o.message, 'message', 1000);
    }
    if (status !== 'ready') return;
    instant(o.observedAt, 'observedAt');
    bool(o.refreshing, 'refreshing');
    nullable(o.outOfDate, 'outOfDate', (n, a) => words(n, a, 1000));
    shown(o);
  });

const backlog = (x: unknown) =>
  live(x, 'backlog', ['sprint', 'inScope', 'done', 'byCategory', 'items', 'more', 'built'], (o) => {
    nullable(o.sprint, 'sprint', (s, a) => {
      const sprint = fields(s, a, ['name', 'start', 'end']);
      words(sprint.name, `${a}.name`);
      for (const k of ['start', 'end']) nullable(sprint[k], `${a}.${k}`, day);
    });
    for (const k of ['inScope', 'done']) count(o[k], k);
    list(o.byCategory, 'byCategory', KINDS.length, (c, a) => {
      const entry = fields(c, a, ['category', 'count']);
      oneOf(entry.category, `${a}.category`, KINDS);
      count(entry.count, `${a}.count`);
    });
    list(o.items, 'items', MAX_ITEMS, (w, a) => workItem(fields(w, a, ITEM), a));
    bool(o.more, 'more');
    list(o.built, 'built', MAX_MILESTONES, (m, a) => {
      const milestone = fields(m, a, ['name', 'toTry', 'waiting']);
      words(milestone.name, `${a}.name`);
      for (const k of ['toTry', 'waiting']) count(milestone[k], `${a}.${k}`);
    });
  });

const unread = (x: unknown) =>
  list(x, 'unread', MAX_UNREAD, (v, at) => {
    const u = fields(v, at, ['name', 'why']);
    words(u.name, `${at}.name`);
    words(u.why, `${at}.why`, 1000);
  });

const PULL = ['key', 'host', 'number', 'repository', 'title', 'status', 'draft', 'conflicts', 'review', 'author', 'from', 'into', 'openedAt', 'mergedAt'];
const pulls = (x: unknown) =>
  live(x, 'pulls', ['items', 'unread', 'more', 'open', 'awaiting', 'merged'], (o) => {
    for (const k of ['open', 'awaiting', 'merged']) count(o[k], k);
    list(o.items, 'items', MAX_PULLS, (v, at) => {
      const p = fields(v, at, PULL);
      token(p.key, `${at}.key`, ROW_KEY);
      oneOf(p.host, `${at}.host`, HOSTS);
      count(p.number, `${at}.number`, 2 ** 31);
      for (const k of ['repository', 'title', 'from', 'into']) words(p[k], `${at}.${k}`);
      oneOf(p.status, `${at}.status`, PULL_STATUSES);
      oneOf(p.review, `${at}.review`, REVIEW_STATES);
      for (const k of ['draft', 'conflicts']) bool(p[k], `${at}.${k}`);
      nullable(p.author, `${at}.author`, (s, a) => words(s, a));
      instant(p.openedAt, `${at}.openedAt`);
      nullable(p.mergedAt, `${at}.mergedAt`, instant);
    });
    unread(o.unread);
    bool(o.more, 'more');
  });

/** What is behind one row: its details, or why there are none. */
const found = (x: unknown, keys: readonly string[], detail: (d: Obj) => void): boolean =>
  passes(() => {
    const o = fields(x, 'found', ['key', 'detail', 'problem']);
    token(o.key, 'key', ROW_KEY);
    if (o.detail === null) {
      words(o.problem, 'problem', 1000);
      return;
    }
    if (o.problem !== null) fail('problem', 'expected null beside details');
    detail(fields(o.detail, 'detail', keys));
  });

const pullState = (x: unknown) =>
  found(x, ['reviewers', 'items', 'checks', 'moreChecks', 'description', 'cut'], (d) => {
    list(d.reviewers, 'reviewers', MAX_REVIEWERS, (v, at) => {
      const r = fields(v, at, ['name', 'vote', 'required']);
      words(r.name, `${at}.name`);
      oneOf(r.vote, `${at}.vote`, VOTES);
      bool(r.required, `${at}.required`);
    });
    list(d.items, 'items', MAX_LINKED, (v, at) => {
      const w = fields(v, at, ['id', 'type', 'title', 'state']);
      itemId(w.id, `${at}.id`);
      for (const k of ['type', 'title', 'state']) words(w[k], `${at}.${k}`);
    });
    nullable(d.checks, 'checks', (c, a) =>
      list(c, a, MAX_CHECKS, (v, at) => {
        const r = fields(v, at, ['id', 'pipeline', 'number', 'outcome']);
        nullable(r.id, `${at}.id`, itemId);
        words(r.pipeline, `${at}.pipeline`);
        nullable(r.number, `${at}.number`, (s, b) => words(s, b));
        oneOf(r.outcome, `${at}.outcome`, OUTCOMES);
      }),
    );
    bool(d.moreChecks, 'moreChecks');
    words(d.description, 'description', MAX_DETAIL_CHARS);
    bool(d.cut, 'cut');
  });

const RUN = ['key', 'id', 'number', 'outcome', 'branch', 'pull', 'commit', 'reason', 'by', 'queuedAt', 'startedAt', 'finishedAt'];
const pipelines = (x: unknown) =>
  live(x, 'pipelines', ['items', 'unread', 'more', 'failing', 'listed'], (o) => {
    count(o.failing, 'failing');
    list(o.items, 'items', MAX_PIPELINES, (v, at) => {
      const p = fields(v, at, ['key', 'name', 'repository', 'lastSucceededAt', 'runs']);
      token(p.key, `${at}.key`, ROW_KEY);
      words(p.name, `${at}.name`);
      nullable(p.repository, `${at}.repository`, (s, a) => words(s, a));
      nullable(p.lastSucceededAt, `${at}.lastSucceededAt`, instant);
      list(p.runs, `${at}.runs`, MAX_RUNS, (w, a) => {
        const r = fields(w, a, RUN);
        token(r.key, `${a}.key`, ROW_KEY);
        itemId(r.id, `${a}.id`);
        for (const k of ['number', 'branch']) words(r[k], `${a}.${k}`);
        oneOf(r.outcome, `${a}.outcome`, OUTCOMES);
        oneOf(r.reason, `${a}.reason`, REASONS);
        nullable(r.pull, `${a}.pull`, itemId);
        nullable(r.commit, `${a}.commit`, (c, b) => token(c, b, /^[0-9a-f]{8}$/));
        nullable(r.by, `${a}.by`, (s, b) => words(s, b));
        instant(r.queuedAt, `${a}.queuedAt`);
        for (const k of ['startedAt', 'finishedAt']) nullable(r[k], `${a}.${k}`, instant);
      });
    });
    unread(o.unread);
    bool(o.more, 'more');
    bool(o.listed, 'listed');
  });

const DEFINITION = { file: ['kind', 'path', 'repository', 'here'], website: ['kind'], unknown: ['kind'] } as const;
const runState = (x: unknown) =>
  found(x, ['parts', 'steps', 'definition'], (d) => {
    oneOf(d.parts, 'parts', ['stages', 'jobs']);
    list(d.steps, 'steps', MAX_STAGES, (v, at) => {
      const s = fields(v, at, ['name', 'outcome']);
      words(s.name, `${at}.name`);
      oneOf(s.outcome, `${at}.outcome`, OUTCOMES);
    });
    const kind = oneOf(isObj(d.definition) ? d.definition.kind : undefined, 'definition.kind', ['file', 'website', 'unknown']);
    const f = fields(d.definition, 'definition', DEFINITION[kind]);
    if (kind !== 'file') return;
    words(f.path, 'definition.path', 500);
    nullable(f.repository, 'definition.repository', (s, a) => words(s, a));
    bool(f.here, 'definition.here');
  });

const itemState = (x: unknown): x is ItemState =>
  passes(() => {
    const o = fields(x, 'item', ['id', 'detail', 'problem']);
    backlogId(o.id, 'id');
    if (o.detail === null) {
      words(o.problem, 'problem', 1000);
      return;
    }
    if (o.problem !== null) fail('problem', 'expected null beside details');
    const d = fields(o.detail, 'detail', [...ITEM, 'iteration', 'area', 'tags', 'parent', 'changedAt', 'description', 'criteria', 'cut']);
    workItem(d, 'detail');
    for (const k of ['iteration', 'area']) words(d[k], k, 1000);
    list(d.tags, 'tags', 100, (t, a) => words(t, a));
    nullable(d.parent, 'parent', backlogId);
    nullable(d.changedAt, 'changedAt', instant);
    for (const k of ['description', 'criteria']) words(d[k], k, MAX_DETAIL_CHARS);
    bool(d.cut, 'cut');
  });

const claude = (x: unknown): x is ClaudeState =>
  passes(() => {
    const o = fields(x, 'claude', ['status', 'installed', 'sights', 'steps', 'team']);
    oneOf(o.status, 'status', SETUPS);
    for (const k of ['installed', 'team']) bool(o[k], k);
    list(o.sights, 'sights', SIGHTS.length, (v, at) => {
      const s = fields(v, at, ['what', 'reach', 'detail']);
      oneOf(s.what, `${at}.what`, SIGHTS);
      oneOf(s.reach, `${at}.reach`, REACHES);
      words(s.detail, `${at}.detail`, 1000);
    });
    list(o.steps, 'steps', PARTS.length, (v, at) => {
      const s = fields(v, at, ['part', 'state', 'detail']);
      oneOf(s.part, `${at}.part`, PARTS);
      oneOf(s.state, `${at}.state`, PART_STATES);
      words(s.detail, `${at}.detail`, 2000);
    });
  });

const team = (x: unknown): x is TeamState =>
  passes(() => {
    const o = fields(x, 'team', ['assess', 'classification', 'reports']);
    oneOf(o.assess, 'assess', ASSESS);
    nullable(o.classification, 'classification', (c, a) => oneOf(c, a, CLASSIFICATIONS));
    list(o.reports, 'reports', MAX_REPORTS, (v, at) => {
      const r = fields(v, at, ['id', 'askedAt', 'status', 'title', 'people', 'checkedAt', 'page', 'problem']);
      reportId(r.id, `${at}.id`);
      instant(r.askedAt, `${at}.askedAt`);
      oneOf(r.status, `${at}.status`, REPORT_STATUSES);
      nullable(r.title, `${at}.title`, (t, a) => words(t, a, MAX.title));
      count(r.people, `${at}.people`, MOST.people);
      nullable(r.checkedAt, `${at}.checkedAt`, instant);
      bool(r.page, `${at}.page`);
      nullable(r.problem, `${at}.problem`, (t, a) => words(t, a, 1000));
    });
  });

const skills = (x: unknown): x is SkillsState =>
  passes(() => {
    const o = fields(x, 'skills', ['status', 'installed', 'rows', 'problem', 'library']);
    oneOf(o.status, 'status', SKILL_SETUPS);
    const l = fields(o.library, 'library', ['status', 'at', 'problem']);
    oneOf(l.status, 'library.status', LIBRARY_STATES);
    nullable(l.at, 'library.at', instant);
    nullable(l.problem, 'library.problem', (t, a) => words(t, a, 1000));
    bool(o.installed, 'installed');
    nullable(o.problem, 'problem', (t, a) => words(t, a, 1000));
    list(o.rows, 'rows', MAX_PER_PLACE * PLACES.length, (v, at) => {
      const r = fields(v, at, ['place', 'id', 'name', 'description', 'category', 'state', 'setting', 'usedInstead', 'copied', 'drift', 'change']);
      oneOf(r.place, `${at}.place`, PLACES);
      token(r.id, `${at}.id`, SKILL_ID);
      token(r.name, `${at}.name`, SKILL_ID);
      nullable(r.description, `${at}.description`, (t, a) => words(t, a, MAX_DESCRIPTION));
      nullable(r.category, `${at}.category`, (t, a) => words(t, a, MAX_CATEGORY));
      oneOf(r.state, `${at}.state`, SKILL_STATES);
      nullable(r.setting, `${at}.setting`, (t, a) => words(t, a, 40));
      bool(r.usedInstead, `${at}.usedInstead`);
      nullable(r.copied, `${at}.copied`, (t, a) => oneOf(t, a, SOURCES));
      nullable(r.drift, `${at}.drift`, (t, a) => oneOf(t, a, DRIFTS));
      nullable(r.change, `${at}.change`, (t, a) => {
        const c = fields(t, a, ['from', 'to', 'files', 'more', 'commands']);
        for (const k of ['from', 'to'] as const) nullable(c[k], `${a}.${k}`, (u, b) => words(u, b, 20));
        list(c.files, `${a}.files`, MAX_CHANGED, (u, b) => {
          const f = fields(u, b, ['path', 'how']);
          words(f.path, `${b}.path`, MAX_PATH);
          oneOf(f.how, `${b}.how`, HOWS);
        });
        count(c.more, `${a}.more`, 2 * MAX_SKILL_FILES);
        const commands = fields(c.commands, `${a}.commands`, ['added', 'removed']);
        for (const k of ['added', 'removed'] as const) list(commands[k], `${a}.commands.${k}`, MAX_CHANGED, (u, b) => words(u, b, MAX_COMMAND));
      });
    });
  });

const told = (x: unknown): x is ToldState =>
  passes(() => {
    const o = fields(x, 'told', ['status', 'open', 'files', 'cut']);
    oneOf(o.status, 'status', ['reading', 'ready'] as const);
    bool(o.open, 'open');
    bool(o.cut, 'cut');
    list(o.files, 'files', MAX_TOLD, (v, at) => {
      const f = fields(v, at, ['id', 'group', 'kind', 'name', 'description', 'when', 'by', 'of', 'canDelete']);
      token(f.id, `${at}.id`, TOLD_ID);
      oneOf(f.group, `${at}.group`, TOLD_GROUPS);
      oneOf(f.kind, `${at}.kind`, TOLD_KINDS);
      words(f.name, `${at}.name`, MAX_TOLD_NAME);
      nullable(f.description, `${at}.description`, (t, a) => words(t, a, MAX_TOLD_DESCRIPTION));
      oneOf(f.when, `${at}.when`, TOLD_WHEN);
      nullable(f.by, `${at}.by`, (t, a) => words(t, a, MAX_TOLD_NAME));
      nullable(f.of, `${at}.of`, (t, a) => words(t, a, 200));
      bool(f.canDelete, `${at}.canDelete`);
    });
  });

const reportState = (x: unknown): x is ReportState =>
  passes(() => {
    const o = fields(x, 'report', ['id', 'report', 'problem']);
    reportId(o.id, 'id');
    if (o.report === null) words(o.problem, 'problem', 1000);
    else if (o.problem !== null) fail('problem', 'expected null beside a report');
    else teamReport(o.report);
  });

const hosts = (x: unknown) =>
  passes(() => {
    const o = fields(x, 'hosts', HOSTS);
    for (const h of HOSTS) {
      const v = fields(o[h], h, ['repositories', 'connected', 'note']);
      count(v.repositories, `${h}.repositories`);
      bool(v.connected, `${h}.connected`);
      nullable(v.note, `${h}.note`, (n, a) => words(n, a, 1000));
    }
  });

function state(x: unknown): x is OverviewState {
  return (
    isObj(x) &&
    hasOnly(x, ['observedAt', 'workspace', 'wikis', 'project', 'repositories', 'backlog', 'pulls', 'pipelines', 'team', 'claude', 'told', 'skills', 'missing', 'sections', 'look', 'hosts']) &&
    backlog(x.backlog) &&
    pulls(x.pulls) &&
    pipelines(x.pipelines) &&
    hosts(x.hosts) &&
    team(x.team) &&
    claude(x.claude) &&
    told(x.told) &&
    skills(x.skills) &&
    isCount(x.missing) &&
    project(x.project) &&
    repositories(x.repositories) &&
    (x.look === null || x.look === 'other' || LOOKS.some((l) => l === x.look)) &&
    (x.observedAt === null || (typeof x.observedAt === 'string' && !Number.isNaN(Date.parse(x.observedAt)))) &&
    isText(x.workspace, 500) &&
    wikisOrNull(x.wikis) &&
    Array.isArray(x.sections) &&
    x.sections.length <= 20 &&
    x.sections.every(section)
  );
}

export function parseToWebview(raw: unknown): ToWebview | undefined {
  if (!isObj(raw) || !envelope(raw, true, MAX_STATE_CHARS)) return undefined;
  const p = raw.payload;
  const shape = () => {
    switch (raw.type) {
      case 'overview.state':
        return state(p);
      case 'item.state':
        return itemState(p);
      case 'pull.state':
        return pullState(p);
      case 'run.state':
        return runState(p);
      case 'report.state':
        return reportState(p);
      case 'screen.show':
        return isObj(p) && hasOnly(p, ['screen']) && SCREENS.some((s) => s === p.screen);
      default:
        return false;
    }
  };
  return shape() ? (raw as unknown as ToWebview) : undefined;
}

function setup(x: unknown): x is SetupState {
  if (!isObj(x)) return false;
  if (x.status === 'pending') {
    return (
      hasOnly(x, ['status', 'changes', 'problem']) &&
      Array.isArray(x.changes) &&
      x.changes.length <= 10 &&
      x.changes.every((c) => isText(c, 400)) &&
      (x.problem === null || isText(x.problem, 1000))
    );
  }
  return (
    x.status === 'done' &&
    hasOnly(x, ['status', 'canUndo', 'fresh', 'note']) &&
    typeof x.canUndo === 'boolean' &&
    typeof x.fresh === 'boolean' &&
    (x.note === null || isText(x.note, 400))
  );
}

/** Checks a message from the extension to Home. */
export function parseToHome(raw: unknown): ToHome | undefined {
  if (!isObj(raw) || raw.type !== 'home.state' || !envelope(raw, true)) return undefined;
  const p = raw.payload;
  const ok =
    isObj(p) &&
    hasOnly(p, ['workspace', 'wikis', 'setup']) &&
    (p.workspace === null || isText(p.workspace, 500)) &&
    wikisOrNull(p.wikis) &&
    setup(p.setup);
  return ok ? (raw as unknown as ToHome) : undefined;
}

/** Checks a message from the demo panel. Only the opaque id of something the demo offered can be opened. */
export function parseFromDemo(raw: unknown): FromDemo | undefined {
  if (!isObj(raw)) return undefined;
  switch (raw.type) {
    case 'demo.ready':
    case 'demo.retry':
      return envelope(raw, false) ? { v: PROTOCOL_VERSION, requestId: raw.requestId, type: raw.type } : undefined;
    case 'demo.open': {
      if (!envelope(raw, true)) return undefined;
      const p = raw.payload;
      if (!isObj(p) || !hasOnly(p, ['target']) || typeof p.target !== 'string' || !TARGET_ID.test(p.target)) return undefined;
      return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: 'demo.open', payload: { target: p.target } };
    }
    default:
      return undefined;
  }
}

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const demo = (x: unknown, at: string) => {
  if (x !== 'demo') fail(at, 'is not marked as demo data');
  return 'demo' as const;
};
const ids = (x: unknown, at: string) => list(x, at, 500, (v, a) => token(v, a, ID));

function link(x: unknown, at: string): Link {
  const o = fields(x, at, ['target', 'label']);
  return { target: token(o.target, `${at}.target`, TARGET_ID), label: text(o.label, `${at}.label`, 300) };
}

function demoState(x: unknown): DemoState {
  const o = fields(x, 'state', ['source', 'name', 'summary', 'datedAt', 'milestone', 'sprint', 'backlog', 'wiki', 'pulls', 'pipelines', 'team', 'planned']);
  const milestone = fields(o.milestone, 'milestone', ['name', 'due']);
  const sprint = fields(o.sprint, 'sprint', ['name', 'start', 'end']);
  const backlog = fields(o.backlog, 'backlog', ['source', 'done', 'inScope', 'byCategory', 'items', 'removed']);
  const wiki = fields(o.wiki, 'wiki', ['source', 'pages']);
  const pulls = fields(o.pulls, 'pulls', ['source', 'open', 'awaiting', 'merged', 'items']);
  const pipelines = fields(o.pipelines, 'pipelines', ['source', 'failing', 'items', 'runs']);
  const team = fields(o.team, 'team', ['source', 'report']);
  const item = (v: unknown, at: string) => {
    const w = fields(v, at, ['id', 'type', 'title', 'state', 'category', 'assignedTo', 'criteria', 'pulls']);
    return {
      id: token(w.id, `${at}.id`, ID),
      type: text(w.type, `${at}.type`, 40),
      title: text(w.title, `${at}.title`),
      state: text(w.state, `${at}.state`, 40),
      category: oneOf(w.category, `${at}.category`, CATEGORIES),
      assignedTo: nullable(w.assignedTo, `${at}.assignedTo`, (s, a) => text(s, a, 60)),
      criteria: nullable(w.criteria, `${at}.criteria`, link),
      pulls: ids(w.pulls, `${at}.pulls`),
    };
  };
  return {
    source: demo(o.source, 'source'),
    name: text(o.name, 'name', 80),
    summary: text(o.summary, 'summary', 500),
    datedAt: instant(o.datedAt, 'datedAt'),
    milestone: { name: text(milestone.name, 'milestone.name'), due: day(milestone.due, 'milestone.due') },
    sprint: { name: text(sprint.name, 'sprint.name'), start: day(sprint.start, 'sprint.start'), end: day(sprint.end, 'sprint.end') },
    backlog: {
      source: demo(backlog.source, 'backlog.source'),
      done: count(backlog.done, 'backlog.done'),
      inScope: count(backlog.inScope, 'backlog.inScope'),
      byCategory: list(backlog.byCategory, 'backlog.byCategory', 10, (v, at) => {
        const c = fields(v, at, ['category', 'count']);
        return { category: oneOf(c.category, `${at}.category`, CATEGORIES), count: count(c.count, `${at}.count`) };
      }),
      items: list(backlog.items, 'backlog.items', 500, item),
      removed: list(backlog.removed, 'backlog.removed', 500, item),
    },
    wiki: { source: demo(wiki.source, 'wiki.source'), pages: list(wiki.pages, 'wiki.pages', 500, link) },
    pulls: {
      source: demo(pulls.source, 'pulls.source'),
      open: count(pulls.open, 'pulls.open'),
      awaiting: count(pulls.awaiting, 'pulls.awaiting'),
      merged: count(pulls.merged, 'pulls.merged'),
      items: list(pulls.items, 'pulls.items', 500, (v, at) => {
        const r = fields(v, at, [
          'id',
          'repository',
          'title',
          'status',
          'review',
          'sourceBranch',
          'targetBranch',
          'createdAt',
          'closedAt',
          'mergedInSprint',
          'items',
          'files',
          'run',
        ]);
        return {
          id: token(r.id, `${at}.id`, ID),
          repository: token(r.repository, `${at}.repository`, ID),
          title: text(r.title, `${at}.title`),
          status: oneOf(r.status, `${at}.status`, PR_STATUSES),
          review: oneOf(r.review, `${at}.review`, REVIEWS),
          sourceBranch: token(r.sourceBranch, `${at}.sourceBranch`, BRANCH),
          targetBranch: token(r.targetBranch, `${at}.targetBranch`, BRANCH),
          createdAt: instant(r.createdAt, `${at}.createdAt`),
          closedAt: nullable(r.closedAt, `${at}.closedAt`, instant),
          mergedInSprint: bool(r.mergedInSprint, `${at}.mergedInSprint`),
          items: ids(r.items, `${at}.items`),
          files: list(r.files, `${at}.files`, 50, link),
          run: nullable(r.run, `${at}.run`, (s, a) => token(s, a, ID)),
        };
      }),
    },
    pipelines: {
      source: demo(pipelines.source, 'pipelines.source'),
      failing: count(pipelines.failing, 'pipelines.failing'),
      items: list(pipelines.items, 'pipelines.items', 50, (v, at) => {
        const d = fields(v, at, ['id', 'name', 'repository', 'definition', 'latest', 'lastSucceeded']);
        return {
          id: token(d.id, `${at}.id`, ID),
          name: text(d.name, `${at}.name`, 80),
          repository: token(d.repository, `${at}.repository`, ID),
          definition: link(d.definition, `${at}.definition`),
          latest: nullable(d.latest, `${at}.latest`, (s, a) => token(s, a, ID)),
          lastSucceeded: nullable(d.lastSucceeded, `${at}.lastSucceeded`, (s, a) => token(s, a, ID)),
        };
      }),
      runs: list(pipelines.runs, 'pipelines.runs', 1000, (v, at) => {
        const r = fields(v, at, ['id', 'pipeline', 'number', 'result', 'branch', 'commit', 'startedAt', 'finishedAt', 'stages', 'tests', 'pulls']);
        return {
          id: token(r.id, `${at}.id`, ID),
          pipeline: token(r.pipeline, `${at}.pipeline`, ID),
          number: text(r.number, `${at}.number`, 40),
          result: oneOf(r.result, `${at}.result`, RUN_RESULTS),
          branch: token(r.branch, `${at}.branch`, BRANCH),
          commit: token(r.commit, `${at}.commit`, /^[0-9a-f]{7,40}$/),
          startedAt: instant(r.startedAt, `${at}.startedAt`),
          finishedAt: instant(r.finishedAt, `${at}.finishedAt`),
          stages: list(r.stages, `${at}.stages`, 20, (s, a) => {
            const st = fields(s, a, ['name', 'result']);
            return { name: text(st.name, `${a}.name`, 60), result: oneOf(st.result, `${a}.result`, STAGE_RESULTS) };
          }),
          tests: nullable(r.tests, `${at}.tests`, (t, a) => {
            const c = fields(t, a, ['passed', 'failed', 'skipped']);
            return { passed: count(c.passed, `${a}.passed`), failed: count(c.failed, `${a}.failed`), skipped: count(c.skipped, `${a}.skipped`) };
          }),
          pulls: ids(r.pulls, `${at}.pulls`),
        };
      }),
    },
    team: { source: demo(team.source, 'team.source'), report: teamReport(team.report) },
    planned: list(o.planned, 'planned', 20, (v, at) => {
      if (!section(v)) fail(at, 'is not a section card');
      return v;
    }),
  };
}

/** Checks a message from the extension to the demo panel. A state that is not marked as demo data is refused. */
export function parseToDemo(raw: unknown): ToDemo | undefined {
  if (!isObj(raw) || !envelope(raw, true)) return undefined;
  try {
    if (raw.type === 'demo.state') {
      return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: 'demo.state', payload: demoState(raw.payload) };
    }
    if (raw.type === 'demo.error') {
      const p = fields(raw.payload, 'payload', ['message']);
      return { v: PROTOCOL_VERSION, requestId: raw.requestId, type: 'demo.error', payload: { message: text(p.message, 'message', 1000) } };
    }
  } catch (err) {
    if (err instanceof Invalid) return undefined;
    throw err;
  }
  return undefined;
}

/** A request id that is unique enough within one webview's life. */
export function nextRequestId(counter: number): string {
  return `req-${counter}`;
}
