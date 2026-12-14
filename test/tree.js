'use strict';

// Writes a synthetic wiki into a fresh temporary folder: `files` maps a relative path to its text.

const fs = require('fs');
const os = require('os');
const path = require('path');

function makeTree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-viewer-'));
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return root;
}

/** An Azure DevOps wiki: `.order` files, a page with sub-pages, a README folder, a gap folder, a literal %2D. */
const ADO = {
  '.order': 'Home\nGuides\nReference\n',
  'Home.md': '# Home\n',
  'Guides.md': '# Guides\n',
  'Guides/.order': 'Setup\nDash-%2D-Page\n',
  'Guides/Setup.md': '# Setup\n',
  'Guides/Dash-%2D-Page.md': '# Dash - Page\n',
  'Guides/Unlisted.md': '# Unlisted\n',
  'Guides/Two-Words.md': '# Two Words\n',
  'Guides/Café.md': '# Café\n',
  'Reference/README.md': '# Reference\n',
  'Reference/Topic.md': '# Topic\n',
  'Gap/Inner/.order': 'Leaf\n',
  'Gap/Inner/Leaf.md': '# Leaf\n',
  '.attachments/diagram.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
};

/** A copy of an Azure DevOps wiki whose root folder has no `.order`; only its sub-page folders do. */
const SPLIT = {
  'Area.md': '# Area\n',
  'Area/Year.md': '# Year\n',
  'Area/Year/.order': 'Month\n',
  'Area/Year/Month.md': '# Month\n',
  'Topic.md': '# Topic\n',
  'Topic/.order': 'Sub\n',
  'Topic/Sub.md': '# Sub\n',
};

/** A GitHub wiki with a sidebar, a footer, a page the sidebar leaves out and a link to no page. */
const GITHUB = {
  '_Sidebar.md': [
    '**[Home](Home)**',
    '',
    '**Start**',
    '- [Getting started](Getting-Started)',
    '- [Gone](No-Such-Page)',
    '',
    '**More**',
    '- [Notes](Notes#part-two)',
    '- [Site](https://example.com)',
    '',
  ].join('\n'),
  '_Footer.md': 'Footer\n',
  'Home.md': '# Home\n',
  'Getting-Started.md': '# Getting started\n',
  'Notes.md': '# Notes\n',
  'Orphan-Page.md': '# Orphan\n',
};

function prefixed(prefix, files) {
  return Object.fromEntries(Object.entries(files).map(([rel, text]) => [`${prefix}/${rel}`, text]));
}

module.exports = { ADO, GITHUB, SPLIT, makeTree, prefixed };
