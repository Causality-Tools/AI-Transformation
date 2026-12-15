'use strict';

// The made-up workspace the host suite opens: one Azure DevOps wiki and one GitHub wiki, with pages whose links,
// images and [[_TOC_]] exercise the Markdown preview. Nothing here comes from a real wiki.

const { bad, good } = require('../projects');
const { ADO, GITHUB, prefixed } = require('../tree');

const SETUP = [
  '# Setup',
  '',
  '[[_TOC_]]',
  '',
  '## First step',
  '',
  'See [home](/Home), [guides](/Guides), [dash](/Guides/Dash-%2D-Page), [two words](/Guides/Two%20Words),',
  '[café](/Guides/Caf%C3%A9) and [reference](/Reference).',
  '',
  '![diagram](/.attachments/diagram.svg)',
  '',
  '## Second step',
  '',
  '### Detail',
  '',
  '[outside](https://example.com) and [anchor](#first-step).',
  '',
].join('\n');

const HOME = ['# Home', '', '[Getting started](Getting-Started) and [notes](Notes#part-two).', ''].join('\n');

/** Project files: the good one, and each bad one as { file, name, at, schema }. */
const GOOD_PROJECT = 'projects/good.ai-project.json';
const BAD_PROJECTS = bad().map((b, i) => ({ ...b, file: `projects/bad-${i}.ai-project.json` }));

/** Relative path to text, for `makeTree`. */
const WORKSPACE = {
  ...prefixed('ado-wiki', { ...ADO, 'Guides/Setup.md': SETUP }),
  ...prefixed('github-wiki', { ...GITHUB, 'Home.md': HOME }),
  // A copy of the demo project's wiki, as in a clone of this repository: it must not be found as a wiki.
  ...prefixed('examples/demo-atlas/wiki', { '.order': 'Home\n', 'Home.md': '# Made-up demo\n' }),
  [GOOD_PROJECT]: JSON.stringify(good(), null, 2),
  ...Object.fromEntries(BAD_PROJECTS.map((b) => [b.file, b.text])),
};

/** What each Azure DevOps link in Setup.md must become, in order. */
const SETUP_LINKS = [
  '../Home.md',
  '../Guides.md',
  'Dash-%252D-Page.md',
  'Two-Words.md',
  'Caf%C3%A9.md',
  '../Reference/README.md',
  'https://example.com',
  '#first-step',
];

module.exports = {
  BAD_PROJECTS,
  GOOD_PROJECT,
  HOME_LINKS: ['Getting-Started', 'Notes#part-two'],
  SETUP_LINKS,
  WORKSPACE,
};
