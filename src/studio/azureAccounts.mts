// Signs in to Azure DevOps with a Microsoft account, once for each organisation, for every card that reads from it.

import { Accounts, network } from './accounts.mts';
import { tenantOf } from './azureClient.mts';
import type { ProjectFile } from './projectFile.mts';
import { AZURE_DEVOPS } from './projectSchema.mts';

/** Azure DevOps, as Microsoft's sign-in knows it. The person's own rights there still decide what can be read. */
const SCOPE = '499b84ac-1321-427f-aa17-267ca6975798/.default';

export class AzureAccounts extends Accounts {
  protected readonly provider = 'microsoft';
  protected readonly called = 'Microsoft';
  protected readonly kept = 'aiTransformation.azureDevOps.connected';

  /** The organisations a project's parts are in. */
  protected places(project: ProjectFile): string[] {
    const found = new Map<string, string>();
    for (const p of Object.values(project.providers)) if (p.type === AZURE_DEVOPS && !found.has(p.organization.toLowerCase())) found.set(p.organization.toLowerCase(), p.organization);
    return [...found.values()];
  }

  /** The word kept is the organisation's directory. */
  protected scopes(tenant: string | undefined): string[] {
    return tenant ? [SCOPE, `VSCODE_TENANT:${tenant}`] : [SCOPE];
  }

  protected override prepare(organization: string): Promise<string | undefined> {
    return tenantOf(organization, network);
  }
}
