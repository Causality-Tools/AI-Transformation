// The Overview dashboard. It shows only what the extension observed and sends; a section with no data source says
// so rather than showing made-up numbers. Styling is by class only: the content security policy allows no inline
// styles.

import { useEffect, useRef, useState } from 'react';
import type { OverviewState, ProjectView, WikiSummary } from '../../src/studio/overview.mts';
import { PROTOCOL_VERSION, ROW_KEY, SCREENS, parseToWebview, type OverviewAction, type RowAction, type Screen, type ToExtension } from '../../src/studio/protocol.mts';
import type { RepoRow, RepositoriesState } from '../../src/studio/repositories.mts';
import type { Look } from '../../src/studio/setup.mts';
import type { ItemState } from '../../src/studio/backlog.mts';
import type { RunState } from '../../src/studio/pipelines.mts';
import { STORY_ID, type BacklogHost, type ItemId } from '../../src/studio/provider.mts';
import { HOSTS, type PullState } from '../../src/studio/pulls.mts';
import { REPORT_ID, type ReportState } from '../../src/studio/team.mts';
import { Brand, Columns, Time, ToCome, plural, type Places } from '../shared.tsx';
import { BacklogCard, BacklogItem, BacklogList, type BacklogNav } from './Backlog.tsx';
import { ClaudeCard } from './Claude.tsx';
import { HOST } from './Live.tsx';
import { PipelinesCard, PipelinesList, RunScreen, type PipelinesNav } from './Pipelines.tsx';
import { PullScreen, PullsCard, PullsList, type PullsNav } from './Pulls.tsx';
import { mark } from './mark.mts';
import { SkillsCard, SkillsList, type Folds, type SkillsNav } from './Skills.tsx';
import { ToldList, type ToldNav } from './Told.tsx';
import { PersonScreen, ReportScreen, TeamCard, type TeamNav } from './Team.tsx';

type Post = (message: ToExtension) => void;
type Act = (type: OverviewAction) => void;

const KIND: Record<WikiSummary['kind'], string> = { github: 'GitHub wiki', ado: 'Azure DevOps wiki' };

const LOOKS: readonly { look: Look; label: string }[] = [
  { look: 'light', label: 'Light' },
  { look: 'dark', label: 'Dark' },
  { look: 'auto', label: 'Match computer' },
];

/** One sign-in serves every card that reads from a place, so leaving it is in one place too. */
function Accounts({ hosts, act }: { hosts: OverviewState['hosts']; act: Act }) {
  const connected = HOSTS.filter((h) => hosts[h].connected);
  if (!connected.length) return null;
  return (
    <div className="accounts">
      {connected.map((h) => (
        <p key={h} className="account">
          Connected to {HOST[h]}
          <button type="button" className="link" onClick={() => act(`${h}.disconnect`)}>
            Disconnect<span className="visually-hidden"> from {HOST[h]}</span>
          </button>
        </p>
      ))}
    </div>
  );
}

/** Not shown under a high-contrast theme, where `look` is null. */
function LookSwitch({ look, onPick }: { look: OverviewState['look']; onPick: (look: Look) => void }) {
  if (look === null) return null;
  return (
    <div className="look" role="group" aria-label="Colours for VS Code">
      {LOOKS.map((l) => (
        <button key={l.look} type="button" className="look-choice" aria-pressed={look === l.look} onClick={() => onPick(l.look)}>
          {l.label}
        </button>
      ))}
    </div>
  );
}

