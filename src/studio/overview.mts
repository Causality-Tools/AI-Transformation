// What the Overview panel shows, built from facts the extension has observed. Pure, so it is tested without VS Code.

import type { BacklogState } from './backlog.mts';
import { NO_CLAUDE, type ClaudeState } from './claude.mts';
import type { CLASSIFICATIONS } from './projectSchema.mts';
import { READING, type RepositoriesState } from './repositories.mts';
import type { PipelinesState } from './pipelines.mts';
import type { BacklogHost } from './provider.mts';
import type { Host, PullsState } from './pulls.mts';
import { SECTIONS, type Availability } from './sections.mts';
import type { Look } from './setup.mts';
import { NO_SKILLS, type SkillsState } from './skills.mts';
import { NO_TOLD, type ToldState } from './told.mts';
import { NO_TEAM, type TeamState } from './team.mts';

export type WikiKind = 'github' | 'ado';

/** A wiki as the extension knows it. `dir` never leaves the extension. */
export interface WikiInfo {
  kind: WikiKind;
  dir: string;
  label: string;
  pages: number;
  /** The first page in the wiki's own order, if it has one. */
  home?: string;
}

/** A wiki as the webview sees it: an opaque id in place of the folder. */
export interface WikiSummary {
  id: string;
  label: string;
  kind: WikiKind;
  pages: number;
  hasHome: boolean;
}

export interface SectionCard {
  id: string;
  label: string;
  availability: Availability;
  detail: string;
}

/** The project file at the top of the open folder, as a webview may see it. */
export type ProjectView =
  | { status: 'none' }
  | { status: 'several'; count: number }
  | { status: 'invalid'; problems: number }
  /** `backlog`: where the project file says the backlog is, if it names one. */
  | { status: 'ready'; name: string; classification: (typeof CLASSIFICATIONS)[number]; backlog: BacklogHost | null };

/** One of the places live data comes from. */
export interface HostView {
  /** How many of the project file's repositories are there. */
  repositories: number;
  connected: boolean;
  /** Why signing in did not work, if it was tried. */
  note: string | null;
}
const NO_HOST: HostView = { repositories: 0, connected: false, note: null };

export interface OverviewState {
  /** When the extension last read the wikis, as ISO UTC; null while they are still being read. */
  observedAt: string | null;
  workspace: string;
  /** Null while the wikis are still being read. */
  wikis: WikiSummary[] | null;
  project: ProjectView;
  repositories: RepositoriesState;
  backlog: BacklogState;
  pulls: PullsState;
  pipelines: PipelinesState;
  team: TeamState;
  claude: ClaudeState;
  /** Every file Claude Code reads as instructions or memory here. */
  told: ToldState;
  skills: SkillsState;
  /** How many of the project's wikis and repositories are not on this computer. */
  missing: number;
  /** The sections with no data source yet. */
  sections: SectionCard[];
  /** The colours in use: one of ours, 'other', or null under a high-contrast theme, when there is nothing to pick. */
  look: Look | 'other' | null;
  hosts: Record<Host, HostView>;
}

export function wikiId(index: number): string {
  return `w${index}`;
}

/** The wikis as a webview may see them; null while they are still being read. */
export function wikiSummaries(wikis: readonly WikiInfo[] | undefined): WikiSummary[] | null {
  if (!wikis) return null;
  return wikis.map((w, i) => ({ id: wikiId(i), label: w.label, kind: w.kind, pages: w.pages, hasHome: !!w.home }));
}

export function overviewState(input: {
  wikis: readonly WikiInfo[] | undefined;
  workspace: string | undefined;
  /** When the wikis were read: not when this state is built, which may be much later. */
  observedAt: Date | undefined;
  look: OverviewState['look'];
  project?: ProjectView;
  repositories?: RepositoriesState;
  backlog?: BacklogState;
  pulls?: PullsState;
  pipelines?: PipelinesState;
  team?: TeamState;
  claude?: ClaudeState;
  told?: ToldState;
  skills?: SkillsState;
  missing?: number;
  hosts?: Partial<Record<Host, HostView>>;
}): OverviewState {
  return {
    observedAt: input.wikis && input.observedAt ? input.observedAt.toISOString() : null,
    workspace: input.workspace || 'No folder open',
    wikis: wikiSummaries(input.wikis),
    project: input.project ?? { status: 'none' },
    repositories: input.repositories ?? READING,
    backlog: input.backlog ?? { status: 'absent', why: 'noProject' },
    pulls: input.pulls ?? { status: 'absent', why: 'noProject' },
    pipelines: input.pipelines ?? { status: 'absent', why: 'noProject' },
    team: input.team ?? NO_TEAM,
    claude: input.claude ?? NO_CLAUDE,
    told: input.told ?? NO_TOLD,
    skills: input.skills ?? NO_SKILLS,
    missing: input.missing ?? 0,
    sections: SECTIONS.filter((s) => s.availability === 'unavailable').map(({ id, label, availability, detail }) => ({
      id,
      label,
      availability,
      detail,
    })),
    look: input.look,
    hosts: { azure: NO_HOST, github: NO_HOST, ...input.hosts },
  };
}
