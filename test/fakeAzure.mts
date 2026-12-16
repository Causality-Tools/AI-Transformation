// Azure DevOps as the tests see it: made-up answers in the documented shapes, and a record of what was asked. Nothing is
// taken from a real project.

import type { Fetch } from '../src/studio/http.mts';

const states = (...names: [string, string][]) => names.map(([name, category]) => ({ name, category, color: 'b2b2b2' }));
const item = (id: number, type: string, state: string, title: string, more: Record<string, unknown> = {}) => ({
  id,
  rev: 1,
  fields: { 'System.Id': id, 'System.WorkItemType': type, 'System.State': state, 'System.Title': title, ...more },
  url: 'https://example.com/not-used',
});
const person = (displayName: string) => ({ displayName, uniqueName: 'made-up@example.com', id: 'not-used' });

export const ITEMS = [
  item(101, 'User Story', 'Active', 'Book a visit', {
    'System.AssignedTo': person('Developer A'),
    'System.IterationPath': 'Atlas\\Sprint 12',
    'System.AreaPath': 'Atlas\\Web',
    'System.Tags': 'bookings; phone',
    'System.Parent': 90,
    'System.ChangedDate': '2026-12-14T16:20:31.123Z',
    'System.Description': '<div>As a visitor,<br>I book <b>one</b> visit &amp; get a <a href="https://example.com">note</a>.</div><ul><li>By phone</li><li>On the web</li></ul>',
    'Microsoft.VSTS.Common.AcceptanceCriteria': '- [ ] The note has the time\n- [ ] 5 < 6 & so on',
  }),
  item(102, 'Task', 'Closed', 'Draw the form'),
  item(103, 'Bug', 'Resolved', 'Wrong time zone', { 'Microsoft.VSTS.TCM.ReproSteps': '<p>Open it in Lisbon.</p>' }),
  item(104, 'Task', 'Waiting', 'Ask for the logo'),
  item(105, 'User Story', 'Removed', 'Fax bookings'),
];

const reviewer = (displayName: string, vote: number, more: Record<string, unknown> = {}) => ({ ...person(displayName), vote, reviewerUrl: 'https://example.com/not-used', ...more });
const pull = (pullRequestId: number, title: string, more: Record<string, unknown> = {}) => ({
  pullRequestId,
  title,
  status: 'active',
  isDraft: false,
  mergeStatus: 'succeeded',
  createdBy: person('Developer A'),
  creationDate: '2026-12-14T09:00:00.1234567Z',
  description: 'Cut short in a list',
  sourceRefName: 'refs/heads/feature/one',
  targetRefName: 'refs/heads/main',
  reviewers: [],
  ...more,
});

/** Pull requests by the repository's name. */
export const PULLS: Record<string, ReturnType<typeof pull>[]> = {
  frontend: [
    pull(41, 'Add <script> bookings', { reviewers: [reviewer('Developer B', 0, { isRequired: true })] }),
    pull(42, 'Try a calendar', { isDraft: true }),
    pull(43, 'Fix the time zone', { mergeStatus: 'conflicts', reviewers: [reviewer('Developer B', 10), reviewer('Tester', -5)] }),
    pull(40, 'Draw the form', { status: 'completed', closedDate: '2026-12-12T10:00:00Z', reviewers: [reviewer('Developer B', 10)] }),
    pull(12, 'Start', { status: 'completed', creationDate: '2026-10-01T09:00:00Z', closedDate: '2026-10-02T10:00:00Z' }),
  ],
  'Back End': [pull(51, 'Store bookings', { reviewers: [reviewer('Developer A', 5), reviewer('Reviewers', 10, { isContainer: true, isRequired: true })] })],
};
const build = (id: number, definition: number, buildNumber: string, status: string, result: string | undefined, more: Record<string, unknown> = {}) => ({
  id,
  buildNumber,
  status,
  ...(result ? { result } : {}),
  definition: { id: definition, name: DEFINITIONS.find((d) => d.id === definition)?.name },
  queueTime: `2026-12-15T0${id % 10}:00:00.5Z`,
  startTime: `2026-12-15T0${id % 10}:01:00Z`,
  ...(status === 'completed' ? { finishTime: `2026-12-15T0${id % 10}:09:00Z` } : {}),
  sourceBranch: 'refs/heads/main',
  sourceVersion: 'a1b2c3d4e5f60718293a4b5c6d7e8f9001122334',
  reason: 'individualCI',
  requestedFor: person('Developer A'),
  repository: { id: repoId('frontend'), type: 'TfsGit' },
  ...more,
});
/** Pipelines, with the repository each builds. */
const DEFINITIONS = [
  { id: 11, name: 'Web checks', builds: 'frontend', yaml: '/.azure/web checks.yml' },
  { id: 12, name: 'Nightly', builds: 'frontend', yaml: 'nightly.yml' },
  { id: 13, name: 'Old build', builds: 'Back End', yaml: undefined },
];
/** Newest last, to show that the order given is not relied on. */
const BUILDS = () => [
  build(201, 11, '20261215.1', 'completed', 'succeeded'),
  build(202, 11, '20261215.2', 'completed', 'failed', { reason: 'pullRequest', sourceBranch: 'refs/pull/41/merge' }),
  build(203, 11, '20261215.3', 'inProgress', undefined, { reason: 'manual' }),
  build(204, 12, '20261215.4', 'completed', 'partiallySucceeded', { reason: 'schedule' }),
  build(205, 12, '20261215.5', 'completed', 'somethingNew', { reason: 'somethingNew', requestedFor: undefined }),
];

