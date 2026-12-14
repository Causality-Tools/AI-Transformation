'use strict';

// Runs inside a real VS Code extension host (see run.js), on the made-up workspace from fixture.js. Each check is
// recorded in result.json beside the workspace; any failure fails the run.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { HOME_LINKS, SETUP_LINKS } = require('./fixture');

const ID = 'causality-tools.wiki-viewer';
const PREVIEW = 'vscode.markdown.preview.editor';
const COMMANDS = ['wikiViewer.refresh', 'wikiViewer.revealCurrent', 'wikiViewer.openSource', 'wikiViewer.openPage'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const all = (re, text) => [...text.matchAll(re)].map((m) => m[1]);

async function render(file) {
  const doc = await vscode.workspace.openTextDocument(file);
  return vscode.commands.executeCommand('markdown.api.render', doc);
}

async function until(test, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    if (test()) return true;
  }
  return test();
}

exports.run = async function run() {
  const ws = vscode.workspace.workspaceFolders[0].uri.fsPath;
  const ado = path.join(ws, 'ado-wiki');
  const github = path.join(ws, 'github-wiki');
  const checks = [];
  const check = async (name, fn) => {
    try {
      await fn();
      checks.push({ name, ok: true });
    } catch (err) {
      checks.push({ name, ok: false, error: String((err && err.message) || err) });
    }
  };

  try {
    await check('the extension activates and returns its markdown-it hook', async () => {
      const ext = vscode.extensions.getExtension(ID);
      assert.ok(ext, `${ID} is not loaded`);
      await ext.activate();
      assert.equal(typeof ext.exports.extendMarkdownIt, 'function');
    });

    await check('its commands and the Explorer Wiki view are registered', async () => {
      const known = new Set(await vscode.commands.getCommands(true));
      for (const id of COMMANDS) assert.ok(known.has(id), `${id} is missing`);
      await vscode.commands.executeCommand('wikiViewer.pages.focus');
    });

    await check('Refresh finds the Azure DevOps and the GitHub wiki', async () => {
      const found = await vscode.commands.executeCommand('wikiViewer.refresh');
      assert.deepEqual(
        found.map((w) => [w.label, w.kind, path.basename(w.dir)]),
        [
          ['ado-wiki', 'ado', 'ado-wiki'],
          ['github-wiki', 'github', 'github-wiki'],
        ],
      );
    });

    await check('Azure DevOps root links, %2D names and attachments resolve in the preview', async () => {
      const html = await render(path.join(ado, 'Guides', 'Setup.md'));
      assert.deepEqual(all(/data-href="([^"]*)"/g, html), SETUP_LINKS);
      assert.deepEqual(all(/data-src="([^"]*)"/g, html), ['../.attachments/diagram.svg']);
    });

    await check('[[_TOC_]] becomes a contents list whose links match the heading ids', async () => {
      const html = await render(path.join(ado, 'Guides', 'Setup.md'));
      const nav = html.match(/<nav class="wiki-toc">[\s\S]*?<\/nav>/);
      assert.ok(nav, 'no contents list');
      assert.ok(!html.includes('[[_TOC_]]'), 'the marker is still shown');
      const ids = new Set(all(/<h[1-6][^>]*\sid="([^"]+)"/g, html));
      const targets = all(/href="#([^"]+)"/g, nav[0]);
      assert.deepEqual(targets, ['setup', 'first-step', 'second-step', 'detail']);
      for (const t of targets) assert.ok(ids.has(t), `no heading with id ${t}`);
    });

    await check('GitHub bare links are left to the built-in preview', async () => {
      const html = await render(path.join(github, 'Home.md'));
      assert.deepEqual(all(/data-href="([^"]*)"/g, html), HOME_LINKS);
      assert.ok(!html.includes('wiki-toc'));
    });

    await check('Open Page shows the page in the Markdown preview', async () => {
      const file = path.join(github, 'Getting-Started.md');
      await vscode.commands.executeCommand('wikiViewer.openPage', { file });
      const shown = await until(() => {
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        const input = tab && tab.input;
        return input instanceof vscode.TabInputCustom && input.viewType === PREVIEW && input.uri.fsPath === file;
      });
      assert.ok(shown, 'the preview tab did not open');
    });

    await check('the Studio views and the Open Overview command are registered', async () => {
      const known = new Set(await vscode.commands.getCommands(true));
      assert.ok(known.has('aiTransformation.openOverview'), 'aiTransformation.openOverview is missing');
      await vscode.commands.executeCommand('aiTransformation.nav.focus');
      await vscode.commands.executeCommand('aiTransformation.wiki.focus');
    });

    await check('Open Overview shows the dashboard panel', async () => {
      await vscode.commands.executeCommand('aiTransformation.openOverview');
      const shown = await until(() => {
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        const input = tab && tab.input;
        return input instanceof vscode.TabInputWebview && input.viewType.endsWith('aiTransformation.overview');
      });
      assert.ok(shown, 'the Overview tab did not open');
    });

    await check('the AI Transformation colour themes load', async () => {
      const workbench = vscode.workspace.getConfiguration('workbench');
      const { Dark, Light } = vscode.ColorThemeKind;
      try {
        for (const [label, kind] of [
          ['AI Transformation Light', Light],
          ['AI Transformation Dark', Dark],
        ]) {
          await workbench.update('colorTheme', label, vscode.ConfigurationTarget.Global);
          assert.ok(await until(() => vscode.window.activeColorTheme.kind === kind), `${label} did not apply`);
        }
      } finally {
        await workbench.update('colorTheme', undefined, vscode.ConfigurationTarget.Global);
      }
    });

    await check('wikiViewer.roots limits the wikis to the ones named', async () => {
      const config = vscode.workspace.getConfiguration('wikiViewer');
      await config.update('roots', ['github-wiki'], vscode.ConfigurationTarget.Workspace);
      try {
        const found = await vscode.commands.executeCommand('wikiViewer.refresh');
        assert.deepEqual(
          found.map((w) => [w.label, w.kind]),
          [['github-wiki', 'github']],
        );
      } finally {
        await config.update('roots', undefined, vscode.ConfigurationTarget.Workspace);
      }
    });
  } finally {
    fs.writeFileSync(path.join(ws, '..', 'result.json'), JSON.stringify({ checks }, null, 2));
  }

  const failed = checks.filter((c) => !c.ok);
  if (failed.length) throw new Error(`${failed.length} of ${checks.length} host checks failed`);
};
