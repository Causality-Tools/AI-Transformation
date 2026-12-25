import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { counted } from '../src/studio/backlog.mts';
import { backlogHost, backlogOf } from '../src/studio/backlogPlace.mts';
import type { ProjectFile } from '../src/studio/projectFile.mts';
import { MAX_DETAIL_CHARS, MAX_ITEMS, ProviderError } from '../src/studio/provider.mts';
import { PROTOCOL_VERSION, parseToExtension, parseToWebview } from '../src/studio/protocol.mts';
import { WikiBacklog, currentMilestone, progress, readStories, standings, type WikiPage } from '../src/studio/wikiBacklog.mts';
import { MAX_PAGE_BYTES, backlogPages } from '../src/studio/wikiPages.mts';

const require = createRequire(import.meta.url);
const { good } = require('./projects.js') as { good: () => ProjectFile };
const { makeTree } = require('./tree.js') as { makeTree: (files: Record<string, string>) => string };

const signal = () => new AbortController().signal;
const page = (name: string, ...lines: string[]): WikiPage => ({ name, text: lines.join('\n') });
/** One made-up story: its number, its line of facts, and two lines of its own. */
const story = (id: string, facts: string, title = `Made-up ${id}`) => [`### ${id} ${title}`, `*${facts}*`, '', 'As a visitor I need this.', '', '* Given it, then it works.', ''];
const over = (pages: WikiPage[]) => new WikiBacklog({ id: 'stories', path: 'stories' }, async () => pages);
const states = (...pages: WikiPage[]) => {
  const { stories } = readStories(pages);
  return Object.fromEntries([...standings(stories)].map(([id, s]) => [id, `${s.category}: ${s.state}`]));
};

const MAIN = page(
  'Backlog',
  '# The backlog',
  '',
  '| Milestone | Name |',
  '| --- | --- |',
  '| **M1** | A [first](First) visit |',
  '| M2 | **Every** visit |',
  '',
  'What a story looks like:',
  '',
  '> ### T-0901 Quoted, so not a story',
  '',
  '```',
  '### T-0902 In a code block, so not a story',
  '```',
  '<!-- ### T-0903 In a comment, so not a story',
  '### T-0904 Nor is this -->',
  '',
  '<!-- order -->',
  '| # | Story | Needs |',
  '| --- | --- | --- |',
  '| 1 | [T-0102 Second written](Backlog-Desk#t-0102) | – |',
  '| 2 | [T-0101 First written](Backlog-Desk#t-0101) | T-0102 |',
  '<!-- /order -->',
);

test('wiki backlog: where a story stands is worked out from its line of facts', () => {
  assert.deepEqual(
    states(
      page(
        'Backlog-Desk',
        ...story('T-0101', 'M1 · Must · S · Needs: – · Done: 1a2b3c4'),
        ...story('T-0102', 'M1 · Must · S · Needs: T-0101 · Then: P-01 · REQ-001, 002 · Done: 1a2b3c4, 5d6e7f8'),
        ...story('T-0103', 'M1 · Must · S · Then: P-01 · Done: 1a2b3c4 · Checked: Developer A'),
        ...story('T-0104', 'M1 · Must · S · Needs: T-0101, T-0102 · Doing: Developer A'),
        ...story('T-0105', 'M1 · Must · S · Needs: T-0101, T-0102 · Then: P-02'),
        ...story('T-0106', 'M1 · Must · S · Needs: T-0101, T-0104, T-0105'),
        ...story('T-0107', 'M1 · Must · S · Needs: T-0101 · Waits for: P-03'),
      ),
    ),
    {
      'T-0101': 'completed: Done',
      'T-0102': 'resolved: In test: P-01',
      'T-0103': 'completed: Done',
      'T-0104': 'inProgress: In progress',
      // What is in test is built, so what needs it can start.
      'T-0105': 'proposed: Ready',
      'T-0106': 'proposed: Needs T-0104, T-0105',
      'T-0107': 'proposed: Waits for P-03',
    },
  );
});

