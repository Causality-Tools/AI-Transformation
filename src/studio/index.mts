// The Studio: AI Transformation's own views, beside the Wiki Viewer. src/extension.js loads this bundle
// (dist/studio.js) inside a guard, so the wiki keeps working if it is missing or fails.

import * as vscode from 'vscode';
import { AzureAccounts } from './azureAccounts.mts';
import { BacklogChooser } from './backlogChooser.mts';
import { BacklogSource } from './backlogSource.mts';
import { ClaudeSource } from './claudeSource.mts';
import { ToldSource } from './toldSource.mts';
import { CloneSource } from './cloneSource.mts';
import { GitHubAccounts } from './githubAccounts.mts';
import { DEMO_SCHEME, DemoData, DemoFiles, DemoPanel, openDemoTarget } from './demoPanel.mts';
import { Home } from './homePanel.mts';
import { NavTree } from './navTree.mts';
import { NewProject } from './newProject.mts';
import { OverviewPanel, currentState, type Sources, type WikiApi } from './overviewPanel.mts';
import { ProjectChecks } from './projectChecks.mts';
import { ProjectSource } from './projectSource.mts';
import { PipelineSource } from './pipelineSource.mts';
import { PullSource } from './pullSource.mts';
import { RepositorySource } from './repositorySource.mts';
import { SkillSource } from './skillSource.mts';
import { TeamSource } from './teamSource.mts';
import type { Look } from './setup.mts';
import { Setup } from './setupService.mts';

/** Long enough after start-up for Home to have opened, if it is going to. */
const OFFER_MS = 2000;

export function activate(context: vscode.ExtensionContext, wiki: WikiApi): void {
  const demo = new DemoData(context.extensionUri);
  const open = (target: unknown) => openDemoTarget(demo, wiki, target);
  const setup = new Setup(context.globalState);
  const nav = new NavTree(setup);
  const look = {
    current: () => setup.look(),
    onDidChange: setup.onDidChange,
    pick: (choice: Look) => void pickLook(setup, choice),
  };
  const checks = new ProjectChecks();
  const project = new ProjectSource();
  const repositories = new RepositorySource(project);
  const azure = new AzureAccounts(project, context.globalState);
  const github = new GitHubAccounts(project, context.globalState);
  const backlog = new BacklogSource(project, azure, github);
  const chooser = new BacklogChooser(project, azure);
  const pulls = new PullSource(project, azure, github);
  const pipelines = new PipelineSource(project, azure, repositories);
  const team = new TeamSource(project, repositories);
  const claude = new ClaudeSource(project, repositories);
  const told = new ToldSource(project);
  const skills = new SkillSource(project, context.extensionUri, context.workspaceState, github, context.globalStorageUri);
  const clones = new CloneSource(project, repositories);
  const newProject = new NewProject(context.globalState, project, azure, clones, claude);
  const sources: Sources = {
    wiki,
    look,
    project,
    repositories,
    azure,
    github,
    backlog,
    pulls,
    pipelines,
    team,
    claude,
    told,
    skills,
    clones,
    checkProject: () => void project.open().then(() => checks.run()),
  };
  context.subscriptions.push(
    setup,
    checks,
    project,
    repositories,
    azure,
    github,
    backlog,
    pulls,
    pipelines,
    team,
    claude,
    told,
    skills,
    clones,
    nav,
    vscode.window.createTreeView('aiTransformation.nav', { treeDataProvider: nav }),
    vscode.commands.registerCommand('aiTransformation.openOverview', () => OverviewPanel.show(context.extensionUri, sources, 'overview')),
    vscode.commands.registerCommand('aiTransformation.openBacklog', () => OverviewPanel.show(context.extensionUri, sources, 'backlog')),
    vscode.commands.registerCommand('aiTransformation.openPulls', () => OverviewPanel.show(context.extensionUri, sources, 'pulls')),
    vscode.commands.registerCommand('aiTransformation.openPipelines', () => OverviewPanel.show(context.extensionUri, sources, 'pipelines')),
    vscode.commands.registerCommand('aiTransformation.openRepositories', () => OverviewPanel.show(context.extensionUri, sources, 'repositories')),
    vscode.commands.registerCommand('aiTransformation.openTeam', () => OverviewPanel.show(context.extensionUri, sources, 'team')),
    vscode.commands.registerCommand('aiTransformation.assessTeam', () => team.assess()),
    vscode.commands.registerCommand('aiTransformation.openClaude', () => OverviewPanel.show(context.extensionUri, sources, 'claude')),
    vscode.commands.registerCommand('aiTransformation.setUpClaude', () => claude.setUp()),
    vscode.commands.registerCommand('aiTransformation.openSkills', () => OverviewPanel.show(context.extensionUri, sources, 'skills')),
    vscode.commands.registerCommand('aiTransformation.newProject', () => newProject.run()),
    vscode.commands.registerCommand('aiTransformation.chooseBacklog', () => chooser.choose()),
    vscode.commands.registerCommand('aiTransformation.removeBacklog', () => chooser.remove()),
    vscode.commands.registerCommand('aiTransformation.cloneMissing', () => clones.run()),
    vscode.commands.registerCommand('aiTransformation.checkProjectFile', () => checks.run()),
    vscode.commands.registerCommand('aiTransformation.switchLightDark', () => {
      const light = vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light;
      return pickLook(setup, light ? 'dark' : 'light');
    }),
    vscode.commands.registerCommand('aiTransformation.openDemo', () => DemoPanel.show(context.extensionUri, demo, open)),
    // Not in the manifest, so not in the Command Palette: the demo panel's own route to open what it offers, by
    // opaque id only. The host tests use it to follow the same route.
    vscode.commands.registerCommand('aiTransformation.demo.openTarget', open),
    // Not in the manifest either: exactly what the Overview is sent, for the host tests.
    vscode.commands.registerCommand('aiTransformation.overview.state', () => currentState(sources)),
    vscode.workspace.registerTextDocumentContentProvider(DEMO_SCHEME, new DemoFiles(demo)),
  );

  const home = new Home(context.extensionUri, wiki, setup);
  const complete = () => completeSetup(setup, home);
  context.subscriptions.push(
    home,
    vscode.commands.registerCommand('aiTransformation.openHome', () => home.show()),
    vscode.commands.registerCommand('aiTransformation.completeSetup', complete),
    vscode.commands.registerCommand('aiTransformation.undoSetup', () => undoSetup(setup, home)),
  );
  context.subscriptions.push(offerSetup(setup, home, complete));
  void newProject.resume();
}

