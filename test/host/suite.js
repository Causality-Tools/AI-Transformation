'use strict';

// Runs inside a real VS Code extension host (see run.js), on the made-up workspace from fixture.js. Each check is
// recorded in result.json beside the workspace; any failure fails the run.

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vscode = require('vscode');
const { BAD_PROJECTS, GOOD_PROJECT, HOME_LINKS, SETUP_LINKS } = require('./fixture');

const ID = 'causality-tools.ai-transformation';
const PREVIEW = 'vscode.markdown.preview.editor';
const EDITOR = 'vscode.markdown.editor';
const COMMANDS = ['wikiViewer.refresh', 'wikiViewer.revealCurrent', 'wikiViewer.openSource', 'wikiViewer.openPage', 'aiTransformation.editPage', 'aiTransformation.readPage'];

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

const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs);
const homeTab = () => tabs().find((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('aiTransformation.home'));
const closeAll = () => vscode.commands.executeCommand('workbench.action.closeAllEditors');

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

  // The suite shares this process with the extension, so it sees anything the extension would ask the network for, and
  // nothing reaches it: the public skills library would otherwise be read from the real GitHub.
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = (url, init) => {
    asked.push({ url: String(url), headers: (init && init.headers) || {} });
    return Promise.reject(new TypeError('not in a test'));
  };
  try {
    await check('the extension activates and returns its markdown-it hook', async () => {
      const ext = vscode.extensions.getExtension(ID);
      assert.ok(ext, `${ID} is not loaded`);
      await ext.activate();
      assert.equal(typeof ext.exports.extendMarkdownIt, 'function');
    });

    await check('Home opens by itself in an empty window', async () => {
      assert.ok(await until(() => homeTab(), 8000), `no Home tab (${tabs().map((t) => t.label)})`);
      assert.equal(homeTab().label, 'Home');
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

    await check('Edit swaps the page into the Markdown editor, and Done saves it and goes back to reading', async () => {
      const file = path.join(github, 'Getting-Started.md');
      const before = fs.readFileSync(file, 'utf8');
      const view = () => tabs().filter((t) => t.input instanceof vscode.TabInputCustom && t.input.uri.fsPath === file).map((t) => t.input.viewType);
      assert.equal(vscode.workspace.getConfiguration('markdown.editor').get('initialMode'), 'edit', 'the editor would open locked');
      await vscode.commands.executeCommand('aiTransformation.editPage');
      assert.ok(await until(() => view().join() === EDITOR), `open as ${view()}`);
      const change = new vscode.WorkspaceEdit();
      change.insert(vscode.Uri.file(file), new vscode.Position(0, 2), 'Changed ');
      await vscode.workspace.applyEdit(change);
      await vscode.commands.executeCommand('aiTransformation.readPage');
      assert.ok(await until(() => view().join() === PREVIEW), `open as ${view()}`);
      assert.equal(fs.readFileSync(file, 'utf8'), `${before.slice(0, 2)}Changed ${before.slice(2)}`, 'not saved, or more than the change was');
      fs.writeFileSync(file, before);
    });

    await check('Edit leaves a Markdown file that is in no wiki as it is, the demo’s pages included', async () => {
      const file = path.join(ws, 'examples', 'demo-atlas', 'wiki', 'Home.md');
      await vscode.commands.executeCommand('wikiViewer.openPage', { file });
      const view = () => tabs().filter((t) => t.input instanceof vscode.TabInputCustom && t.input.uri.fsPath === file).map((t) => t.input.viewType);
      assert.ok(await until(() => view().join() === PREVIEW));
      await vscode.commands.executeCommand('aiTransformation.editPage');
      await vscode.commands.executeCommand('aiTransformation.editPage', { file });
      await sleep(1000);
      assert.equal(view().join(), PREVIEW);
      await closeAll();
      await vscode.commands.executeCommand('wikiViewer.openPage', { file: path.join(github, 'Getting-Started.md') });
    });

    await check('Home makes way for a page, returns when the last tab closes, and stays closed once closed by hand', async () => {
      assert.ok(await until(() => !homeTab()), 'Home did not make way for the page');
      await closeAll();
      assert.ok(await until(() => homeTab()), 'Home did not return');
      await vscode.window.tabGroups.close(homeTab());
      await sleep(1000);
      assert.deepEqual(tabs(), [], 'Home came back after being closed');
      await vscode.commands.executeCommand('wikiViewer.openPage', { file: path.join(github, 'Home.md') });
      assert.ok(await until(() => tabs().length === 1));
      await sleep(500);
      await closeAll();
      assert.ok(await until(() => homeTab()), 'Home did not return after another file was opened and closed');
      // Opened by hand, it stays beside a page.
      await vscode.commands.executeCommand('aiTransformation.openHome');
      await vscode.commands.executeCommand('wikiViewer.openPage', { file: path.join(github, 'Home.md') });
      assert.ok(await until(() => tabs().length === 2));
      await sleep(1000);
      assert.ok(homeTab(), 'a Home opened by hand closed itself');
    });

    await check('Home does not open by itself when its setting is off', async () => {
      const config = vscode.workspace.getConfiguration('aiTransformation');
      await config.update('home.openAutomatically', false, vscode.ConfigurationTarget.Global);
      try {
        await closeAll();
        await vscode.commands.executeCommand('wikiViewer.openPage', { file: path.join(github, 'Home.md') });
        await sleep(500);
        await closeAll();
        await sleep(1000);
        assert.deepEqual(tabs(), []);
      } finally {
        await config.update('home.openAutomatically', undefined, vscode.ConfigurationTarget.Global);
      }
    });

    await check('the Studio views and commands are registered', async () => {
      const known = new Set(await vscode.commands.getCommands(true));
      for (const name of ['openHome', 'openOverview', 'openDemo', 'completeSetup', 'undoSetup', 'switchLightDark', 'checkProjectFile', 'openRepositories', 'openBacklog', 'openTeam', 'assessTeam', 'openClaude', 'setUpClaude', 'newProject', 'chooseBacklog', 'removeBacklog', 'cloneMissing']) {
        assert.ok(known.has(`aiTransformation.${name}`), `${name} is missing`);
      }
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

    await check('each Studio row switches the one Studio editor to its own page, titled with its name', async () => {
      const studio = () => tabs().filter((t) => t.input instanceof vscode.TabInputWebview && t.input.viewType.endsWith('aiTransformation.overview'));
      const rows = [['openSkills', 'Agent Skills'], ['openBacklog', 'Backlog'], ['openPulls', 'Pull Requests'], ['openPipelines', 'Pipelines'], ['openRepositories', 'Repositories'], ['openClaude', 'Claude'], ['openTeam', 'Status'], ['openOverview', 'Overview']];
      for (const [command, title] of rows) {
        await vscode.commands.executeCommand(`aiTransformation.${command}`);
        const shown = await until(() => studio().length === 1 && studio()[0].label === title);
        assert.ok(shown, `${command} left ${studio().map((t) => t.label).join(', ') || 'no Studio editor'}`);
      }
    });

    await check('Open Demo Project shows the made-up project in its own panel, titled as a demo', async () => {
      await vscode.commands.executeCommand('aiTransformation.openDemo');
      const shown = await until(() => {
        const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
        const input = tab && tab.input;
        return input instanceof vscode.TabInputWebview && input.viewType.endsWith('aiTransformation.demo') && tab.label === 'Project Atlas (demo)';
      });
      assert.ok(shown, `the demo tab did not open with its title (${vscode.window.tabGroups.activeTabGroup.activeTab?.label})`);
    });

    await check('a project file at the top of the folder names the project and its repositories, read from Git', async () => {
      const state = () => vscode.commands.executeCommand('aiTransformation.overview.state');
      const wait = async (test, ms = 15000) => {
        let last;
        for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (test((last = await state()))) return last;
        throw new Error(`the Overview did not get there: ${JSON.stringify({ project: last.project, repositories: last.repositories })}`);
      };
      // The example below the top, in examples/demo-atlas, and the ones in projects/ are not this folder's project.
      await wait((s) => s.project.status === 'none' && s.repositories.status === 'ready' && s.repositories.from === 'window');
      const file = path.join(ws, 'made-up.ai-project.json');
      const project = JSON.parse(fs.readFileSync(path.join(ws, GOOD_PROJECT), 'utf8'));
      project.repositories[0].path = 'clones/frontend';
      project.repositories[1].path = 'backend';
      project.repositories.push({ ...project.repositories[0], id: 'later', remote: `${project.repositories[0].remote}2`, path: 'clones/later' });
      fs.writeFileSync(file, JSON.stringify(project));
      const before = asked.length;
      try {
        const s = await wait((x) => x.project.status === 'ready' && x.repositories.items.filter((r) => r.status === 'ready').length === 2);
        assert.equal(s.project.name, project.displayName);
        assert.deepEqual(
          s.repositories.items.map((r) => [r.label, r.status, r.branch, r.changes, r.ahead]),
          [
            ['frontend', 'ready', 'main', 1, null],
            ['backend', 'ready', 'main', 1, null],
            ['later', 'missing', null, 0, null],
          ],
        );
        assert.ok(!JSON.stringify(s).includes(ws) && !JSON.stringify(s).includes('dev.azure.com'), 'a folder or an address reached the page');
        // Listed, and nothing asked of Azure DevOps before the person connects.
        assert.deepEqual(s.backlog, { status: 'signedOut', source: `Azure DevOps, ${project.providers.ado.project}, ${project.backlog.team}`, note: null });
        assert.equal(s.project.backlog, 'azure');
        assert.deepEqual(s.pulls, { status: 'signedOut', source: `Azure DevOps, ${project.repositories[0].remote.split('/')[4]}; GitHub`, note: null });
        assert.equal(s.missing, project.wikis.length + 1, 'what is not on this computer');
        assert.deepEqual([s.hosts.azure.repositories, s.hosts.github.repositories > 0], [2, true]);
        assert.deepEqual([s.pipelines.status, s.hosts.azure.connected, s.hosts.github.connected], ['signedOut', false, false]);
        for (const open of ['openBacklog', 'openPulls', 'openPipelines', 'openSkills']) await vscode.commands.executeCommand(`aiTransformation.${open}`);
        await sleep(500);
        // Nothing asked of Azure DevOps or GitHub as the person before they connect. Only the skills library, which is
        // public, is read: from its two fixed places, with no sign-in. The network is closed here, so it says why not.
        const now = asked.slice(before);
        const LIB = ['https://api.github.com/repos/Causality-Tools/Agentic-Skills-Library/', 'https://raw.githubusercontent.com/Causality-Tools/Agentic-Skills-Library/'];
        assert.ok(now.length && now.every((a) => LIB.some((at) => a.url.startsWith(at))), JSON.stringify(now.map((a) => a.url)));
        assert.ok(now.every((a) => !Object.keys(a.headers).some((h) => /authori[sz]ation|cookie/i.test(h))), 'a sign-in was sent');
        assert.match((await wait((x) => x.skills.library.status === 'failed')).skills.library.problem, /GitHub could not be reached/);
        // What Claude Code would need is worked out, and nothing is written until the person says so.
        const { claude } = await wait((x) => x.claude.status === 'ready' && x.claude.sights[0].reach === 'partly');
        assert.deepEqual(claude.sights.map((x) => [x.what, x.reach]).slice(0, 2), [['repositories', 'partly'], ['wikis', 'no']]);
        assert.deepEqual(claude.steps.map((x) => [x.part, x.state]), [['map', 'missing'], ['connection', 'missing'], ['ask', 'missing'], ['guide', 'missing']]);
        for (const f of ['CLAUDE.md', '.mcp.json', '.claude']) assert.ok(!fs.existsSync(path.join(ws, f)), `${f} was written`);
        // What Claude is told: the made-up Claude folder's CLAUDE.md, named but never by its path.
        const { told } = await wait((x) => x.told.status === 'ready' && x.told.files.length > 0);
        assert.deepEqual(told.files.map((f) => [f.group, f.kind, f.name, f.canDelete]), [['personal', 'instructions', 'CLAUDE.md', true]]);
        assert.ok(!JSON.stringify(told.files).includes(process.env.CLAUDE_CONFIG_DIR), 'a path reached the page');
        fs.writeFileSync(path.join(ws, '.mcp.json'), '{ not json');
        await wait((x) => x.claude.steps.find((p) => p.part === 'connection').state === 'blocked');
        fs.rmSync(path.join(ws, '.mcp.json'));
        // A backlog of a repository's issues on GitHub: named, and nothing asked of GitHub before the person connects.
        const asking = asked.length;
        project.backlog = { provider: 'gh', repository: 'backend' };
        fs.writeFileSync(file, JSON.stringify(project));
        const onGitHub = await wait((x) => x.project.backlog === 'github' && x.backlog.status === 'signedOut');
        assert.equal(onGitHub.backlog.source, `GitHub, ${new URL(project.repositories[1].remote).pathname.slice(1).replace(/\.git$/, '')}`);
        await vscode.commands.executeCommand('aiTransformation.openBacklog');
        await sleep(300);
        assert.ok(asked.slice(asking).every((a) => LIB.some((at) => a.url.startsWith(at))), JSON.stringify(asked.slice(asking).map((a) => a.url)));
        // A backlog kept in a wiki that a link leads to: read with no sign-in, and again when a page changes.
        const stories = path.join(ws, '..', 'elsewhere', 'stories');
        const desk = (facts) => fs.writeFileSync(path.join(stories, 'Backlog-Desk.md'), `### T-0101 Made up\n*M1 · Must${facts}*\n\n* Given it, then it works.\n`);
        fs.mkdirSync(stories, { recursive: true });
        fs.writeFileSync(path.join(stories, 'Backlog.md'), '| Milestone | Name |\n| --- | --- |\n| **M1** | A first visit |\n');
        desk('');
        fs.symlinkSync(stories, path.join(ws, 'stories'), 'junction');
        const unasked = asked.length;
        project.wikis.push({ id: 'stories', provider: 'gh', remote: 'https://github.com/example-org/stories.wiki.git', path: 'stories', branch: 'master' });
        project.backlog = { provider: 'gh', wiki: 'stories' };
        fs.writeFileSync(file, JSON.stringify(project));
        const inWiki = await wait((x) => x.project.backlog === 'wiki' && x.backlog.status === 'ready');
        assert.deepEqual([inWiki.backlog.source, inWiki.backlog.sprint.name, inWiki.backlog.items.map((w) => [w.id, w.state])], ['Wiki, stories', 'M1: A first visit', [['T-0101', 'Ready']]]);
        assert.ok(!JSON.stringify(inWiki).includes(stories) && !JSON.stringify(inWiki).includes(ws), 'a folder reached the page');
        await sleep(500);
        desk(' · Doing: Developer A');
        await wait((x) => x.backlog.status === 'ready' && x.backlog.items[0]?.assignedTo === 'Developer A');
        assert.ok(asked.slice(unasked).every((a) => LIB.some((at) => a.url.startsWith(at))), JSON.stringify(asked.slice(unasked).map((a) => a.url)));
        fs.rmSync(path.join(ws, 'stories'));
        project.wikis.pop();
        delete project.backlog;
        fs.writeFileSync(file, JSON.stringify(project));
        await wait((x) => x.backlog.status === 'absent' && x.backlog.why === 'notListed' && x.project.backlog === null);
        fs.rmSync(path.join(ws, 'clones', 'frontend', 'new.txt'));
        // Git looks again by itself only while the window is in front, which a test window may not be.
        await vscode.extensions.getExtension('vscode.git').exports.getAPI(1).getRepository(vscode.Uri.file(path.join(ws, 'clones', 'frontend'))).status();
        await wait((x) => x.repositories.items[0].changes === 0);
        fs.writeFileSync(file, '{}');
        await wait((x) => x.project.status === 'invalid' && x.repositories.from === 'window' && x.backlog.why === 'noProject' && x.pulls.why === 'noProject' && x.pipelines.why === 'noProject');
      } finally {
        fs.rmSync(file, { force: true });
      }
      await wait((x) => x.project.status === 'none');
      await vscode.commands.executeCommand('aiTransformation.openRepositories');
    });

    await check('a copied skill that is newer in the skills library says what changed, and VS Code shows the two side by side', async () => {
      const sha = (kind, text) => crypto.createHash(kind).update(text).digest('hex');
      const md = (version, more = '') => `---\nname: tally\ndescription: Tallies.\nmetadata:\n  category: Made up\n  version: "${version}"\n---\n${more}`;
      const [was, is, script] = [md('0.1'), md('0.2', '\nCounts by group.\n'), 'ap.add_argument("--by-group")\n'];
      const [commit, tree] = ['c'.repeat(40), 'b'.repeat(40)];
      // The library as GitHub would give it, made up and with no network: its commit, its list of files, then each file.
      const files = { 'tally/SKILL.md': is, 'tally/scripts/tally.py': script };
      const blob = (text) => ({ mode: '100644', type: 'blob', sha: sha('sha1', `blob ${Buffer.byteLength(text)}\0${text}`), size: Buffer.byteLength(text) });
      const listed = { truncated: false, tree: [{ path: 'tally', mode: '040000', type: 'tree', sha: tree }, ...Object.entries(files).map(([f, text]) => ({ path: f, ...blob(text) }))] };
      const closed = globalThis.fetch;
      globalThis.fetch = async (url) => {
        if (url.endsWith('/commits/main')) return new Response(commit);
        if (url.includes('/git/trees/')) return new Response(JSON.stringify(listed));
        const text = files[String(url).split(`/${commit}/skills/`)[1]];
        return new Response(text ?? 'Not Found', { status: text === undefined ? 404 : 200 });
      };
      const skill = path.join(ws, '.claude', 'skills', 'tally');
      const file = path.join(ws, 'made-up.ai-project.json');
      try {
        fs.mkdirSync(skill, { recursive: true });
        fs.writeFileSync(path.join(skill, 'SKILL.md'), was);
        const hash = sha('sha256', `SKILL.md\0${was.length}\0${was}`);
        fs.writeFileSync(path.join(skill, '.skill-origin.json'), JSON.stringify({ from: 'github', id: 'tally', hash, repo: 'Causality-Tools/Agentic-Skills-Library', commit: 'a'.repeat(40), tree: 'a'.repeat(40) }));
        fs.copyFileSync(path.join(ws, ...GOOD_PROJECT.split('/')), file);
        const row = async () => (await vscode.commands.executeCommand('aiTransformation.overview.state')).skills.rows.find((r) => r.id === 'tally');
        let now;
        for (const end = Date.now() + 15000; Date.now() < end && !now?.change; await sleep(150)) now = await row();
        assert.deepEqual([now?.place, now?.copied, now?.drift], ['project', 'github', 'newer']);
        assert.deepEqual(now.change, { from: '0.1', to: '0.2', files: [{ path: 'SKILL.md', how: 'changed' }, { path: 'scripts/tally.py', how: 'added' }], more: 0, commands: { added: ['tally.py'], removed: [] } });
        // As the page's "See what changed" asks for it: the project's file, and the library's from the extension.
        const there = (f) => vscode.Uri.from({ scheme: 'ai-transformation-skill', path: `/tally/${f}`, query: tree });
        const here = (f) => vscode.Uri.file(path.join(skill, ...f.split('/')));
        assert.equal((await vscode.workspace.openTextDocument(there('SKILL.md'))).getText(), is);
        assert.equal((await vscode.workspace.openTextDocument(there('scripts/tally.py'))).getText(), script);
        await vscode.commands.executeCommand('vscode.changes', 'tally: here, and newer in the skills library', [[here('SKILL.md'), here('SKILL.md'), there('SKILL.md')], [here('scripts/tally.py'), undefined, there('scripts/tally.py')]]);
        assert.ok(await until(() => tabs().some((t) => t.label.startsWith('tally: here, and newer'))), `no comparison (${tabs().map((t) => t.label)})`);
        assert.equal(fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8'), was, 'written without a yes');
        await closeAll();
      } finally {
        globalThis.fetch = closed;
        fs.rmSync(file, { force: true });
        fs.rmSync(path.join(ws, '.claude'), { recursive: true, force: true });
      }
    });

    await check('a team report in the folder is found, read and marked, and one for a restricted project is not asked for', async () => {
      const state = async () => (await vscode.commands.executeCommand('aiTransformation.overview.state')).team;
      const wait = async (test, ms = 15000) => {
        let last;
        for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) if (test((last = await state()))) return last;
        throw new Error(`Status did not get there: ${JSON.stringify(last)}`);
      };
      await wait((t) => t.assess === 'ready' && t.reports.length === 0);
      const root = path.join(ws, 'team-skills');
      const dir = path.join(root, '2026-12-15-2105');
      const file = path.join(ws, 'made-up.ai-project.json');
      const { team } = JSON.parse(fs.readFileSync(path.join(vscode.extensions.getExtension(ID).extensionPath, 'examples', 'demo-atlas', 'project.json'), 'utf8'));
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.mkdirSync(path.join(root, 'not-a-report'));
        fs.writeFileSync(path.join(dir, 'brief.md'), 'Made up.');
        await wait((t) => t.reports.length === 1 && t.reports[0].status === 'waiting');
        fs.writeFileSync(path.join(dir, 'report.json'), '{"schemaVersion": 1}');
        await wait((t) => t.reports[0].status === 'unreadable' && /missing field/.test(t.reports[0].problem));
        const text = JSON.stringify(team);
        fs.writeFileSync(path.join(dir, 'report.json'), text);
        const t = await wait((x) => x.reports[0].status === 'ready');
        assert.deepEqual([t.reports[0].people, t.reports[0].page, t.reports[0].checkedAt], [3, false, null]);
        assert.ok(!JSON.stringify(t).includes(ws) && !JSON.stringify(t).includes('Developer A'), 'a folder or a name reached the Overview');
        // Checked means this report: the mark falls away when the report changes.
        const sha256 = require('crypto').createHash('sha256').update(text).digest('hex');
        fs.writeFileSync(path.join(dir, 'checked.json'), JSON.stringify({ checkedAt: '2026-12-15T22:00:00.000Z', sha256 }));
        await wait((x) => x.reports[0].checkedAt === '2026-12-15T22:00:00.000Z');
        fs.writeFileSync(path.join(dir, 'report.json'), `${text} `);
        await wait((x) => x.reports[0].checkedAt === null);
        const project = JSON.parse(fs.readFileSync(path.join(ws, GOOD_PROJECT), 'utf8'));
        fs.writeFileSync(file, JSON.stringify({ ...project, classification: 'restricted' }));
        await wait((x) => x.assess === 'restricted' && x.reports.length === 1);
        await vscode.commands.executeCommand('aiTransformation.openTeam');
      } finally {
        fs.rmSync(file, { force: true });
        fs.rmSync(root, { recursive: true, force: true });
      }
      await wait((t) => t.assess === 'ready' && t.reports.length === 0);
    });

    const demoWiki = path.join(vscode.extensions.getExtension(ID).extensionPath, 'examples', 'demo-atlas', 'wiki');

    await check('a demo wiki page opens in the preview; its links lead to pages that exist and its contents list works', async () => {
      assert.equal(await vscode.commands.executeCommand('aiTransformation.demo.openTarget', 'g0'), true);
      const home = path.join(demoWiki, 'Home.md');
      const shown = await until(() => {
        const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
        return input instanceof vscode.TabInputCustom && input.viewType === PREVIEW && input.uri.fsPath === home;
      });
      assert.ok(shown, 'the preview did not open');
      for (const page of fs.readdirSync(demoWiki).filter((f) => f.endsWith('.md'))) {
        const html = await render(path.join(demoWiki, page));
        const links = all(/data-href="([^"#]+)[^"]*"/g, html);
        for (const href of links) {
          assert.ok(fs.existsSync(path.join(demoWiki, decodeURIComponent(href))), `${page} links to ${href}, which does not exist`);
        }
        if (page === 'Home.md') {
          assert.ok(links.length >= 5, 'Home has too few links');
          assert.ok(/<nav class="wiki-toc">/.test(html) && !html.includes('[[_TOC_]]'), 'no contents list on Home');
        }
      }
    });

    await check('a demo source file opens read-only', async () => {
      let opened = false;
      for (let i = 0; i < 100 && !opened; i++) {
        opened = await vscode.commands.executeCommand('aiTransformation.demo.openTarget', `f${i}`);
      }
      assert.ok(opened, 'no file target opened');
      const doc = vscode.window.activeTextEditor && vscode.window.activeTextEditor.document;
      assert.ok(doc, 'no editor');
      assert.equal(doc.uri.scheme, 'ai-transformation-demo');
      assert.ok(doc.getText().includes('made-up Project Atlas'), 'the file is not the demo file');
      // Typing, as a person would. The same keystrokes land in an ordinary editor, so the check can fail.
      const before = doc.getText();
      await vscode.commands.executeCommand('type', { text: 'changed ' });
      assert.equal(doc.getText(), before, 'typing changed the demo file');
      assert.equal(doc.isDirty, false);
      assert.equal(await doc.save(), false, 'the demo file could be saved');
      const control = await vscode.workspace.openTextDocument({ content: 'x' });
      await vscode.window.showTextDocument(control);
      await vscode.commands.executeCommand('type', { text: 'changed ' });
      assert.equal(control.getText(), 'changed x', 'typing does not reach an ordinary editor, so the check proves nothing');
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    });

    await check('the demo opens nothing it did not offer', async () => {
      for (const target of ['../../project.json', 'g999', 'w0', 'f-1', { target: 'g0' }]) {
        assert.equal(await vscode.commands.executeCommand('aiTransformation.demo.openTarget', target), false, String(target));
      }
      const notOffered = vscode.Uri.from({ scheme: 'ai-transformation-demo', path: '/project.json' });
      await assert.rejects(Promise.resolve(vscode.workspace.openTextDocument(notOffered)));
    });

    // What VS Code itself says about a project file, from the schema, and what the extension adds.
    const said = (doc, mine) => vscode.languages.getDiagnostics(doc.uri).filter((d) => (d.source === 'AI Transformation') === mine);
    // In a tab of its own: VS Code's JSON support checks only what is in one.
    const open = async (file) => {
      const doc = await vscode.workspace.openTextDocument(path.join(ws, file));
      await vscode.window.showTextDocument(doc, { preview: false });
      return doc;
    };
    const texts = (doc, found) => found.map((d) => doc.getText(d.range));

    await check('VS Code and the extension split a bad project file between them, and never both report it', async () => {
      const docs = [];
      for (const b of BAD_PROJECTS) docs.push({ ...b, doc: await open(b.file) });
      const good = await open(GOOD_PROJECT);
      const quiet = () => docs.filter((b) => !said(b.doc, !b.schema).length).map((b) => b.name).join(', ');
      await until(() => !quiet(), 20000);
      assert.equal(quiet(), '', `nobody reported: ${quiet()}`);
      // Every file that should have a report has one by now, so the good ones have been read too.
      await sleep(1000);
      const both = docs.filter((b) => said(b.doc, b.schema).length).map((b) => b.name).join(', ');
      assert.equal(both, '', `the wrong half reported too: ${both}`);
      const onGood = vscode.languages.getDiagnostics(good.uri).map((d) => d.message).join(', ');
      assert.equal(onGood, '', `the good file: ${onGood}`);
      for (const b of docs.filter((x) => !x.schema)) {
        assert.deepEqual(texts(b.doc, said(b.doc, true)), [`"${b.at.split('.').pop()}"`], b.name);
      }
    });

    await check('VS Code suggests the fields of a project file, and starts a new one', async () => {
      const suggest = async (text, offset) => {
        const file = path.join(ws, 'projects', `new-${offset}.ai-project.json`);
        fs.writeFileSync(file, text);
        const doc = await vscode.workspace.openTextDocument(file);
        const list = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', doc.uri, doc.positionAt(offset));
        return list.items.map((i) => (typeof i.label === 'string' ? i.label : i.label.label));
      };
      const fields = await suggest('{  }', 2);
      for (const f of ['schemaVersion', 'projectId', 'classification', 'repositories']) assert.ok(fields.includes(f), `${f} (${fields})`);
      assert.ok((await suggest('', 0)).includes('New project'));
      const labels = await suggest('{ "classification": "" }', 21);
      assert.ok(labels.some((l) => l.includes('client-confidential')), String(labels));
    });

    await check('Check Project File counts the problems, and they follow an edit', async () => {
      const run = () => vscode.commands.executeCommand('aiTransformation.checkProjectFile');
      const doc = await open(GOOD_PROJECT);
      const editor = vscode.window.activeTextEditor;
      assert.equal(await run(), 0);
      const swap = (from, to) =>
        editor.edit((e) => {
          const start = doc.getText().indexOf(from);
          assert.ok(start >= 0, from);
          e.replace(new vscode.Range(doc.positionAt(start), doc.positionAt(start + from.length)), to);
        });
      await swap('"repos/backend"', '"repos/Frontend"');
      assert.ok(await until(() => said(doc, true).length === 1), 'the clash was not reported as it was typed');
      await swap('"branch": "wikiMaster"', '"branch": "--bad"');
      assert.equal(await run(), 2);
      await swap('"repos/Frontend"', '"repos/backend"');
      assert.ok(await until(() => !said(doc, true).length), 'the report stayed after the clash was put right');
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    });

    await check('with VS Code’s JSON checks off, the extension reports everything itself', async () => {
      const b = BAD_PROJECTS.find((x) => x.name === 'a token');
      const doc = await open(b.file);
      const json = vscode.workspace.getConfiguration('json');
      await json.update('validate.enable', false, vscode.ConfigurationTarget.Global);
      try {
        assert.ok(await until(() => said(doc, true).length === 1 && !said(doc, false).length), 'not taken over');
      } finally {
        await json.update('validate.enable', undefined, vscode.ConfigurationTarget.Global);
      }
      assert.ok(await until(() => !said(doc, true).length && said(doc, false).length === 1), 'not handed back');
      await closeAll();
    });

    // VS Code always draws the theme of an extension under development, so which theme a person sees by default, or
    // after choosing their own, can only be checked with the packed extension installed. This checks the settings.
    const held = (key) => vscode.workspace.getConfiguration().inspect(key);
    const put = (key, value) => vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global);
    const KEYS = [
      'window.autoDetectColorScheme',
      'workbench.colorTheme',
      'workbench.preferredDarkColorTheme',
      'workbench.preferredLightColorTheme',
      'window.title',
      'workbench.startupEditor',
    ];
    // VS Code sends an extension's saved values back to it a moment later, so for about a fifth of a second after an
    // undo the old record can reappear. No person sets up again that fast; these checks would.
    const settled = () => sleep(600);
    const own = () => Object.fromEntries(KEYS.map((k) => [k, held(k).globalValue]).filter(([, v]) => v !== undefined));

    await check('the look is there by default, and following light or dark is not', async () => {
      assert.equal(held('workbench.colorTheme').defaultValue, 'AI Transformation Dark');
      assert.equal(held('window.title').defaultValue, '${rootName}${separator}Causality Tools');
      assert.equal(held('workbench.startupEditor').defaultValue, 'none');
      assert.equal(held('window.autoDetectColorScheme').defaultValue, false);
      assert.deepEqual(own(), {}, 'a setting was written without being asked');
    });

    await check('Complete Setup writes one setting on untouched settings, and Undo Setup removes it', async () => {
      assert.equal(await vscode.commands.executeCommand('aiTransformation.completeSetup'), true);
      assert.deepEqual(own(), { 'window.autoDetectColorScheme': true });
      assert.equal(await vscode.commands.executeCommand('aiTransformation.completeSetup'), true, 'a second run');
      assert.equal(await vscode.commands.executeCommand('aiTransformation.undoSetup'), true);
      assert.deepEqual(own(), {});
      await settled();
    });

    await check('Complete Setup replaces a person’s own settings, and Undo Setup puts them back exactly', async () => {
      const mine = { 'window.title': '${activeEditorShort}', 'workbench.preferredLightColorTheme': 'Quiet Light', 'workbench.startupEditor': 'readme' };
      for (const [k, v] of Object.entries(mine)) await put(k, v);
      try {
        // Two at once are one.
        const both = await Promise.all([1, 2].map(() => vscode.commands.executeCommand('aiTransformation.completeSetup')));
        assert.deepEqual(both, [true, true]);
        assert.deepEqual(own(), { 'window.autoDetectColorScheme': true });
        assert.equal(vscode.workspace.getConfiguration().get('window.title'), '${rootName}${separator}Causality Tools');
        assert.equal(await vscode.commands.executeCommand('aiTransformation.undoSetup'), true);
        assert.deepEqual(own(), mine);
      } finally {
        for (const k of KEYS) await put(k, undefined);
        await settled();
      }
    });

    await check('Switch Between Light and Dark changes the theme, after setup too, and Undo Setup takes it back', async () => {
      const { Dark, Light } = vscode.ColorThemeKind;
      const kind = () => vscode.window.activeColorTheme.kind;
      await vscode.commands.executeCommand('aiTransformation.completeSetup');
      const first = kind();
      for (const expected of first === Light ? [Dark, Light, Dark] : [Light, Dark, Light]) {
        await vscode.commands.executeCommand('aiTransformation.switchLightDark');
        assert.ok(await until(() => kind() === expected), `the theme did not become ${expected}`);
      }
      assert.equal(held('window.autoDetectColorScheme').globalValue, undefined);
      await vscode.commands.executeCommand('aiTransformation.undoSetup');
      assert.deepEqual(own(), {});
    });

    await check('the AI Transformation colour themes load', async () => {
      const workbench = vscode.workspace.getConfiguration('workbench');
      assert.equal(held('window.autoDetectColorScheme').globalValue, undefined, 'following light or dark would hide the theme set here');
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
    globalThis.fetch = realFetch;
    fs.writeFileSync(path.join(ws, '..', 'result.json'), JSON.stringify({ checks }, null, 2));
  }

  const failed = checks.filter((c) => !c.ok);
  if (failed.length) throw new Error(`${failed.length} of ${checks.length} host checks failed`);
};