/** A repository's id, made from its place in the list. */
const REPOS = Object.keys(PULLS);
export const repoId = (name: string) => `00000000-0000-4000-8000-00000000000${REPOS.indexOf(name)}`;

export interface Call {
  method: string;
  url: string;
  path: string;
  headers: Record<string, string>;
  body: any;
}

type Answer = { status?: number; headers?: Record<string, string>; body?: unknown } | Error;

/** `answer` may take over any call; it gets the path after the host and the body. */
export function fakeAzure(answer: (call: Call) => Answer | undefined = () => undefined): { fetch: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  const usual = ({ path, body }: Call): Answer => {
    const [route] = path.split('?') as [string];
    if (route.endsWith('/wit/workitemtypes')) {
      const value = [
        { name: 'User Story', states: states(['New', 'Proposed'], ['Active', 'InProgress'], ['Closed', 'Completed'], ['Removed', 'Removed']) },
        { name: 'Task', states: states(['New', 'Proposed'], ['Closed', 'Completed'], ['Waiting', 'SomethingNew'], ["Won't do", 'Removed']) },
        { name: 'Bug', states: states(['Active', 'InProgress'], ['Resolved', 'Resolved'], ['Closed', 'Completed']) },
      ];
      return { body: { count: value.length, value } };
    }
    if (route.endsWith('/teamsettings/iterations')) {
      const attributes = { startDate: '2026-12-07T00:00:00Z', finishDate: '2026-12-18T00:00:00Z', timeFrame: 'current' };
      return { body: { count: 1, value: [{ id: 'a589a806-bf11-4d4f-a031-c19813331553', name: 'Sprint 12', path: 'Atlas\\Sprint 12', attributes }] } };
    }
    if (route.endsWith('/workitems')) {
      const links = ITEMS.map((w) => ({ rel: null, source: null, target: { id: w.id } }));
      return { body: { workItemRelations: [...links, { rel: 'System.LinkTypes.Hierarchy-Forward', source: { id: 101 }, target: { id: 102 } }] } };
    }
    if (route.endsWith('/wit/wiql')) return { body: { queryType: 'flat', workItems: ITEMS.map((w) => ({ id: w.id })) } };
    if (route.endsWith('/wit/workitemsbatch')) return { body: { value: ITEMS.filter((w) => body.ids.includes(w.id)) } };
    const one = /\/wit\/workitems\/(\d+)$/.exec(route);
    if (one) return { body: ITEMS.find((w) => w.id === Number(one[1])) };
    const git = /\/git\/repositories\/([^/]+)(?:\/pullrequests(?:\/(\d+))?)?$/.exec(route);
    const name = git && REPOS.find((r) => [r, repoId(r)].includes(decodeURIComponent(git[1]!)));
    if (name && !route.includes('/pullrequests')) return { body: { id: repoId(name), name } };
    if (name && git[2]) {
      const one = PULLS[name]!.find((p) => p.pullRequestId === Number(git[2]));
      return { body: one && { ...one, description: 'The whole text\r\nwith <b>marks</b>', workItemRefs: [{ id: '101', url: 'not-used' }, { id: '999', url: 'not-used' }] } };
    }
    if (name) {
      const status = new URLSearchParams(path.split('?')[1]).get('searchCriteria.status');
      return { body: { value: PULLS[name]!.filter((p) => p.status === status) } };
    }
    const asked = new URLSearchParams(path.split('?')[1]);
    if (route.endsWith('/git/repositories')) return { body: { value: REPOS.map((r) => ({ id: repoId(r), name: r })) } };
    if (route.endsWith('/build/definitions')) {
      const ids = asked.get('definitionIds')?.split(',').map(Number);
      const value = DEFINITIONS.filter((d) => (ids ? ids.includes(d.id) : !asked.has('repositoryId') || repoId(d.builds) === asked.get('repositoryId')));
      return { body: { value: value.map(({ id, name }) => ({ id, name, quality: 'definition' })) } };
    }
    if (route.endsWith('/build/builds')) {
      const ids = asked.get('definitions')?.split(',').map(Number);
      const value = BUILDS().filter(
        (b) =>
          (!ids || ids.includes(b.definition.id)) &&
          (!asked.get('branchName') || (b.sourceBranch === asked.get('branchName') && b.repository.id === asked.get('repositoryId'))) &&
          (!asked.get('resultFilter') || b.result === asked.get('resultFilter')),
      );
      return { body: { value } };
    }
    const definition = DEFINITIONS.find((d) => route.endsWith(`/build/definitions/${d.id}`));
    if (definition) {
      const process = definition.yaml ? { type: 2, yamlFilename: definition.yaml } : { type: 1, phases: [] };
      return { body: { id: definition.id, process, repository: { id: repoId(definition.builds), type: 'TfsGit' } } };
    }
    if (/\/build\/builds\/20[12]\/timeline$/.test(route)) {
      const step = (type: string, name: string, order: number, result: string) => ({ type, name, order, state: 'completed', result });
      return { body: { records: [step('Stage', 'Test', 2, 'failed'), step('Job', 'Unit tests', 1, 'failed'), step('Stage', 'Build', 1, 'succeededWithIssues'), step('Stage', 'Deploy', 3, 'skipped')] } };
    }
    if (route.endsWith('/timeline')) return { status: 204 };
    if (route.endsWith('/_apis/projects')) return { body: { value: [{ name: 'Other' }, { name: 'Atlas' }] } };
    if (route.endsWith('/projects/Atlas')) return { body: { name: 'Atlas', defaultTeam: { name: 'Atlas Team' } } };
    if (route.endsWith('/projects/Atlas/teams')) return { body: { value: [{ name: 'A Team' }, { name: 'Atlas Team' }] } };
    if (route.endsWith('/wiki/wikis')) {
      const value = [
        { name: 'Atlas.wiki', type: 'projectWiki', versions: [{ version: 'wikiMaster' }] },
        { name: 'Docs', type: 'codeWiki', versions: [{ version: 'main' }], mappedPath: '/docs' },
      ];
      return { body: { value } };
    }
    return { status: 404, body: { typeKey: 'Made.Up' } };
  };
  const fetch: Fetch = async (url, init) => {
    const { pathname, search, origin } = new URL(url);
    const call: Call = {
      method: init.method ?? 'GET',
      url,
      path: pathname + search,
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    if (origin !== 'https://dev.azure.com' || init.redirect !== 'manual') throw new Error(`not allowed: ${origin}, ${init.redirect}`);
    const given = answer(call) ?? usual(call);
    if (given instanceof Error) throw given;
    const body = typeof given.body === 'string' ? given.body : JSON.stringify(given.body ?? {});
    return new Response(given.status === 204 ? null : body, { status: given.status ?? 200, headers: given.headers });
  };
  return { fetch, calls };
}
