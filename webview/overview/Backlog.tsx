// The Backlog on the Overview: its card, the list behind the number, and one item. Everything shown is text; what the
// provider sends is never drawn as HTML.

import type { ReactNode } from 'react';
import type { BacklogState, ItemState } from '../../src/studio/backlog.mts';
import type { OverviewAction } from '../../src/studio/protocol.mts';
import type { Category, Sprint, WorkItem } from '../../src/studio/provider.mts';
import { Day, Time, When, plural } from '../shared.tsx';

type Ready = Extract<BacklogState, { status: 'ready' }>;

export interface BacklogNav {
  act: (type: OverviewAction) => void;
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

function Frame({ state, children }: { state: BacklogState; children: ReactNode }) {
  const title = state.status === 'ready' ? (state.sprint?.name ?? 'Open items') : 'Backlog';
  return (
    <section className="card" aria-labelledby="card-backlog">
      <header className="card-head">
        <h2 id="card-backlog" tabIndex={-1}>
          {title}
        </h2>
        {state.status === 'ready' && (state.outOfDate ? <span className="pill pill-old">Out of date</span> : <span className="pill pill-live">Live</span>)}
        {state.status === 'signedOut' && <span className="pill pill-planned">Not connected</span>}
      </header>
      {children}
      <Foot state={state} />
    </section>
  );
}

function Foot({ state }: { state: BacklogState }) {
  return (
    <footer className="card-foot">
      {state.status === 'absent' ? 'No backlog connected.' : `Source: ${state.source}`}
      {state.status === 'ready' && (
        <>
          {' '}
          · read at <Time iso={state.observedAt} />
        </>
      )}
    </footer>
  );
}

function Refresh({ state, act }: { state: Ready; act: BacklogNav['act'] }) {
  return (
    <button type="button" className="button button-quiet" disabled={state.refreshing} onClick={() => act('backlog.refresh')}>
      {state.refreshing ? 'Reading…' : 'Refresh'}
    </button>
  );
}

const Old = ({ state }: { state: Ready }) =>
  state.outOfDate ? (
    <p className="warning" role="status">
      The last refresh failed, so this is from <When iso={state.observedAt} />. {state.outOfDate}
    </p>
  ) : null;

export function BacklogCard({ state, nav }: { state: BacklogState; nav: BacklogNav }) {
  const { act } = nav;
  switch (state.status) {
    case 'absent':
      return (
        <Frame state={state}>
          <p className="muted">
            {state.why === 'noProject'
              ? 'A project file at the top of this folder says where the backlog is.'
              : 'The project file names no backlog. Add “backlog” to it to see one here.'}
          </p>
        </Frame>
      );
    case 'signedOut':
      return (
        <Frame state={state}>
          <p className="muted">Sign in with your Microsoft work account to see the current sprint. It is only read, never changed.</p>
          {state.note && (
            <p className="warning" role="status">
              {state.note}
            </p>
          )}
          <button type="button" className="button" onClick={() => act('backlog.connect')}>
            Connect
          </button>
        </Frame>
      );
    case 'reading':
      return (
        <Frame state={state}>
          <p className="muted" aria-busy="true">
            Reading the backlog…
          </p>
        </Frame>
      );
    case 'failed':
      return (
        <Frame state={state}>
          <p className="warning" role="status">
            {state.message}
          </p>
          <div className="actions">
            <button type="button" className="button button-quiet" onClick={() => act('backlog.refresh')}>
              Try again
            </button>
            {state.failure === 'denied' && (
              <button type="button" className="button button-quiet" onClick={() => act('backlog.otherAccount')}>
                Use another account
              </button>
            )}
            <button type="button" className="button button-quiet" onClick={() => act('backlog.disconnect')}>
              Disconnect
            </button>
          </div>
        </Frame>
      );
    case 'ready':
      return (
        <Frame state={state}>
          {state.sprint && <Dates sprint={state.sprint} />}
          <Old state={state} />
          {state.inScope === 0 ? (
            <p className="muted">{state.sprint ? 'No items in this sprint.' : 'No open items.'}</p>
          ) : (
            <>
              <p className="metric">
                <span className="metric-value">{state.sprint ? state.done : state.inScope}</span>
                <span className="metric-label">
                  {state.sprint ? `of ${plural(state.inScope, 'item', 'items')} done` : state.inScope === 1 ? 'open item' : 'open items'}
                </span>
              </p>
              <ul className="breakdown">
                {state.byCategory.map((c) => (
                  <li key={c.category}>
                    <span className="breakdown-count">{c.count}</span> {CATEGORY[c.category]}
                  </li>
                ))}
              </ul>
            </>
          )}
          <Definition state={state} />
          <div className="actions">
            {state.inScope > 0 && (
              <button type="button" className="button button-quiet" onClick={nav.list}>
                See the {plural(state.inScope, 'item', 'items')}
              </button>
            )}
            <Refresh state={state} act={act} />
            <button type="button" className="button button-quiet" onClick={() => act('backlog.disconnect')}>
              Disconnect
            </button>
          </div>
        </Frame>
      );
  }
}

function Panel({ title, state, children }: { title: string; state: Ready; children: ReactNode }) {
  return (
    <section className="card detail" aria-labelledby="screen-title">
      <header className="card-head">
        <h2 id="screen-title" tabIndex={-1}>
          {title}
        </h2>
        {state.outOfDate ? <span className="pill pill-old">Out of date</span> : <span className="pill pill-live">Live</span>}
      </header>
      <Old state={state} />
      {children}
      <Foot state={state} />
    </section>
  );
}

/** The items, grouped by where they stand, in the provider's own order within each group. */
export function BacklogList({ state, nav }: { state: Ready; nav: BacklogNav }) {
  return (
    <Panel title={state.sprint?.name ?? 'Open items'} state={state}>
      {state.sprint && <Dates sprint={state.sprint} />}
      <Definition state={state} />
      <Refresh state={state} act={nav.act} />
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
    </Panel>
  );
}

const Prose = ({ title, text }: { title: string; text: string }) => (
  <div>
    <h3>{title}</h3>
    {text ? <p className="prose">{text}</p> : <p className="muted">None written.</p>}
  </div>
);

/** One item: what the list knew at once, and the rest when it arrives. */
export function BacklogItem({ state, item, found, nav }: { state: Ready; item: WorkItem; found: ItemState | undefined; nav: BacklogNav }) {
  const detail = found?.detail;
  const shown = detail ?? item;
  const parent = detail?.parent ?? null;
  return (
    <Panel title={`${shown.type} ${shown.id}: ${shown.title}`} state={state}>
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
      {!found && (
        <p className="muted" aria-busy="true">
          Reading the details…
        </p>
      )}
      {found?.problem && (
        <p className="warning" role="status">
          The details could not be read. {found.problem}
        </p>
      )}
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
    </Panel>
  );
}