test('wiki backlog: a story whose line cannot be trusted says why, and is never counted as anything else', () => {
  const bad = states(
    page(
      'Backlog',
      ...['### T-0201 No facts', '', 'Only words.', ''],
      ...['### T-0202 Done outside the star', '*M1 · Must · S* · Done: 1a2b3c4', ''],
      ...story('T-0203', 'M1 · Done: yes'),
      ...story('T-0204', 'M1 · Needs: the desk'),
      ...story('T-0205', 'M1 · Checked: Developer A'),
      ...story('T-0206', 'M1 · Needs: T-0999 · Doing: Developer A'),
      ...story('T-0207', 'M1 · Done: 1a2b3c4'),
      ...story('T-0207', 'M1'),
      ...['### T-0208 Only emphasis', '*Not a line of facts at all*', ''],
      '### T-0209 Nothing under it',
    ),
  );
  assert.deepEqual(bad, {
    'T-0201': 'unknown: The line of facts under its title cannot be read',
    'T-0202': 'unknown: The line of facts under its title cannot be read',
    'T-0203': 'unknown: Done, but it names no commit',
    'T-0204': 'unknown: What it needs is not a story’s number',
    'T-0205': 'unknown: Checked, but not done',
    'T-0206': 'unknown: Needs T-0999, which is not in the backlog',
    'T-0207': 'unknown: Two stories have this number',
    'T-0208': 'unknown: The line of facts under its title cannot be read',
    'T-0209': 'unknown: The line of facts under its title cannot be read',
  });
});

test('wiki backlog: build order comes from the list between the marks, and examples on a page are not stories', () => {
  const desk = page('Backlog-Desk', ...story('T-0101', 'M1'), ...story('T-0103', 'M2'), ...story('T-0102', 'M1'));
  const { stories, milestones } = readStories([desk, MAIN]);
  assert.deepEqual(stories.map((s) => s.id), ['T-0102', 'T-0101', 'T-0103']);
  assert.deepEqual([...milestones], [['M1', 'A first visit'], ['M2', 'Every visit']]);
  // With no such list, Backlog first, then each page by name, in the order written.
  const pages = [page('Backlog-10', ...story('A-3', 'M1')), page('Backlog-9', ...story('A-2', 'M1')), page('Backlog', ...story('A-9', 'M1'))];
  assert.deepEqual(readStories(pages).stories.map((s) => s.id), ['A-9', 'A-2', 'A-3']);
});

test('wiki backlog: a story ends at the next heading of its depth, however that is written, and keeps its own', () => {
  const { stories } = readStories([
    page(
      'Backlog',
      ...['### T-0101 One ###', '_M1 · Must_', '', 'Its story.', '', '#### Checks', '', '1. First,', '   still first.', '- Second.', '', 'After.', ''],
      ...['Another part', '============', '', 'Not in it.', ''],
      ...['### T-0102: Two', '*M1*', '', 'Its story.', '', 'A part', '------', '', 'Not in it.'],
    ),
  ]);
  const [one, two] = stories;
  assert.deepEqual([one!.title, one!.line, one!.text, one!.checks], ['One', 0, 'Its story.\n\n#### Checks\n\nAfter.', '- First,\n   still first.\n- Second.']);
  assert.deepEqual([two!.title, two!.text], ['Two', 'Its story.']);
  const crlf = readStories([{ name: 'Backlog', text: story('T-0101', 'M1 · Done: 1a2b3c4').join('\r\n') }]).stories[0]!;
  assert.deepEqual([crlf.done, crlf.text, crlf.problem], ['1a2b3c4', 'As a visitor I need this.', null]);
});

test('wiki backlog: the milestone shown is the first with something to build, and nothing left behind is lost from sight', async () => {
  const pages = [
    MAIN,
    page(
      'Backlog-Desk',
      ...story('T-0101', 'M1 · Done: 1a2b3c4'),
      ...story('T-0102', 'M1 · Waits for: P-01'),
      ...story('T-0103', 'M1 · Needs: T-0102'),
      ...story('T-0201', 'M2 · Needs: T-0101'),
      ...story('T-0202', 'M2 · Then: P-02 · Done: 1a2b3c4'),
      ...story('T-0301', 'M3 · Doing: Developer A'),
      ...story('T-0302', 'M3'),
      ...['### T-0303 No facts', ''],
    ),
  ];
  const shown = counted(await over(pages).backlog(signal()));
  assert.deepEqual(shown.sprint, { name: 'M2: Every visit', start: null, end: null });
  assert.deepEqual(shown.items.map((w) => [w.id, w.category, w.assignedTo]), [
    ['T-0102', 'proposed', null],
    ['T-0103', 'proposed', null],
    ['T-0201', 'proposed', null],
    ['T-0202', 'resolved', null],
    ['T-0301', 'inProgress', 'Developer A'],
    ['T-0303', 'unknown', null],
  ]);
  const now = (...lines: string[][]) => {
    const { stories } = readStories([page('Backlog', ...lines.flat())]);
    return currentMilestone(progress(stories, standings(stories)));
  };
  assert.equal(now(story('A-1', 'M10'), story('A-2', 'M9')), 'M9', 'by number, not by letter');
  assert.equal(now(story('A-1', 'M1 · Waits for: P-01'), story('A-2', 'M2 · Done: 1a2b3c4')), 'M1', 'only waiting is left');
  assert.equal(now(story('A-1', 'M1 · Done: 1a2b3c4'), story('A-2', 'M2 · Done: 1a2b3c4')), 'M2', 'everything is built');
  assert.equal(now(story('A-1', 'M1 · Waits for: P-01 · Doing: Developer A'), story('A-2', 'M2')), 'M1', 'what is in hand is being built');
  // Stories that need each other end the search rather than go round for ever.
  assert.equal(now(story('A-1', 'M1 · Needs: A-2'), story('A-2', 'M1 · Needs: A-1')), 'M1');
});

