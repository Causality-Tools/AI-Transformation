// The Backlog on the Overview: its card, the list behind the number, and one item.

import type { BacklogReady as Ready, BacklogState, ItemState } from '../../src/studio/backlog.mts';
import type { BacklogHost, Category, ItemId, Sprint, WorkItem } from '../../src/studio/provider.mts';
import { Day, When, plural } from '../shared.tsx';
import { Arriving, HOST, LiveCard, LiveScreen, Prose, Refresh, WIDE, type Act } from './Live.tsx';

export interface BacklogNav {
  act: Act;
  /** Where the backlog is: a team's project on Azure DevOps, a repository's issues on GitHub, or a wiki's stories. */
  host: BacklogHost;
  /** Whether the project file names a backlog. */
  named: boolean;
  list: () => void;
  item: (id: ItemId) => void;
  browse: (id: ItemId) => void;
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

/** In a wiki, a story is in test when it is built and somebody still has to try it. */
const STORY: Record<Category, string> = { ...CATEGORY, resolved: 'in test', unknown: 'to put right' };

/** The host's own words. */
const WORDS = {
  azure: { category: CATEGORY, one: 'item', many: 'items', sprint: 'sprint', open: 'Open items', done: 'done' },
  github: { category: ISSUE, one: 'issue', many: 'issues', sprint: 'milestone', open: 'Open issues', done: 'closed' },
  wiki: { category: STORY, one: 'story', many: 'stories', sprint: 'milestone', open: 'Open stories', done: 'done' },
} as const;

/** What is said when there is nothing to list. */
const nothing = (host: BacklogHost, sprint: Sprint | null) => (sprint ? `No ${WORDS[host].many} in this ${WORDS[host].sprint}.` : `No open ${WORDS[host].many}.`);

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
  wiki: {
    sprint: 'Every story in the first milestone with something left to build, in build order. From other milestones, any in progress, left waiting from before, or with something to put right. “Done” names its commit, and has been tried if it had to be.',
    none: 'The stories name no milestone, so these are the ones not done yet, in build order.',
  },
};

function Definition({ state, host }: { state: Ready; host: BacklogHost }) {
  return (
    <p className="definition">
      {SCOPE[host][state.sprint ? 'sprint' : 'none']}
      {state.more && ` Only the first ${state.items.length} are read.`}
    </p>
  );
}

const left = (toTry: number, waiting: number) =>
  [toTry && `${plural(toTry, 'story', 'stories')} still to be tried`, waiting && `${plural(waiting, 'story', 'stories')} waiting for somebody`].filter(Boolean).join(', and ');

/** The milestones with nothing left to build: each on the list, and in one sentence on the card. */
function Built({ state, each = false }: { state: Ready; each?: boolean }) {
  const { built } = state;
  const sum = (key: 'toTry' | 'waiting') => built.reduce((n, m) => n + m[key], 0);
  if (!built.length) return null;
  if (!each && built.length > 1) {
    return (
      <p className="muted">
        In {built.length} milestones, all that can be built is built: {left(sum('toTry'), sum('waiting'))}.
      </p>
    );
  }
  return built.map((m) => (
    <p className="muted" key={m.name}>
      {m.name}: all that can be built is built, with {left(m.toTry, m.waiting)}.
    </p>
  ));
}

const SIGN_IN = {
  azure: 'Sign in with your Microsoft work account to see the current sprint. It is only read, never changed.',
  github: `Sign in with your GitHub account to see the issues. ${WIDE}`,
  wiki: 'It is read from this computer, with no sign-in.',
};

/** Which backlog the project file names: another, or none. VS Code asks before the file is changed. */
function Choice({ act }: { act: Act }) {
  return (
    <>
      <button type="button" className="button button-quiet" onClick={() => act('backlog.choose')}>
        Change the backlog
      </button>
      <button type="button" className="button button-quiet" onClick={() => act('backlog.remove')}>
        Remove it
      </button>
    </>
  );
}

/** The card, on the Overview and on the Backlog page (`page`) until there is a reading to list. */
export function BacklogCard({ state, nav, page = false }: { state: BacklogState; nav: BacklogNav; page?: boolean }) {
  const { act, host } = nav;
  const words = WORDS[host];
  const notListed = state.status === 'absent' && state.why === 'notListed';
  return (
    <LiveCard
      id="backlog"
      title={state.status === 'ready' ? (state.sprint?.name ?? words.open) : 'Backlog'}
      state={state}
      absent={{
        noProject: 'A project file at the top of this folder says where the backlog is.',
        notListed: 'The project file names no backlog yet. Choose one to see its sprint here.',
        foot: 'No backlog connected.',
      }}
      signIn={SIGN_IN[host]}
      reading="Reading the backlog…"
      refresh="backlog.refresh"
      {...(host === 'github' ? { hosts: ['github'] as const } : {})}
      act={act}
      extra={
        notListed ? (
          <div className="actions">
            <button type="button" className="button" onClick={() => act('backlog.choose')}>
              Choose a backlog
            </button>
          </div>
        ) : (
          page &&
          nav.named &&
          state.status !== 'ready' && (
            <div className="actions">
              <Choice act={act} />
            </div>
          )
        )
      }
    >
      {(ready) => (
        <>
          {ready.sprint && <Dates sprint={ready.sprint} />}
          {ready.inScope === 0 ? (
            <p className="muted">{nothing(host, ready.sprint)}</p>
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
          <Built state={ready} />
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
      <Built state={state} each />
      <Definition state={state} host={nav.host} />
      <div className="actions">
        <Refresh state={state} type="backlog.refresh" act={nav.act} />
        <Choice act={nav.act} />
      </div>
      {state.inScope === 0 && <p className="muted">{nothing(nav.host, state.sprint)}</p>}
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
  const inWiki = nav.host === 'wiki';
  return (
    <LiveScreen title={`${shown.type} ${shown.id}: ${shown.title}`} state={state}>
      <dl className="facts">
        <dt>State</dt>
        <dd>{shown.state}</dd>
        <dt>Assigned to</dt>
        <dd>{shown.assignedTo ?? 'Nobody'}</dd>
        {detail && (
          <>
            {onGitHub || inWiki ? (
              <>
                <dt>Milestone</dt>
                <dd>{detail.iteration || 'None'}</dd>
                {inWiki && (
                  <>
                    <dt>Page</dt>
                    <dd>{detail.area}</dd>
                  </>
                )}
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
                <dt>{inWiki ? 'Facts' : onGitHub ? 'Labels' : 'Tags'}</dt>
                <dd>{detail.tags.join(inWiki ? ' · ' : ', ')}</dd>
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
            {inWiki
              ? 'Text only: formatting, links and pictures are on the wiki page.'
              : onGitHub
                ? 'The text as it was written, marks and all: pictures and comments are on GitHub.'
                : 'Text only: formatting, links and pictures are in Azure DevOps.'}
            {detail.cut && ' Long text is cut short here.'}
          </p>
        </>
      )}
      <button type="button" className="button button-quiet" onClick={() => nav.browse(item.id)}>
        {nav.host === 'wiki' ? 'Open its page' : `Open ${onGitHub ? 'on' : 'in'} ${HOST[nav.host]}`}
      </button>
    </LiveScreen>
  );
}