function WikiCard({ state, act, openWiki }: { state: OverviewState; act: Act; openWiki: (id: string) => void }) {
  const { wikis } = state;
  const pages = wikis ? wikis.reduce((sum, w) => sum + w.pages, 0) : 0;
  return (
    <section className="card" aria-labelledby="card-wiki">
      <header className="card-head">
        <h2 id="card-wiki">Living Wiki</h2>
        <span className="pill pill-live">Live</span>
      </header>
      {wikis === null ? (
        <p className="muted" aria-busy="true">
          Reading the workspace…
        </p>
      ) : wikis.length === 0 ? (
        <p className="muted">
          No wiki found in this workspace. Set <code>wikiViewer.roots</code> to name one.
        </p>
      ) : (
        <>
          <p className="metric">
            <span className="metric-value">{pages}</span>
            <span className="metric-label">
              {pages === 1 ? 'page' : 'pages'} in {plural(wikis.length, 'wiki', 'wikis')}
            </span>
          </p>
          <ul className="wiki-list">
            {wikis.map((w) => (
              <li key={w.id} className="wiki-row">
                <span className="wiki-name">
                  <span className="wiki-label">{w.label}</span>
                  <span className="wiki-kind">
                    {KIND[w.kind]} · {plural(w.pages, 'page', 'pages')}
                  </span>
                </span>
                <button type="button" className="button button-quiet button-small" disabled={!w.hasHome} onClick={() => openWiki(w.id)}>
                  Open<span className="visually-hidden"> {w.label}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="button button-quiet" onClick={() => act('wiki.show')}>
            Show all pages
          </button>
        </>
      )}
      <footer className="card-foot">
        Source: files in this workspace
        {state.observedAt && (
          <>
            {' '}
            · read at <Time iso={state.observedAt} />
          </>
        )}
      </footer>
    </section>
  );
}

const LABEL = { internal: 'Internal', 'client-confidential': 'Client confidential', restricted: 'Restricted' } as const;

const NOT_READY: Record<Exclude<RepoRow['status'], 'ready'>, string> = {
  missing: 'Not on this computer yet',
  unread: 'Its folder is here, but Git has not opened it',
  different: 'Its folder holds a different repository',
};

function Repository({ row }: { row: RepoRow }) {
  if (row.status !== 'ready') {
    return (
      <span className="row-detail">
        {NOT_READY[row.status]}
        {!row.required && ' (optional)'}
      </span>
    );
  }
  const { ahead, behind } = row;
  return (
    <>
      <span className="row-detail">
        {row.branch ? (
          <>
            On <code>{row.branch}</code>
          </>
        ) : (
          <>No branch checked out{row.commit && <> · at <code>{row.commit}</code></>}</>
        )}
      </span>
      <span className="row-detail">
        {row.changes ? <strong>{plural(row.changes, 'uncommitted file', 'uncommitted files')}</strong> : 'Nothing uncommitted'}
        {row.conflicts > 0 && <strong className="result-bad"> · {plural(row.conflicts, 'conflict', 'conflicts')}</strong>}
        {' · '}
        {ahead === null || behind === null
          ? 'follows no branch on the server'
          : ahead || behind
            ? [ahead && `${ahead} to push`, behind && `${behind} to pull`].filter(Boolean).join(', ')
            : 'level with the server'}
      </span>
    </>
  );
}

function RepositoriesCard({ state, act }: { state: RepositoriesState; act: Act }) {
  const { status, items, from } = state;
  const ready = items.filter((r) => r.status === 'ready');
  const changed = ready.filter((r) => r.changes > 0).length;
  return (
    <section className="card" aria-labelledby="card-repositories">
      <header className="card-head">
        <h2 id="card-repositories" tabIndex={-1}>
          Repositories
        </h2>
        {status === 'ready' && <span className="pill pill-live">Live</span>}
      </header>
      {status === 'reading' ? (
        <p className="muted" aria-busy="true">
          Waiting for VS Code’s Git support…
        </p>
      ) : status === 'off' ? (
        <p className="muted">VS Code’s Git support is off, or Git is not installed, so nothing can be read.</p>
      ) : items.length === 0 ? (
        <p className="muted">{from === 'project' ? 'The project file lists no repositories.' : 'No repository is open in this window.'}</p>
      ) : (
        <>
          {ready.length > 0 && (
            <p className="metric">
              <span className="metric-value">{changed}</span>
              <span className="metric-label">of {plural(ready.length, 'repository has', 'repositories have')} uncommitted changes</span>
            </p>
          )}
          <ul className="rows">
            {items.map((r) => (
              <li key={r.id} className="row">
                <span className="row-main">
                  <span className="row-title">{r.label}</span>
                  <Repository row={r} />
                </span>
              </li>
            ))}
          </ul>
          <p className="definition">“To push” and “to pull” are as of the last fetch; opening this does not fetch.</p>
          <button type="button" className="button button-quiet" onClick={() => act('repositories.show')}>
            Open Source Control
          </button>
        </>
      )}
      <footer className="card-foot">
        Source: Git on this computer{status === 'ready' && from === 'project' && ', for the repositories in the project file'}
        {state.observedAt && (
          <>
            {' '}
            · read at <Time iso={state.observedAt} />
          </>
        )}
      </footer>
    </section>
  );
}

function ProjectNotice({ project, missing, act }: { project: ProjectView; missing: number; act: Act }) {
  if (project.status === 'ready') {
    return missing ? (
      <div className="notice" role="note">
        <p>{plural(missing, 'of this project’s wikis and repositories is', 'of this project’s wikis and repositories are')} not on this computer yet.</p>
        <button type="button" className="button" onClick={() => act('project.clone')}>
          Clone what is missing
        </button>
      </div>
    ) : null;
  }
  return (
    <div className="notice" role="note">
      {project.status === 'invalid' ? (
        <>
          <p>The project file has {plural(project.problems, 'problem', 'problems')}, so it is not used until that is put right.</p>
          <button type="button" className="button button-quiet" onClick={() => act('project.check')}>
            Show what is wrong
          </button>
        </>
      ) : project.status === 'several' ? (
        <p>There are {project.count} project files at the top of this workspace, so none is used. Keep one.</p>
      ) : (
        <>
          <p>
            No project file here, so this shows what is open in this window. Paste your Azure DevOps and GitHub addresses to make one.
          </p>
          <button type="button" className="button" onClick={() => act('project.new')}>
            New project
          </button>
          <button type="button" className="button button-quiet" onClick={() => act('demo.show')}>
            Open the demo project
          </button>
        </>
      )}
    </div>
  );
}

type CardId = 'backlog' | 'pulls' | 'pipelines' | 'wiki' | 'repositories' | 'claude' | 'skills' | 'team' | 'planned';

/** Shared out so that the columns end near each other, signed in or not. The work under way comes first. */
export const PLACES: Places<CardId> = {
  two: [
    ['backlog', 'pulls', 'pipelines', 'team', 'planned'],
    ['wiki', 'repositories', 'claude', 'skills'],
  ],
  three: [
    ['backlog', 'pulls', 'pipelines'],
    ['wiki', 'repositories', 'team'],
    ['claude', 'skills', 'planned'],
  ],
};

/** A page of its own, one for each row of the side bar: the Overview's cards, or one feature alone. */
type Page = { kind: Screen };
/** One thing inside a feature, reached from its page. */
type Inside =
  | { kind: 'item'; id: ItemId }
  | { kind: 'pull'; key: string }
  | { kind: 'run'; key: string }
  | { kind: 'report'; report: string }
  | { kind: 'person'; report: string; person: number };
export type View = Page | Inside;

/** The feature each thing inside one belongs to, and so where its way back leads. */
const HOME: Record<Inside['kind'], Screen> = { item: 'backlog', pull: 'pulls', run: 'pipelines', report: 'team', person: 'team' };

const isPage = (v: View): v is Page => SCREENS.some((s) => s === v.kind);

/** A trail always starts at a page and goes on only inside it. Opened from the Overview's cards, a thing is shown
 *  inside the feature it belongs to, so that the way back leads there and not to the cards. */
export function deeper(trail: View[], next: Inside): View[] {
  return trail[0]?.kind === 'overview' || !trail.length ? [{ kind: HOME[next.kind] }, next] : [...trail, next];
}

/** The screens kept while the tab was hidden, if they are well formed. */
/** Which skill categories were unfolded, from what the page saved: names to true or false, and nothing else. */
export function savedFolds(raw: unknown): Folds | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const folds: Folds = {};
  for (const [key, open] of Object.entries(raw).slice(0, 100)) if (typeof open === 'boolean' && key.length <= 80) folds[key] = open;
  return folds;
}

export function savedTrail(raw: unknown): View[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) return undefined;
  const trail: View[] = [];
  for (const v of raw) {
    if (typeof v !== 'object' || v === null) return undefined;
    const { kind, id, key, report, person } = v as Record<string, unknown>;
    const page = SCREENS.find((s) => s === kind);
    if (page) trail.push({ kind: page });
    else if (kind === 'item' && (Number.isInteger(id) || (typeof id === 'string' && STORY_ID.test(id)))) trail.push({ kind, id: id as ItemId });
    else if ((kind === 'pull' || kind === 'run') && typeof key === 'string' && ROW_KEY.test(key)) trail.push({ kind, key });
    else if (kind === 'report' && typeof report === 'string' && REPORT_ID.test(report)) trail.push({ kind, report });
    else if (kind === 'person' && typeof report === 'string' && REPORT_ID.test(report) && Number.isInteger(person)) trail.push({ kind, report, person: person as number });
    else return undefined;
  }
  // A trail kept before each feature had its own page started at the Overview's cards.
  const [first, second] = trail;
  if (first?.kind === 'overview' && second) trail.splice(0, 1, ...(isPage(second) ? [] : [{ kind: HOME[second.kind] }]));
  return trail[0] && isPage(trail[0]) && !trail.slice(1).some(isPage) ? trail : undefined;
}

/** What each backlog calls one of its items. */
const ITEM: Record<BacklogHost, string> = { azure: 'Item', github: 'Issue', wiki: 'Story' };

/** `item`: what the backlog calls one of its items. */
function Crumbs({ trail, pull, item, back }: { trail: View[]; pull: (key: string) => string; item: string; back: (to: number) => void }) {
  const title = (v: View) => {
    switch (v.kind) {
      case 'overview':
        return 'Overview';
      case 'repositories':
        return 'Repositories';
      case 'claude':
        return 'Claude';
      case 'team':
        return 'Status';
      case 'backlog':
        return 'Backlog';
      case 'item':
        return `${item} ${v.id}`;
      case 'pulls':
        return 'Pull requests';
      case 'pull':
        return pull(v.key);
      case 'pipelines':
        return 'Pipelines';
      case 'run':
        return 'Run';
      case 'skills':
        return 'Agent Skills';
      case 'report':
        return 'Report';
      case 'person':
        return 'Profile';
    }
  };
  return (
    <nav className="crumbs" aria-label="Where you are">
      <ol>
        {trail.map((view, i) => (
          <li key={i}>
            {i === trail.length - 1 ? (
              <span aria-current="page">{title(view)}</span>
            ) : (
              <button type="button" className="link" onClick={() => back(i)}>
                {title(view)}
              </button>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** `saved` and `remember` keep the screen while VS Code hides the tab. The `initial…` ones are for tests, which
 *  render the panel without a running extension. */
export function App({
  post,
  initial,
  initialItem,
  initialPull,
  initialRun,
  initialReport,
  saved,
  remember,
  savedFolds,
  rememberFolds,
}: {
  post: Post;
  initial?: OverviewState;
  initialItem?: ItemState;
  initialPull?: PullState;
  initialRun?: RunState;
  initialReport?: ReportState;
  saved?: View[];
  remember?: (trail: View[]) => void;
  /** Which Agent Skills categories are unfolded, kept as the trail is. */
  savedFolds?: Folds;
  rememberFolds?: (folds: Folds) => void;
}) {
  const [state, setState] = useState<OverviewState | undefined>(initial);
  const [found, setFound] = useState<ItemState | undefined>(initialItem);
  const [pullFound, setPull] = useState<PullState | undefined>(initialPull);
  const [runFound, setRun] = useState<RunState | undefined>(initialRun);
  const [report, setReport] = useState<ReportState | undefined>(initialReport);
  const [trail, setTrail] = useState<View[]>(saved ?? [{ kind: 'overview' }]);
  const [folds, setFolds] = useState<Folds>(savedFolds ?? {});
  const fold = (key: string, open: boolean) =>
    setFolds((now) => {
      const next = { ...now, [key]: open };
      rememberFolds?.(next);
      return next;
    });
  /** Whether the page has just changed, so it is shown from its top, with its title in focus. */
  const [moved, setMoved] = useState(false);
  const counter = useRef(0);

  const stamp = () => ({ v: PROTOCOL_VERSION, requestId: `req-${++counter.current}` }) as const;
  const act: Act = (type) => post({ ...stamp(), type });
  const openWiki = (wikiId: string) => post({ ...stamp(), type: 'wiki.open', payload: { wikiId } });
  const onReport: TeamNav['on'] = (type, id) => post({ ...stamp(), type, payload: { report: id } });
  const onRow = (type: RowAction, key: string) => post({ ...stamp(), type, payload: { key } });
  const pick = (look: Look) => post({ ...stamp(), type: 'look.pick', payload: { look } });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = parseToWebview(event.data);
      if (message?.type === 'overview.state') setState(message.payload);
      else if (message?.type === 'item.state') setFound(message.payload);
      else if (message?.type === 'pull.state') setPull(message.payload);
      else if (message?.type === 'run.state') setRun(message.payload);
      else if (message?.type === 'report.state') setReport(message.payload);
      else if (message?.type === 'screen.show') {
        setTrail([{ kind: message.payload.screen }]);
        setMoved(true);
      }
    };
    window.addEventListener('message', onMessage);
    act('overview.ready');
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    remember?.(trail);
  }, [trail]);

  // A screen whose data has gone, after signing out or a refresh without that item, gives way to the last that stands.
  const backlog = state?.backlog;
  const pulls = state?.pulls;
  const pipelines = state?.pipelines;
  const pipelineOf = (key: string) => (pipelines?.status === 'ready' ? pipelines.items.find((p) => p.runs.some((r) => r.key === key)) : undefined);
  const reportRow = (id: string) => state?.team.reports.find((r) => r.id === id && r.status === 'ready');
  // A page always stands: without its data it shows what its card shows, such as the way to sign in.
  const stands = (v: View) => {
    if (isPage(v)) return true;
    if (v.kind === 'report' || v.kind === 'person') return !!reportRow(v.report);
    if (v.kind === 'pull') return pulls?.status === 'ready' && pulls.items.some((p) => p.key === v.key);
    if (v.kind === 'run') return !!pipelineOf(v.key);
    return backlog?.status === 'ready' && backlog.items.some((w) => w.id === v.id);
  };
  const shown = trail.filter(stands);
  const view = shown.at(-1) ?? { kind: 'overview' };
  const page = shown[0]?.kind ?? 'overview';

  useEffect(() => {
    if (!state || !moved) return;
    setMoved(false);
    const heading = page === 'overview' ? null : (document.getElementById('screen-title') ?? document.querySelector<HTMLElement>('main h2'));
    (heading ?? document.getElementById('title'))?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }, [state, moved, trail]);

  // The editor's title names the page, however it was reached.
  useEffect(() => {
    post({ ...stamp(), type: 'screen.shown', payload: { screen: page as Screen } });
  }, [page]);
  const viewed = view.kind === 'item' ? backlog?.status === 'ready' && backlog.items.find((w) => w.id === view.id) : undefined;

  // Read when the item is opened, when its tab comes back, and after a refresh.
  const readAt = backlog?.status === 'ready' ? backlog.observedAt : undefined;
  const itemId = viewed ? viewed.id : undefined;
  useEffect(() => {
    if (itemId !== undefined) post({ ...stamp(), type: 'backlog.item', payload: { id: itemId } });
  }, [itemId, readAt]);

  const pull = view.kind === 'pull' && pulls?.status === 'ready' ? pulls.items.find((p) => p.key === view.key) : undefined;
  const pullKey = pull?.key;
  const pullsAt = pulls?.status === 'ready' ? pulls.observedAt : undefined;
  useEffect(() => {
    if (pullKey) onRow('pulls.pull', pullKey);
  }, [pullKey, pullsAt]);

  const pipeline = view.kind === 'run' ? pipelineOf(view.key) : undefined;
  const run = view.kind === 'run' ? pipeline?.runs.find((r) => r.key === view.key) : undefined;
  const runKey = run?.key;
  const pipelinesAt = pipelines?.status === 'ready' ? pipelines.observedAt : undefined;
  useEffect(() => {
    if (runKey) onRow('pipelines.run', runKey);
  }, [runKey, pipelinesAt]);

  // Likewise a report: when it is opened, and whenever anything about it changes.
  const row = view.kind === 'report' || view.kind === 'person' ? reportRow(view.report) : undefined;
  const rowNow = row && JSON.stringify(row);
  useEffect(() => {
    if (row) onReport('team.report', row.id);
  }, [rowNow]);

  const go = (to: View[]) => {
    setTrail(to.slice(0, 1).concat(to.slice(1).slice(-20)));
    setMoved(true);
  };
  const into = (next: Inside) => go(deeper(shown, next));
  const nav: BacklogNav = {
    act,
    host: (state?.project.status === 'ready' && state.project.backlog) || 'azure',
    named: state?.project.status === 'ready' && state.project.backlog !== null,
    list: () => go([{ kind: 'backlog' }]),
    item: (id) => into({ kind: 'item', id }),
    browse: (id) => post({ ...stamp(), type: 'backlog.browse', payload: { id } }),
  };

  const pullsNav: PullsNav = {
    act,
    list: () => go([{ kind: 'pulls' }]),
    pull: (key) => into({ kind: 'pull', key }),
    browse: (key) => onRow('pulls.browse', key),
    item: nav.item,
    run: (key) => into({ kind: 'run', key }),
  };
  const pipelinesNav: PipelinesNav = {
    act,
    list: () => go([{ kind: 'pipelines' }]),
    run: pullsNav.run,
    browse: (key) => onRow('pipelines.browse', key),
    file: (key) => onRow('pipelines.file', key),
    pull: pullsNav.pull,
  };
  const pullName = (key: string) => {
    const p = pulls?.status === 'ready' ? pulls.items.find((x) => x.key === key) : undefined;
    return p ? mark(p) : 'Pull request';
  };
  const known = backlog?.status === 'ready' ? backlog.items : [];

  const team: TeamNav = {
    act,
    on: onReport,
    report: (id) => into({ kind: 'report', report: id }),
    person: (id, person) => into({ kind: 'person', report: id, person }),
  };
  const read = report && report.id === row?.id ? report : undefined;
  const skills: SkillsNav = {
    act,
    list: () => go([{ kind: 'skills' }]),
    on: (type, r) => post({ ...stamp(), type, payload: { place: r.place, id: r.id } }),
    all: (on, category) => post({ ...stamp(), type: on ? 'skills.allOn' : 'skills.allOff', payload: { category: category ?? '' } }),
    create: () => act('skills.create'),
  };
  const told: ToldNav = {
    open: (id) => post({ ...stamp(), type: 'told.open', payload: { id } }),
    remove: (id) => post({ ...stamp(), type: 'told.delete', payload: { id } }),
    refresh: () => act('told.refresh'),
    skills: () => go([{ kind: 'skills' }]),
  };

  return (
    <div className="page">
      <header className="masthead">
        <div className="masthead-top">
          <Brand />
          {state && <LookSwitch look={state.look} onPick={pick} />}
        </div>
        <h1 id="title" tabIndex={-1}>{state?.project.status === 'ready' ? state.project.name : 'Overview'}</h1>
        <p className="context" aria-live="polite">
          {state ? (
            <>
              {state.project.status === 'ready' && `${LABEL[state.project.classification]} · `}
              {state.workspace}
              {state.observedAt ? (
                <>
                  {' '}
                  · wikis read at <Time iso={state.observedAt} />
                </>
              ) : (
                ' · reading the wikis…'
              )}
            </>
          ) : (
            'Loading…'
          )}
        </p>
        {state && <Accounts hosts={state.hosts} act={act} />}
      </header>
      {shown.length > 1 && <Crumbs trail={shown} pull={pullName} item={ITEM[nav.host]} back={(to) => go(shown.slice(0, to + 1))} />}
      {state && view.kind === 'overview' && <ProjectNotice project={state.project} missing={state.missing} act={act} />}
      {state && (
        <main>
          {view.kind === 'overview' && (
            <Columns
              places={PLACES}
              cards={{
                backlog: <BacklogCard state={state.backlog} nav={nav} />,
                pulls: <PullsCard state={state.pulls} hosts={state.hosts} nav={pullsNav} />,
                pipelines: <PipelinesCard state={state.pipelines} nav={pipelinesNav} />,
                wiki: <WikiCard state={state} act={act} openWiki={openWiki} />,
                repositories: <RepositoriesCard state={state.repositories} act={act} />,
                claude: <ClaudeCard state={state.claude} act={act} />,
                skills: <SkillsCard state={state.skills} nav={skills} />,
                team: <TeamCard state={state.team} nav={team} />,
                planned: <ToCome sections={state.sections} foot="No data source connected." />,
              }}
            />
          )}
          {view.kind === 'backlog' && (backlog?.status === 'ready' ? <BacklogList state={backlog} nav={nav} /> : <BacklogCard state={state.backlog} nav={nav} page />)}
          {backlog?.status === 'ready' && viewed && (
            <BacklogItem state={backlog} item={viewed} found={found?.id === viewed.id ? found : undefined} nav={nav} />
          )}
          {view.kind === 'pulls' &&
            (pulls?.status === 'ready' ? <PullsList state={pulls} hosts={state.hosts} nav={pullsNav} /> : <PullsCard state={state.pulls} hosts={state.hosts} nav={pullsNav} />)}
          {pulls?.status === 'ready' && pull && (
            <PullScreen state={pulls} pull={pull} found={pullFound?.key === pull.key ? pullFound : undefined} known={known} pipelines={pipelines?.status === 'ready' ? pipelines.items : []} nav={pullsNav} />
          )}
          {view.kind === 'pipelines' && (pipelines?.status === 'ready' ? <PipelinesList state={pipelines} nav={pipelinesNav} /> : <PipelinesCard state={state.pipelines} nav={pipelinesNav} />)}
          {pipelines?.status === 'ready' && pipeline && run && (
            <RunScreen
              state={pipelines}
              pipeline={pipeline}
              run={run}
              found={runFound?.key === run.key ? runFound : undefined}
              pulls={pulls?.status === 'ready' ? pulls.items : []}
              nav={pipelinesNav}
            />
          )}
          {view.kind === 'repositories' && <RepositoriesCard state={state.repositories} act={act} />}
          {view.kind === 'claude' && (
            <>
              <ClaudeCard state={state.claude} act={act} />
              <ToldList state={state.told} nav={told} />
            </>
          )}
          {view.kind === 'skills' && <SkillsList state={state.skills} nav={skills} folds={folds} fold={fold} />}
          {view.kind === 'team' && <TeamCard state={state.team} nav={team} />}
          {row && view.kind === 'report' && <ReportScreen row={row} found={read} nav={team} />}
          {row && view.kind === 'person' && <PersonScreen row={row} index={view.person} found={read} />}
        </main>
      )}
    </div>
  );
}
