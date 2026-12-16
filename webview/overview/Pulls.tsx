// Pull requests on the Overview: the card, the list behind its numbers, and one pull request.

import type { Pipeline, Run } from '../../src/studio/pipelines.mts';
import type { WorkItem } from '../../src/studio/provider.mts';
import { MERGED_DAYS, type CheckRun, type LinkedItem, type Pull, type PullState, type PullsReady as Ready, type PullsState, type ReviewState, type Vote } from '../../src/studio/pulls.mts';
import { When, plural } from '../shared.tsx';
import { Arriving, LiveCard, LiveScreen, NotRead, Prose, Refresh, type Act } from './Live.tsx';
import { Result } from './Pipelines.tsx';

export interface PullsNav {
  act: Act;
  list: () => void;
  pull: (key: string) => void;
  browse: (key: string) => void;
  item: (id: number) => void;
  run: (key: string) => void;
}

const REVIEW: Record<ReviewState, string> = {
  awaiting: 'Awaiting review',
  approved: 'Approved',
  changes: 'Waiting for the author',
  rejected: 'Rejected',
};

const VOTE: Record<Vote, string> = {
  approved: 'approved',
  suggestions: 'approved with suggestions',
  none: 'has not voted',
  waiting: 'is waiting for the author',
  rejected: 'rejected it',
  declined: 'declined to review',
};

/** An open pull request in one or two words; a merged one needs none. */
const standing = (p: Pull) => (p.status === 'merged' ? 'Merged' : [p.draft ? 'Draft' : REVIEW[p.review], p.conflicts && 'has conflicts'].filter(Boolean).join(', '));

const elsewhere = (n: number) => (n ? ` ${plural(n, 'repository', 'repositories')} on GitHub ${n === 1 ? 'is' : 'are'} not included yet.` : '');

function Definition({ state }: { state: Ready }) {
  return (
    <p className="definition">
      “Awaiting review” is open, not a draft, with nobody asking for changes and an approval still missing: from anyone, and from each
      required reviewer or group. Azure DevOps may ask for more before it can merge. Abandoned ones are left out.
      {state.more && ` There are more than the ${state.items.length} read here.`}
      {elsewhere(state.elsewhere)}
    </p>
  );
}

export function PullsCard({ state, nav }: { state: PullsState; nav: PullsNav }) {
  return (
    <LiveCard
      id="pulls"
      title="Pull requests"
      state={state}
      absent={{
        noProject: 'A project file at the top of this folder says which repositories to look in.',
        notListed: 'The project file lists no repository on Azure DevOps. Pull requests on GitHub are not read yet.',
        foot: 'No repository to read.',
      }}
      signIn="Sign in with your Microsoft work account to see what is open and waiting for review. One sign-in covers every card from Azure DevOps. It is only read, never changed."
      reading="Reading the pull requests…"
      refresh="pulls.refresh"
      act={nav.act}
    >
      {(ready) => (
        <>
          <p className="metric">
            <span className="metric-value">{ready.open}</span>
            <span className="metric-label">open</span>
          </p>
          <p className="muted">
            {ready.awaiting} awaiting review · {ready.merged} merged in the last {MERGED_DAYS} days
          </p>
          <NotRead unread={ready.unread} />
          <Definition state={ready} />
          <div className="actions">
            {ready.items.length > 0 && (
              <button type="button" className="button button-quiet" onClick={nav.list}>
                See the {plural(ready.items.length, 'pull request', 'pull requests')}
              </button>
            )}
            <Refresh state={ready} type="pulls.refresh" act={nav.act} />
          </div>
        </>
      )}
    </LiveCard>
  );
}

