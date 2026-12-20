// The Backlog on the Overview: its card, the list behind the number, and one item.

import type { BacklogReady as Ready, BacklogState, ItemState } from '../../src/studio/backlog.mts';
import type { Category, Sprint, WorkItem } from '../../src/studio/provider.mts';
import type { Host } from '../../src/studio/pulls.mts';
import { Day, When, plural } from '../shared.tsx';
import { Arriving, HOST, LiveCard, LiveScreen, Prose, Refresh, WIDE, type Act } from './Live.tsx';

export interface BacklogNav {
  act: Act;
  /** Where the backlog is: a team's project on Azure DevOps, or a repository's issues on GitHub. */
  host: Host;
  list: () => void;
  item: (id: number) => void;
  browse: (id: number) => void;
}

const CATEGORY: Record<Category, string> = {
  proposed: 'not started',
  inProgress: 'in progress',
  resolved: 'resolved',
  completed: 'done',
  removed: 'removed',
  unknown: 'in a state of no known kind',
};

/** GitHub says only whether an issue is open or closed, so nothing more is made of it. */
const ISSUE: Record<Category, string> = { ...CATEGORY, proposed: 'open', completed: 'closed' };

/** The host's own words. */
const WORDS = {
  azure: { category: CATEGORY, one: 'item', many: 'items', sprint: 'sprint', open: 'Open items', done: 'done' },
  github: { category: ISSUE, one: 'issue', many: 'issues', sprint: 'milestone', open: 'Open issues', done: 'closed' },
} as const;

function Dates({ sprint }: { sprint: Sprint }) {
  if (!sprint.end) return null;
  return (
    <p className="muted">
      {sprint.start ? (
        <>
          <Day day={sprint.start} /> to <Day day={sprint.end} />
        </>
      ) : (
        <>
          Due <Day day={sprint.end} />
        </>
      )}
    </p>
  );
}

const SCOPE = {
  azure: {
    sprint: 'Every item in the team’s current sprint, tasks included; removed items are left out. “Done” is the provider’s own Completed group of states.',
    none: 'The team has no sprint now, so these are the project’s open items, last changed first.',
  },
  github: {
    sprint: 'Every issue in the open milestone due next, open and closed, last changed first; those closed as not planned or as a duplicate are left out.',
    none: 'No open milestone is due today or later, so these are the repository’s open issues, last changed first.',
  },
};

function Definition({ state, host }: { state: Ready; host: Host }) {
  return (
    <p className="definition">
      {SCOPE[host][state.sprint ? 'sprint' : 'none']}
      {state.more && ` Only the first ${state.items.length} are read.`}
    </p>
  );
}

const SIGN_IN = {
  azure: 'Sign in with your Microsoft work account to see the current sprint. It is only read, never changed.',
  github: `Sign in with your GitHub account to see the issues. ${WIDE}`,
};

export function BacklogCard({ state, nav }: { state: BacklogState; nav: BacklogNav }) {
  const { act, host } = nav;
  const words = WORDS[host];
  return (
    <LiveCard
      id="backlog"
      title={state.status === 'ready' ? (state.sprint?.name ?? words.open) : 'Backlog'}
      state={state}
      absent={{
        noProject: 'A project file at the top of this folder says where the backlog is.',
        notListed: 'The project file names no backlog. Add “backlog” to it to see one here.',
        foot: 'No backlog connected.',
      }}
      signIn={SIGN_IN[host]}
      reading="Reading the backlog…"
      refresh="backlog.refresh"
      {...(host === 'github' ? { hosts: ['github'] as const } : {})}
      act={act}
    >
      {(ready) => (
        <>
          {ready.sprint && <Dates sprint={ready.sprint} />}
          {ready.inScope === 0 ? (
            <p className="muted">{ready.sprint ? `No ${words.many} in this ${words.sprint}.` : `No open ${words.many}.`}</p>
          ) : (
            <>
              <p className="metric">
                <span className="metric-value">{ready.sprint ? ready.done : ready.inScope}</span>
                <span className="metric-label">
                  {ready.sprint ? `of ${plural(ready.inScope, words.one, words.many)} ${words.done}` : `open ${ready.inScope === 1 ? words.one : words.many}`}
                </span>
              </p>
              <ul className="breakdown">
                {ready.byCategory.map((c) => (
                  <li key={c.category}>
                    <span className="breakdown-count">{c.count}</span> {words.category[c.category]}
                  </li>
                ))}
              </ul>
            </>
          )}
          <Definition state={ready} host={host} />
          <div className="actions">
            {ready.inScope > 0 && (
              <button type="button" className="button button-quiet" onClick={nav.list}>
                See the {plural(ready.inScope, words.one, words.many)}
              </button>
            )}
            <Refresh state={ready} type="backlog.refresh" act={act} />
          </div>
        </>
      )}
    </LiveCard>
  );
}

