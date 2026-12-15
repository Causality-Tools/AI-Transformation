import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Invalid, relPath } from '../src/studio/check.mts';
import {
  DEMO_FOLDER,
  TARGET_ID,
  demoState,
  parseDemoProject,
  wikiPages,
  type DemoProject,
  type DemoState,
  type WikiPage,
} from '../src/studio/demo.mts';
import { overviewState } from '../src/studio/overview.mts';
import { PROTOCOL_VERSION, parseFromDemo, parseToDemo, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = join(ROOT, DEMO_FOLDER);
const JSON_TEXT = readFileSync(join(DEMO, 'project.json'), 'utf8');
const ORDER = readFileSync(join(DEMO, 'wiki', '.order'), 'utf8');

function shipped(): { project: DemoProject; pages: WikiPage[] } {
  const project = parseDemoProject(JSON_TEXT);
  const pages = wikiPages(ORDER);
  assert.ok(project.ok, project.ok ? '' : project.error);
  assert.ok(pages.ok, pages.ok ? '' : pages.error);
  return { project: project.value, pages: pages.value };
}

/** The shipped data with one change, as project.json text. */
function changed(change: (raw: any) => void): string {
  const raw = JSON.parse(JSON_TEXT);
  change(raw);
  return JSON.stringify(raw);
}

test('demo: the shipped data loads, and every page and file it offers is in the demo folder', () => {
  const { project, pages } = shipped();
  const { state, targets } = demoState(project, pages);
  assert.equal(state.name, 'Project Atlas');
  assert.deepEqual(
    state.wiki.pages.map((p) => p.label),
    ['Home', 'Architecture', 'Decisions', 'Booking a repair', 'Tracking a repair', 'Cancelling a booking'],
  );
  assert.ok(targets.size > pages.length, 'no files offered');
  for (const [id, target] of targets) {
    assert.match(id, TARGET_ID);
    assert.equal(id[0], target.kind === 'page' ? 'g' : 'f');
    assert.equal(relPath(target.path, id), target.path);
    assert.ok(existsSync(join(DEMO, target.path)), `${target.path} is missing`);
  }
  assert.ok(!JSON.stringify(state).includes(ROOT), 'a folder path reached the panel');
});

test('demo: every file of the demo says it is made up, so it still does when opened on its own', () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name !== '.order') files.push(full);
    }
  };
  walk(DEMO);
  assert.ok(files.length >= 17, `only ${files.length} files`);
  for (const file of files) assert.match(readFileSync(file, 'utf8'), /made[- ]up/i, file.slice(DEMO.length));
});

test('demo: each number is counted from the list its card opens, by its definition', () => {
  const { project, pages } = shipped();
  const { backlog, pulls, pipelines } = demoState(project, pages).state;

  assert.deepEqual([backlog.done, backlog.inScope, backlog.removed.length], [9, 14, 1]);
  assert.equal(backlog.done, backlog.items.filter((w) => w.category === 'completed').length);
  assert.equal(backlog.inScope, backlog.items.length);
  assert.ok(backlog.items.every((w) => w.category !== 'removed'));
  assert.equal(backlog.byCategory.reduce((sum, c) => sum + c.count, 0), backlog.inScope);

  assert.deepEqual([pulls.open, pulls.awaiting, pulls.merged], [2, 1, 6]);
  assert.equal(pulls.open, pulls.items.filter((r) => r.status === 'active').length);
  assert.equal(pulls.awaiting, pulls.items.filter((r) => r.status === 'active' && r.review === 'awaiting').length);
  assert.equal(pulls.merged, pulls.items.filter((r) => r.mergedInSprint).length);
  for (const r of pulls.items) {
    const inSprint = r.closedAt !== null && r.closedAt.slice(0, 10) >= '2026-12-01' && r.closedAt.slice(0, 10) <= '2026-12-14';
    assert.equal(r.mergedInSprint, r.status === 'completed' && inSprint, `!${r.id}`);
  }

  assert.equal(pipelines.failing, 1);
  for (const d of pipelines.items) {
    const runs = pipelines.runs.filter((r) => r.pipeline === d.id);
    const newest = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    assert.equal(d.latest, newest[0]?.id ?? null, d.id);
    assert.equal(d.lastSucceeded, newest.find((r) => r.result === 'succeeded')?.id ?? null, d.id);
  }
  assert.deepEqual(
    pipelines.items.map((d) => [d.id, d.latest, d.lastSucceeded]),
    [
      ['frontend-ci', '324', '324'],
      ['backend-ci', '211', '210'],
    ],
  );
  assert.equal(
    pipelines.failing,
    pipelines.items.filter((d) => pipelines.runs.find((r) => r.id === d.latest)?.result === 'failed').length,
  );
});

