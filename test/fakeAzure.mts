// Azure DevOps as the tests see it: made-up answers in the documented shapes, and a record of what was asked. Nothing is
// taken from a real project.

import type { Fetch } from '../src/studio/azureDevOps.mts';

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
