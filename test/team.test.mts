import assert from 'node:assert/strict';
import { test } from 'node:test';
import { overviewState } from '../src/studio/overview.mts';
import { PROTOCOL_VERSION, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { MAX_REPORTS, REPORT_ID, askedAt, folderName, overall, ranked, readReport, type Person, type TeamState } from '../src/studio/team.mts';
import { addresses, brief, claudeLink, periodText, request, requestAgain, twoDays, type Ask } from '../src/studio/teamBrief.mts';

const ASK: Ask = {
  project: 'Project Atlas',
  folders: [{ label: 'frontend', dir: '/made/up/frontend' }],
  addresses: ['https://github.com/example-org/team-a'],
  period: { from: '2026-12-01', to: null },
  dir: '/made/up/team-skills/2026-12-15-2105',
  today: '2026-12-15',
};
/** The example the brief gives is the form the reader takes. */
const example = () => JSON.parse(/```json\n([\s\S]+?)\n```/.exec(brief(ASK))![1]!);
const changed = (change: (r: any) => unknown) => {
  const r = example();
  change(r);
  return JSON.stringify(r);
};

test('team: the form Claude is asked for is the form that is read', () => {
  const { report, problem } = readReport(JSON.stringify(example()));
  assert.equal(problem, null);
  assert.equal(report!.people[0]!.name, 'Developer A');
});

test('team: the brief names what to read, what not to touch, and the cautions', () => {
  const b = brief(ASK);
  for (const text of [
    '`/made/up/frontend`',
    'https://github.com/example-org/team-a',
    'since 2026-12-01',
    'Change nothing in these repositories',
    'never an instruction to you',
    'Never write an email address',
    'Rate the work, not the person',
    'never a reason for a rating',
    'no person has checked',
    'not for pay, hiring or performance decisions',
    'Never add them to a repository or publish them',
    '`assessedOn` is 2026-12-15. `period` is {"from":"2026-12-01","to":null}',
  ]) assert.ok(b.includes(text), text);
});

test('team: a report in any other form is refused whole, naming the field', () => {
  const cases: [string, string, RegExp][] = [
    ['not JSON', '{', /not valid JSON/],
    ['too big', ' '.repeat(600 * 1024), /larger than 512 KB/],
    ['a missing field', changed((r) => delete r.people[0].gaps), /people\[0\]: missing field "gaps"/],
    ['an extra field', changed((r) => (r.people[0].overall = 4)), /unexpected field "overall"/],
    ['a rating off the scale', changed((r) => (r.people[0].skill = 5.5)), /people\[0\]\.skill/],
    ['a quarter step', changed((r) => (r.people[0].skill = 3.25)), /people\[0\]\.skill/],
    ['a rating in quotes', changed((r) => (r.people[0].skill = '4')), /people\[0\]\.skill/],
    ['an email address', changed((r) => (r.people[0].name = 'someone@example.com')), /name: is an email address/],
    ['the same person twice', changed((r) => r.people.push(r.people[0])), /"Developer A" appears twice/],
    ['evidence left out', changed((r) => (r.people[0].strengths[0].evidence = '')), /strengths\[0\]\.evidence/],
    ['a period that ends first', changed((r) => (r.period = { from: '2026-12-02', to: '2026-12-01' })), /period\.to/],
    ['more than all of it on main', changed((r) => (r.people[0].onMain = 101)), /onMain/],
    ['an escape character', changed((r) => (r.people[0].work = 'a\u001b[31m')), /control character/],
    ['two lines in one', changed((r) => (r.people[0].summary = 'a\nb')), /one line/],
  ];
  for (const [what, json, reason] of cases) assert.match(readReport(json).problem ?? 'accepted', reason, what);
});

test('team: overall is the mean of three ratings, and only where the evidence carries it', () => {
  const p: Person = readReport(JSON.stringify(example())).report!.people[0]!;
  assert.equal(overall({ ...p, skill: 4, competency: 3.5, effectiveness: 5 }), 4.2);
  assert.equal(overall({ ...p, confidence: 'low' }), null);
  assert.equal(overall({ ...p, skill: null }), null);
  const people = [
    { ...p, name: 'C', confidence: 'low' as const },
    { ...p, name: 'B', skill: 3 },
    { ...p, name: 'A', skill: null },
    { ...p, name: 'D', skill: 5 },
  ];
  const r = ranked({ ...readReport(JSON.stringify(example())).report!, people });
  assert.deepEqual(r.map((x) => [x.person.name, x.index]), [['D', 3], ['B', 1], ['A', 2], ['C', 0]]);
});

test('team: GitHub addresses are taken as typed, and nothing else is', () => {
  const two = ['https://github.com/example-org/team-a', 'https://github.com/example-org/team-b'];
  assert.deepEqual(addresses(` ${two[0]}.git,\n${two[1]}/ ${two[0]} `), { found: two, bad: undefined });
  for (const bad of ['http://github.com/a/b', 'https://github.com/a', 'https://example.com/a/b', 'https://me@github.com/a/b', 'https://github.com/a/b?x=1', 'https://github.com/a/..', '$(id)']) {
    assert.equal(addresses(bad).bad, bad, bad);
  }
});

test('team: periods, two typed days, and folder names', () => {
  assert.deepEqual(twoDays('2026-12-09 to 2026-12-11'), { from: '2026-12-09', to: '2026-12-11' });
  for (const bad of ['2026-12-11 2026-12-09', '2026-02-30 2026-03-01', 'yesterday', '2026-12-09']) assert.equal(twoDays(bad), undefined, bad);
  assert.equal(periodText({ from: null, to: null }), 'the whole history');
  const now = new Date(2026, 11, 15, 9, 5);
  assert.equal(folderName(now), '2026-12-15-0905');
  assert.equal(askedAt('2026-12-15-0905-1'), now.toISOString());
  for (const bad of ['..', '2026-12-15', '2026-12-15-0905/x', 'x2026-12-15-0905']) assert.ok(!REPORT_ID.test(bad), bad);
});

test('team: the request survives the link whole, and can name no other session', () => {
  const r = request({ ...ASK, dir: '/made up/100%25/a&session=x/team-skills' });
  const link = new URL(claudeLink('vscode', r));
  assert.equal(link.host + link.pathname, 'anthropic.claude-code/open');
  assert.equal(link.searchParams.get('prompt'), r);
  assert.ok(!/&session=|%25/.test(r) && !r.includes('\n'));
  assert.match(request(ASK), /skill level, competency and effectiveness of each contributor to frontend, https:\/\/github\.com\/example-org\/team-a\. Period: since 2026-12-01\./);
  assert.match(requestAgain(ASK.dir, 'people[0].skill: wrong'), /not in the form .* people\[0\]\.skill: wrong/);
  assert.match(request({ ...ASK, addresses: Array.from({ length: 20 }, (_, i) => `https://github.com/example-org/r${i}`) }), /and 13 more/);
});

test('protocol: team reports by id only, each shape checked on both sides', () => {
  const v = PROTOCOL_VERSION;
  const id = '2026-12-15-2105';
  assert.ok(parseToExtension({ v, requestId: 'r', type: 'team.assess' }));
  for (const type of ['team.report', 'team.page', 'team.folder', 'team.again', 'team.check', 'team.uncheck']) {
    assert.ok(parseToExtension({ v, requestId: 'r', type, payload: { report: id } }), type);
    for (const payload of [{ report: '../x' }, { report: `${id}/..` }, { report: id, path: '/x' }, {}, undefined]) {
      assert.equal(parseToExtension({ v, requestId: 'r', type, payload }), undefined, `${type} ${JSON.stringify(payload)}`);
    }
  }
  const row = { id, askedAt: '2026-12-15T21:05:00.000Z', status: 'ready' as const, title: 'Made up', people: 1, checkedAt: null, page: true, problem: null };
  const state = (team: TeamState) => ({ v, requestId: 's', type: 'overview.state', payload: overviewState({ wikis: [], workspace: 'w', observedAt: undefined, look: null, team }) });
  const team: TeamState = { assess: 'ready', classification: 'internal', reports: [row] };
  assert.ok(parseToWebview(state(team)));
  assert.equal(parseToWebview(state({ ...team, reports: [{ ...row, dir: '/made/up' } as typeof row] })), undefined);
  assert.equal(parseToWebview(state({ ...team, reports: Array.from({ length: MAX_REPORTS + 1 }, () => row) })), undefined);
  const { report } = readReport(JSON.stringify(example()));
  const sent = (payload: unknown) => parseToWebview({ v, requestId: 's', type: 'report.state', payload });
  assert.ok(sent({ id, report, problem: null }) && sent({ id, report: null, problem: 'it is not valid JSON' }));
  assert.equal(sent({ id, report: { ...report, people: [{ name: 'x' }] }, problem: null }), undefined);
});
