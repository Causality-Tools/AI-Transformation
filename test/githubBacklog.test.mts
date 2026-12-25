import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { counted } from '../src/studio/backlog.mts';
import { backlogHost, backlogOf } from '../src/studio/backlogPlace.mts';
import { GitHubBacklog, issueUrl } from '../src/studio/githubBacklog.mts';
import type { Access } from '../src/studio/http.mts';
import type { ProjectFile } from '../src/studio/projectFile.mts';
import { ProviderError } from '../src/studio/provider.mts';
import { GITHUB_ISSUES, fakeGitHub } from './fakeGitHub.mts';

const { good } = createRequire(import.meta.url)('./projects.js') as { good: () => ProjectFile };

const NOW = new Date(2026, 11, 16, 12);
const TOKEN = 'made-up-token-0000';
const TOOLS = { label: 'tools', owner: 'example-org', name: 'tools' };
const signal = () => new AbortController().signal;

function reader(answer?: Parameters<typeof fakeGitHub>[0]) {
  const { fetch, asked } = fakeGitHub(answer);
  const access: Access = { token: async () => TOKEN, fetch };
  return { provider: new GitHubBacklog(TOOLS, access, () => NOW), asked };
}

/** The usual answer to the first question, changed. */
const issuesWith = (change: object) => (a: { question: string | undefined }) =>
  a.question === 'issues'
    ? { body: { data: { repository: { hasIssuesEnabled: true, milestones: { nodes: GITHUB_ISSUES.milestones }, issues: { pageInfo: { hasNextPage: false }, nodes: GITHUB_ISSUES.open }, ...change } } } }
    : undefined;

test('github backlog: the open milestone due next is the sprint, and an issue closed as not planned or a duplicate is left out', async () => {
  const { provider, asked } = reader();
  assert.equal(provider.source, 'GitHub, example-org/tools');
  const page = await provider.backlog(signal());
  assert.deepEqual(page.sprint, { name: 'Sprint 12', start: null, end: '2026-12-16' });
  assert.deepEqual(
    page.items.map((w) => [w.id, w.type, w.state, w.category, w.assignedTo]),
    [
      [21, 'Issue', 'Open', 'proposed', 'developer-a, developer-b'],
      [23, 'Issue', 'Closed as completed', 'completed', 'developer-c'],
      [24, 'Issue', 'Closed as not planned', 'removed', null],
      [25, 'Issue', 'Closed as a duplicate', 'removed', null],
      [26, 'Issue', 'Closed', 'completed', null],
    ],
  );
  const shown = counted(page);
  assert.deepEqual([shown.inScope, shown.done, shown.items.map((w) => w.id)], [3, 2, [21, 23, 26]]);
  // Only GitHub's own two states: nothing is taken to be in progress.
  assert.deepEqual(shown.byCategory, [{ category: 'proposed', count: 1 }, { category: 'completed', count: 2 }]);
  assert.deepEqual(asked.map((a) => [a.question, a.about]), [['issues', { owner: 'example-org', name: 'tools' }], ['milestone', { owner: 'example-org', name: 'tools', number: 2 }]]);
  for (const a of asked) assert.ok(a.headers.Authorization === `Bearer ${TOKEN}` && !String(a.init.body).includes(TOKEN));
});

test('github backlog: with no open milestone due today or later, the open issues, last changed first', async () => {
  const past = GITHUB_ISSUES.milestones.filter((m) => !m.dueOn || m.dueOn < '2026-12-16');
  const { provider, asked } = reader(issuesWith({ milestones: { nodes: past }, issues: { pageInfo: { hasNextPage: true }, nodes: GITHUB_ISSUES.open } }));
  const page = await provider.backlog(signal());
  assert.deepEqual([page.sprint, page.items.map((w) => [w.id, w.state, w.assignedTo]), page.more], [null, [[21, 'Open', 'developer-a, developer-b'], [22, 'Open', null]], true]);
  assert.deepEqual(asked.map((a) => a.question), ['issues']);
  const empty = await reader(issuesWith({ milestones: { nodes: [] }, issues: { pageInfo: { hasNextPage: false }, nodes: [] } })).provider.backlog(signal());
  assert.deepEqual(counted(empty), { sprint: null, items: [], more: false, built: [], inScope: 0, done: 0, byCategory: [] });
});

test('github backlog: one issue, with its milestone, its labels and its text as written', async () => {
  const { provider, asked } = reader();
  const detail = await provider.item(21, signal());
  assert.deepEqual(detail, {
    id: 21,
    type: 'Issue',
    title: 'Book a visit',
    state: 'Open',
    category: 'proposed',
    assignedTo: 'developer-a, developer-b',
    iteration: 'Sprint 12',
    area: '',
    tags: ['bug', 'needs a look'],
    parent: null,
    changedAt: '2026-12-15T09:30:00.000Z',
    description: 'What it needs\nwith <b>marks</b>',
    criteria: '',
    cut: false,
  });
  assert.deepEqual(asked.map((a) => [a.question, a.about]), [['issue', { owner: 'example-org', name: 'tools', number: 21 }]]);
  const err = await provider.item(99, signal()).then(() => assert.fail('found'), (e) => e);
  assert.ok(err instanceof ProviderError && err.failure === 'notFound', String(err));
});

test('github backlog: a repository with its issues switched off says so', async () => {
  const err = await reader(issuesWith({ hasIssuesEnabled: false })).provider.backlog(signal()).then(() => assert.fail('read'), (e) => e);
  assert.ok(err instanceof ProviderError && err.failure === 'notFound' && /switched off/.test(err.message), String(err));
});

test('github backlog: the project file says where it is, on Azure DevOps or GitHub', () => {
  const p = good();
  assert.deepEqual(backlogOf(p), { host: 'azure', target: { organization: 'example-org', project: 'Atlas', team: 'Atlas Team' } });
  const onGitHub = { ...p, backlog: { provider: 'gh', repository: 'backend' } };
  assert.deepEqual(backlogOf(onGitHub), { host: 'github', target: { label: 'backend', owner: 'example-org', name: 'backend' } });
  assert.deepEqual([backlogHost(p), backlogHost(onGitHub), backlogHost({ ...p, backlog: undefined })], ['azure', 'github', null]);
  assert.equal(issueUrl({ label: 'x', owner: 'example-org', name: 'back end' }, 7), 'https://github.com/example-org/back%20end/issues/7');
});