/** Finishes setup and shows the Studio side bar. Home reports the outcome itself; without it, a message does.
 *  Returns whether setup is complete, for tests. */
async function completeSetup(setup: Setup, home: Home): Promise<boolean> {
  const done = await setup.complete();
  if (!done) {
    if (!home.isOpen) void reportProblem(setup.failure);
    return false;
  }
  await vscode.commands.executeCommand('aiTransformation.nav.focus');
  const state = setup.state();
  if (!home.isOpen && state.status === 'done') {
    const text = ['AI Transformation setup is complete.', state.note].filter(Boolean).join(' ');
    void vscode.window.showInformationMessage(text, ...(state.canUndo ? ['Undo Setup'] : [])).then((choice) => {
      if (choice) void undoSetup(setup, home);
    });
  }
  return true;
}

async function undoSetup(setup: Setup, home: Home): Promise<boolean> {
  const done = await setup.undo();
  if (!done) void reportProblem(setup.failure);
  else if (!home.isOpen) void vscode.window.showInformationMessage('Your earlier settings are back.');
  return done;
}

/** Changes the colours, and says so only when the person would not see what they picked. */
async function pickLook(setup: Setup, look: Look): Promise<void> {
  const outcome = await setup.pick(look);
  if (!outcome) return;
  if ('problem' in outcome) void reportProblem(outcome.problem);
  else void vscode.window.showInformationMessage(outcome.note);
}

async function reportProblem(problem: string | null): Promise<void> {
  const choice = await vscode.window.showErrorMessage(problem ?? 'VS Code would not save the settings.', 'Open Settings File');
  if (choice) await vscode.commands.executeCommand('workbench.action.openSettingsJson');
}

/** Offers setup in one notification, once ever: in the window being used, and only if Home, which has its own
 *  Complete Setup button, is not showing. The side bar keeps a Complete Setup row either way. */
function offerSetup(setup: Setup, home: Home, complete: () => Promise<boolean>): vscode.Disposable {
  const offer = async () => {
    const state = setup.state();
    if (home.isOpen || !vscode.window.state.focused || !setup.unoffered || state.status !== 'pending') return;
    await setup.offered();
    const text = ['Finish setting up AI Transformation?', ...state.changes, 'You can undo it at any time.'].join(' ');
    if ((await vscode.window.showInformationMessage(text, 'Complete Setup', 'Not Now')) === 'Complete Setup') await complete();
  };
  let timer = setTimeout(() => void offer(), OFFER_MS);
  const focus = vscode.window.onDidChangeWindowState((e) => {
    clearTimeout(timer);
    if (e.focused) timer = setTimeout(() => void offer(), OFFER_MS);
  });
  return new vscode.Disposable(() => {
    clearTimeout(timer);
    focus.dispose();
  });
}
