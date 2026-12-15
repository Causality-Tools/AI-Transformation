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
import { SPRINT } from './fakeProvider.mts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = mkdtempSync(join(tmpdir(), 'ai-transformation-render-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const bundled = await build({
  stdin: {
    contents: [
      "export { App, savedTrail as savedScreens } from './webview/overview/App.tsx';",
      "export { Demo, savedTrail } from './webview/demo/Demo.tsx';",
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
  const planned = count(html, 'card-planned');
  assert.equal(live - planned, 4, 'expected four cards with data');
  assert.equal(count(html, 'Demo data, made up · dated'), 4, 'a card with data is not labelled as demo data');
  assert.equal(count(html, 'class="pill pill-demo"'), 4);
  assert.equal(planned, 3);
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

  const empty = parseDemoProject(
    JSON.stringify({
      ...JSON.parse(readFileSync(join(ROOT, DEMO_FOLDER, 'project.json'), 'utf8')),
      workItems: [],
      pullRequests: [],
      pipelines: [],
      runs: [],
    }),
  );
  assert.ok(empty.ok);
  const html = render(ui.Demo, { initial: { kind: 'state', state: demoState(empty.value, []).state } });
  for (const text of ['No items in this sprint.', 'No pull requests.', 'No pipelines.', 'The demo wiki has no pages.']) {
    assert.ok(html.includes(text), text);
  }
  assert.ok(!html.includes('metric-value'));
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
    project: { status: 'ready', name: 'Project Atlas', classification: 'client-confidential' },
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
  assert.ok(list.includes('Add &lt;script&gt; bookings') && !list.includes('<script>') && list.includes('aria-current="page">Backlog'));
  const item = view([home, { kind: 'backlog' }, { kind: 'item', id: 11 }], ready, { id: 11, detail: DETAIL, problem: null });
  assert.ok(item.includes('First line\nSecond &lt;b&gt;line&lt;/b&gt;') && item.includes('None written.') && item.includes('Open in Azure DevOps'));
  assert.ok(view([home, { kind: 'item', id: 11 }]).includes('Reading the details'));
  assert.ok(view([home, { kind: 'item', id: 11 }], ready, { id: 11, detail: null, problem: 'Offline.' }).includes('could not be read. Offline.'));
  const gone = view([home, { kind: 'backlog' }, { kind: 'item', id: 11 }], { status: 'signedOut', source: 'made up', note: null });
  assert.ok(gone.includes('>Connect</button>') && !gone.includes('bookings'));
  assert.equal(ui.savedScreens([{ kind: 'item', id: 1 }]), undefined);
  assert.equal(ui.savedScreens([home, { kind: 'item', id: 'x' }]), undefined);
});
