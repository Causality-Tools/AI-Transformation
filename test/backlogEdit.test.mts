import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { withBacklog, type BacklogChoice } from '../src/studio/backlogEdit.mts';
import { checkProject } from '../src/studio/projectFile.mts';

const { EXAMPLE } = createRequire(import.meta.url)('./projects.js') as { EXAMPLE: string };
const TEXT = readFileSync(EXAMPLE, 'utf8');

function edited(text: string, choice: BacklogChoice | null) {
  const result = withBacklog(text, choice);
  if ('problem' in result) assert.fail(result.problem);
  assert.deepEqual(checkProject(result.text).problems, []);
  return { ...result, value: JSON.parse(result.text), before: JSON.parse(text) };
}

/** Everything but `except` is as it was, field for field. */
function restIsSame(before: Record<string, unknown>, after: Record<string, unknown>, ...except: string[]) {
  const without = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !except.includes(k)));
  assert.deepEqual(without(after), without(before));
}

test('backlog edit: a GitHub repository’s issues, changing only the backlog’s own text', () => {
  const r = edited(TEXT, { on: 'github', repository: 'backend' });
  assert.deepEqual(r.value.backlog, { provider: 'gh', repository: 'backend' });
  restIsSame(r.before, r.value, 'backlog');
  assert.equal(r.provider, null);
  assert.equal(r.changes.length, 1);
  const [c] = r.changes;
  assert.equal(TEXT.slice(c!.start, c!.end), '{ "provider": "ado", "team": "Atlas Team" }');
  assert.equal(r.text, TEXT.slice(0, c!.start) + '{ "provider": "gh", "repository": "backend" }' + TEXT.slice(c!.end));
});

test('backlog edit: one of the file’s wikis, named with its own provider', () => {
  const r = edited(TEXT, { on: 'wiki', wiki: 'wiki' });
  assert.deepEqual(r.value.backlog, { provider: 'ado', wiki: 'wiki' });
  restIsSame(r.before, r.value, 'backlog');
  assert.deepEqual([r.provider, r.changes.length], [null, 1]);
  // Back to a team: nothing of the wiki is left behind.
  assert.equal(edited(r.text, { on: 'azure', organization: 'example-org', project: 'Atlas', team: 'Atlas Team' }).text, TEXT);
});

test('backlog edit: another team in a project the file has keeps its provider; a new project adds one, and nothing else', () => {
  const team = edited(TEXT, { on: 'azure', organization: 'EXAMPLE-ORG', project: 'atlas', team: 'Web' });
  assert.deepEqual(team.value.backlog, { provider: 'ado', team: 'Web' });
  assert.deepEqual(team.value.providers, team.before.providers);
  const other = edited(TEXT, { on: 'azure', organization: 'organisation', project: 'Two', team: null });
  assert.equal(other.provider, 'ado-2');
  assert.deepEqual(other.value.backlog, { provider: 'ado-2' });
  assert.deepEqual(other.value.providers, { ...other.before.providers, 'ado-2': { type: 'azure-devops-services', organization: 'organisation', project: 'Two' } });
  restIsSame(other.before, other.value, 'backlog', 'providers');
  // Written as the file's own providers are: one to a line, at their indent.
  assert.match(other.text, /\n {4}"gh": \{ "type": "github", "owner": "example-org" \},\n {4}"ado-2": \{ "type": "azure-devops-services", "organization": "organisation", "project": "Two" \}\n {2}\},/);
});

test('backlog edit: removing takes out the backlog alone, never a provider, and choosing again puts it back in its place', () => {
  const gone = edited(TEXT, null);
  assert.equal('backlog' in gone.value, false);
  restIsSame(gone.before, gone.value, 'backlog');
  assert.equal(gone.text, TEXT.replace(/\n {2}"backlog": .*,/, ''));
  const again = edited(gone.text, { on: 'azure', organization: 'example-org', project: 'Atlas', team: 'Atlas Team' });
  assert.equal(again.text, TEXT);
  // First in its file, or alone with the rest after it, it still leaves good JSON.
  const { backlog, ...rest } = JSON.parse(TEXT);
  const leading = `{"backlog":${JSON.stringify(backlog)},${JSON.stringify(rest).slice(1)}`;
  assert.deepEqual(edited(leading, null).value, rest);
});

test('backlog edit: line ends, tabs and a file on one line are kept as they are', () => {
  const crlf = TEXT.replace(/\n/g, '\r\n');
  const a = edited(crlf, { on: 'azure', organization: 'organisation', project: 'Two', team: 'T' });
  assert.ok(!/[^\r]\n/.test(a.text), 'a bare line end was written');
  const tabs = TEXT.replace(/^( {2})+/gm, (s) => '\t'.repeat(s.length / 2));
  const b = edited(tabs, null);
  const c = edited(b.text, { on: 'github', repository: 'backend' });
  assert.match(c.text, /\]\,\n\t"backlog": \{ "provider": "gh", "repository": "backend" \},\n\t"pipelines"/);
  const { backlog: _, ...rest } = JSON.parse(TEXT);
  const one = edited(JSON.stringify(rest), { on: 'github', repository: 'backend' });
  assert.ok(!one.text.includes('\n') && one.text.includes('], "backlog": { "provider": "gh", "repository": "backend" },"pipelines"'), one.text);
});

test('backlog edit: refused when the file has problems, the choice cannot be written, or the change cannot be made safely', () => {
  const problem = (text: string, choice: BacklogChoice | null) => {
    const r = withBacklog(text, choice);
    return 'problem' in r ? r.problem : 'none';
  };
  assert.match(problem('{ "schemaVersion": 1 }', null), /has problems/);
  assert.match(problem(TEXT, { on: 'github', repository: 'mobile' }), /no longer in the project file/);
  assert.match(problem(TEXT, { on: 'wiki', wiki: 'other' }), /no longer in the project file/);
  assert.match(problem(TEXT, { on: 'azure', organization: 'example-org', project: 'Atlas', team: 'Atlas\u202e' }), /cannot be written/);
  // Two of them: JSON keeps the second, so changing the first would change nothing.
  const twice = TEXT.replace('"pipelines"', '"backlog": { "provider": "ado" },\n  "pipelines"');
  assert.notEqual(problem(twice, { on: 'github', repository: 'backend' }), 'none');
});