test('wiki backlog: a milestone is built when nothing in it can still be built, and says how many are left for a person', async () => {
  const pages = [
    MAIN,
    page(
      'Backlog-Desk',
      ...story('T-0101', 'M1 · Then: P-02 · Done: 1a2b3c4'),
      ...story('T-0102', 'M1 · Done: 1a2b3c4'),
      ...story('T-0103', 'M1 · Needs: T-0101 · Waits for: P-01'),
      ...story('T-0104', 'M1 · Needs: T-0103'),
      ...story('T-0201', 'M2 · Needs: T-0102'),
    ),
  ];
  const shown = counted(await over(pages).backlog(signal()));
  assert.equal(shown.sprint!.name, 'M2: Every visit');
  assert.deepEqual(shown.built, [{ name: 'M1: A first visit', toTry: 1, waiting: 2 }]);
  const left = (...lines: string[][]) => {
    const { stories } = readStories([page('Backlog', ...lines.flat())]);
    return progress(stories, standings(stories)).map((m) => [m.milestone, m.toBuild, m.toTry, m.waiting]);
  };
  // One in hand, or whose line is wrong, still has to be built, whatever else it says.
  assert.deepEqual(left(story('A-1', 'M1 · Waits for: P-01 · Doing: Developer A'), story('A-2', 'M2 · Waits for: P-01 · Needs: A-9'), story('A-3', 'M3 · Done: 1a2b3c4')), [
    ['M1', 1, 0, 0],
    ['M2', 1, 0, 0],
    ['M3', 0, 0, 0],
  ]);
  const finished = await over([page('Backlog', ...story('A-1', 'M1 · Done: 1a2b3c4'))]).backlog(signal());
  assert.deepEqual(finished.built, [], 'with nothing left at all, there is nothing to say');
});

test('wiki backlog: a story whose epic is not in the table is to put right, and only where its letters have epics', () => {
  const epics = page('Backlog', '| ID | Epic |', '| --- | --- |', '| **T-E01** | Visits |', '', '```', '| **T-E03** | Only an example |', '```', '');
  const stories = page('Backlog-Desk', '| **T-E04** | Not on Backlog |', '', ...story('T-0101', 'M1'), ...story('T-0201', 'M1 · Done: 1a2b3c4'), ...story('T-0301', 'M1'), ...story('T-0401', 'M1'), ...story('GH-214', 'M1'));
  const missing = 'unknown: Its epic is not in the table of epics on Backlog';
  assert.deepEqual(states(epics, stories), { 'T-0101': 'proposed: Ready', 'T-0201': missing, 'T-0301': missing, 'T-0401': missing, 'GH-214': 'proposed: Ready' });
  assert.equal(states(stories)['T-0201'], 'completed: Done', 'with no table, nothing changes');
});

test('wiki backlog: a build order in a table for each milestone, with links, as the skill writes it', () => {
  const head = ['', '| # | Story | Milestone | Where it stands |', '| --- | --- | --- | --- |'];
  const order = page(
    'Backlog',
    '<!-- order -->',
    ...['', '### M1: A first visit', ...head, '| 1 | [T-0102 After T-0103](Backlog-Desk#t-0102-after-t-0103) | M1 | Done 1a2b3c4 |', '| 2 | [T-0101 One](Backlog-Desk#t-0101-one) | M1 | Needs T-0102 |'],
    ...['', '### No milestone', ...head, '| 3 | T-0103 In a folder | – | **Ready** |', '', '<!-- /order -->'],
  );
  const { stories } = readStories([order, page('Backlog-Desk', ...story('T-0103', 'Must'), ...story('T-0101', 'M1'), ...story('T-0102', 'M1'))]);
  assert.deepEqual(stories.map((s) => s.id), ['T-0102', 'T-0101', 'T-0103']);
});

test('wiki backlog: with no milestones, the stories not done yet; a long list says there is more', async () => {
  const some = await over([page('Backlog', ...story('A-1', 'Must · Done: 1a2b3c4'), ...story('A-2', 'Must'), ...story('A-3', 'Should · Then: P-01 · Done: 1a2b3c4'))]).backlog(signal());
  assert.deepEqual([some.sprint, some.items.map((w) => w.id), some.more], [null, ['A-2', 'A-3'], false]);
  const many = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => story(`A-${i + 1}`, 'M1')).flat();
  const long = await over([page('Backlog', ...many)]).backlog(signal());
  assert.deepEqual([long.items.length, long.more], [MAX_ITEMS, true]);
});

