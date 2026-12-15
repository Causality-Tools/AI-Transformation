// The demo project: made-up data in examples/demo-atlas, shown in its own panel so it never shares a screen with
// anything real. This module reads the data and builds what the demo panel shows. Pure, so it is tested without
// VS Code; the panel does the file reading.
//
// Every number shown is counted here from the list its card opens, by the definition beside it. Nothing is scored.

import {
  ID,
  Invalid,
  count,
  day,
  fail,
  fields,
  instant,
  list,
  nullable,
  oneOf,
  relPath,
  text,
  token,
  unique,
} from './check.mts';
import { SECTIONS, type Availability } from './sections.mts';
import { teamReport, type TeamReport } from './team.mts';

export const DEMO_FOLDER = 'examples/demo-atlas';
export const MAX_PROJECT_CHARS = 256 * 1024;

// Work item states keep the provider's own word (state) beside a category that means the same in every process.
export const CATEGORIES = ['proposed', 'inProgress', 'resolved', 'completed', 'removed'] as const;
export type Category = (typeof CATEGORIES)[number];
export const ITEM_TYPES = ['Epic', 'Feature', 'User Story', 'Bug', 'Task'] as const;
export const PR_STATUSES = ['active', 'completed', 'abandoned'] as const;
export type PullStatus = (typeof PR_STATUSES)[number];
export const REVIEWS = ['awaiting', 'approved', 'changesRequested'] as const;
export type Review = (typeof REVIEWS)[number];
export const RUN_RESULTS = ['succeeded', 'partiallySucceeded', 'failed', 'canceled'] as const;
export type RunResult = (typeof RUN_RESULTS)[number];
export const STAGE_RESULTS = ['succeeded', 'failed', 'skipped', 'canceled'] as const;
export type StageResult = (typeof STAGE_RESULTS)[number];

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const COMMIT = /^[0-9a-f]{7,40}$/;
const PAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.%-]{0,99}$/;
const RUN_NUMBER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;

export const DEFINITIONS = {
  backlog:
    'Done means in the Completed category. Counted by item, not by effort, out of the sprint’s items; removed items are left out.',
  pulls: 'Open means active. Merged this sprint means completed between the sprint’s first and last day.',
  pipelines: 'The latest run of each pipeline, on any branch, and the last run that succeeded.',
} as const;

// ——— The data file ———

export interface DemoTests {
  passed: number;
  failed: number;
  skipped: number;
}

export interface DemoProject {
  schemaVersion: 1;
  name: string;
  summary: string;
  /** The made-up date the data describes. Never the time it was loaded: nothing was read from anywhere. */
  datedAt: string;
  milestone: { name: string; due: string };
  sprint: { name: string; start: string; end: string };
  repositories: { id: string; path: string }[];
  wiki: { path: string };
  workItems: {
    id: string;
    type: (typeof ITEM_TYPES)[number];
    title: string;
    state: string;
    category: Category;
    assignedTo: string | null;
    /** The wiki page holding the acceptance criteria, by its name in .order. */
    criteria: string | null;
  }[];
  pullRequests: {
    id: string;
    repository: string;
    title: string;
    status: PullStatus;
    review: Review;
    sourceBranch: string;
    targetBranch: string;
    createdAt: string;
    closedAt: string | null;
    workItems: string[];
    /** Changed files, relative to the repository. */
    files: string[];
    /** The run that checked the pull request. */
    run: string | null;
  }[];
  pipelines: { id: string; name: string; repository: string; definition: string }[];
  runs: {
    id: string;
    pipeline: string;
    number: string;
    result: RunResult;
    branch: string;
    commit: string;
    startedAt: string;
    finishedAt: string;
    stages: { name: string; result: StageResult }[];
    /** Null when the run published no test results. */
    tests: DemoTests | null;
  }[];
  /** A team report, in the same form as a real one. */
  team: TeamReport;
}

function tests(x: unknown, at: string): DemoTests {
  const o = fields(x, at, ['passed', 'failed', 'skipped']);
  return { passed: count(o.passed, `${at}.passed`), failed: count(o.failed, `${at}.failed`), skipped: count(o.skipped, `${at}.skipped`) };
}

