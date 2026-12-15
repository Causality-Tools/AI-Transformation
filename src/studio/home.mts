// Home: what it shows, and when it opens and closes by itself. Pure, so it is tested without VS Code.

import { wikiSummaries, type WikiInfo, type WikiSummary } from './overview.mts';
import type { SetupState } from './setup.mts';

export interface HomeState {
  /** The open folder or workspace; null when the window has none. */
  workspace: string | null;
  /** Null while the wikis are still being read. */
  wikis: WikiSummary[] | null;
  setup: SetupState;
}

export function homeState(input: {
  workspace: string | undefined;
  wikis: readonly WikiInfo[] | undefined;
  setup: SetupState;
}): HomeState {
  return {
    workspace: input.workspace ?? null,
    wikis: wikiSummaries(input.wikis),
    setup: input.setup,
  };
}

/** The window as Home sees it. */
export interface Scene {
  /** Tabs open besides Home. */
  others: number;
  home: 'closed' | 'opened by itself' | 'opened by hand';
  /** The person closed Home, and has opened nothing since. */
  dismissed: boolean;
  /** The setting aiTransformation.home.openAutomatically. */
  automatic: boolean;
}

/** Home fills an empty window, like the logo VS Code draws there. One that opened by itself leaves when something
 *  else opens; one opened by hand stays until it is closed. */
export function homeMove(scene: Scene): 'open' | 'close' | 'keep' {
  if (scene.others > 0) return scene.home === 'opened by itself' ? 'close' : 'keep';
  return scene.home === 'closed' && scene.automatic && !scene.dismissed ? 'open' : 'keep';
}
