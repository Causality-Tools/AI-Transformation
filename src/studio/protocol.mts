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
import type { HomeState } from './home.mts';
import type { OverviewState, SectionCard, WikiSummary } from './overview.mts';
import { LOOKS, type Look, type SetupState } from './setup.mts';

export const PROTOCOL_VERSION = 1;
const MAX_MESSAGE_CHARS = 64 * 1024;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const WIKI_ID = /^w\d{1,4}$/;

interface Envelope<T extends string> {
  v: typeof PROTOCOL_VERSION;
  requestId: string;
  type: T;
}

/** From the Overview to the extension. */
export type ToExtension =
  | Envelope<'overview.ready'>
  | Envelope<'wiki.show'>
  | Envelope<'demo.show'>
  | (Envelope<'look.pick'> & { payload: { look: Look } })
  | (Envelope<'wiki.open'> & { payload: { wikiId: string } });

/** From the extension to the Overview. */
export type ToWebview = Envelope<'overview.state'> & { payload: OverviewState };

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
const isCount = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;

function tooBig(raw: unknown): boolean {
  try {
    return JSON.stringify(raw).length > MAX_MESSAGE_CHARS;
  } catch {
    return true;
  }
}

function envelope(raw: unknown, payload: boolean): raw is Obj & Envelope<string> {
  return (
    isObj(raw) &&
    !tooBig(raw) &&
    hasOnly(raw, payload ? ['v', 'requestId', 'type', 'payload'] : ['v', 'requestId', 'type']) &&
    raw.v === PROTOCOL_VERSION &&
    typeof raw.requestId === 'string' &&
    REQUEST_ID.test(raw.requestId)
  );
}

export function parseToExtension(raw: unknown): ToExtension | undefined {
  if (!isObj(raw)) return undefined;
  switch (raw.type) {
    case 'overview.ready':
    case 'wiki.show':
    case 'demo.show':
      return envelope(raw, false) ? { v: PROTOCOL_VERSION, requestId: raw.requestId, type: raw.type } : undefined;
    case 'wiki.open':
      return wikiOpen(raw);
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

function state(x: unknown): x is OverviewState {
  return (
    isObj(x) &&
    hasOnly(x, ['observedAt', 'workspace', 'wikis', 'sections', 'look']) &&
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
  if (!isObj(raw) || raw.type !== 'overview.state' || !envelope(raw, true) || !state(raw.payload)) return undefined;
  return raw as unknown as ToWebview;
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
  const o = fields(x, 'state', ['source', 'name', 'summary', 'datedAt', 'milestone', 'sprint', 'backlog', 'wiki', 'pulls', 'pipelines', 'planned']);
  const milestone = fields(o.milestone, 'milestone', ['name', 'due']);
  const sprint = fields(o.sprint, 'sprint', ['name', 'start', 'end']);
  const backlog = fields(o.backlog, 'backlog', ['source', 'done', 'inScope', 'byCategory', 'items', 'removed']);
  const wiki = fields(o.wiki, 'wiki', ['source', 'pages']);
  const pulls = fields(o.pulls, 'pulls', ['source', 'open', 'awaiting', 'merged', 'items']);
  const pipelines = fields(o.pipelines, 'pipelines', ['source', 'failing', 'items', 'runs']);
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
