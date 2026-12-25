// The Studio editor: one webview panel in the editor area, showing one page at a time (the Overview, or one
// feature), titled with that page's name. It loads only the bundled files in dist/webview, under a content
// security policy with a fresh nonce, and takes only the messages protocol.mts allows.

import * as vscode from 'vscode';
import { overviewState, wikiId, type OverviewState, type WikiInfo } from './overview.mts';
import type { AzureAccounts } from './azureAccounts.mts';
import { azureTargets } from './azurePulls.mts';
import type { GitHubAccounts } from './githubAccounts.mts';
import { githubTargets } from './githubPulls.mts';
import type { BacklogSource } from './backlogSource.mts';
import type { ClaudeSource } from './claudeSource.mts';
import type { ToldSource } from './toldSource.mts';
import type { CloneSource } from './cloneSource.mts';
import type { ProjectSource } from './projectSource.mts';
import { PROTOCOL_VERSION, parseToExtension, type Screen, type ToWebview } from './protocol.mts';
import type { PipelineSource } from './pipelineSource.mts';
import type { PullSource } from './pullSource.mts';
import type { RepositorySource } from './repositorySource.mts';
import { pageTitle } from './sections.mts';
import type { SkillSource } from './skillSource.mts';
import type { TeamSource } from './teamSource.mts';
import type { Look } from './setup.mts';
import { tabIcon, webviewHtml } from './webviewHtml.mts';

type Unsent<T> = T extends unknown ? Omit<T, 'v' | 'requestId'> : never;

export const OVERVIEW_VIEW_TYPE = 'aiTransformation.overview';

/** What the Studio needs from the wiki viewer. */
export interface WikiApi {
  /** The wikis found, or undefined before the first search finishes. */
  list(): WikiInfo[] | undefined;
  /** When the wikis were last read, or undefined before the first read. */
  observedAt(): Date | undefined;
  onDidChange: vscode.Event<unknown>;
  openPage(file: string): Thenable<unknown>;
}

/** The colours in use, and the way to change them. */
export interface LookApi {
  current(): Look | 'other' | null;
  onDidChange: vscode.Event<unknown>;
  pick(look: Look): void;
}

/** Everything the Overview shows, and what its buttons reach. */
export interface Sources {
  wiki: WikiApi;
  look: LookApi;
  project: ProjectSource;
  repositories: RepositorySource;
  azure: AzureAccounts;
  github: GitHubAccounts;
  backlog: BacklogSource;
  pulls: PullSource;
  pipelines: PipelineSource;
  team: TeamSource;
  claude: ClaudeSource;
  told: ToldSource;
  skills: SkillSource;
  clones: CloneSource;
  /** Check Project File, on the project's own file. */
  checkProject(): void;
}

/** Opens a wiki's first page. The id is resolved here, against the wikis the extension found; a webview never names
 *  a file. */
export function openWiki(wiki: WikiApi, id: string): void {
  const target = (wiki.list() ?? []).find((_, i) => wikiId(i) === id);
  if (target?.home) void wiki.openPage(target.home);
  else void vscode.commands.executeCommand('aiTransformation.wiki.focus');
}

/** What the Overview shows now. */
export function currentState({ wiki, look, project, repositories, azure, github, backlog, pulls, pipelines, team, claude, told, skills, clones }: Sources): OverviewState {
  const file = project.found.status === 'ready' ? project.found.project : undefined;
  return overviewState({
    wikis: wiki.list(),
    workspace: vscode.workspace.name ?? vscode.workspace.workspaceFolders?.[0]?.name,
    observedAt: wiki.observedAt(),
    look: look.current(),
    project: project.view(),
    repositories: repositories.state(),
    backlog: backlog.state(),
    pulls: pulls.state(),
    pipelines: pipelines.state(),
    hosts: {
      azure: { repositories: file ? azureTargets(file).length : 0, connected: azure.connected, note: azure.note },
      github: { repositories: file ? githubTargets(file).length : 0, connected: github.connected, note: github.note },
    },
    team: team.state(),
    claude: claude.state(),
    told: told.state(),
    skills: skills.state(),
    missing: clones.missing,
  });
}