test('demo: links between items, pull requests and runs go both ways', () => {
  const { project, pages } = shipped();
  const { backlog, pulls, pipelines } = demoState(project, pages).state;
  const item = backlog.items.find((w) => w.id === '1204')!;
  assert.deepEqual(item.pulls, ['44', '19']);
  assert.equal(item.criteria?.label, 'Tracking a repair');
  const pull = pulls.items.find((r) => r.id === '19')!;
  assert.deepEqual(pull.files.map((f) => f.label), ['backend/src/repairs/status.py']);
  assert.deepEqual(pipelines.runs.find((r) => r.id === '211')?.pulls, ['19']);
});

test('demo: a project with nothing in it shows zeros and empty lists, not errors', () => {
  const empty = parseDemoProject(
    changed((raw) => {
      raw.workItems = [];
      raw.pullRequests = [];
      raw.pipelines = [];
      raw.runs = [];
    }),
  );
  assert.ok(empty.ok);
  const { state } = demoState(empty.value, []);
  assert.deepEqual([state.backlog.done, state.backlog.inScope, state.pulls.open, state.pulls.merged, state.pipelines.failing], [0, 0, 0, 0, 0]);
  assert.deepEqual([state.backlog.items, state.wiki.pages, state.pulls.items, state.pipelines.items], [[], [], [], []]);
});

test('demo: broken data is refused whole, naming where it broke', () => {
  const cases: [string, string, RegExp][] = [
    ['not JSON', '{"schemaVersion": 1,', /not valid JSON/],
    ['missing field', changed((r) => delete r.name), /missing field "name"/],
    ['extra field', changed((r) => (r.workItems[0].secret = 'x')), /workItems\[0\]: unexpected field "secret"/],
    ['another schema', changed((r) => (r.schemaVersion = 2)), /schemaVersion/],
    ['a path out of the folder', changed((r) => (r.repositories[0].path = '../outside')), /repositories\[0\]\.path/],
    ['an absolute path', changed((r) => (r.wiki.path = '/etc')), /wiki\.path/],
    ['a URL', changed((r) => (r.pullRequests[0].files = ['https://dev.example.com/x'])), /pullRequests\[0\]\.files\[0\]/],
    ['a backslash', changed((r) => (r.pipelines[0].definition = 'ci\\build.yml')), /pipelines\[0\]\.definition/],
    ['a Windows drive', changed((r) => (r.pipelines[0].definition = 'C:/build.yml')), /pipelines\[0\]\.definition/],
    ['an escape', changed((r) => (r.pullRequests[0].files = ['%2e%2e/x'])), /pullRequests\[0\]\.files\[0\]/],
    ['an unknown repository', changed((r) => (r.pullRequests[0].repository = 'nowhere')), /no repository "nowhere"/],
    ['an unknown work item', changed((r) => (r.pullRequests[1].workItems = ['9999'])), /no work item "9999"/],
    ['an unknown run', changed((r) => (r.pullRequests[1].run = '999')), /no run "999"/],
    ['an unknown pipeline', changed((r) => (r.runs[0].pipeline = 'nightly')), /no pipeline "nightly"/],
    ['a repeated id', changed((r) => (r.workItems[1].id = r.workItems[0].id)), /"1201" appears twice/],
    ['an unknown category', changed((r) => (r.workItems[0].category = 'done')), /workItems\[0\]\.category/],
    ['a time without a zone', changed((r) => (r.datedAt = '2026-12-14T09:30:00')), /datedAt/],
    ['an open pull request with a close time', changed((r) => (r.pullRequests[7].closedAt = '2026-12-13T10:00:00Z')), /closedAt/],
    ['a sprint that ends before it starts', changed((r) => (r.sprint.end = '2026-11-01')), /sprint\.end/],
    ['a negative test count', changed((r) => (r.runs[0].tests.failed = -1)), /runs\[0\]\.tests\.failed/],
    ['a rating off the scale', changed((r) => (r.team.people[0].skill = 6)), /people\[0\]\.skill/],
    ['a bad commit', changed((r) => (r.runs[0].commit = 'main; rm -rf /')), /runs\[0\]\.commit/],
  ];
  for (const [what, json, reason] of cases) {
    const parsed = parseDemoProject(json);
    assert.equal(parsed.ok, false, `${what} was accepted`);
    if (!parsed.ok) assert.match(parsed.error, reason, what);
  }
  assert.match((parseDemoProject(' '.repeat(300 * 1024)) as { error: string }).error, /larger than 256 KB/);
});

test('demo: the wiki must hold every page the data names, as plain file names', () => {
  const { project } = shipped();
  const short = wikiPages('Home\nArchitecture\n');
  assert.ok(short.ok);
  assert.throws(() => demoState(project, short.value), (err) => err instanceof Invalid && /no wiki page "Booking-a-repair"/.test(err.message));
  for (const order of ['Home\n../secret\n', 'Home\nsub/page\n', 'Home\nHome\n']) {
    assert.equal(wikiPages(order).ok, false, JSON.stringify(order));
  }
  const escaped = wikiPages('Dash-%2D-Page\r\n\r\n');
  assert.deepEqual(escaped.ok && escaped.value, [{ name: 'Dash-%2D-Page', title: 'Dash - Page' }]);
});