function Rows({ items, merged, nav }: { items: Pull[]; merged: boolean; nav: PullsNav }) {
  return (
    <table className="table table-pulls">
      <thead>
        <tr>
          <th scope="col">ID</th>
          <th scope="col">Repository</th>
          <th scope="col">Title</th>
          <th scope="col">Author</th>
          {!merged && <th scope="col">Review</th>}
          <th scope="col">{merged ? 'Merged' : 'Opened'}</th>
        </tr>
      </thead>
      <tbody>
        {items.map((p) => (
          <tr key={p.key}>
            <td className="num">!{p.number}</td>
            <td>{p.repository}</td>
            <td>
              <button type="button" className="link" onClick={() => nav.pull(p.key)}>
                {p.title}
              </button>
            </td>
            <td>{p.author ?? <span className="muted-inline">Unknown</span>}</td>
            {!merged && <td>{standing(p)}</td>}
            <td>
              <When iso={p.mergedAt ?? p.openedAt} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PullsList({ state, nav }: { state: Ready; nav: PullsNav }) {
  const open = state.items.filter((p) => p.status === 'open');
  const merged = state.items.filter((p) => p.status === 'merged');
  return (
    <LiveScreen title="Pull requests" state={state}>
      <NotRead unread={state.unread} />
      <Definition state={state} />
      <Refresh state={state} type="pulls.refresh" act={nav.act} />
      {state.items.length === 0 && <p className="muted">None open, and none merged in the last {MERGED_DAYS} days.</p>}
      {open.length > 0 && (
        <div>
          <h3>{open.length} open</h3>
          <Rows items={open} merged={false} nav={nav} />
        </div>
      )}
      {merged.length > 0 && (
        <div>
          <h3>
            {merged.length} merged in the last {MERGED_DAYS} days
          </h3>
          <Rows items={merged} merged nav={nav} />
        </div>
      )}
    </LiveScreen>
  );
}

function Linked({ item, known, nav }: { item: LinkedItem; known: readonly WorkItem[]; nav: PullsNav }) {
  if (!item.title) return <>Item {item.id}</>;
  const name = `${item.type} ${item.id}: ${item.title}`;
  // The same number can be another item in another organisation, so the title has to match too.
  return known.some((w) => w.id === item.id && w.title === item.title) ? (
    <button type="button" className="link" onClick={() => nav.item(item.id)}>
      {name}
    </button>
  ) : (
    <>
      {name} <span className="muted-inline">({item.state})</span>
    </>
  );
}

function Check({ check, pipelines, nav }: { check: CheckRun; pipelines: readonly Pipeline[]; nav: PullsNav }) {
  const isIt = (r: Run) => r.id === check.id && r.number === check.number;
  const pipeline = pipelines.find((p) => p.runs.some(isIt));
  const run = pipeline?.runs.find(isIt);
  // The project file may have its own name for the pipeline, which the Pipelines card uses.
  const name = `${pipeline?.name ?? check.pipeline}, run ${check.number}`;
  return (
    <>
      {run ? (
        <button type="button" className="link" onClick={() => nav.run(run.key)}>
          {name}
        </button>
      ) : (
        name
      )}
      : <Result outcome={check.outcome} />
    </>
  );
}

/** `known` and `pipelines` are what the other cards list, which can be opened from here. */
export function PullScreen({
  state,
  pull,
  found,
  known,
  pipelines,
  nav,
}: {
  state: Ready;
  pull: Pull;
  found: PullState | undefined;
  known: readonly WorkItem[];
  pipelines: readonly Pipeline[];
  nav: PullsNav;
}) {
  const detail = found?.detail;
  return (
    <LiveScreen title={`Pull request !${pull.number}: ${pull.title}`} state={state}>
      <dl className="facts">
        <dt>Repository</dt>
        <dd>{pull.repository}</dd>
        <dt>Branches</dt>
        <dd>
          <code>{pull.from}</code> into <code>{pull.into}</code>
        </dd>
        <dt>Status</dt>
        <dd>
          {standing(pull)}
          {pull.mergedAt && (
            <>
              {' '}
              <When iso={pull.mergedAt} />
            </>
          )}
        </dd>
        <dt>Author</dt>
        <dd>{pull.author ?? 'Unknown'}</dd>
        <dt>Opened</dt>
        <dd>
          <When iso={pull.openedAt} />
        </dd>
        {detail && (
          <>
            <dt>Reviewers</dt>
            <dd>
              {detail.reviewers.length === 0 ? (
                'Nobody'
              ) : (
                <ul className="plain">
                  {detail.reviewers.map((r, i) => (
                    <li key={i}>
                      {r.name} {VOTE[r.vote]}
                      {r.required && <span className="muted-inline"> (required)</span>}
                    </li>
                  ))}
                </ul>
              )}
            </dd>
            <dt>Work items</dt>
            <dd>
              {detail.items.length === 0 ? (
                'None linked'
              ) : (
                <ul className="plain">
                  {detail.items.map((w) => (
                    <li key={w.id}>
                      <Linked item={w} known={known} nav={nav} />
                    </li>
                  ))}
                </ul>
              )}
            </dd>
            <dt>Checked by</dt>
            <dd>
              {detail.checks === null ? (
                'This account may not see the runs, or they could not be read'
              ) : detail.checks.length === 0 ? (
                'No run found'
              ) : (
                <ul className="plain">
                  {detail.checks.map((c) => (
                    <li key={c.id}>
                      <Check check={c} pipelines={pipelines} nav={nav} />
                    </li>
                  ))}
                </ul>
              )}
            </dd>
          </>
        )}
      </dl>
      <Arriving found={found} />
      {detail && (
        <>
          <Prose title="Description" text={detail.description} />
          <p className="definition">Text only: formatting, pictures, comments and the changes themselves are in Azure DevOps.{detail.cut && ' Long text is cut short here.'}</p>
        </>
      )}
      <button type="button" className="button button-quiet" onClick={() => nav.browse(pull.key)}>
        Open in Azure DevOps
      </button>
    </LiveScreen>
  );
}