function project(raw: unknown): DemoProject {
  const o = fields(raw, 'project', [
    'schemaVersion',
    'name',
    'summary',
    'datedAt',
    'milestone',
    'sprint',
    'repositories',
    'wiki',
    'workItems',
    'pullRequests',
    'pipelines',
    'runs',
    'team',
  ]);
  if (o.schemaVersion !== 1) fail('schemaVersion', 'expected 1');
  const milestone = fields(o.milestone, 'milestone', ['name', 'due']);
  const sprint = fields(o.sprint, 'sprint', ['name', 'start', 'end']);
  const wiki = fields(o.wiki, 'wiki', ['path']);

  const p: DemoProject = {
    schemaVersion: 1,
    name: text(o.name, 'name', 80),
    summary: text(o.summary, 'summary', 500),
    datedAt: instant(o.datedAt, 'datedAt'),
    milestone: { name: text(milestone.name, 'milestone.name'), due: day(milestone.due, 'milestone.due') },
    sprint: { name: text(sprint.name, 'sprint.name'), start: day(sprint.start, 'sprint.start'), end: day(sprint.end, 'sprint.end') },
    repositories: list(o.repositories, 'repositories', 20, (x, at) => {
      const r = fields(x, at, ['id', 'path']);
      return { id: token(r.id, `${at}.id`, ID), path: relPath(r.path, `${at}.path`) };
    }),
    wiki: { path: relPath(wiki.path, 'wiki.path') },
    workItems: list(o.workItems, 'workItems', 500, (x, at) => {
      const w = fields(x, at, ['id', 'type', 'title', 'state', 'category', 'assignedTo', 'criteria']);
      return {
        id: token(w.id, `${at}.id`, ID),
        type: oneOf(w.type, `${at}.type`, ITEM_TYPES),
        title: text(w.title, `${at}.title`),
        state: text(w.state, `${at}.state`, 40),
        category: oneOf(w.category, `${at}.category`, CATEGORIES),
        assignedTo: nullable(w.assignedTo, `${at}.assignedTo`, (v, a) => text(v, a, 60)),
        criteria: nullable(w.criteria, `${at}.criteria`, (v, a) => token(v, a, PAGE_NAME)),
      };
    }),
    pullRequests: list(o.pullRequests, 'pullRequests', 500, (x, at) => {
      const r = fields(x, at, [
        'id',
        'repository',
        'title',
        'status',
        'review',
        'sourceBranch',
        'targetBranch',
        'createdAt',
        'closedAt',
        'workItems',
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
        workItems: list(r.workItems, `${at}.workItems`, 50, (v, a) => token(v, a, ID)),
        files: list(r.files, `${at}.files`, 50, relPath),
        run: nullable(r.run, `${at}.run`, (v, a) => token(v, a, ID)),
      };
    }),
    pipelines: list(o.pipelines, 'pipelines', 50, (x, at) => {
      const r = fields(x, at, ['id', 'name', 'repository', 'definition']);
      return {
        id: token(r.id, `${at}.id`, ID),
        name: text(r.name, `${at}.name`, 80),
        repository: token(r.repository, `${at}.repository`, ID),
        definition: relPath(r.definition, `${at}.definition`),
      };
    }),
    runs: list(o.runs, 'runs', 1000, (x, at) => {
      const r = fields(x, at, ['id', 'pipeline', 'number', 'result', 'branch', 'commit', 'startedAt', 'finishedAt', 'stages', 'tests']);
      return {
        id: token(r.id, `${at}.id`, ID),
        pipeline: token(r.pipeline, `${at}.pipeline`, ID),
        number: token(r.number, `${at}.number`, RUN_NUMBER),
        result: oneOf(r.result, `${at}.result`, RUN_RESULTS),
        branch: token(r.branch, `${at}.branch`, BRANCH),
        commit: token(r.commit, `${at}.commit`, COMMIT),
        startedAt: instant(r.startedAt, `${at}.startedAt`),
        finishedAt: instant(r.finishedAt, `${at}.finishedAt`),
        stages: list(r.stages, `${at}.stages`, 20, (v, a) => {
          const s = fields(v, a, ['name', 'result']);
          return { name: text(s.name, `${a}.name`, 60), result: oneOf(s.result, `${a}.result`, STAGE_RESULTS) };
        }),
        tests: nullable(r.tests, `${at}.tests`, tests),
      };
    }),
    team: teamReport(o.team, 'team'),
  };

  // Every reference must name something in the file.
  if (p.sprint.end < p.sprint.start) fail('sprint.end', 'is before sprint.start');
  unique(p.repositories.map((r) => r.id), 'repositories');
  unique(p.workItems.map((w) => w.id), 'workItems');
  unique(p.pullRequests.map((r) => r.id), 'pullRequests');
  unique(p.pipelines.map((r) => r.id), 'pipelines');
  unique(p.runs.map((r) => r.id), 'runs');
  const repos = new Set(p.repositories.map((r) => r.id));
  const items = new Set(p.workItems.map((w) => w.id));
  const pipelines = new Set(p.pipelines.map((r) => r.id));
  const runs = new Set(p.runs.map((r) => r.id));
  p.pullRequests.forEach((r, i) => {
    const at = `pullRequests[${i}]`;
    if (!repos.has(r.repository)) fail(`${at}.repository`, `no repository "${r.repository}"`);
    for (const w of r.workItems) if (!items.has(w)) fail(`${at}.workItems`, `no work item "${w}"`);
    if (r.run !== null && !runs.has(r.run)) fail(`${at}.run`, `no run "${r.run}"`);
    if ((r.status === 'active') !== (r.closedAt === null)) fail(`${at}.closedAt`, 'is set exactly when the pull request is not active');
  });
  p.pipelines.forEach((r, i) => {
    if (!repos.has(r.repository)) fail(`pipelines[${i}].repository`, `no repository "${r.repository}"`);
  });
  p.runs.forEach((r, i) => {
    if (!pipelines.has(r.pipeline)) fail(`runs[${i}].pipeline`, `no pipeline "${r.pipeline}"`);
  });
  return p;
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Reads project.json's text. A broken file is refused whole, with the reason. */
export function parseDemoProject(json: string): Parsed<DemoProject> {
  if (json.length > MAX_PROJECT_CHARS) return { ok: false, error: 'project.json is larger than 256 KB' };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { ok: false, error: 'project.json is not valid JSON' };
  }
  try {
    return { ok: true, value: project(raw) };
  } catch (err) {
    if (err instanceof Invalid) return { ok: false, error: `project.json, ${err.message}` };
    throw err;
  }
}

// ——— The demo wiki ———

export interface WikiPage {
  /** The page's name in .order, which is its file name without .md. */
  name: string;
  title: string;
}

/** An Azure DevOps page title: hyphens are spaces, then escapes such as %2D are decoded. */
export function adoTitle(name: string): string {
  const spaced = name.replace(/-/g, ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
}

/** The demo wiki's pages, in the order its .order file gives. The demo wiki is flat: no subfolders. */
export function wikiPages(order: string): Parsed<WikiPage[]> {
  const names = order
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const bad = names.find((n) => !PAGE_NAME.test(n));
  if (bad !== undefined) return { ok: false, error: `wiki/.order names a page that is not a plain file name: "${bad.slice(0, 60)}"` };
  if (new Set(names).size !== names.length) return { ok: false, error: 'wiki/.order names a page twice' };
  return { ok: true, value: names.map((name) => ({ name, title: adoTitle(name) })) };
}

// ——— What the demo panel shows ———

/** Something the panel can ask the extension to open: an opaque id and what to call it. */
export interface Link {
  target: string;
  label: string;
}

export interface ItemView {
  id: string;
  type: string;
  title: string;
  state: string;
  category: Category;
  assignedTo: string | null;
  criteria: Link | null;
  pulls: string[];
}

export interface PullView {
  id: string;
  repository: string;
  title: string;
  status: PullStatus;
  review: Review;
  sourceBranch: string;
  targetBranch: string;
  createdAt: string;
  closedAt: string | null;
  mergedInSprint: boolean;
  items: string[];
  files: Link[];
  run: string | null;
}

export interface PipelineView {
  id: string;
  name: string;
  repository: string;
  definition: Link;
  latest: string | null;
  lastSucceeded: string | null;
}

export interface RunView {
  id: string;
  pipeline: string;
  number: string;
  result: RunResult;
  branch: string;
  commit: string;
  startedAt: string;
  finishedAt: string;
  stages: { name: string; result: StageResult }[];
  tests: DemoTests | null;
  pulls: string[];
}

export interface PlannedCard {
  id: string;
  label: string;
  availability: Availability;
  detail: string;
}

export interface DemoState {
  /** Marks every part of this state as made up. Both sides refuse a demo state without it. */
  source: 'demo';
  name: string;
  summary: string;
  datedAt: string;
  milestone: { name: string; due: string };
  sprint: { name: string; start: string; end: string };
  backlog: { source: 'demo'; done: number; inScope: number; byCategory: { category: Category; count: number }[]; items: ItemView[]; removed: ItemView[] };
  wiki: { source: 'demo'; pages: Link[] };
  pulls: { source: 'demo'; open: number; awaiting: number; merged: number; items: PullView[] };
  pipelines: { source: 'demo'; failing: number; items: PipelineView[]; runs: RunView[] };
  team: { source: 'demo'; report: TeamReport };
  planned: PlannedCard[];
}

/** What an opaque id opens: a wiki page in the preview, or a file read-only. Paths are inside the demo folder. */
export interface DemoTarget {
  kind: 'page' | 'file';
  path: string;
}

export interface DemoBuild {
  state: DemoState;
  targets: ReadonlyMap<string, DemoTarget>;
}

export const TARGET_ID = /^[gf]\d{1,4}$/;

const RISKS: PlannedCard = {
  id: 'risks',
  label: 'Risks',
  availability: 'unavailable',
  detail: 'Risks and issues, each linked to where it is recorded.',
};

/** Builds the panel's state from the data file and the wiki's pages. Throws Invalid if they do not fit together. */
export function demoState(p: DemoProject, pages: readonly WikiPage[]): DemoBuild {
  const targets = new Map<string, DemoTarget>();
  const byPath = new Map<string, string>();
  const link = (kind: DemoTarget['kind'], path: string, label: string): Link => {
    let id = byPath.get(path);
    if (id === undefined) {
      id = `${kind === 'page' ? 'g' : 'f'}${targets.size}`;
      targets.set(id, { kind, path });
      byPath.set(path, id);
    }
    return { target: id, label };
  };
  const repoPath = new Map(p.repositories.map((r) => [r.id, r.path]));
  const inRepo = (repo: string, file: string) => `${repoPath.get(repo)}/${file}`;

  const wiki = pages.map((page) => link('page', `${p.wiki.path}/${page.name}.md`, page.title));
  const pageByName = new Map(pages.map((page, i) => [page.name, wiki[i]!]));

  const pullsOf = (item: string) => p.pullRequests.filter((r) => r.workItems.includes(item)).map((r) => r.id);
  const itemView = (w: DemoProject['workItems'][number], i: number): ItemView => {
    let criteria: Link | null = null;
    if (w.criteria !== null) {
      criteria = pageByName.get(w.criteria) ?? fail(`workItems[${i}].criteria`, `no wiki page "${w.criteria}" in wiki/.order`);
    }
    return { id: w.id, type: w.type, title: w.title, state: w.state, category: w.category, assignedTo: w.assignedTo, criteria, pulls: pullsOf(w.id) };
  };
  const all = p.workItems.map(itemView);
  const items = all.filter((w) => w.category !== 'removed');
  const removed = all.filter((w) => w.category === 'removed');

  const inSprint = (at: string) => {
    const d = at.slice(0, 10);
    return d >= p.sprint.start && d <= p.sprint.end;
  };
  const pulls = p.pullRequests.map(
    (r): PullView => ({
      id: r.id,
      repository: r.repository,
      title: r.title,
      status: r.status,
      review: r.review,
      sourceBranch: r.sourceBranch,
      targetBranch: r.targetBranch,
      createdAt: r.createdAt,
      closedAt: r.closedAt,
      mergedInSprint: r.status === 'completed' && r.closedAt !== null && inSprint(r.closedAt),
      items: r.workItems,
      files: r.files.map((f) => link('file', inRepo(r.repository, f), `${r.repository}/${f}`)),
      run: r.run,
    }),
  );

  const newestFirst = [...p.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const runs = newestFirst.map(
    (r): RunView => ({
      ...r,
      stages: r.stages.map((s) => ({ ...s })),
      tests: r.tests && { ...r.tests },
      pulls: p.pullRequests.filter((pr) => pr.run === r.id).map((pr) => pr.id),
    }),
  );
  const pipelines = p.pipelines.map(
    (d): PipelineView => ({
      id: d.id,
      name: d.name,
      repository: d.repository,
      definition: link('file', inRepo(d.repository, d.definition), `${d.repository}/${d.definition}`),
      latest: newestFirst.find((r) => r.pipeline === d.id)?.id ?? null,
      lastSucceeded: newestFirst.find((r) => r.pipeline === d.id && r.result === 'succeeded')?.id ?? null,
    }),
  );
  const resultOf = new Map(p.runs.map((r) => [r.id, r.result]));

  return {
    targets,
    state: {
      source: 'demo',
      name: p.name,
      summary: p.summary,
      datedAt: p.datedAt,
      milestone: { ...p.milestone },
      sprint: { ...p.sprint },
      backlog: {
        source: 'demo',
        done: items.filter((w) => w.category === 'completed').length,
        inScope: items.length,
        byCategory: CATEGORIES.filter((c) => c !== 'removed').map((category) => ({
          category,
          count: items.filter((w) => w.category === category).length,
        })),
        items,
        removed,
      },
      wiki: { source: 'demo', pages: wiki },
      pulls: {
        source: 'demo',
        open: pulls.filter((r) => r.status === 'active').length,
        awaiting: pulls.filter((r) => r.status === 'active' && r.review === 'awaiting').length,
        merged: pulls.filter((r) => r.mergedInSprint).length,
        items: pulls,
      },
      pipelines: {
        source: 'demo',
        failing: pipelines.filter((d) => d.latest !== null && resultOf.get(d.latest) === 'failed').length,
        items: pipelines,
        runs,
      },
      team: { source: 'demo', report: p.team },
      planned: [RISKS, ...SECTIONS.filter((s) => s.id === 'quality' || s.id === 'graph')].map(({ id, label, availability, detail }) => ({
        id,
        label,
        availability,
        detail,
      })),
    },
  };
}
