// Feeds the Backlog card from Azure DevOps, or from a repository's issues on GitHub.

import * as vscode from 'vscode';
import type { AzureAccounts } from './azureAccounts.mts';
import { AzureBacklog, itemUrl, sourceOf } from './azureDevOps.mts';
import { BacklogFeed, type BacklogShown, type ItemState } from './backlog.mts';
import { backlogOf, type BacklogPlace } from './backlogPlace.mts';
import { GITHUB_PLACE, type GitHubAccounts } from './githubAccounts.mts';
import { GitHubBacklog, issueUrl, sourceOfIssues } from './githubBacklog.mts';
import { LiveSource } from './liveSource.mts';
import type { ProjectSource } from './projectSource.mts';
import type { BacklogProvider } from './provider.mts';

export class BacklogSource extends LiveSource<BacklogProvider, BacklogShown, BacklogFeed> {
  #place: BacklogPlace | undefined;

  constructor(project: ProjectSource, azure: AzureAccounts, github: GitHubAccounts) {
    super(project, [azure, github], (changed) => new BacklogFeed(changed), (file) => {
      const place = backlogOf(file);
      this.#place = place;
      if (place?.host === 'azure') {
        const { target } = place;
        return { reads: place, source: sourceOf(target), signIns: [{ accounts: azure, place: target.organization }], provider: () => new AzureBacklog(target, azure.access(target.organization)!) };
      }
      if (place?.host === 'github') {
        const { target } = place;
        return { reads: place, source: sourceOfIssues(target), signIns: [{ accounts: github, place: GITHUB_PLACE }], provider: () => new GitHubBacklog(target, github.access(GITHUB_PLACE)!) };
      }
      return undefined;
    });
  }

  item(id: number): Promise<ItemState | undefined> {
    return this.feed.item(id);
  }

  /** Opens a listed item's page in the person's browser. The address is made here, from the project file. */
  browse(id: number): void {
    const { state } = this.feed;
    const place = this.#place;
    if (place && state.status === 'ready' && state.items.some((w) => w.id === id)) {
      const url = place.host === 'azure' ? itemUrl(place.target, id) : issueUrl(place.target, id);
      void vscode.env.openExternal(vscode.Uri.parse(url, true));
    }
  }
}
