// Feeds the Pull requests card from Azure DevOps and GitHub, wherever the project's repositories are.

import * as vscode from 'vscode';
import type { AzureAccounts } from './azureAccounts.mts';
import { AzurePulls, azureTargets, organizationsIn, sourceOfProjects } from './azurePulls.mts';
import { GITHUB_PLACE, type GitHubAccounts } from './githubAccounts.mts';
import { GitHubPulls, githubTargets } from './githubPulls.mts';
import { LiveSource } from './liveSource.mts';
import { ProjectPulls } from './projectPulls.mts';
import type { ProjectSource } from './projectSource.mts';
import { PullsFeed, type PullState, type PullsProvider, type PullsShown } from './pulls.mts';

export class PullSource extends LiveSource<PullsProvider, PullsShown, PullsFeed> {
  #provider: ProjectPulls | undefined;

  constructor(project: ProjectSource, azure: AzureAccounts, github: GitHubAccounts) {
    super(project, [azure, github], (changed) => new PullsFeed(changed), (file) => {
      const onAzure = azureTargets(file);
      const onGitHub = githubTargets(file);
      if (!onAzure.length && !onGitHub.length) return undefined;
      const organizations = organizationsIn(onAzure);
      const sourceOf = (azureToo: boolean, githubToo: boolean) => [azureToo && sourceOfProjects(onAzure), githubToo && 'GitHub'].filter(Boolean).join('; ');
      return {
        reads: [onAzure, onGitHub],
        source: sourceOf(onAzure.length > 0, onGitHub.length > 0),
        signIns: [...organizations.map((place) => ({ accounts: azure, place })), ...(onGitHub.length ? [{ accounts: github, place: GITHUB_PLACE }] : [])],
        provider: () => {
          // The card offers a sign-in for a host with none at all; one organisation among several is named as not read.
          const anyAzure = organizations.some((o) => azure.access(o));
          const toGitHub = github.access(GITHUB_PLACE);
          this.#provider = new ProjectPulls(sourceOf(anyAzure, !!toGitHub), [
            ...onAzure.map((t) => (anyAzure ? new AzurePulls(t, azure.access(t.organization)) : undefined)),
            ...onGitHub.map((t) => toGitHub && new GitHubPulls(t, toGitHub)),
          ]);
          return this.#provider;
        },
      };
    });
  }

  pull(key: string): Promise<PullState | undefined> {
    return this.feed.pull(key);
  }

  /** Opens a listed pull request's page in the person's browser. The address is made here, from the project file. */
  browse(key: string): void {
    const { state } = this.feed;
    if (this.#provider && state.status === 'ready' && state.items.some((p) => p.key === key)) {
      void vscode.env.openExternal(vscode.Uri.parse(this.#provider.url(key), true));
    }
  }
}
