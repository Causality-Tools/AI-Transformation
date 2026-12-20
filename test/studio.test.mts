import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overviewState, type WikiInfo } from '../src/studio/overview.mts';
import { PROTOCOL_VERSION, SCREENS, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { SECTIONS, pageTitle } from '../src/studio/sections.mts';

const WIKIS: WikiInfo[] = [
  { kind: 'ado', dir: '/made/up/ado-wiki', label: 'ado-wiki', pages: 12, home: '/made/up/ado-wiki/Home.md' },
  { kind: 'github', dir: '/made/up/github-wiki', label: 'github-wiki', pages: 4 },
];
const AT = new Date('2026-12-14T12:00:00Z');

test('sections: Overview and Living Wiki first; the rest labelled unavailable with no command', () => {
  assert.deepEqual(
    SECTIONS.slice(0, 2).map((s) => [s.id, s.availability]),
    [
      ['overview', 'live'],
      ['wiki', 'live'],
    ],
  );
  assert.equal(new Set(SECTIONS.map((s) => s.id)).size, SECTIONS.length);
  for (const s of SECTIONS) {
    if (s.availability === 'live') assert.ok(s.command, `${s.id} has no command`);
    else assert.equal(s.command, undefined, `${s.id} is unavailable but runs a command`);
  }
});

test('pages: each of the Studio editor’s pages has a row in the side bar, and the editor is titled with its name', () => {
  for (const screen of SCREENS) {
    const row = SECTIONS.find((s) => s.id === screen);
    assert.ok(row?.command, `${screen} has no row that opens it`);
    assert.equal(pageTitle(screen), row.label);
  }
  assert.deepEqual(SCREENS.map(pageTitle), ['Overview', 'Repositories', 'Backlog', 'Pull Requests', 'Pipelines', 'Claude', 'Agent Skills', 'Status']);
  // The page says which it is showing, whoever moved it there; nothing else is taken.
  const v = PROTOCOL_VERSION;
  assert.deepEqual(parseToExtension({ v, requestId: 'r', type: 'screen.shown', payload: { screen: 'skills' } }), { v, requestId: 'r', type: 'screen.shown', payload: { screen: 'skills' } });
  for (const payload of [{ screen: 'wiki' }, { screen: 'skills', title: 'Mine' }, {}, 'skills']) {
    assert.equal(parseToExtension({ v, requestId: 'r', type: 'screen.shown', payload }), undefined, JSON.stringify(payload));
  }
});

test('overview: wikis get opaque ids, and no folder path reaches the webview', () => {
  const state = overviewState({ wikis: WIKIS, workspace: 'demo', observedAt: AT, look: 'dark' });
  assert.equal(state.observedAt, '2026-12-14T12:00:00.000Z');
  assert.deepEqual(state.wikis, [
    { id: 'w0', label: 'ado-wiki', kind: 'ado', pages: 12, hasHome: true },
    { id: 'w1', label: 'github-wiki', kind: 'github', pages: 4, hasHome: false },
  ]);
  assert.ok(!JSON.stringify(state).includes('/made/up'));
  assert.deepEqual(
    state.sections.map((s) => s.id),
    ['quality', 'graph'],
  );
  assert.ok(state.sections.every((s) => s.availability === 'unavailable'));
});

test('overview: wikis not read yet are null with no time, and a missing workspace name is said plainly', () => {
  const state = overviewState({ wikis: undefined, workspace: undefined, observedAt: AT, look: 'dark' });
  assert.equal(state.wikis, null);
  assert.equal(state.observedAt, null);
  assert.equal(state.workspace, 'No folder open');
});

test('overview: the time shown is when the wikis were read, passed in, not when the state is built', () => {
  const readEarlier = new Date('2026-12-14T09:15:00Z');
  assert.equal(overviewState({ wikis: WIKIS, workspace: 'demo', observedAt: readEarlier, look: 'dark' }).observedAt, '2026-12-14T09:15:00.000Z');
  assert.equal(overviewState({ wikis: WIKIS, workspace: 'demo', observedAt: undefined, look: 'dark' }).observedAt, null);
});

test('protocol: the extension accepts exactly the webview messages it knows', () => {
  const v = PROTOCOL_VERSION;
  assert.deepEqual(parseToExtension({ v, requestId: 'req-1', type: 'overview.ready' }), {
    v,
    requestId: 'req-1',
    type: 'overview.ready',
  });
  assert.ok(parseToExtension({ v, requestId: 'req-2', type: 'wiki.show' }));
  assert.deepEqual(parseToExtension({ v, requestId: 'req-3', type: 'wiki.open', payload: { wikiId: 'w0' } }), {
    v,
    requestId: 'req-3',
    type: 'wiki.open',
    payload: { wikiId: 'w0' },
  });
});

test('protocol: anything else from a webview is dropped', () => {
  const v = PROTOCOL_VERSION;
  const rejected: unknown[] = [
    null,
    'overview.ready',
    [{ v, requestId: 'r', type: 'overview.ready' }],
    { v: 2, requestId: 'r', type: 'overview.ready' },
    { v, type: 'overview.ready' },
    { v, requestId: 'has space', type: 'overview.ready' },
    { v, requestId: 'x'.repeat(65), type: 'overview.ready' },
    { v, requestId: 'r', type: 'command.run', payload: { id: 'workbench.action.terminal.new' } },
    { v, requestId: 'r', type: 'overview.ready', extra: true },
    { v, requestId: 'r', type: 'overview.ready', payload: {} },
    { v, requestId: 'r', type: 'wiki.open' },
    { v, requestId: 'r', type: 'wiki.open', payload: { wikiId: '../../etc/passwd' } },
    { v, requestId: 'r', type: 'wiki.open', payload: { wikiId: '/made/up/Home.md' } },
    { v, requestId: 'r', type: 'wiki.open', payload: { wikiId: 'w12345' } },
    { v, requestId: 'r', type: 'wiki.open', payload: { wikiId: 'w0', file: '/made/up/Home.md' } },
    { v, requestId: 'r', type: 'wiki.open', payload: { wikiId: 'w0' }, padding: 'x'.repeat(70_000) },
  ];
  for (const raw of rejected) assert.equal(parseToExtension(raw), undefined, JSON.stringify(raw)?.slice(0, 80));
});

test('protocol: the webview accepts a state the extension built, and nothing that strays from its shape', () => {
  const v = PROTOCOL_VERSION;
  const payload = overviewState({ wikis: WIKIS, workspace: 'demo', observedAt: AT, look: 'dark' });
  const message = { v, requestId: 'state-1', type: 'overview.state', payload };
  assert.deepEqual(parseToWebview(message), message);
  assert.ok(parseToWebview({ ...message, payload: { ...payload, wikis: null, observedAt: null } }));

  const wiki = payload.wikis![0]!;
  const bad: unknown[] = [
    { ...message, type: 'overview.ready' },
    { ...message, payload: { ...payload, extra: 1 } },
    { ...message, payload: { ...payload, look: 'sepia' } },
    { ...message, payload: { ...payload, observedAt: 'yesterday' } },
    { ...message, payload: { ...payload, wikis: [{ ...wiki, dir: '/made/up/ado-wiki' }] } },
    { ...message, payload: { ...payload, wikis: [{ ...wiki, kind: 'confluence' }] } },
    { ...message, payload: { ...payload, wikis: [{ ...wiki, pages: -1 }] } },
    { ...message, payload: { ...payload, wikis: Array.from({ length: 101 }, () => wiki) } },
    { ...message, payload: { ...payload, sections: [{ ...payload.sections[0], availability: 'maybe' }] } },
  ];
  for (const raw of bad) assert.equal(parseToWebview(raw), undefined);
});