export class OverviewPanel {
  private static current: OverviewPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly sources: Sources;
  private readonly disposables: vscode.Disposable[] = [];
  private sent = 0;
  /** The part to open at, kept until the page is ready to hear it. */
  private waiting: Screen | undefined;
  private ready = false;

  /** With no page named, the Studio editor is shown at the page it was on. */
  static show(extensionUri: vscode.Uri, sources: Sources, screen?: Screen): void {
    if (OverviewPanel.current) {
      OverviewPanel.current.panel.reveal();
      OverviewPanel.current.go(screen);
      return;
    }
    const root = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
    const panel = vscode.window.createWebviewPanel(OVERVIEW_VIEW_TYPE, pageTitle(screen ?? 'overview'), vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [root],
    });
    panel.iconPath = tabIcon(extensionUri);
    OverviewPanel.current = new OverviewPanel(panel, root, sources);
    // A new editor starts at the Overview, so it is told only of another page.
    if (screen !== 'overview') OverviewPanel.current.go(screen);
  }

  private constructor(panel: vscode.WebviewPanel, root: vscode.Uri, sources: Sources) {
    this.panel = panel;
    this.sources = sources;
    const { wiki, look, project, repositories, azure, github, backlog, pulls, pipelines, team, claude, told, skills, clones } = sources;
    panel.webview.html = webviewHtml(panel.webview, root, { title: 'Overview', bundle: 'overview' });
    this.disposables.push(
      panel.onDidDispose(() => this.dispose()),
      panel.webview.onDidReceiveMessage((raw) => this.receive(raw)),
      // VS Code throws a hidden tab's page away, and the page says it is ready again when it is back.
      panel.onDidChangeViewState(() => {
        if (!panel.visible) this.ready = false;
        else for (const source of [backlog, pulls, pipelines]) source.shown();
      }),
      ...[wiki, look, project, repositories, azure, github, backlog, pulls, pipelines, team, claude, told, skills, clones].map((source) => source.onDidChange(() => this.post())),
    );
  }

  private go(screen: Screen | undefined): void {
    if (!screen) return;
    this.panel.title = pageTitle(screen);
    if (this.ready) this.send({ type: 'screen.show', payload: { screen } });
    else this.waiting = screen;
  }

  private receive(raw: unknown): void {
    const message = parseToExtension(raw);
    if (!message) {
      console.warn('[ai-transformation] the Overview sent a message that was not allowed; it was ignored');
      return;
    }
    switch (message.type) {
      case 'overview.ready': {
        this.ready = true;
        this.post();
        const screen = this.waiting;
        this.waiting = undefined;
        this.go(screen);
        break;
      }
      case 'project.check':
        this.sources.checkProject();
        break;
      case 'azure.connect':
      case 'azure.otherAccount':
        void this.sources.azure.connect(message.type === 'azure.otherAccount');
        break;
      case 'azure.disconnect':
        void this.sources.azure.disconnect();
        break;
      case 'github.connect':
      case 'github.otherAccount':
        void this.sources.github.connect(message.type === 'github.otherAccount');
        break;
      case 'github.disconnect':
        void this.sources.github.disconnect();
        break;
      case 'backlog.choose':
        void vscode.commands.executeCommand('aiTransformation.chooseBacklog');
        break;
      case 'backlog.remove':
        void vscode.commands.executeCommand('aiTransformation.removeBacklog');
        break;
      case 'backlog.refresh':
        this.sources.backlog.refresh();
        break;
      case 'backlog.item':
        void this.sources.backlog.item(message.payload.id).then((item) => {
          if (item) this.send({ type: 'item.state', payload: item });
        });
        break;
      case 'backlog.browse':
        this.sources.backlog.browse(message.payload.id);
        break;
      case 'pulls.refresh':
        this.sources.pulls.refresh();
        break;
      case 'pulls.pull':
        void this.sources.pulls.pull(message.payload.key).then((pull) => {
          if (pull) this.send({ type: 'pull.state', payload: pull });
        });
        break;
      case 'pulls.browse':
        this.sources.pulls.browse(message.payload.key);
        break;
      case 'pipelines.refresh':
        this.sources.pipelines.refresh();
        break;
      case 'pipelines.run':
        void this.sources.pipelines.run(message.payload.key).then((run) => {
          if (run) this.send({ type: 'run.state', payload: run });
        });
        break;
      case 'pipelines.browse':
        this.sources.pipelines.browse(message.payload.key);
        break;
      case 'pipelines.file':
        this.sources.pipelines.openFile(message.payload.key);
        break;
      case 'team.assess':
        void this.sources.team.assess();
        break;
      case 'team.report': {
        const report = this.sources.team.report(message.payload.report);
        if (report) this.send({ type: 'report.state', payload: report });
        break;
      }
      case 'team.page':
        this.sources.team.openPage(message.payload.report);
        break;
      case 'team.folder':
        this.sources.team.showFolder(message.payload.report);
        break;
      case 'team.again':
        void this.sources.team.askAgain(message.payload.report);
        break;
      case 'team.check':
      case 'team.uncheck':
        void this.sources.team.setChecked(message.payload.report, message.type === 'team.check');
        break;
      case 'project.new':
        void vscode.commands.executeCommand('aiTransformation.newProject');
        break;
      case 'project.clone':
        void this.sources.clones.run();
        break;
      case 'claude.setUp':
        void this.sources.claude.setUp();
        break;
      case 'claude.try':
        void this.sources.claude.tryIt();
        break;
      case 'claude.get':
        this.sources.claude.getClaude();
        break;
      case 'claude.team':
        void this.sources.claude.chooseTeam();
        break;
      case 'skills.off':
      case 'skills.on':
        void this.sources.skills.switch(message.payload.place, message.payload.id, message.type === 'skills.off');
        break;
      case 'skills.allOff':
      case 'skills.allOn':
        void this.sources.skills.switchAll(message.payload.category, message.type === 'skills.allOff');
        break;
      case 'skills.update':
        void this.sources.skills.update(message.payload.place, message.payload.id);
        break;
      case 'skills.updateAll':
        void this.sources.skills.updateAll();
        break;
      case 'skills.changes':
        void this.sources.skills.changes(message.payload.place, message.payload.id);
        break;
      case 'skills.compare':
        void this.sources.skills.compare(message.payload.place, message.payload.id);
        break;
      case 'skills.improve':
        void this.sources.skills.improve(message.payload.place, message.payload.id);
        break;
      case 'skills.create':
        void this.sources.skills.create();
        break;
      case 'skills.refresh':
        void this.sources.skills.refresh();
        break;
      case 'skills.open':
        void this.sources.skills.open(message.payload.place, message.payload.id);
        break;
      case 'told.refresh':
        this.sources.told.refresh();
        break;
      case 'told.open':
        void this.sources.told.open(message.payload.id);
        break;
      case 'told.delete':
        void this.sources.told.delete(message.payload.id);
        break;
      case 'repositories.show':
        void vscode.commands.executeCommand('workbench.view.scm');
        break;
      case 'wiki.show':
        void vscode.commands.executeCommand('aiTransformation.wiki.focus');
        break;
      case 'demo.show':
        void vscode.commands.executeCommand('aiTransformation.openDemo');
        break;
      case 'look.pick':
        this.sources.look.pick(message.payload.look);
        break;
      case 'screen.shown':
        this.panel.title = pageTitle(message.payload.screen);
        // Claude writes its memory as it works: the page shows it as it is now.
        if (message.payload.screen === 'claude') this.sources.told.refresh();
        break;
      case 'wiki.open':
        openWiki(this.sources.wiki, message.payload.wikiId);
        break;
    }
  }

  private post(): void {
    this.send({ type: 'overview.state', payload: currentState(this.sources) });
  }

  private send(message: Unsent<ToWebview>): void {
    void this.panel.webview.postMessage({ v: PROTOCOL_VERSION, requestId: `state-${++this.sent}`, ...message });
  }

  private dispose(): void {
    OverviewPanel.current = undefined;
    for (const d of this.disposables.splice(0)) d.dispose();
  }
}
