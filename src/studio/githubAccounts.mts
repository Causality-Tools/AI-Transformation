// Signs in to GitHub, once for every card that reads from it.

import { Accounts } from './accounts.mts';
import { githubTargets } from './githubPulls.mts';
import type { ProjectFile } from './projectFile.mts';

export const GITHUB_PLACE = 'github.com';
/** GitHub has no narrower choice that can read a private repository: this one also allows writing. That this extension
 *  only reads is kept by githubClient.mts. */
const SCOPE = 'repo';

export class GitHubAccounts extends Accounts {
  protected readonly provider = 'github';
  protected readonly called = 'GitHub';
  protected readonly kept = 'aiTransformation.github.connected';

  protected places(project: ProjectFile): string[] {
    return githubTargets(project).length ? [GITHUB_PLACE] : [];
  }

  protected scopes(): string[] {
    return [SCOPE];
  }
}
