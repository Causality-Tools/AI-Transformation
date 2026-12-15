// What the Overview panel shows, built from facts the extension has observed. Pure, so it is tested without VS Code.

import { SECTIONS, type Availability } from './sections.mts';
import type { Look } from './setup.mts';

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

export interface OverviewState {
  /** When the extension last read the wikis, as ISO UTC; null while they are still being read. */
  observedAt: string | null;
  workspace: string;
  /** Null while the wikis are still being read. */
  wikis: WikiSummary[] | null;
  /** The sections that are not on the Overview's own wiki card. */
  sections: SectionCard[];
  /** The colours in use: one of ours, 'other', or null under a high-contrast theme, when there is nothing to pick. */
  look: Look | 'other' | null;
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
}): OverviewState {
  return {
    observedAt: input.wikis && input.observedAt ? input.observedAt.toISOString() : null,
    workspace: input.workspace || 'No folder open',
    wikis: wikiSummaries(input.wikis),
    sections: SECTIONS.filter((s) => s.id !== 'overview' && s.id !== 'wiki').map(({ id, label, availability, detail }) => ({
      id,
      label,
      availability,
      detail,
    })),
    look: input.look,
  };
}
