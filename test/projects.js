'use strict';

// Made-up project files, each wrong in one way, for the unit tests and for the host suite, which also asks VS Code's
// own JSON support about every one. `at` is the field a problem must name; `schema` says who reports it: VS Code,
// from the schema, or the extension, because no schema can say it.

const fs = require('fs');
const path = require('path');

const EXAMPLE = path.join(__dirname, '..', 'examples', 'demo-atlas', 'atlas.ai-project.json');
const good = () => JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));

const ADO = 'https://dev.azure.com/example-org/Atlas/_git/frontend';
const SECRET = 'made-up-secret-0000';
const remote = (value, schema = true) => ({ at: 'repositories[0].remote', schema, change: (p) => (p.repositories[0].remote = value) });
const folder = (value, schema = true) => ({ at: 'repositories[0].path', schema, change: (p) => (p.repositories[0].path = value) });
const branch = (value) => ({ at: 'repositories[0].branch', schema: true, change: (p) => (p.repositories[0].branch = value) });

const BAD = {
  'another version': { at: 'schemaVersion', schema: true, change: (p) => (p.schemaVersion = 2) },
  'a version in quotes': { at: 'schemaVersion', schema: true, change: (p) => (p.schemaVersion = '1') },
  'an unknown field': { at: 'hooks', schema: true, change: (p) => (p.hooks = { postOpen: 'run me' }) },
  'an unknown field in a repository': { at: 'repositories[1].command', schema: true, change: (p) => (p.repositories[1].command = 'run me') },
  'environment variables': { at: 'env', schema: true, change: (p) => (p.env = { PATH: '/made/up' }) },
  'no confidentiality label': { at: 'the file', schema: true, change: (p) => delete p.classification },
  'an unknown confidentiality label': { at: 'classification', schema: true, change: (p) => (p.classification = 'secret') },
  'a missing branch': { at: 'repositories[0]', schema: true, change: (p) => delete p.repositories[0].branch },
  'a list that is not one': { at: 'wikis', schema: true, change: (p) => (p.wikis = {}) },
  'an id with capitals': { at: 'repositories[0].id', schema: true, change: (p) => (p.repositories[0].id = 'Frontend') },
  'a name with a hidden character': { at: 'displayName', schema: true, change: (p) => (p.displayName = 'Atlas\u202e') },
  'an unknown kind of provider': { at: 'providers.gh', schema: true, change: (p) => (p.providers.gh = { type: 'gitlab', owner: 'example-org' }) },
  'a provider without its organisation': { at: 'providers.ado', schema: true, change: (p) => delete p.providers.ado.organization },
  'a pipeline number in quotes': { at: 'pipelines[0].definitionId', schema: true, change: (p) => (p.pipelines[0].definitionId = '11') },
  'too many repositories': {
    at: 'repositories',
    schema: true,
    change: (p) => (p.repositories = Array.from({ length: 101 }, (_, i) => ({ ...p.repositories[0], id: `r${i}`, remote: `${ADO}${i}`, path: `repos/r${i}` }))),
  },

  'http': remote(ADO.replace('https', 'http')),
  'ssh': remote('git@ssh.dev.azure.com:v3/example-org/Atlas/frontend'),
  'a file address': remote('file:///made/up/frontend'),
  'a git helper': remote('ext::sh -c made-up'),
  'another host': remote('https://example.com/example-org/Atlas/_git/frontend'),
  'a host that starts the same': remote('https://dev.azure.com.example.com/example-org/Atlas/_git/frontend'),
  'a host behind a user name': remote('https://dev.azure.com@example.com/example-org/Atlas/_git/frontend'),
  'a user name': remote(ADO.replace('//', '//example-org@')),
  'a token': remote(ADO.replace('//', `//me:${SECRET}@`)),
  'a token in a query': remote(`${ADO}?token=${SECRET}`),
  'a fragment': remote(`${ADO}#${SECRET}`),
  'a port': remote(ADO.replace('.com/', '.com:8443/')),
  'dots in an address': remote('https://dev.azure.com/example-org/../other/_git/frontend'),
  'encoded dots in an address': remote('https://dev.azure.com/example-org/%2e%2e/_git/frontend'),
  'a GitHub repository called ..': remote('https://github.com/example-org/..'),
  'an address with a line break': remote(`${ADO}\n`),
  'another organisation': remote(ADO.replace('example-org', 'other-org'), false),
  'an organisation on the wrong host': remote('https://github.com/example-org/frontend.git', false),

  'a folder outside': folder('../frontend'),
  'a folder outside, later on': folder('repos/../../frontend'),
  'an absolute folder': folder('/made/up'),
  'a Windows drive': folder('C:/made-up'),
  'backslashes': folder('repos\\frontend'),
  'a network folder': folder('\\\\server\\share'),
  'a home folder': folder('~/frontend'),
  'the project folder itself': folder('.'),
  'git’s own folder': folder('repos/.git'),
  'a folder ending in a dot': folder('repos/frontend.'),
  'a folder ending in a slash': folder('repos/frontend/'),
  'an empty folder name': folder('repos//frontend'),
  'a Windows device': folder('repos/aux', false),
  'a Windows device with an ending': folder('repos/NUL.txt', false),
  'the same folder twice': { at: 'repositories[1].path', schema: false, change: (p) => (p.repositories[1].path = 'repos/frontend') },
  'the same folder but for capitals': { at: 'repositories[1].path', schema: false, change: (p) => (p.repositories[1].path = 'Repos/Frontend') },
  'a folder inside another': { at: 'repositories[1].path', schema: false, change: (p) => (p.repositories[1].path = 'repos/frontend/backend') },
  'a folder around another': { at: 'repositories[1].path', schema: false, change: (p) => (p.repositories[1].path = 'repos') },

  'a branch that looks like an option': branch('--upload-pack=made-up'),
  'a branch with dots': branch('a..b'),
  'a branch with a space': branch('my branch'),
  'a branch ending in .lock': branch('main.lock'),

  'the same id twice': { at: 'repositories[1].id', schema: false, change: (p) => (p.repositories[1].id = 'wiki') },
  'the same address twice': {
    at: 'repositories[1].remote',
    schema: false,
    change: (p) => Object.assign(p.repositories[1], { provider: 'ado', remote: `${ADO.replace('Atlas', 'atlas')}` }),
  },
  'a provider that is not there': { at: 'wikis[0].provider', schema: false, change: (p) => (p.wikis[0].provider = 'other') },
  'a provider named like a built-in': { at: 'wikis[0].provider', schema: false, change: (p) => (p.wikis[0].provider = 'constructor') },
  'a backlog on GitHub that names no repository': { at: 'backlog', schema: false, change: (p) => (p.backlog = { provider: 'gh' }) },
  'a backlog on GitHub with a team': { at: 'backlog.team', schema: false, change: (p) => (p.backlog = { provider: 'gh', repository: 'backend', team: 'Atlas Team' }) },
  'a backlog on GitHub in a repository not listed': { at: 'backlog.repository', schema: false, change: (p) => (p.backlog = { provider: 'gh', repository: 'mobile' }) },
  'a backlog on GitHub in a repository on Azure DevOps': { at: 'backlog.repository', schema: false, change: (p) => (p.backlog = { provider: 'gh', repository: 'frontend' }) },
  'a backlog on Azure DevOps that names a repository': { at: 'backlog.repository', schema: false, change: (p) => (p.backlog.repository = 'frontend') },
  'a backlog repository that is no id': { at: 'backlog.repository', schema: true, change: (p) => (p.backlog = { provider: 'gh', repository: 'Back End' }) },
  'a backlog in a wiki not listed': { at: 'backlog.wiki', schema: false, change: (p) => (p.backlog = { provider: 'ado', wiki: 'other' }) },
  'a backlog in a wiki on another provider': { at: 'backlog.provider', schema: false, change: (p) => (p.backlog = { provider: 'gh', wiki: 'wiki' }) },
  'a backlog in a wiki with a team': { at: 'backlog.team', schema: false, change: (p) => (p.backlog.wiki = 'wiki') },
  'a backlog in a wiki that also names a repository': { at: 'backlog.repository', schema: false, change: (p) => (p.backlog = { provider: 'ado', wiki: 'wiki', repository: 'frontend' }) },
  'a backlog wiki that is no id': { at: 'backlog.wiki', schema: true, change: (p) => (p.backlog = { provider: 'ado', wiki: '../wiki' }) },
  'the same pipeline twice': { at: 'pipelines[1].definitionId', schema: false, change: (p) => (p.pipelines[1].definitionId = 11) },
};

/** Each bad file as [name, text, at, schema]. */
const bad = () =>
  Object.entries(BAD).map(([name, { at, schema, change }]) => {
    const project = good();
    change(project);
    return { name, text: JSON.stringify(project, null, 2), at, schema };
  });

module.exports = { EXAMPLE, SECRET, bad, good };
