// Feeds the Pull requests card from Azure DevOps.

import * as vscode from 'vscode';
import type { AzureAccounts } from './azureAccounts.mts';
import { AzurePulls, reposOf, sourceOfProjects } from './azurePulls.mts';
import { LiveSource } from './liveSource.mts';
import type { ProjectSource } from './projectSource.mts';
import { PullsFeed, type PullState, type PullsProvider, type PullsShown } from './pulls.mts';

export class PullSource extends LiveSource<PullsProvider, PullsShown, PullsFeed> {
  #provider: AzurePulls | undefined;

  constructor(project: ProjectSource, accounts: AzureAccounts) {
    super(project, accounts, (changed) => new PullsFeed(changed), (file) => {
      const plan = reposOf(file);
      if (!plan.targets.length) return undefined;
      return {
        reads: plan,
        source: sourceOfProjects(plan.targets),
        organizations: [...new Map(plan.targets.map((t) => [t.organization.toLowerCase(), t.organization])).values()],
        provider: (access) => (this.#provider = new AzurePulls(plan, access)),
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
