import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readSource } from '../src/studio/jsonSource.mts';
import { MAX_PROJECT_FILE_CHARS, PROJECT_FILE, checkProject, summary, type ProjectFile } from '../src/studio/projectFile.mts';
import { CLASSIFICATIONS, PROJECT_SCHEMA } from '../src/studio/projectSchema.mts';

interface Bad {
  name: string;
  text: string;
  at: string;
  schema: boolean;
}
const { EXAMPLE, SECRET, bad, good } = createRequire(import.meta.url)('./projects.js') as {
  EXAMPLE: string;
  SECRET: string;
  bad(): Bad[];
  good(): ProjectFile;
};
/** `repositories[1].remote`, or "the file" for the whole of it. */
const fieldName = (path: readonly (string | number)[]) =>
  path.reduce<string>((all, p) => (typeof p === 'number' ? `${all}[${p}]` : all ? `${all}.${p}` : p), '') || 'the file';
const at = (value: unknown) => checkProject(JSON.stringify(value)).problems.map((p) => fieldName(p.path));

test('project file: the made-up example is good, and fits the demo project it stands for', () => {
  const { problems, project } = checkProject(readFileSync(EXAMPLE, 'utf8'));
  assert.deepEqual(problems, []);
  assert.equal(
    summary(project!),
    'Project Atlas (made up): no problems found. 1 wiki, 2 repositories, 2 pipelines; internal. The addresses were not contacted.',
  );
  const demo = JSON.parse(readFileSync(new URL('../examples/demo-atlas/project.json', import.meta.url), 'utf8'));
  const places = (list: { id: string; path: string }[]) => list.map((r) => [r.id, r.path]);
  assert.deepEqual(places(project!.repositories), places(demo.repositories));
  assert.ok(Object.values(project!.providers).every((p) => ('owner' in p ? p.owner : p.organization) === 'example-org'));
});

test('project file: each bad one is refused at the right field, by the right half, and never repeats a secret', () => {
  const files = bad();
  assert.ok(files.length >= 50 && files.some((f) => f.text.includes(SECRET)));
  for (const { name, text, at: field, schema } of files) {
    const { problems, project } = checkProject(text);
    assert.equal(project, undefined, name);
    assert.deepEqual([...new Set(problems.map((p) => [fieldName(p.path), p.inSchema].join()))], [[field, schema].join()], name);
    for (const p of problems) assert.ok(!p.message.includes(SECRET), name);
  }
});

test('project file: every problem is listed at once, in the order of the file', () => {
  const project = good() as any;
  project.hooks = {};
  delete project.wikis[0].branch;
  project.repositories[0].remote = 'http://example.com/a';
  project.repositories[0].path = 'wiki/inside';
  project.repositories[1].id = 'frontend';
  project.classification = 'secret';
  assert.deepEqual(at(project), [
    'classification',
    'wikis[0]',
    'repositories[0].remote',
    'repositories[0].path',
    'repositories[1].id',
    'hooks',
  ]);
});

test('project file: a clash names the other entry as the person wrote it, or by its place', () => {
  const project = good() as any;
  project.repositories[1].path = 'Repos/frontend';
  project.pipelines[1].definitionId = 11;
  const messages = (value: unknown) => checkProject(JSON.stringify(value)).problems.map((p) => p.message);
  assert.deepEqual(messages(project), ['Repository "frontend" already has this folder.', 'Pipeline "Frontend" is the same one.']);
  project.repositories[0].id = 'Not Right';
  project.repositories[1].path = 'repos/frontend/inside';
  assert.ok(messages(project).includes('This folder and that of Repository 1 are one inside the other. Each needs its own.'));
});

test('project file: what is allowed', () => {
  const accepts = (change: (p: any) => void, why: string) => {
    const project = good();
    change(project);
    assert.deepEqual(at(project), [], why);
  };
  for (const label of CLASSIFICATIONS) accepts((p) => (p.classification = label), label);
  accepts((p) => Object.assign(p, { wikis: [], repositories: [], providers: {}, backlog: undefined, pipelines: undefined }), 'nothing yet');
  accepts((p) => (p.repositories[0].remote = 'https://dev.azure.com/Example-Org/Two%20Words/_git/front.end'), 'capitals and spaces');
  accepts((p) => (p.wikis[0] = { ...p.wikis[0], provider: 'gh', remote: 'https://github.com/example-org/backend.wiki.git' }), 'a GitHub wiki');
  accepts((p) => (p.repositories[0].path = 'repos/console'), 'a name that only starts like a Windows device');
  accepts((p) => Object.assign(p.repositories[1], { path: 'repos/frontend-2' }), 'a folder that only starts the same');
  accepts((p) => (p.repositories[0].branch = 'release/2.0_x'), 'a branch with a slash');
  accepts((p) => (p.displayName = 'Café 東京 & co.'), 'a name in any script');
  accepts((p) => (p.backlog = { provider: 'gh', repository: 'backend' }), 'a backlog of a GitHub repository’s issues');
  accepts((p) => (p.backlog = { provider: 'ado' }), 'a backlog on the project’s default team');
  accepts((p) => (p.backlog = { provider: 'ado', wiki: 'wiki' }), 'a backlog kept in a wiki');
});

