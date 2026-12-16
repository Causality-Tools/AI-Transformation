// The Backlog on the Overview: its card, the list behind the number, and one item.

import type { BacklogReady as Ready, BacklogState, ItemState } from '../../src/studio/backlog.mts';
import type { Category, Sprint, WorkItem } from '../../src/studio/provider.mts';
import { Day, When, plural } from '../shared.tsx';
import { Arriving, LiveCard, LiveScreen, Prose, Refresh, type Act } from './Live.tsx';

export interface BacklogNav {
  act: Act;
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

function Dates({ sprint }: { sprint: Sprint }) {
  if (!sprint.start || !sprint.end) return null;
  return (
    <p className="muted">
      <Day day={sprint.start} /> to <Day day={sprint.end} />
    </p>
  );
}

function Definition({ state }: { state: Ready }) {
  const scope = state.sprint
    ? 'Every item in the team’s current sprint, tasks included; removed items are left out. “Done” is the provider’s own Completed group of states.'
    : 'The team has no sprint now, so these are the project’s open items, last changed first.';
  return (
    <p className="definition">
      {scope}
      {state.more && ` Only the first ${state.items.length} are read.`}
    </p>
  );
}

export function BacklogCard({ state, nav }: { state: BacklogState; nav: BacklogNav }) {
  const { act } = nav;
  return (
    <LiveCard
      id="backlog"
      title={state.status === 'ready' ? (state.sprint?.name ?? 'Open items') : 'Backlog'}
      state={state}
      absent={{
        noProject: 'A project file at the top of this folder says where the backlog is.',
        notListed: 'The project file names no backlog. Add “backlog” to it to see one here.',
        foot: 'No backlog connected.',
      }}
      signIn="Sign in with your Microsoft work account to see the current sprint. It is only read, never changed."
      reading="Reading the backlog…"
      refresh="backlog.refresh"
      act={act}
    >
      {(ready) => (
        <>
          {ready.sprint && <Dates sprint={ready.sprint} />}
          {ready.inScope === 0 ? (
            <p className="muted">{ready.sprint ? 'No items in this sprint.' : 'No open items.'}</p>
          ) : (
            <>
              <p className="metric">
                <span className="metric-value">{ready.sprint ? ready.done : ready.inScope}</span>
                <span className="metric-label">
                  {ready.sprint ? `of ${plural(ready.inScope, 'item', 'items')} done` : ready.inScope === 1 ? 'open item' : 'open items'}
                </span>
              </p>
              <ul className="breakdown">
                {ready.byCategory.map((c) => (
                  <li key={c.category}>
                    <span className="breakdown-count">{c.count}</span> {CATEGORY[c.category]}
                  </li>
                ))}
              </ul>
            </>
          )}
          <Definition state={ready} />
          <div className="actions">
            {ready.inScope > 0 && (
              <button type="button" className="button button-quiet" onClick={nav.list}>
                See the {plural(ready.inScope, 'item', 'items')}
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
  return (
    <LiveScreen title={state.sprint?.name ?? 'Open items'} state={state}>
      {state.sprint && <Dates sprint={state.sprint} />}
      <Definition state={state} />
      <Refresh state={state} type="backlog.refresh" act={nav.act} />
      {state.byCategory.map(({ category, count }) => (
        <div key={category}>
          <h3>
            {count} {CATEGORY[category]}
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
  return (
    <LiveScreen title={`${shown.type} ${shown.id}: ${shown.title}`} state={state}>
      <dl className="facts">
        <dt>State</dt>
        <dd>{shown.state}</dd>
        <dt>Assigned to</dt>
        <dd>{shown.assignedTo ?? 'Nobody'}</dd>
        {detail && (
          <>
            <dt>Sprint</dt>
            <dd>{detail.iteration}</dd>
            <dt>Area</dt>
            <dd>{detail.area}</dd>
            {detail.tags.length > 0 && (
              <>
                <dt>Tags</dt>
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
          <Prose title="Acceptance criteria" text={detail.criteria} />
          <p className="definition">Text only: formatting, links and pictures are in Azure DevOps.{detail.cut && ' Long text is cut short here.'}</p>
        </>
      )}
      <button type="button" className="button button-quiet" onClick={() => nav.browse(item.id)}>
        Open in Azure DevOps
      </button>
    </LiveScreen>
  );
}