// ——— The messages ———

const v = PROTOCOL_VERSION;

function stateMessage(): { v: number; requestId: string; type: 'demo.state'; payload: DemoState } {
  const { project, pages } = shipped();
  return { v, requestId: 'demo-1', type: 'demo.state', payload: demoState(project, pages).state };
}

test('protocol: the demo panel takes the state the extension built, well inside the size limit', () => {
  const message = stateMessage();
  assert.ok(JSON.stringify(message).length < 48 * 1024, 'the demo state is close to the 64 KB message limit');
  assert.deepEqual(parseToDemo(message), message);
  const error = { v, requestId: 'demo-2', type: 'demo.error', payload: { message: 'project.json is not valid JSON' } };
  assert.deepEqual(parseToDemo(error), error);
});

test('protocol: a demo state with any part not marked as demo data is refused', () => {
  for (const unmark of [
    (s: any) => (s.source = 'live'),
    (s: any) => (s.backlog.source = 'live'),
    (s: any) => (s.wiki.source = 'live'),
    (s: any) => (s.pulls.source = 'live'),
    (s: any) => delete s.pipelines.source,
    (s: any) => (s.team.source = 'live'),
  ]) {
    const message = stateMessage();
    unmark(message.payload);
    assert.equal(parseToDemo(message), undefined, unmark.toString());
  }
});

test('protocol: the demo panel refuses anything else, and neither panel takes the other’s state', () => {
  const message = stateMessage();
  const bad: unknown[] = [
    { ...message, type: 'overview.state' },
    { ...message, extra: 1 },
    { ...message, payload: { ...message.payload, extra: 1 } },
    { ...message, payload: { ...message.payload, wiki: { source: 'demo', pages: [{ target: '../Home.md', label: 'Home' }] } } },
    { ...message, payload: { ...message.payload, datedAt: 'today' } },
    { v, requestId: 'demo-2', type: 'demo.error', payload: { message: '' } },
    { v, requestId: 'demo-2', type: 'demo.error', payload: { message: 'x', stack: 'y' } },
    { v, requestId: 'demo-2', type: 'command.run', payload: {} },
  ];
  for (const raw of bad) assert.equal(parseToDemo(raw), undefined, JSON.stringify(raw).slice(0, 100));

  assert.equal(parseToWebview(message), undefined, 'the Overview took a demo state');
  const overview = { v, requestId: 'state-1', type: 'overview.state', payload: overviewState({ wikis: [], workspace: 'demo', observedAt: undefined, look: 'dark' }) };
  assert.ok(parseToWebview(overview));
  assert.equal(parseToDemo(overview), undefined, 'the demo took the Overview’s state');
});

test('protocol: from the demo panel, only ready, retry and opening an offered id', () => {
  assert.deepEqual(parseFromDemo({ v, requestId: 'r1', type: 'demo.ready' }), { v, requestId: 'r1', type: 'demo.ready' });
  assert.ok(parseFromDemo({ v, requestId: 'r2', type: 'demo.retry' }));
  assert.deepEqual(parseFromDemo({ v, requestId: 'r3', type: 'demo.open', payload: { target: 'f12' } }), {
    v,
    requestId: 'r3',
    type: 'demo.open',
    payload: { target: 'f12' },
  });
  const rejected: unknown[] = [
    { v, requestId: 'r', type: 'demo.open', payload: { target: 'repos/backend/src/bookings/api.py' } },
    { v, requestId: 'r', type: 'demo.open', payload: { target: '../../project.json' } },
    { v, requestId: 'r', type: 'demo.open', payload: { target: 'w0' } },
    { v, requestId: 'r', type: 'demo.open', payload: { target: 'g12345' } },
    { v, requestId: 'r', type: 'demo.open', payload: { target: 'g1', path: 'x' } },
    { v, requestId: 'r', type: 'demo.open', payload: { url: 'https://example.com' } },
    { v, requestId: 'r', type: 'demo.ready', payload: {} },
    { v, requestId: 'r', type: 'wiki.open', payload: { wikiId: 'w0' } },
    { v, requestId: 'r', type: 'demo.show' },
  ];
  for (const raw of rejected) assert.equal(parseFromDemo(raw), undefined, JSON.stringify(raw));
  // The Overview may ask for the demo, and nothing more about it.
  assert.ok(parseToExtension({ v, requestId: 'r', type: 'demo.show' }));
  assert.equal(parseToExtension({ v, requestId: 'r', type: 'demo.open', payload: { target: 'g1' } }), undefined);
});