test('project file: known by its ending, as VS Code matches it', () => {
  assert.ok(PROJECT_FILE.test('/made/up/Atlas 2.ai-project.json'));
  for (const name of ['Atlas.AI-Project.json', 'ai-project.json', 'a.ai-project.json.bak']) assert.ok(!PROJECT_FILE.test(`/made/up/${name}`), name);
});

test('project file: text that is not a project is refused without quoting it', () => {
  const only = (text: string) => {
    const { problems, project } = checkProject(text);
    assert.equal(project, undefined);
    assert.equal(problems.length, 1);
    return problems[0]!.message;
  };
  const broken = only(`{ "token": ${SECRET} }`);
  assert.match(broken, /not valid JSON/);
  assert.ok(!broken.includes(SECRET));
  assert.match(only(`"${'x'.repeat(MAX_PROJECT_FILE_CHARS)}"`), /larger than 256 KB/);
  assert.match(only('['.repeat(50) + ']'.repeat(50)), /nested too deeply/);
  for (const text of ['null', '[]', '3', '"x"']) assert.match(only(text), /must be a group of fields/);
});

test('project file: a newer version is named as the one problem, whatever else is in it', () => {
  const { problems } = checkProject(JSON.stringify({ schemaVersion: 2, somethingNew: true, wikis: 'changed' }));
  assert.deepEqual(problems.map((p) => fieldName(p.path)), ['schemaVersion']);
  assert.match(problems[0]!.message, /update the extension/);
});

test('project file: a field written twice is refused, since only the last would count', () => {
  const text = readFileSync(EXAMPLE, 'utf8').replace('"branch": "main"', '"branch": "other", "br\\u0061nch": "main"');
  const { problems } = checkProject(text);
  assert.deepEqual(problems.map((p) => [fieldName(p.path), p.inSchema]), [['repositories[0].branch', true]]);
  assert.equal(checkProject('{"__proto__": {}, "schemaVersion": 1}').problems.some((p) => fieldName(p.path) === '__proto__'), true);
});

test('json source: finds each field and list entry in the text, whatever its spacing and escapes', () => {
  const text = '\n{ "a\\"}" : [ 1 , { "b":"]\\\\" } ,[] ],"c":{"d" :true}, "e":-1.5e3 }\n';
  JSON.parse(text);
  const source = readSource(text);
  const slice = (...path: (string | number)[]) => {
    const { start, end } = source.find(path);
    return text.slice(start, end);
  };
  assert.equal(slice('a"}'), '"a\\"}"');
  assert.equal(slice('a"}', 0), '1');
  assert.equal(slice('a"}', 1), '{ "b":"]\\\\" }');
  assert.equal(slice('a"}', 1, 'b'), '"b"');
  assert.equal(slice('a"}', 2), '[]');
  assert.equal(slice('c', 'd'), '"d"');
  assert.equal(slice('e'), '"e"');
  assert.deepEqual(source.repeated, []);
});

test('project schema: the committed file is up to date, and every field explains itself', () => {
  const file = new URL('../schemas/ai-project.schema.json', import.meta.url);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), PROJECT_SCHEMA, 'run npm run build to refresh schemas/');
  const visit = (schema: any, name: string) => {
    if (schema.type === 'object') assert.notEqual(schema.additionalProperties, undefined, `${name} takes any field`);
    if (schema.pattern) assert.ok(schema.patternErrorMessage, `${name} has no plain message`);
    for (const [key, s] of Object.entries<any>(schema.properties ?? {})) {
      assert.ok(s.description, `${name}.${key} has no description`);
      visit(s, `${name}.${key}`);
    }
    for (const s of [schema.items, schema.propertyNames, schema.additionalProperties, ...(schema.oneOf ?? [])]) if (s) visit(s, `${name}/`);
  };
  visit(PROJECT_SCHEMA, 'project');
});

test('project schema: the New project snippet makes a good file once its gaps are filled', () => {
  const filled = JSON.stringify(PROJECT_SCHEMA.defaultSnippets![0]!.body).replace(/\$\{\d+(?:\|([^,|]+)[^}]*\||:([^}]*))\}/g, (_, choice, text) => choice ?? text);
  assert.ok(!filled.includes('${'));
  assert.deepEqual(checkProject(filled).problems, []);
});

const IS_CLONE = existsSync(new URL('../.git', import.meta.url));
test('repository: git ignores every project file but the made-up example', { skip: !IS_CLONE }, () => {
  const ignored = (file: string) => {
    try {
      execFileSync('git', ['check-ignore', '--quiet', '--no-index', file], { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'ignore' });
      return true;
    } catch (err) {
      if ((err as { status?: number }).status === 1) return false;
      throw err;
    }
  };
  assert.equal(ignored('anything.ai-project.json'), true);
  assert.equal(ignored('examples/real.ai-project.json'), true);
  assert.equal(ignored('examples/demo-atlas/atlas.ai-project.json'), false);
});
