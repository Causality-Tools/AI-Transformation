// Renders the webviews to HTML in Node, with React's own server renderer, from the same sources the panels load.
// esbuild, already used for the build, bundles them for the test; nothing new is installed.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { DEMO_FOLDER, demoState, parseDemoProject, wikiPages, type DemoState } from '../src/studio/demo.mts';
import { counted, type BacklogState, type ItemState } from '../src/studio/backlog.mts';
import { homeState } from '../src/studio/home.mts';
import { overviewState } from '../src/studio/overview.mts';
import type { SetupState } from '../src/studio/setup.mts';
import { CAUTION, type ReportRow, type ReportState, type TeamState } from '../src/studio/team.mts';
import { countedPipelines, type Pipeline, type PipelinesState, type Run, type RunState } from '../src/studio/pipelines.mts';
import { countedPulls, type Pull, type PullState, type PullsState } from '../src/studio/pulls.mts';
import type { ClaudeState } from '../src/studio/claude.mts';
import type { SkillsState } from '../src/studio/skills.mts';
import { PROTOCOL_VERSION, parseToWebview } from '../src/studio/protocol.mts';
import { SPRINT } from './fakeProvider.mts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = mkdtempSync(join(tmpdir(), 'ai-transformation-render-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const bundled = await build({
  stdin: {
    contents: [
      "export { App, PLACES as overviewPlaces, deeper, savedFolds, savedTrail as savedScreens } from './webview/overview/App.tsx';",
      "export { Demo, PLACES as demoPlaces, savedTrail } from './webview/demo/Demo.tsx';",
      "export { Home } from './webview/home/Home.tsx';",
      "export { createElement } from 'react';",
      "export { renderToStaticMarkup } from 'react-dom/server';",
    ].join('\n'),
    resolveDir: ROOT,
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  jsx: 'automatic',
  write: false,
  logLevel: 'silent',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const file = join(scratch, 'webviews.cjs');
writeFileSync(file, bundled.outputFiles[0]!.text);
const ui = createRequire(import.meta.url)(file);

/** The page as text: React's markers between text pieces removed, so sentences read whole. */
function render(component: unknown, props: Record<string, unknown>): string {
  return ui.renderToStaticMarkup(ui.createElement(component, { post: () => {}, ...props })).replace(/<!-- -->/g, '');
}

function shipped(): DemoState {
  const project = parseDemoProject(readFileSync(join(ROOT, DEMO_FOLDER, 'project.json'), 'utf8'));
  const pages = wikiPages(readFileSync(join(ROOT, DEMO_FOLDER, 'wiki', '.order'), 'utf8'));
  assert.ok(project.ok && pages.ok);
  return demoState(project.value, pages.value).state;
}

const count = (html: string, text: string) => html.split(text).length - 1;
const BANNER = 'Everything here is made up';

test('render: the demo says it is a demo in its title, its banner and on every card', () => {
  const html = render(ui.Demo, { initial: { kind: 'state', state: shipped() } });
  assert.ok(html.includes('<h1 tabindex="-1">Project Atlas</h1>'), 'no project title');
  assert.ok(html.includes(`<strong>Demo project.</strong> ${BANNER} and dated`), 'no banner');
  const live = count(html, '<section class="card');
  const planned = count(html, '<section class="card card-planned"');
  assert.equal(live - planned, 5, 'expected five cards with data');
  assert.equal(count(html, 'Demo data, made up · dated'), 5, 'a card with data is not labelled as demo data');
  assert.equal(count(html, 'class="pill pill-demo"'), 5);
  assert.equal(planned, 1, 'what is planned is on one card');
  for (const label of ['Risks', 'Quality', 'Project Graph']) assert.ok(html.includes(`<span class="row-title">${label}`), label);
  assert.ok(html.includes('<span class="metric-value">9</span><span class="metric-label">of 14 items done</span>'));
  assert.ok(html.includes('<span class="metric-value">2</span><span class="metric-label">open</span>'));
  assert.ok(html.includes('1 awaiting review · 6 merged this sprint'));
  assert.ok(html.includes('<span class="metric-value">1</span><span class="metric-label">of 2 pipelines failed on the latest run</span>'));
  assert.ok(!/https?:\/\//.test(html), 'the demo shows a web address');
});

test('render: the demo reopens on the screen the reader left, and ignores a saved screen it cannot use', () => {
  const state = shipped();
  const trail = ui.savedTrail([{ kind: 'home' }, { kind: 'pulls' }, { kind: 'pull', id: '19' }]);
  assert.equal(trail?.length, 3);
  const html = render(ui.Demo, { initial: { kind: 'state', state }, saved: trail });
  assert.ok(html.includes('Pull request !19: Repair status endpoint'), 'not back on the pull request');
  assert.ok(html.includes('aria-label="Where you are"'), 'no way back');
  const gone = render(ui.Demo, { initial: { kind: 'state', state }, saved: ui.savedTrail([{ kind: 'home' }, { kind: 'item', id: '9999' }]) });
  assert.ok(gone.includes('No such work item'), 'a vanished item is not said plainly');
  for (const bad of [undefined, 'home', [], [{ kind: 'pulls' }], [{ kind: 'home' }, { kind: 'pull' }], [{ kind: 'home' }, { kind: 'file', id: 'x' }], [{ kind: 'home' }, { kind: 'run', id: '../x' }]]) {
    assert.equal(ui.savedTrail(bad), undefined, JSON.stringify(bad));
  }
});

test('render: a demo whose data could not be read says why and offers Retry, still marked as the demo', () => {
  const html = render(ui.Demo, { initial: { kind: 'error', message: 'project.json is not valid JSON' } });
  assert.ok(html.includes('role="alert"'));
  assert.ok(html.includes('The demo data could not be read'));
  assert.ok(html.includes('project.json is not valid JSON'));
  assert.ok(html.includes('>Retry</button>'));
  assert.ok(html.includes(BANNER));
  assert.ok(!html.includes('metric-value'), 'numbers shown without data');
});

test('render: the demo shows it is reading, then empty lists plainly', () => {
  const loading = render(ui.Demo, {});
  assert.ok(loading.includes('aria-busy="true"') && loading.includes('Reading the demo data'));
  assert.ok(loading.includes(BANNER));

  const whole = JSON.parse(readFileSync(join(ROOT, DEMO_FOLDER, 'project.json'), 'utf8'));
  const empty = parseDemoProject(
    JSON.stringify({
      ...whole,
      team: { ...whole.team, people: [] },
      workItems: [],
      pullRequests: [],
      pipelines: [],
      runs: [],
    }),
  );
  assert.ok(empty.ok);
  const html = render(ui.Demo, { initial: { kind: 'state', state: demoState(empty.value, []).state } });
  for (const text of ['No items in this sprint.', 'No pull requests.', 'No pipelines.', 'The demo wiki has no pages.', 'The report names nobody.']) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(!html.includes('metric-value'));
});

test('render: cards stand in fixed columns, and each is shown once however many there is room for', () => {
  for (const places of [ui.overviewPlaces, ui.demoPlaces]) {
    assert.deepEqual([places.two.length, places.three.length], [2, 3]);
    assert.deepEqual([...places.two.flat()].sort(), [...places.three.flat()].sort());
  }
  const html = render(ui.App, { initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark' }) });
  assert.equal(count(html, 'class="column"'), 3);
  // The order on the page, which is the keyboard's too: down one column, then the next.
  const shown = [...html.matchAll(/<section class="card[^"]*" aria-labelledby="card-(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(shown, ui.overviewPlaces.three.flat());
});

test('render: each page of the Studio shows its feature alone, and the Overview’s cards only on the Overview', () => {
  const state = overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark' });
  const cards = (html: string) => [...html.matchAll(/aria-labelledby="(card-\w+|screen-title)"/g)].map((m) => m[1]);
  const page = (kind: string) => render(ui.App, { initial: state, saved: ui.savedScreens([{ kind }]) });
  assert.deepEqual(cards(page('overview')), ui.overviewPlaces.three.flat().map((c: string) => `card-${c}`));
  // Signed out, a feature's page shows what its card shows, such as the way to sign in; the rest is never there.
  for (const kind of ['repositories', 'backlog', 'pulls', 'pipelines', 'claude', 'team']) {
    const html = page(kind);
    assert.deepEqual(cards(html), [`card-${kind}`], kind);
    assert.ok(!html.includes('class="column"') && !html.includes('class="notice"') && !html.includes('class="crumbs"'), kind);
  }
  assert.deepEqual(cards(page('skills')), ['screen-title']);
  const out = overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', backlog: { status: 'signedOut', source: 'made up', note: null } });
  assert.ok(render(ui.App, { initial: out, saved: ui.savedScreens([{ kind: 'backlog' }]) }).includes('>Connect</button>'));
});

test('render: the Claude page lists what Claude is told, by where it comes from, each to open and most to delete', () => {
  const f = (id: string, group: string, kind: string, name: string, more: Record<string, unknown> = {}) => ({ id: id.repeat(16), group, kind, name, description: null, when: 'always', by: null, of: null, canDelete: true, ...more });
  const told = {
    status: 'ready' as const,
    open: true,
    cut: false,
    files: [
      f('a', 'organisation', 'instructions', 'CLAUDE.md', { canDelete: false }),
      f('b', 'workspace', 'instructions', 'CLAUDE.md'),
      f('c', 'workspace', 'imported', 'docs/guide.md', { by: 'CLAUDE.md' }),
      f('d', 'workspace', 'instructions', 'backend/CLAUDE.md', { when: 'folder' }),
      f('e', 'memory', 'index', 'MEMORY.md'),
      f('f', 'memory', 'memory', 'role.md', { when: 'needed', description: 'The person is a product owner.' }),
    ],
  };
  const state = overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', told: told as never });
  const html = render(ui.App, { initial: state, saved: ui.savedScreens([{ kind: 'claude' }]) });
  for (const text of [
    'What Claude is told',
    'Your organisation (1)',
    'You, in every project (0)',
    'None of your own.',
    'Folders above this one (0)',
    'This workspace (3)',
    'Claude’s memory of this workspace (2)',
    'Pulled in by CLAUDE.md',
    'When it works in that folder',
    'Always: the first 200 lines',
    'The person is a product owner.',
    'Show Agent Skills',
  ])
    assert.ok(html.includes(text), text);
  assert.equal(count(html, '>Open<'), 6);
  assert.equal(count(html, '>Delete<'), 5);
  assert.ok(!html.includes('/made/up'));
  // Only on the Claude page: the Overview's card stays as it was.
  assert.ok(!render(ui.App, { initial: state, saved: ui.savedScreens([{ kind: 'overview' }]) }).includes('What Claude is told'));
});

test('render: a trail starts at a page and stays inside it, so the way back leads to the feature and not the cards', () => {
  const at = { kind: 'overview' };
  const item = { kind: 'item', id: 11 };
  const pull = { kind: 'pull', key: 'p0-41' };
  // Opened from a card on the Overview, a thing is shown inside its own feature.
  assert.deepEqual(ui.deeper([at], item), [{ kind: 'backlog' }, item]);
  assert.deepEqual(ui.deeper([at], { kind: 'report', report: '2026-12-15-2105' }), [{ kind: 'team' }, { kind: 'report', report: '2026-12-15-2105' }]);
  assert.deepEqual(ui.deeper([{ kind: 'pulls' }, pull], item), [{ kind: 'pulls' }, pull, item]);
  // Kept from before, when every trail started at the Overview's cards.
  assert.deepEqual(ui.savedScreens([at, { kind: 'skills' }]), [{ kind: 'skills' }]);
  assert.deepEqual(ui.savedScreens([at, pull]), [{ kind: 'pulls' }, pull]);
  assert.deepEqual(ui.savedScreens([at]), [at]);
  for (const bad of [[item], [{ kind: 'backlog' }, { kind: 'pulls' }], [{ kind: 'wiki' }]]) assert.equal(ui.savedScreens(bad), undefined, JSON.stringify(bad));
});

test('render: the workspace Overview shows no demo data, only the way to it', () => {
  const state = overviewState({
    wikis: [{ kind: 'ado', dir: '/made/up/wiki', label: 'wiki', pages: 3, home: '/made/up/wiki/Home.md' }],
    workspace: 'made-up',
    observedAt: new Date('2026-12-14T12:00:00Z'),
    look: 'light',
  });
  const html = render(ui.App, { initial: state });
  assert.ok(html.includes('>Open the demo project</button>'));
  for (const text of ['Demo data', 'made up', 'pill-demo', 'Project Atlas']) assert.ok(!html.includes(text), text);
  assert.ok(html.includes('<span class="metric-value">3</span>'));
});

const WIKI = { kind: 'github', dir: '/made/up/wiki', label: 'made-up-wiki', pages: 1, home: '/made/up/wiki/Home.md' } as const;
const home = (setup: SetupState, wikis = [WIKI], workspace: string | undefined = 'made-up') =>
  render(ui.Home, { initial: homeState({ workspace, wikis, setup }) });
const DONE: SetupState = { status: 'done', canUndo: true, fresh: false, note: null };

test('render: Home offers Complete Setup and says what it changes, until it is done', () => {
  const changes = ['Use our colours, light or dark to match your computer, in place of Monokai. You can pick light or dark yourself on the Overview.'];
  const pending = home({ status: 'pending', changes, problem: null });
  assert.ok(pending.includes('>Complete Setup</button>'));
  assert.ok(pending.includes(`<li>${changes[0]}</li>`), 'the change is not named before the click');
  assert.ok(pending.includes('You can undo it.'));
  assert.ok(!pending.includes('role="alert"'));

  const failed = home({ status: 'pending', changes, problem: 'VS Code would not save the settings' });
  assert.ok(/role="alert">VS Code would not save the settings</.test(failed) && failed.includes('>Complete Setup</button>'));

  const fresh = home({ status: 'done', canUndo: true, fresh: true, note: null });
  assert.ok(fresh.includes('Setup is complete') && fresh.includes('>Undo Setup</button>') && !fresh.includes('Complete Setup<'));

  const later = home(DONE);
  for (const text of ['Setup is complete', 'Complete Setup', 'Undo Setup']) assert.ok(!later.includes(text), text);
});

test('render: Home shows the mark and the ways in, with no folder path', () => {
  const html = home(DONE);
  assert.ok(html.includes('<h1>Causality Tools</h1>') && html.includes('class="home-mark"'));
  for (const title of ['Overview', 'Demo project', 'made-up-wiki']) assert.ok(html.includes(`<span class="way-title">${title}</span>`), title);
  assert.ok(html.includes('GitHub wiki, 1 page<'));
  assert.ok(!html.includes('/made/up') && !html.includes('Open a folder') && !html.includes('All wikis'));

  const many = home(DONE, Array.from({ length: 7 }, () => WIKI));
  assert.equal(count(many, '>made-up-wiki<'), 4);
  assert.ok(many.includes('7 in this workspace, in the side bar.'));

  const empty = render(ui.Home, { initial: homeState({ workspace: undefined, wikis: [], setup: DONE }) });
  assert.ok(empty.includes('>Open a folder<'), 'an empty window has no way to open a folder');
  assert.ok(!empty.includes('>Overview<'), 'an empty window offers an Overview of nothing');
});

test('render: the Overview offers Light, Dark and Match computer, with the one in use marked', () => {
  const view = (look: Parameters<typeof overviewState>[0]['look']) =>
    render(ui.App, { initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look }) });
  const pressed = (html: string) => [...html.matchAll(/aria-pressed="(true|false)">([^<]+)</g)].filter((m) => m[1] === 'true').map((m) => m[2]);
  for (const [look, label] of [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Match computer']] as const) {
    assert.equal(count(view(look), 'class="look-choice"'), 3);
    assert.deepEqual(pressed(view(look)), [label]);
  }
  assert.deepEqual(pressed(view('other')), [], 'a theme that is not ours is shown as one of ours');
  assert.equal(count(view(null), 'look-choice'), 0, 'high contrast is offered a switch');
});

test('render: the Overview names the project, and each repository says where it stands', () => {
  const row = { id: 'r0', label: 'frontend', status: 'ready', required: true, branch: 'main', commit: '1c8e2a70', changes: 0, conflicts: 0, ahead: 0, behind: 0 } as const;
  const view = (over: Partial<Parameters<typeof overviewState>[0]> = {}) =>
    render(ui.App, { initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', ...over }) });
  const html = view({
    project: { status: 'ready', name: 'Project Atlas', classification: 'client-confidential', backlog: 'azure' },
    repositories: {
      status: 'ready',
      observedAt: '2026-12-15T12:00:00.000Z',
      from: 'project',
      items: [
        row,
        { ...row, id: 'r1', label: 'backend', changes: 1, ahead: 2, behind: 3 },
        { ...row, id: 'r2', label: 'loose', branch: null, ahead: null, behind: null },
        { ...row, id: 'r3', label: 'tools', status: 'missing', required: false },
        { ...row, id: 'r4', label: 'wrong', status: 'different' },
      ],
    },
  });
  for (const text of [
    '>Project Atlas</h1>',
    'Client confidential · made-up',
    '<span class="metric-value">1</span><span class="metric-label">of 3 repositories have uncommitted changes</span>',
    'Nothing uncommitted · level with the server',
    '<strong>1 uncommitted file</strong> · 2 to push, 3 to pull',
    'No branch checked out · at <code>1c8e2a70</code>',
    'follows no branch on the server',
    'Not on this computer yet (optional)',
    'Its folder holds a different repository',
    'opening this does not fetch',
  ]) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('No project file here'));
  assert.ok(view().includes('No project file here'));
  assert.ok(view({ project: { status: 'invalid', problems: 2 } }).includes('The project file has 2 problems'));
  assert.ok(view({ repositories: { status: 'off', observedAt: null, from: 'window', items: [] } }).includes('Git support is off'));
});

const DETAIL = { ...SPRINT.items[0]!, iteration: 'Atlas\\Sprint 12', area: 'Atlas', tags: ['api'], parent: 7, changedAt: '2026-12-15T09:00:00.000Z', description: 'First line\nSecond <b>line</b>', criteria: '', cut: false };

test('render: the Backlog card says where it stands, and only a reading shows numbers', async () => {
  const view = (backlog: BacklogState) => render(ui.App, { initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', backlog }) });
  const source = 'Azure DevOps, Atlas';
  const ready = { status: 'ready', source, observedAt: '2026-12-15T12:00:00.000Z', refreshing: false, outOfDate: null, ...counted(SPRINT) } as const;

  assert.ok(view({ status: 'absent', why: 'notListed' }).includes('names no backlog'));
  const out = view({ status: 'signedOut', source, note: 'Signing in was cancelled.' });
  assert.ok(out.includes('>Connect</button>') && out.includes('Signing in was cancelled.') && out.includes('never changed'));
  const denied = view({ status: 'failed', source, failure: 'denied', message: 'No access.' });
  assert.ok(denied.includes('No access.') && denied.includes('Use another account') && !denied.includes('metric-value">0</span><span class="metric-label">of 0 items'));
  assert.ok(!view({ status: 'failed', source, failure: 'offline', message: 'Offline.' }).includes('Use another account'));

  const live = view(ready);
  for (const text of ['Sprint 12', '<span class="metric-value">1</span><span class="metric-label">of 3 items done</span>', 'See the 3 items', 'removed items are left out', `Source: ${source}`]) {
    assert.ok(live.includes(text), text);
  }
  const old = view({ ...ready, outOfDate: 'Azure DevOps could not be reached.' });
  assert.ok(old.includes('Out of date') && old.includes('The last refresh failed') && old.includes('could not be reached'));
  const open = view({ ...ready, ...counted({ ...SPRINT, sprint: null, more: true }) });
  assert.ok(open.includes('The team has no sprint now') && open.includes('Only the first 3 are read') && !open.includes('of 3 items done'));
});

test('render: the list and an item are text, reachable by buttons, and give way when the data goes', () => {
  const ready = { status: 'ready', source: 'made up', observedAt: '2026-12-15T12:00:00.000Z', refreshing: false, outOfDate: null, ...counted(SPRINT) } as const;
  const view = (saved: unknown[], backlog: BacklogState = ready, initialItem?: ItemState) =>
    render(ui.App, { saved: ui.savedScreens(saved), initialItem, initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', backlog }) });
  const home = { kind: 'overview' };
  const list = view([home, { kind: 'backlog' }]);
  for (const w of SPRINT.items.filter((x) => x.category !== 'removed')) assert.ok(list.includes(`>${w.id}</td>`), w.title);
  assert.ok(list.includes('Add &lt;script&gt; bookings') && !list.includes('<script>') && !list.includes('class="column"') && !list.includes('class="crumbs"'));
  const item = view([home, { kind: 'backlog' }, { kind: 'item', id: 11 }], ready, { id: 11, detail: DETAIL, problem: null });
  assert.ok(item.includes('First line\nSecond &lt;b&gt;line&lt;/b&gt;') && item.includes('None written.') && item.includes('Open in Azure DevOps'));
  assert.ok(view([home, { kind: 'item', id: 11 }]).includes('Reading the details'));
  assert.ok(view([home, { kind: 'item', id: 11 }], ready, { id: 11, detail: null, problem: 'Offline.' }).includes('could not be read. Offline.'));
  const gone = view([home, { kind: 'backlog' }, { kind: 'item', id: 11 }], { status: 'signedOut', source: 'made up', note: null });
  assert.ok(gone.includes('>Connect</button>') && !gone.includes('bookings'));
  assert.equal(ui.savedScreens([{ kind: 'item', id: 1 }]), undefined);
  assert.equal(ui.savedScreens([home, { kind: 'item', id: 'x' }]), undefined);
});

test('render: a backlog on GitHub speaks of issues, open or closed, and the page can change or remove it', () => {
  const issue = (id: number, title: string, state: string, category: 'proposed' | 'completed') => ({ id, type: 'Issue', title, state, category, assignedTo: null });
  const sprint = { name: 'Sprint 12', start: null, end: '2026-12-16' };
  const page = { sprint, items: [issue(21, 'Book a visit', 'Open', 'proposed'), issue(23, 'Read the log', 'Closed as completed', 'completed'), issue(26, 'Tidy up', 'Closed', 'completed')], more: false };
  const ready = (p: typeof page | { sprint: null; items: []; more: false }) => ({ status: 'ready', source: 'GitHub, example-org/tools', observedAt: '2026-12-15T12:00:00.000Z', refreshing: false, outOfDate: null, ...counted(p) }) as const;
  const project = (backlog: 'azure' | 'github' | null) => ({ status: 'ready', name: 'Project Atlas', classification: 'internal', backlog }) as const;
  const view = (saved: unknown[], backlog: BacklogState, on: 'azure' | 'github' | null = 'github', initialItem?: ItemState) =>
    render(ui.App, { saved: ui.savedScreens(saved), initialItem, initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', project: project(on), backlog }) });
  const home = { kind: 'overview' };

  const card = view([home], ready(page));
  for (const text of ['Sprint 12', 'Due ', '<span class="metric-value">2</span><span class="metric-label">of 3 issues closed</span>', '1</span> open', '2</span> closed', 'See the 3 issues', 'open milestone due next']) assert.ok(card.includes(text), text);
  assert.ok(!/not started|in progress|done</.test(card) && !card.includes('Change the backlog'), 'Azure’s words, or the choice on the Overview');
  const list = view([home, { kind: 'backlog' }], ready(page));
  assert.ok(list.includes('>Change the backlog</button>') && list.includes('>Remove it</button>') && list.includes('2 closed'));
  const detail = { ...issue(21, 'Book a visit', 'Open', 'proposed'), iteration: 'Sprint 12', area: '', tags: ['bug'], parent: null, changedAt: null, description: 'What it needs', criteria: '', cut: false };
  const one = view([home, { kind: 'backlog' }, { kind: 'item', id: 21 }], ready(page), 'github', { id: 21, detail, problem: null });
  for (const text of ['Issue 21: Book a visit', '<span aria-current="page">Issue 21</span>', 'Milestone', 'Labels', 'Open on GitHub']) assert.ok(one.includes(text), text);
  assert.ok(!/Area|Acceptance criteria|Open in Azure DevOps/.test(one));

  // Nothing to list is said, on the card and on the page, in each host's words.
  const empty = ready({ sprint: null, items: [], more: false });
  assert.ok(view([home], empty).includes('No open issues.') && view([home, { kind: 'backlog' }], empty).includes('No open issues.'));
  assert.ok(view([home, { kind: 'backlog' }], ready({ ...page, items: [] } as never)).includes('No issues in this milestone.'));
  assert.ok(view([home, { kind: 'backlog' }], { ...empty, source: 'Azure DevOps, Atlas' }, 'azure').includes('No open items.'));

  // Signed out, the page offers GitHub's own sign-in and the choice; with none named, only the way to choose one.
  const out = view([home, { kind: 'backlog' }], { status: 'signedOut', source: 'GitHub, example-org/tools', note: null });
  assert.ok(out.includes('Connect to GitHub') && out.includes('no read-only choice') && out.includes('>Change the backlog</button>'));
  assert.ok(!view([home], { status: 'signedOut', source: 'GitHub, example-org/tools', note: null }).includes('Change the backlog'));
  const none = view([home, { kind: 'backlog' }], { status: 'absent', why: 'notListed' }, null);
  assert.ok(none.includes('>Choose a backlog</button>') && !none.includes('Change the backlog'));
});

test('render: a backlog in a wiki speaks of stories, in test once built, with its facts and the way to its page', () => {
  const story = (id: string, state: string, category: 'proposed' | 'inProgress' | 'resolved' | 'completed' | 'unknown', assignedTo: string | null = null) => ({ id, type: 'Story', title: `Made-up ${id}`, state, category, assignedTo });
  const items = [story('T-0101', 'Done', 'completed'), story('T-0102', 'In test: P-01', 'resolved'), story('T-0103', 'In progress', 'inProgress', 'Developer A'), story('T-0104', 'Needs T-0103', 'proposed'), story('T-0105', 'Two stories have this number', 'unknown')];
  const page = { sprint: { name: 'M1: A first visit', start: null, end: null }, items, more: false };
  const backlog: BacklogState = { status: 'ready', source: 'Wiki, stories', observedAt: '2026-12-15T12:00:00.000Z', refreshing: false, outOfDate: null, ...counted(page) };
  const project = { status: 'ready', name: 'Project Atlas', classification: 'internal', backlog: 'wiki' } as const;
  const view = (saved: unknown[], state: BacklogState = backlog, initialItem?: ItemState) =>
    render(ui.App, { saved: ui.savedScreens(saved), initialItem, initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', project, backlog: state }) });
  const home = { kind: 'overview' };

  const card = view([home]);
  for (const text of ['M1: A first visit', 'of 5 stories done', '1</span> in test', '1</span> in progress', '1</span> not started', '1</span> to put right', 'See the 5 stories', 'Source: Wiki, stories']) assert.ok(card.includes(text), text);
  const list = view([home, { kind: 'backlog' }]);
  for (const text of ['>T-0102</td>', 'In test: P-01', 'Developer A', 'Needs T-0103', '>Change the backlog</button>']) assert.ok(list.includes(text), text);
  const detail = { ...items[3]!, iteration: 'M1: A first visit', area: 'Backlog Desk', tags: ['Must', 'REQ-001, 002'], parent: null, changedAt: null, description: 'What it needs', criteria: '- Given it', cut: false };
  const one = view([home, { kind: 'backlog' }, { kind: 'item', id: 'T-0104' }], backlog, { id: 'T-0104', detail, problem: null });
  for (const text of ['Story T-0104: Made-up T-0104', '<span aria-current="page">Story T-0104</span>', 'Must · REQ-001, 002', 'Backlog Desk', 'Acceptance criteria', '>Open its page</button>']) assert.ok(one.includes(text), text);
  assert.ok(!/Azure DevOps<\/button>|Sprint<|Area</.test(one));
  // There is no sign-in, so nothing offers one.
  // A milestone is built when nothing in it can still be built, and what is left for a person is counted.
  const built = [{ name: 'M0: Ready to build', toTry: 2, waiting: 0 }, { name: 'M1: A first visit', toTry: 1, waiting: 3 }];
  const later = { ...backlog, ...counted({ ...page, sprint: { name: 'M2: Every visit', start: null, end: null }, built }) } as BacklogState;
  assert.ok(view([home], later).includes('In 2 milestones, all that can be built is built: 3 stories still to be tried, and 3 stories waiting for somebody.'));
  assert.ok(view([home], { ...later, ...counted({ ...page, built: built.slice(0, 1) }) } as BacklogState).includes('M0: Ready to build: all that can be built is built, with 2 stories still to be tried.'));
  const each = view([home, { kind: 'backlog' }], later);
  for (const text of ['M0: Ready to build: all that can be built is built, with 2 stories', 'M1: A first visit: all that can be built is built, with 1 story still to be tried, and 3 stories waiting']) assert.ok(each.includes(text), text);
  const failed = view([home], { status: 'failed', source: 'Wiki, stories', failure: 'notFound', message: 'This wiki has no Backlog page.' });
  assert.ok(failed.includes('This wiki has no Backlog page.') && failed.includes('Try again') && !failed.includes('another account'));
  assert.equal(ui.savedScreens([home, { kind: 'item', id: 'T-0104/..' }]), undefined);
});

const PULL: Pull = { key: 'p0-41', host: 'azure', number: 41, repository: 'web', title: 'Add <script> bookings', status: 'open', draft: false, conflicts: true, review: 'awaiting', author: 'Developer A', from: 'feature/one', into: 'main', openedAt: '2026-12-14T09:00:00.000Z', mergedAt: null };

test('render: pull requests show counts with their meaning, what was not read, and one in full', () => {
  const merged: Pull = { ...PULL, key: 'p0-40', number: 40, title: 'Draw the form', status: 'merged', conflicts: false, mergedAt: '2026-12-12T10:00:00.000Z' };
  const shown = countedPulls({ items: [PULL, { ...PULL, key: 'p0-42', number: 42, draft: true }, merged], unread: [{ name: 'api', why: 'No such repository.' }], more: false });
  const ready = { status: 'ready', source: 'Azure DevOps, Atlas', observedAt: '2026-12-15T12:00:00.000Z', refreshing: false, outOfDate: null, ...shown } as const;
  const backlog = { ...ready, ...counted(SPRINT) } as unknown as BacklogState;
  const at = (azure: number, github = 0, connected = true, note: string | null = null) => ({ azure: { repositories: azure, connected: true, note: null }, github: { repositories: github, connected, note } });
  const view = (pulls: PullsState, saved?: unknown[], initialPull?: PullState, hosts = at(2, 0, false)) =>
    render(ui.App, { saved: saved && ui.savedScreens(saved), initialPull, initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', backlog, pulls, hosts }) });
  const home = { kind: 'overview' };
  const card = view(ready);
  for (const text of ['<span class="metric-value">2</span><span class="metric-label">open</span>', '1 awaiting review · 1 merged in the last 14 days', 'Not read:', '<strong>api</strong>. No such repository.', 'See the 3 pull requests', 'Connected to Azure DevOps<button type="button" class="link">Disconnect', 'from anyone, and from each required reviewer']) assert.ok(card.includes(text), text);
  assert.equal(count(card, '>Disconnect<'), 1);
  // No repository of the project is on GitHub, so no sign-in to it is shown for pull requests.
  assert.ok(!card.includes('Connect to GitHub') && !card.includes('on GitHub.'));
  assert.ok(view({ status: 'absent', why: 'notListed' }).includes('The project file lists no repository.'));
  assert.ok(view({ status: 'signedOut', source: 'x', note: null }).includes('One sign-in covers every card'));

  const list = view(ready, [home, { kind: 'pulls' }]);
  for (const text of ['2 open', '1 merged in the last 14 days', 'Awaiting review, has conflicts', 'Draft, has conflicts', 'Add &lt;script&gt; bookings', 'tabindex="-1">Pull requests</h2>']) assert.ok(list.includes(text), text);
  const linked = { id: 11, type: 'User Story', title: SPRINT.items[0]!.title, state: 'Active' };
  const detail = { reviewers: [{ name: 'Developer B', vote: 'none', required: true }] as const, items: [linked, { ...linked, id: 12, title: 'Elsewhere' }, { id: 13, type: '', title: '', state: '' }], checks: [{ id: 202, pipeline: 'Web checks', number: '20261215.2', outcome: 'failed' }] as const, moreChecks: false, description: 'One\n<b>two</b>', cut: false };
  const one = view(ready, [home, { kind: 'pulls' }, { kind: 'pull', key: 'p0-41' }], { key: 'p0-41', detail: { ...detail, reviewers: [...detail.reviewers], checks: [...detail.checks] }, problem: null });
  for (const text of ['Pull request !41:', '<code>feature/one</code> into <code>main</code>', 'Developer B has not reviewed it yet', '(required)', 'class="link">User Story 11: Add', 'User Story 12: Elsewhere', 'Item 13', 'Web checks, run 20261215.2', '&lt;b&gt;two', 'Open in Azure DevOps']) assert.ok(one.includes(text), text);
  assert.ok(!one.includes('class="link">User Story 12'));
  assert.ok(view(ready, [home, { kind: 'pull', key: 'p0-41' }], { key: 'p0-40', detail: null, problem: 'Offline.' }).includes('Reading the details'), 'another one’s answer was shown');
  assert.ok(!view({ status: 'signedOut', source: 'x', note: null }, [home, { kind: 'pull', key: 'p0-41' }]).includes('feature/one'));
  assert.equal(ui.savedScreens([home, { kind: 'pull', key: '../x' }]), undefined);
});

test('render: GitHub has its own sign-in, words and numbers, and what is not connected is said', () => {
  const on: Pull = { ...PULL, key: 'p2-41', host: 'github', conflicts: false, title: 'Sort the index' };
  const live = { status: 'ready', source: 'Azure DevOps, Atlas; GitHub', observedAt: '2026-12-15T12:00:00.000Z', refreshing: false, outOfDate: null } as const;
  const hosts = (azure: number, connected: boolean, note: string | null = null) => ({ azure: { repositories: azure, connected: azure > 0 && connected, note: null }, github: { repositories: 2, connected, note } });
  const view = (pulls: PullsState, h: ReturnType<typeof hosts>, saved?: unknown[], initialPull?: PullState, more: object = {}) =>
    render(ui.App, { saved: saved && ui.savedScreens(saved), initialPull, initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', pulls, hosts: h, ...more }) });
  const out = { status: 'signedOut', source: 'x', note: null } as const;
  const neither = view(out, hosts(1, false));
  assert.ok(neither.includes('>Connect to Azure DevOps</button>') && neither.includes('>Connect to GitHub</button>') && neither.includes('GitHub has no read-only choice'));
  const only = view(out, hosts(0, false));
  assert.ok(!only.includes('Connect to Azure DevOps') && only.includes('Sign in with your GitHub account'));
  const shown = { ...live, ...countedPulls({ items: [PULL, on], unread: [], more: false }) };

  // Azure DevOps is connected and GitHub is not: the one is shown, and the other offered.
  const half = view(shown, { ...hosts(1, true), github: { repositories: 2, connected: false, note: 'Signing in was cancelled.' } });
  for (const text of ['Not read: 2 repositories on GitHub.', 'Signing in was cancelled.', '>Connect to GitHub</button>', '<span class="metric-value">2</span><span class="metric-label">open']) assert.ok(half.includes(text), text);
  const both = view(shown, hosts(1, true));
  assert.ok(!both.includes('Not read') && count(both, '>Disconnect<') === 2 && both.includes('On GitHub, the branch’s own rules'));
  assert.ok(view({ status: 'failed', source: 'x', failure: 'denied', message: 'No.' }, hosts(1, true)).includes('Use another GitHub account'));

  const home = { kind: 'overview' };
  const list = view(shown, hosts(1, true), [home, { kind: 'pulls' }]);
  assert.ok(list.includes('>!41</td>') && list.includes('>#41</td>'));
  // A number and title that an item and a run elsewhere have too.
  const item = SPRINT.items[0]!;
  const run = { id: null, pipeline: 'build', number: null, outcome: 'failed' } as const;
  const detail = { reviewers: [], items: [{ id: 11, type: 'Issue', title: item.title, state: 'Open' }], checks: [run], moreChecks: true, description: '', cut: false };
  const one = view(shown, hosts(1, true), [home, { kind: 'pulls' }, { kind: 'pull', key: 'p2-41' }], { key: 'p2-41', detail, problem: null }, { backlog: { ...live, ...counted(SPRINT) } });
  for (const text of ['Pull request #41: Sort the index', 'aria-current="page">#41', '<dt>Closes</dt>', `Issue ${item.id}: `, '<li>build: ', 'and more on GitHub', 'Open on GitHub', 'themselves are on GitHub']) assert.ok(one.includes(text), text);
  assert.ok(!one.includes(`class="link">Issue ${item.id}`), 'an issue was taken for a work item');
});

test('render: pipelines show what failed, with the run apart from the file that describes it', () => {
  const run: Run = { key: 'b0-202', id: 202, number: '20261215.2', outcome: 'failed', branch: 'refs/pull/41/merge', pull: 41, commit: 'a1b2c3d4', reason: 'pullRequest', by: 'Developer A', queuedAt: '2026-12-15T02:00:00.000Z', startedAt: '2026-12-15T02:01:00.000Z', finishedAt: null };
  const going: Run = { ...run, key: 'b0-203', id: 203, number: '20261215.3', outcome: 'running', branch: 'main', pull: null, reason: 'manual' };
  const one: Pipeline = { key: 'd0-11', name: 'Web <checks>', repository: 'web', lastSucceededAt: '2026-12-14T01:09:00.000Z', runs: [going, run] };
  const more = Array.from({ length: 6 }, (_, i): Pipeline => ({ ...one, key: `d0-${i + 20}`, name: `Never ran ${i}`, lastSucceededAt: null, runs: [] }));
  const live = { status: 'ready', source: 'Azure DevOps, Atlas', observedAt: '2026-12-15T12:00:00.000Z', refreshing: false, outOfDate: null } as const;
  const ready = { ...live, ...countedPipelines({ items: [...more, one], unread: [], more: false }, false) };
  const pulls = { ...live, ...countedPulls({ items: [PULL], unread: [], more: false }) };
  const view = (pipelines: PipelinesState, saved?: unknown[], more: Record<string, unknown> = {}) =>
    render(ui.App, { saved: saved && ui.savedScreens(saved), ...more, initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', pulls, pipelines }) });
  const home = { kind: 'overview' };
  const card = view(ready);
  for (const text of ['<span class="metric-value">1</span><span class="metric-label">of 7 pipelines failed</span>', 'Web &lt;checks&gt;', '20261215.3', 'Running', 'Last finished', '>20261215.2</button>', 'Failed', 'Last succeeded', 'Never ran 3', 'See all 7 pipelines', 'names no pipelines, so these are the ones that build']) assert.ok(card.includes(text), text);
  assert.ok(!card.includes('Never ran 4') && !card.includes('Not available yet</span></header><p class="muted">Recent runs'));
  const none = view({ ...ready, ...countedPipelines({ items: [], unread: [], more: false }, false) });
  assert.ok(none.includes('No pipeline builds this project’s Azure DevOps repositories') && !none.includes('0 pipelines failed'));

  const list = view(ready, [home, { kind: 'pipelines' }]);
  for (const text of ['Web &lt;checks&gt;<span class="muted-inline"> (web)</span>', 'pull request 41', 'Started by hand', 'No runs yet.', 'tabindex="-1">Pipelines</h2>']) assert.ok(list.includes(text), text);

  const detail = { parts: 'stages', steps: [{ name: 'Build', outcome: 'succeeded' }, { name: 'Test', outcome: 'failed' }], definition: { kind: 'file', path: '.azure/ci.yml', repository: 'web', here: true } } as const;
  const at = [home, { kind: 'pipelines' }, { kind: 'run', key: 'b0-202' }];
  const shown = (definition: unknown = detail.definition) => view(ready, at, { initialRun: { key: 'b0-202', detail: { ...detail, definition }, problem: null } as unknown as RunState });
  const whole = shown();
  for (const text of ['Web &lt;checks&gt;, run 20261215.2', 'class="link">Pull request !41: Add &lt;script&gt;', 'at <code>a1b2c3d4</code>', 'A pull request, for Developer A', '<dt>Stages</dt>', 'Build: ', '<code>.azure/ci.yml</code> in web', '>Open the file</button>', 'as it is in your clone now', 'a record of what happened once']) assert.ok(whole.includes(text), text);
  const away = shown({ ...detail.definition, here: false });
  assert.ok(away.includes('not in a clone on this computer') && !away.includes('>Open the file<'));
  assert.ok(shown({ kind: 'website' }).includes('Set up on the Azure DevOps website'));
  // A run that checked a listed pull request is a click away from it, under the same name as on its card.
  const pullAt = view(ready, [home, { kind: 'pull', key: 'p0-41' }], { initialPull: { key: 'p0-41', detail: { reviewers: [], items: [], checks: [{ id: 202, pipeline: 'Web checks', number: '20261215.2', outcome: 'failed' }, { id: 1, pipeline: 'Older', number: '1', outcome: 'succeeded' }], moreChecks: false, description: '', cut: false }, problem: null } });
  assert.ok(pullAt.includes('class="link">Web &lt;checks&gt;, run 20261215.2') && pullAt.includes('<li>Older, run 1: '));
});

test('render: Status keeps names off the Overview, and says what a report is worth on every screen', () => {
  const id = '2026-12-15-2105';
  const row: ReportRow = { id, askedAt: '2026-12-15T21:05:00.000Z', status: 'ready', title: 'Who built it', people: 3, checkedAt: null, page: true, problem: null };
  const { report } = shipped().team;
  const found: ReportState = { id, report: { ...report, people: [{ ...report.people[0]!, group: 'Team A', summary: 'Wrote <script>x</script>', interest: 'Asked for this report' }, ...report.people.slice(1)] }, problem: null };
  const view = (team: Partial<TeamState>, saved?: unknown[], initialReport?: ReportState) =>
    render(ui.App, {
      saved: saved && ui.savedScreens(saved),
      initialReport,
      initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', team: { assess: 'ready', classification: 'internal', reports: [row], ...team } }),
    });
  const home = { kind: 'overview' };

  const card = view({}, undefined, found);
  for (const text of ['Status', '<span class="metric-value">3</span>', 'Not checked by a person', 'Who built it', 'Assess team', 'sends what it reads to Anthropic', CAUTION]) assert.ok(card.includes(text), text);
  assert.ok(!card.includes('Developer A'), 'the card names someone');
  const none = view({ reports: [] });
  assert.ok(none.includes('Assess team') && !none.includes('in the latest report') && none.includes('No report yet'));
  const off = view({ assess: 'restricted' });
  assert.ok(off.includes('marked restricted') && !off.includes('Assess team</button>') && off.includes('Who built it'));
  const waiting = view({ reports: [{ ...row, status: 'waiting', title: null, people: 0 }, { ...row, id: `${id}-1`, status: 'unreadable', title: null, people: 0, problem: 'people[0].skill: wrong' }] });
  for (const text of ['No report yet', 'Open Claude Code again', 'people[0].skill: wrong', 'Ask Claude Code to put it right', 'Open the full report']) assert.ok(waiting.includes(text), text);

  const list = view({}, [home, { kind: 'report', report: id }], found);
  for (const text of ['AI assessment, not checked by a person.', CAUTION, 'Mark as checked', 'Open the full report', 'What stands out', 'Developer B', 'Not rated', '>Team</th>', 'Limits']) assert.ok(list.includes(text), text);
  assert.ok(!list.includes('<script>') && list.includes('&lt;script&gt;'));
  assert.ok(list.indexOf('Developer B') < list.indexOf('>Tester<'), 'not highest first');
  const checked = view({ reports: [{ ...row, checkedAt: '2026-12-16T09:00:00.000Z' }] }, [home, { kind: 'report', report: id }], found);
  assert.ok(checked.includes('Checked by a person') && checked.includes('Mark as not checked') && !checked.includes('not checked by a person'));
  assert.ok(view({}, [home, { kind: 'report', report: id }]).includes('Reading the report'));
  assert.ok(view({}, [home, { kind: 'report', report: id }], { ...found, id: '2026-01-01-0000' }).includes('Reading the report'), 'another report was shown');

  const person = view({}, [home, { kind: 'report', report: id }, { kind: 'person', report: id, person: 0 }], found);
  for (const text of ['Developer A', 'Strengths', 'Evidence: pull request !42', 'Conflict of interest', 'Asked for this report', CAUTION]) assert.ok(person.includes(text), text);
  assert.ok(view({}, [home, { kind: 'person', report: id, person: 9 }], found).includes('no longer in the report'));
  assert.ok(view({ reports: [] }, [home, { kind: 'report', report: id }], found).includes('No report yet'), 'a report that is gone stayed on screen');
  for (const bad of [{ kind: 'report', report: '../x' }, { kind: 'person', report: id, person: 'x' }]) assert.equal(ui.savedScreens([home, bad]), undefined);
});

test('render: the demo’s team report says nobody was assessed', () => {
  for (const saved of [[{ kind: 'home' }, { kind: 'team' }], [{ kind: 'home' }, { kind: 'person', id: '1' }]]) {
    const html = render(ui.Demo, { initial: { kind: 'state', state: shipped() }, saved: ui.savedTrail(saved) });
    assert.ok(html.includes('Made up: nobody was assessed.') && html.includes(BANNER) && html.includes('Developer B'));
  }
});

test('the Overview: Claude’s card says what it can see, what is still to do, and never that it has been approved', () => {
  const card = (claude: ClaudeState) => {
    const state = overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', claude });
    const message = { v: PROTOCOL_VERSION, requestId: 'state-1', type: 'overview.state', payload: state };
    assert.ok(parseToWebview(message), 'the page takes this state');
    const html = render(ui.App, { initial: state });
    return /<section[^>]*aria-labelledby="card-claude">[\s\S]*?<\/section>/.exec(html)![0];
  };
  const base: ClaudeState = { status: 'ready', installed: true, team: false, sights: [{ what: 'backlog', reach: 'no', detail: 'No connection <yet>.' }], steps: [{ part: 'connection', state: 'missing', detail: 'Adds it.' }] };
  const fresh = card(base);
  for (const text of ['Not set up', 'Set up Claude', 'Cannot see', 'No connection &lt;yet&gt;.', 'cannot be seen from here']) assert.ok(fresh.includes(text), text);
  // The team folder is parked: nothing on the card names one.
  assert.ok(!/team folder|team’s/i.test(fresh) && !card({ ...base, team: true }).includes('team folder'));
  assert.ok(!fresh.includes('Check it in Claude Code'));
  const half = card({ ...base, steps: [{ part: 'map', state: 'old', detail: 'Again.' }, { part: 'ask', state: 'ready', detail: 'Asks.' }] });
  for (const text of ['Setup not finished', 'Update 1 part', 'Check it in Claude Code']) assert.ok(half.includes(text), text);
  const done = card({ ...base, installed: false, steps: [{ part: 'ask', state: 'ready', detail: 'Asks.' }] });
  assert.ok(done.includes('>Set up<') && done.includes('Show Claude Code') && !done.includes('Set up Claude'));
  assert.ok(card({ ...base, status: 'restricted', sights: [], steps: [] }).includes('marked restricted'));
  assert.ok(!card({ ...base, status: 'noProject', sights: [], steps: [] }).includes('<button'));
});

test('render: Agent Skills counts what Claude Code finds, and shows a card for what is installed directly and one for each category, AI Transformation first', () => {
  const skills: SkillsState = {
    status: 'ready',
    installed: true,
    problem: null,
    library: { status: 'reading', at: null, problem: null },
    rows: [
      { place: 'project', id: 'review', name: 'review', description: 'Reviews <b>a</b> change.', category: 'Delivery', state: 'on', setting: null, usedInstead: true, copied: null, drift: null, change: null },
      { place: 'project', id: 'deploy', name: 'deploy', description: null, category: null, state: 'off', setting: null, usedInstead: false, copied: null, drift: null, change: null },
      { place: 'personal', id: 'review', name: 'review', description: 'Mine.', category: 'Review & assure', state: 'limited', setting: 'name-only', usedInstead: false, copied: null, drift: null, change: null },
      { place: 'github', id: 'wiki-page', name: 'wiki-page', description: 'Edits a wiki page.', category: 'AI Transformation', state: 'notAdded', setting: null, usedInstead: false, copied: null, drift: null, change: null },
    ],
  };
  const view = (saved?: unknown[], over: Partial<SkillsState> = {}, folds?: Record<string, boolean>) =>
    render(ui.App, { saved: saved && ui.savedScreens(saved), savedFolds: folds, initial: overviewState({ wikis: [], workspace: 'made-up', observedAt: undefined, look: 'dark', skills: { ...skills, ...over } }) });
  const card = view();
  for (const text of ['Agent Skills', '<span class="metric-value">1</span>', 'of 3 skills Claude Code finds here switched on', '1 more skill to switch on', 'Show all skills']) assert.ok(card.includes(text), text);
  const list = view([{ kind: 'skills' }]);
  for (const text of ['Your own skill of this name is used instead.', 'Set to “name-only” in Claude Code', 'Yours, in every workspace', 'Reviews &lt;b&gt;a&lt;/b&gt; change.']) assert.ok(list.includes(text), text);
  // What was put straight into the workspace, and the person's own, first; then a table for each category of the rest.
  const tables = (html: string) => [...html.matchAll(/<h3 id="skills-table-\d+"><button[^>]*><span class="fold-mark"[^>]*><\/span>([^<]+)</g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
  assert.deepEqual(tables(list), ['Directly installed (3)', 'AI Transformation (1)']);
  assert.ok(!list.includes('<select') && !list.includes('>From</th>') && !list.includes('>Category</th>'));
  // One switch a skill, named for it: on for the two in use, off for the one switched off and the one not copied in yet.
  assert.equal(list.match(/role="switch"/g)?.length, 4);
  assert.equal(list.match(/role="switch" aria-checked="true"/g)?.length, 2);
  assert.ok(list.includes('role="switch" aria-checked="false" aria-label="wiki-page"'));
  // A category has one switch for all of it, off here; Directly installed has none.
  assert.equal(list.match(/role="checkbox"/g)?.length, 1);
  assert.ok(list.includes('role="checkbox" aria-checked="false" aria-label="Every skill in AI Transformation"'));
  assert.ok(!list.includes('>Add<'));
  assert.equal(list.match(/>Edit<span/g)?.length, 3);
  assert.equal(list.match(/>Read<span/g)?.length, 1);
  assert.ok(list.includes('A switch is yours, for this workspace only'));
  assert.equal(list.match(/>Improve with Claude<span/g)?.length, 3);
  assert.ok(list.includes('New skill with Claude'));
  // Nothing to type into until the tables are long.
  assert.ok(!list.includes('type="search"'));
  const rowsOf = (i: number) => ({ ...skills.rows[3]!, id: `made-up-${i}`, name: `made-up-${i}`, category: [null, 'Zeta', 'Accessibility', 'AI Transformation'][i % 4]!, description: `Does made-up thing ${i}. ${'Use when asked for it, and for a good deal more besides. '.repeat(4)}` });
  const manyRows = Array.from({ length: 60 }, (_, i) => rowsOf(i));
  // Folded at first, but for Directly installed and AI Transformation: a heading, its count and its switch.
  const folded = view([{ kind: 'skills' }], { rows: manyRows });
  assert.deepEqual(tables(folded), ['Directly installed (0)', 'AI Transformation (15)', 'Accessibility (15)', 'Zeta (15)', 'Uncategorised (15)']);
  assert.equal(folded.match(/role="switch"/g)?.length, 15);
  assert.equal(folded.match(/aria-expanded="true" aria-controls="skills-body/g)?.length, 2);
  assert.equal(folded.match(/role="checkbox"/g)?.length, 4);
  // What was unfolded is kept, and a fold kept for one is folded.
  const many = view([{ kind: 'skills' }], { rows: manyRows }, { Zeta: true, Accessibility: true, Uncategorised: true, 'Directly installed': false });
  assert.equal(many.match(/role="switch"/g)?.length, 60);
  assert.ok(many.includes('type="search"'));
  assert.deepEqual(tables(many), ['Directly installed (0)', 'AI Transformation (15)', 'Accessibility (15)', 'Zeta (15)', 'Uncategorised (15)']);
  assert.ok(!many.includes('No skill was put straight into this workspace'));
  assert.deepEqual(ui.savedFolds({ Zeta: true, x: 'yes', [`${'y'.repeat(81)}`]: true }), { Zeta: true });
  assert.equal(ui.savedFolds(['Zeta']), undefined);
  // Its switch says On, Off or Some on, from every skill in it.
  const mixed = view([{ kind: 'skills' }], { rows: manyRows.map((r, i) => (i === 3 ? { ...r, state: 'on' as const } : i === 2 ? { ...r, state: 'limited' as const } : r)) });
  assert.ok(mixed.includes('aria-checked="mixed" aria-label="Every skill in AI Transformation"') && mixed.includes('>Some on<'));
  assert.ok(view([{ kind: 'skills' }], { rows: [{ ...rowsOf(3), state: 'on' }] }).includes('aria-checked="true" aria-label="Every skill in AI Transformation"'));
  assert.ok(folded.includes('No skill was put straight into this workspace'));
  // Alphabetical inside a table.
  assert.ok(many.indexOf('>made-up-11<') < many.indexOf('>made-up-15<') && many.indexOf('>made-up-15<') < many.indexOf('>made-up-3<'));
  // A long description shows its first sentence, and the rest when asked.
  assert.ok(many.includes('Does made-up thing 7.') && !many.includes('and for a good deal more besides') && many.includes('aria-expanded="false"'));
  assert.ok(!list.includes('.claude/skills'), 'a skill folder reaches the page');
  // A copy says where it came from, and what can be done about it: updated while unchanged here, compared once changed.
  const copy = (drift: SkillsState['rows'][number]['drift']) => view([{ kind: 'skills' }], { rows: [{ ...skills.rows[0]!, usedInstead: false, copied: 'library', drift }] });
  // A copy taken from a source stands in its category's table, not with what was installed directly.
  assert.deepEqual(tables(copy('same')), ['Directly installed (0)', 'Delivery (1)']);
  const copyOpen = (drift: SkillsState['rows'][number]['drift']) => view([{ kind: 'skills' }], { rows: [{ ...skills.rows[0]!, usedInstead: false, copied: 'library', drift }] }, { Delivery: true });
  assert.ok(!copyOpen('same').includes('>Update<') && !copyOpen('same').includes('Compare with Claude<span'));
  assert.ok(copyOpen('newer').includes('Newer in the skills library.') && copyOpen('newer').includes('>Update<span'));
  assert.ok(copyOpen('changed').includes('Changed here since it was copied.') && !copyOpen('changed').includes('>Update<'));
  assert.ok(copyOpen('both').includes('Changed here, and newer in the skills library.') && copyOpen('both').includes('>Compare with Claude<span') && !copyOpen('both').includes('>Update<'));
  // What is newer stands above the tables: what changed in each, one button for them all, and any it leaves alone.
  const newer = { from: '0.1', to: '0.2', files: [{ path: 'SKILL.md', how: 'changed' as const }, { path: 'references/<i>.md', how: 'added' as const }], more: 1, commands: { added: ['tally.py --by', 'tally.py --free'], removed: [] } };
  const of = (id: string, drift: SkillsState['rows'][number]['drift'], change: SkillsState['rows'][number]['change'] = null) => ({ ...skills.rows[0]!, id, name: id, usedInstead: false, copied: 'github' as const, drift, change });
  const above = (...some: SkillsState['rows']) => view([{ kind: 'skills' }], { rows: some }, { Delivery: true });
  const two = above(of('tally', 'newer', newer), of('chart', 'newer'), of('review', 'both'), of('deploy', 'changed'));
  for (const text of ['2 skills have newer versions', '<strong>tally</strong>, 0.1 to 0.2', 'Changed: SKILL.md. New: references/&lt;i&gt;.md. 1 more file differs. New commands: tally.py --by, --free.', 'See what changed<span', '>Update all</button>', 'Newer in the skills library: 0.1 to 0.2.', 'Newer in the skills library.']) assert.ok(two.replaceAll('<!-- -->', '').includes(text), text);
  assert.ok(two.replaceAll('<!-- -->', '').includes('review is newer too, and was changed here, so it is left alone'));
  assert.equal(two.match(/>See what changed</g)?.length, 1, 'only for one whose changes were read');
  assert.ok(two.indexOf('id="skills-newer"') < two.indexOf('id="skills-table-0"'));
  const single = above(of('tally', 'newer', newer)).replaceAll('<!-- -->', '');
  assert.ok(single.includes('1 skill has a newer version') && single.includes('>Update it</button>') && !single.includes('left alone'));
  for (const none of [above(of('review', 'both')), above(of('review', 'same')), list]) assert.ok(!none.includes('id="skills-newer"'));
  assert.ok(view(undefined, { rows: [of('tally', 'newer'), of('chart', 'newer')] }).replaceAll('<!-- -->', '').includes('2 skills have newer versions.') && !card.includes('newer version'));
  // The skills library on GitHub is public: read with no sign-in, so nothing asks to connect. When it was read, or
  // when and why it could not be.
  assert.ok(list.includes('Reading the skills library on GitHub') && !list.includes('Connect to GitHub'));
  const at = '2026-12-20T09:00:00.000Z';
  const read = view([{ kind: 'skills' }], { library: { status: 'ready', at, problem: null } });
  assert.ok(read.includes('The skills library was read from GitHub at <time') && read.includes('>Read it again</button>') && !read.includes('Connect to GitHub'));
  const failed = view([{ kind: 'skills' }], { library: { status: 'failed', at, problem: 'This account may not read this repository on GitHub.' } });
  assert.ok(failed.includes(`could not be read at <time dateTime="${at}"`) && failed.includes('may not read this repository') && failed.includes('>Try again</button>'));
  assert.ok(view([{ kind: 'skills' }], { library: { status: 'reading', at: null, problem: null } }).includes('Reading the skills library on GitHub'));
  assert.ok(!/The skills library|Reading the skills library|Connect to GitHub/.test(view([{ kind: 'skills' }], { library: { status: 'off', at: null, problem: null } })));
  assert.ok(view([{ kind: 'skills' }], { status: 'restricted', rows: [] }).includes('marked restricted'));
});
