import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overviewState } from '../src/studio/overview.mts';
import { PROTOCOL_VERSION, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { canonicalRemote, repositoriesState, type RepoListed, type RepoSeen } from '../src/studio/repositories.mts';

const AT = new Date('2026-12-15T12:00:00Z');
const REMOTE = 'https://github.com/example-org/backend.git';
const seen = (over: Partial<RepoSeen> = {}): RepoSeen => ({
  dir: '/made/up/backend',
  label: 'backend',
  branch: 'main',
  commit: '1c8e2a70',
  changes: 2,
  conflicts: 0,
  ahead: 1,
  behind: 0,
  remotes: [REMOTE],
  ...over,
});
const listed = (over: Partial<RepoListed> = {}): RepoListed => ({ id: 'api', remote: REMOTE, required: true, dir: '/made/up/backend', ...over });
const state = (s: RepoSeen[], l?: RepoListed[]) => repositoriesState({ status: 'ready', seen: s, listed: l, observedAt: AT });

test('repositories: one repository’s different addresses are the same, and others are not', () => {
  const same = [
    'https://dev.azure.com/example-org/Two%20Words/_git/Two%20Words',
    'https://example-org@dev.azure.com/example-org/Two%20Words/_git/Two%20Words',
    'https://dev.azure.com/example-org/_git/Two%20Words',
    'git@ssh.dev.azure.com:v3/example-org/Two%20Words/Two%20Words',
  ];
  assert.deepEqual([...new Set(same.map(canonicalRemote))], ['azure/example-org/two words/two words']);
  const hub = [REMOTE, 'https://github.com/Example-Org/backend', 'git@github.com:example-org/backend.git', 'ssh://git@github.com/example-org/backend.git'];
  assert.deepEqual([...new Set(hub.map(canonicalRemote))], ['github/example-org/backend']);
  for (const other of ['https://example.com/example-org/backend', '/made/up/backend', 'https://github.com/example-org', 'https://github.com.example.com/a/b', '%', '']) {
    assert.equal(canonicalRemote(other), undefined, other);
  }
});

test('repositories: without a project file, what is open in the window, by name', () => {
  const s = state([seen({ label: 'web' }), seen({ label: 'api', branch: null, ahead: null, behind: null })]);
  assert.equal(s.from, 'window');
  assert.deepEqual(s.items.map((r) => [r.id, r.label, r.status, r.branch, r.ahead]), [
    ['r0', 'api', 'ready', null, null],
    ['r1', 'web', 'ready', 'main', 1],
  ]);
});

test('repositories: with one, the project’s own in its order, each said plainly when it cannot be read', () => {
  const s = state(
    [seen(), seen({ dir: '/made/up/else', remotes: ['https://github.com/example-org/else'] })],
    [
      listed({ id: 'gone', dir: null, required: false }),
      listed(),
      listed({ id: 'shut', dir: '/made/up/shut' }),
      listed({ id: 'wrong', dir: '/made/up/else' }),
    ],
  );
  assert.deepEqual(s.items.map((r) => [r.label, r.status, r.changes]), [['gone', 'missing', 0], ['api', 'ready', 2], ['shut', 'unread', 0], ['wrong', 'different', 0]]);
  assert.equal(s.items[0]!.required, false);
});

test('repositories: nothing is listed while Git is starting or off', () => {
  for (const status of ['reading', 'off'] as const) {
    const s = repositoriesState({ status, seen: [seen()], listed: undefined, observedAt: AT });
    assert.deepEqual([s.status, s.items, s.observedAt], [status, [], null]);
  }
});

test('protocol: the Overview accepts the project and repositories the extension built, without a folder or an address', () => {
  const v = PROTOCOL_VERSION;
  const build = (over: Record<string, unknown> = {}) => ({
    v,
    requestId: 'state-1',
    type: 'overview.state',
    payload: {
      ...overviewState({
        wikis: [],
        workspace: 'made-up',
        observedAt: AT,
        look: 'dark',
        project: { status: 'ready', name: 'Project Atlas', classification: 'internal', backlog: null },
        repositories: state([seen()], [listed()]),
      }),
      ...over,
    },
  });
  const good = build();
  assert.deepEqual(parseToWebview(good), good);
  assert.ok(!/made\/up|github\.com/.test(JSON.stringify(good)));
  const repositories = good.payload.repositories;
  const row = repositories.items[0]!;
  const bad = [
    { project: { status: 'ready', name: 'x', classification: 'secret', backlog: null } },
    { project: { status: 'ready', name: 'x', classification: 'internal', backlog: 'gitlab' } },
    { project: { status: 'ready', name: 'x', classification: 'internal', folder: '/made/up' } },
    { project: { status: 'lost' } },
    { repositories: { ...repositories, status: 'maybe' } },
    { repositories: { ...repositories, items: [{ ...row, dir: '/made/up' }] } },
    { repositories: { ...repositories, items: [{ ...row, changes: -1 }] } },
    { repositories: { ...repositories, items: [{ ...row, id: '../x' }] } },
  ];
  for (const over of bad) assert.equal(parseToWebview(build(over)), undefined, JSON.stringify(over).slice(0, 80));

  assert.ok(parseToWebview({ v, requestId: 's', type: 'screen.show', payload: { screen: 'repositories' } }));
  assert.equal(parseToWebview({ v, requestId: 's', type: 'screen.show', payload: { screen: 'terminal' } }), undefined);
  assert.ok(parseToExtension({ v, requestId: 'r', type: 'repositories.show' }));
  assert.equal(parseToExtension({ v, requestId: 'r', type: 'repositories.show', payload: { dir: '/made/up' } }), undefined);
});