/** The items, grouped by where they stand, in the provider's own order within each group. */
export function BacklogList({ state, nav }: { state: Ready; nav: BacklogNav }) {
  const words = WORDS[nav.host];
  return (
    <LiveScreen title={state.sprint?.name ?? words.open} state={state}>
      {state.sprint && <Dates sprint={state.sprint} />}
      <Definition state={state} host={nav.host} />
      <Refresh state={state} type="backlog.refresh" act={nav.act} />
      {state.byCategory.map(({ category, count }) => (
        <div key={category}>
          <h3>
            {count} {words.category[category]}
          </h3>
          <table className="table table-items">
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Type</th>
                <th scope="col">Title</th>
                <th scope="col">State</th>
                <th scope="col">Assigned to</th>
              </tr>
            </thead>
            <tbody>
              {state.items
                .filter((w) => w.category === category)
                .map((w) => (
                  <tr key={w.id}>
                    <td className="num">{w.id}</td>
                    <td>{w.type}</td>
                    <td>
                      <button type="button" className="link" onClick={() => nav.item(w.id)}>
                        {w.title}
                      </button>
                    </td>
                    <td>{w.state}</td>
                    <td>{w.assignedTo ?? <span className="muted-inline">Nobody</span>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </LiveScreen>
  );
}

/** One item: what the list knew at once, and the rest when it arrives. */
export function BacklogItem({ state, item, found, nav }: { state: Ready; item: WorkItem; found: ItemState | undefined; nav: BacklogNav }) {
  const detail = found?.detail;
  const shown = detail ?? item;
  const parent = detail?.parent ?? null;
  const onGitHub = nav.host === 'github';
  return (
    <LiveScreen title={`${shown.type} ${shown.id}: ${shown.title}`} state={state}>
      <dl className="facts">
        <dt>State</dt>
        <dd>{shown.state}</dd>
        <dt>Assigned to</dt>
        <dd>{shown.assignedTo ?? 'Nobody'}</dd>
        {detail && (
          <>
            {onGitHub ? (
              <>
                <dt>Milestone</dt>
                <dd>{detail.iteration || 'None'}</dd>
              </>
            ) : (
              <>
                <dt>Sprint</dt>
                <dd>{detail.iteration}</dd>
                <dt>Area</dt>
                <dd>{detail.area}</dd>
              </>
            )}
            {detail.tags.length > 0 && (
              <>
                <dt>{onGitHub ? 'Labels' : 'Tags'}</dt>
                <dd>{detail.tags.join(', ')}</dd>
              </>
            )}
            {parent !== null && (
              <>
                <dt>Parent</dt>
                <dd>
                  {state.items.some((w) => w.id === parent) ? (
                    <button type="button" className="link" onClick={() => nav.item(parent)}>
                      {parent}
                    </button>
                  ) : (
                    parent
                  )}
                </dd>
              </>
            )}
            {detail.changedAt && (
              <>
                <dt>Last changed</dt>
                <dd>
                  <When iso={detail.changedAt} />
                </dd>
              </>
            )}
          </>
        )}
      </dl>
      <Arriving found={found} />
      {detail && (
        <>
          <Prose title="Description" text={detail.description} />
          {!onGitHub && <Prose title="Acceptance criteria" text={detail.criteria} />}
          <p className="definition">
            {onGitHub ? 'The text as it was written, marks and all: pictures and comments are on GitHub.' : 'Text only: formatting, links and pictures are in Azure DevOps.'}
            {detail.cut && ' Long text is cut short here.'}
          </p>
        </>
      )}
      <button type="button" className="button button-quiet" onClick={() => nav.browse(item.id)}>
        Open {onGitHub ? 'on' : 'in'} {HOST[nav.host]}
      </button>
    </LiveScreen>
  );
}
