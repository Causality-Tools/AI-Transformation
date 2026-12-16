// Pull requests on the Overview: the card, the list behind its numbers, and one pull request.

import type { OverviewState } from '../../src/studio/overview.mts';
import type { Pipeline, Run } from '../../src/studio/pipelines.mts';
import type { WorkItem } from '../../src/studio/provider.mts';
import { HOSTS, MERGED_DAYS, type CheckRun, type Host, type LinkedItem, type Pull, type PullState, type PullsReady as Ready, type PullsState, type ReviewState, type Vote } from '../../src/studio/pulls.mts';
import { When, plural } from '../shared.tsx';
import { Arriving, Connect, HOST, LiveCard, LiveScreen, NotRead, Prose, Refresh, type Act } from './Live.tsx';
import { mark } from './mark.mts';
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

type Hosts = OverviewState['hosts'];
const usedBy = (hosts: Hosts) => HOSTS.filter((h) => hosts[h].repositories > 0);

const VOTE: Record<Vote, string> = {
  approved: 'approved',
  suggestions: 'approved with suggestions',
  none: 'has not reviewed it yet',
  waiting: 'asked for changes',
  rejected: 'rejected it',
  declined: 'declined to review',
};

/** An open pull request in one or two words; a merged one needs none. */
const standing = (p: Pull) => (p.status === 'merged' ? 'Merged' : [p.draft ? 'Draft' : REVIEW[p.review], p.conflicts && 'has conflicts'].filter(Boolean).join(', '));

/** When an approval is still missing, as each host has it. */
const MISSING: Record<Host, string> = {
  azure: 'On Azure DevOps, one is needed from anyone, and from each required reviewer or group.',
  github: 'On GitHub, the branch’s own rules say what is needed; without any, one from anyone.',
};

function Definition({ state, hosts }: { state: Ready; hosts: Hosts }) {
  return (
    <p className="definition">
      “Awaiting review” is open, not a draft, with nobody asking for changes and an approval still missing.{' '}
      {usedBy(hosts)
        .filter((h) => hosts[h].connected)
        .map((h) => MISSING[h])
        .join(' ')}{' '}
      More may be asked for before it can merge. Ones closed without merging are left out.
      {state.more && ` There are more than the ${state.items.length} read here.`}
    </p>
  );
}

/** GitHub asks for more than this needs, so that is said before its own page says it. */
const WIDE = 'GitHub has no read-only choice, so its page will ask for more than this needs. Nothing there is ever changed from here.';

/** The repositories on a host nobody has signed in to, so that nobody takes the rest for everything. */
function NotConnected({ hosts, act }: { hosts: Hosts; act: Act }) {
  return usedBy(hosts)
    .filter((h) => !hosts[h].connected)
    .map((h) => (
      <div key={h} className="warning" role="status">
        <p>
          Not read: {plural(hosts[h].repositories, 'repository', 'repositories')} on {HOST[h]}. {h === 'github' && WIDE}
        </p>
        {hosts[h].note && <p>{hosts[h].note}</p>}
        <Connect host={h} named act={act} />
      </div>
    ));
}

function signInTo(hosts: readonly Host[]): string {
  if (!hosts.includes('github')) return 'Sign in with your Microsoft work account to see what is open and waiting for review. One sign-in covers every card from Azure DevOps. It is only read, never changed.';
  const which = hosts.includes('azure') ? 'This project has repositories on Azure DevOps and GitHub, and each has its own sign-in.' : 'Sign in with your GitHub account.';
  return `See what is open and waiting for review. ${which} ${WIDE}`;
}

export function PullsCard({ state, hosts, nav }: { state: PullsState; hosts: Hosts; nav: PullsNav }) {
  const used = usedBy(hosts);
  return (
    <LiveCard
      id="pulls"
      title="Pull requests"
      state={state}
      absent={{
        noProject: 'A project file at the top of this folder says which repositories to look in.',
        notListed: 'The project file lists no repository.',
        foot: 'No repository to read.',
      }}
      signIn={signInTo(used)}
      reading="Reading the pull requests…"
      refresh="pulls.refresh"
      {...(used.includes('github') ? { hosts: used } : {})}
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
          <NotConnected hosts={hosts} act={nav.act} />
          <Definition state={ready} hosts={hosts} />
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
            <td className="num">{mark(p)}</td>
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

export function PullsList({ state, hosts, nav }: { state: Ready; hosts: Hosts; nav: PullsNav }) {
  const open = state.items.filter((p) => p.status === 'open');
  const merged = state.items.filter((p) => p.status === 'merged');
  return (
    <LiveScreen title="Pull requests" state={state}>
      <NotRead unread={state.unread} />
      <NotConnected hosts={hosts} act={nav.act} />
      <Definition state={state} hosts={hosts} />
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

/** Only a run on Azure DevOps has an id, and can be one the Pipelines card lists. */
function Check({ check, pipelines, nav }: { check: CheckRun; pipelines: readonly Pipeline[]; nav: PullsNav }) {
  const isIt = (r: Run) => check.id !== null && r.id === check.id && r.number === check.number;
  const pipeline = pipelines.find((p) => p.runs.some(isIt));
  const run = pipeline?.runs.find(isIt);
  // The project file may have its own name for the pipeline, which the Pipelines card uses.
  const name = `${pipeline?.name ?? check.pipeline}${check.number === null ? '' : `, run ${check.number}`}`;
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
    <LiveScreen title={`Pull request ${mark(pull)}: ${pull.title}`} state={state}>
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
            <dt>{pull.host === 'github' ? 'Closes' : 'Work items'}</dt>
            <dd>
              {detail.items.length === 0 ? (
                pull.host === 'github' ? 'No issue' : 'None linked'
              ) : (
                <ul className="plain">
                  {detail.items.map((w, i) => (
                    <li key={i}>
                      <Linked item={w} known={pull.host === 'azure' ? known : []} nav={nav} />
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
                pull.host === 'github' ? 'Nothing' : 'No run found'
              ) : (
                <ul className="plain">
                  {detail.checks.map((c, i) => (
                    <li key={i}>
                      <Check check={c} pipelines={pipelines} nav={nav} />
                    </li>
                  ))}
                  {detail.moreChecks && <li className="muted">and more on {HOST[pull.host]}</li>}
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
          <p className="definition">Text only: formatting, pictures, comments and the changes themselves are on {HOST[pull.host]}.{detail.cut && ' Long text is cut short here.'}</p>
        </>
      )}
      <button type="button" className="button button-quiet" onClick={() => nav.browse(pull.key)}>
        Open {pull.host === 'github' ? 'on' : 'in'} {HOST[pull.host]}
      </button>
    </LiveScreen>
  );
}