test('wiki backlog: one story, with its facts as written, its text and its checks apart, and where it is', async () => {
  const provider = over([MAIN, page('Backlog-Desk', '# Desk', '', ...story('T-0102', 'M1 · Must · S · Needs: T-0101 · REQ-001, 002', 'See **who** is [here](Desk)'), ...story('T-0101', 'M1'))]);
  assert.equal(provider.source, 'Wiki, stories');
  assert.deepEqual(await provider.item('T-0102', signal()), {
    id: 'T-0102',
    type: 'Story',
    title: 'See who is here',
    state: 'Needs T-0101',
    category: 'proposed',
    assignedTo: null,
    iteration: 'M1: A first visit',
    area: 'Backlog Desk',
    tags: ['Must', 'S', 'Needs: T-0101', 'REQ-001, 002'],
    parent: null,
    changedAt: null,
    description: 'As a visitor I need this.',
    criteria: '- Given it, then it works.',
    cut: false,
  });
  assert.deepEqual(await provider.place('T-0102', signal()), { page: 'Backlog-Desk', line: 2 });
  assert.equal(await provider.place('T-0999', signal()), undefined);
  await assert.rejects(provider.item('T-0999', signal()), (e) => e instanceof ProviderError && e.failure === 'notFound');
  const long = await over([page('Backlog', '### A-1 Long', '*M1*', '', 'x'.repeat(MAX_DETAIL_CHARS + 1))]).item('A-1', signal());
  assert.deepEqual([long.description.length, long.cut], [MAX_DETAIL_CHARS, true]);
  await assert.rejects(over([page('Backlog', '# Nothing yet')]).backlog(signal()), /No story was found/);
});

test('wiki backlog: only the Backlog pages are read, and never through a link inside the wiki', async () => {
  const dir = makeTree({
    'Backlog.md': '# Main\n',
    'Backlog-Desk.md': '# Desk\n',
    'Backlogs.md': '# Another page\n',
    'Home.md': '# Home\n',
    'Backlog/Engine/Parts.md': '# Parts\n',
    'Backlog/picture.png': '',
    'Elsewhere/Backlog.md': '# Not it\n',
    'outside/secret.md': 'made-up secret',
  });
  try {
    symlinkSync(join(dir, 'outside', 'secret.md'), join(dir, 'Backlog-Link.md'));
    symlinkSync(join(dir, 'outside'), join(dir, 'Backlog', 'Link'), 'junction');
    assert.deepEqual((await backlogPages(dir)).map((p) => p.name).sort(), ['Backlog', 'Backlog-Desk', 'Backlog/Engine/Parts']);
    writeFileSync(join(dir, 'Backlog-Big.md'), 'x'.repeat(MAX_PAGE_BYTES + 1));
    await assert.rejects(backlogPages(dir), /Backlog-Big is too large/);
    mkdirSync(join(dir, 'empty'));
    await assert.rejects(backlogPages(join(dir, 'empty')), (e) => e instanceof ProviderError && /has no Backlog page/.test(e.message));
    await assert.rejects(backlogPages(join(dir, 'gone')), (e) => e instanceof ProviderError && /not on this computer yet/.test(e.message) && !e.message.includes(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('wiki backlog: the project file names the wiki, and a story’s number passes both ways where a made-up one does not', () => {
  const file = { ...good(), backlog: { provider: 'ado', wiki: 'wiki' } };
  assert.deepEqual(backlogOf(file), { host: 'wiki', target: { id: 'wiki', path: 'wiki' } });
  assert.equal(backlogHost(file), 'wiki');
  assert.equal(backlogHost({ ...file, backlog: { provider: 'ado', wiki: 'other' } }), null);
  const v = PROTOCOL_VERSION;
  const item = (id: unknown) => ({ v, requestId: 's', type: 'backlog.item', payload: { id } });
  assert.deepEqual(parseToExtension(item('T-0103')), item('T-0103'));
  for (const id of ['t-0103', 'T-0103 ', '../T-0103', 'T-', '0103', 'T-0103\n', `${'A'.repeat(11)}-1`, 'T-1234567', '']) assert.equal(parseToExtension(item(id)), undefined, JSON.stringify(id));
  const state = (id: unknown) => ({ v, requestId: 's', type: 'item.state', payload: { id, detail: null, problem: 'Made up.' } });
  assert.ok(parseToWebview(state('T-0103')));
  assert.equal(parseToWebview(state('T-0103/..')), undefined);
});
