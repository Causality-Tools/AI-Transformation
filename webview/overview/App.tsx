// The Overview dashboard. It shows only what the extension observed and sends; a section with no data source says
// so rather than showing made-up numbers. Styling is by class only: the content security policy allows no inline
// styles.

import { useEffect, useRef, useState } from 'react';
import type { OverviewState, ProjectView, SectionCard, WikiSummary } from '../../src/studio/overview.mts';
import { PROTOCOL_VERSION, parseToWebview, type OverviewAction, type Screen, type ToExtension } from '../../src/studio/protocol.mts';
import type { RepoRow, RepositoriesState } from '../../src/studio/repositories.mts';
import type { Look } from '../../src/studio/setup.mts';
import type { ItemState } from '../../src/studio/backlog.mts';
import { REPORT_ID, type ReportState } from '../../src/studio/team.mts';
import { Brand, Time, plural } from '../shared.tsx';
import { BacklogCard, BacklogItem, BacklogList, type BacklogNav } from './Backlog.tsx';
import { PersonScreen, ReportScreen, TeamCard, type TeamNav } from './Team.tsx';

type Post = (message: ToExtension) => void;
type Act = (type: OverviewAction) => void;

const KIND: Record<WikiSummary['kind'], string> = { github: 'GitHub wiki', ado: 'Azure DevOps wiki' };

const LOOKS: readonly { look: Look; label: string }[] = [
  { look: 'light', label: 'Light' },
  { look: 'dark', label: 'Dark' },
  { look: 'auto', label: 'Match computer' },
];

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
    <section className="card card-wide" aria-labelledby="card-wiki">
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
                  <span className="wiki-kind">{KIND[w.kind]}</span>
                </span>
                <span className="wiki-pages">{plural(w.pages, 'page', 'pages')}</span>
                <button type="button" className="button" disabled={!w.hasHome} onClick={() => openWiki(w.id)}>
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
    <section className="card card-wide" aria-labelledby="card-repositories">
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

function ProjectNotice({ project, act }: { project: ProjectView; act: Act }) {
  if (project.status === 'ready') return null;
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
            No project file here, so this shows what is open in this window. To show your own project, add a file ending in{' '}
            <code>.ai-project.json</code> at the top of this folder.
          </p>
          <button type="button" className="button button-quiet" onClick={() => act('demo.show')}>
            Open the demo project
          </button>
        </>
      )}
    </div>
  );
}

function PlannedCard({ section }: { section: SectionCard }) {
  return (
    <section className="card card-planned" aria-labelledby={`card-${section.id}`}>
      <header className="card-head">
        <h2 id={`card-${section.id}`}>{section.label}</h2>
        <span className="pill pill-planned">Not available yet</span>
      </header>
      <p className="muted">{section.detail}</p>
      <footer className="card-foot">No data source connected.</footer>
    </section>
  );
}

export type View =
  | { kind: 'overview' }
  | { kind: 'backlog' }
  | { kind: 'item'; id: number }
  | { kind: 'report'; report: string }
  | { kind: 'person'; report: string; person: number };

/** The screens kept while the tab was hidden, if they are well formed. */
export function savedTrail(raw: unknown): View[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) return undefined;
  const trail: View[] = [];
  for (const v of raw) {
    if (typeof v !== 'object' || v === null) return undefined;
    const { kind, id, report, person } = v as Record<string, unknown>;
    if (kind === 'overview' || kind === 'backlog') trail.push({ kind });
    else if (kind === 'item' && Number.isInteger(id)) trail.push({ kind, id: id as number });
    else if (kind === 'report' && typeof report === 'string' && REPORT_ID.test(report)) trail.push({ kind, report });
    else if (kind === 'person' && typeof report === 'string' && REPORT_ID.test(report) && Number.isInteger(person)) trail.push({ kind, report, person: person as number });
    else return undefined;
  }
  return trail[0]?.kind === 'overview' ? trail : undefined;
}

function Crumbs({ trail, back }: { trail: View[]; back: (to: number) => void }) {
  const title = (v: View) => {
    switch (v.kind) {
      case 'overview':
        return 'Overview';
      case 'backlog':
        return 'Backlog';
      case 'item':
        return `Item ${v.id}`;
      case 'report':
        return 'Team Skills';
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

/** `saved` and `remember` keep the screen while VS Code hides the tab. `initial`, `initialItem` and `initialReport` are for tests, which
 *  render the panel without a running extension. */
export function App({
  post,
  initial,
  initialItem,
  initialReport,
  saved,
  remember,
}: {
  post: Post;
  initial?: OverviewState;
  initialItem?: ItemState;
  initialReport?: ReportState;
  saved?: View[];
  remember?: (trail: View[]) => void;
}) {
  const [state, setState] = useState<OverviewState | undefined>(initial);
  const [found, setFound] = useState<ItemState | undefined>(initialItem);
  const [report, setReport] = useState<ReportState | undefined>(initialReport);
  const [trail, setTrail] = useState<View[]>(saved ?? [{ kind: 'overview' }]);
  /** The part to move to, once there is something to show. */
  const [target, setTarget] = useState<Screen | 'screen'>();
  const counter = useRef(0);

  const stamp = () => ({ v: PROTOCOL_VERSION, requestId: `req-${++counter.current}` }) as const;
  const act: Act = (type) => post({ ...stamp(), type });
  const openWiki = (wikiId: string) => post({ ...stamp(), type: 'wiki.open', payload: { wikiId } });
  const onReport: TeamNav['on'] = (type, id) => post({ ...stamp(), type, payload: { report: id } });
  const pick = (look: Look) => post({ ...stamp(), type: 'look.pick', payload: { look } });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = parseToWebview(event.data);
      if (message?.type === 'overview.state') setState(message.payload);
      else if (message?.type === 'item.state') setFound(message.payload);
      else if (message?.type === 'report.state') setReport(message.payload);
      else if (message?.type === 'screen.show') {
        setTrail([{ kind: 'overview' }]);
        setTarget(message.payload.screen);
      }
    };
    window.addEventListener('message', onMessage);
    act('overview.ready');
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!state || !target) return;
    setTarget(undefined);
    if (target === 'screen') {
      document.getElementById(trail.length > 1 ? 'screen-title' : 'title')?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      return;
    }
    const heading = document.getElementById(target === 'overview' ? 'title' : `card-${target}`);
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: 'center' });
  }, [state, target, trail]);

  useEffect(() => {
    remember?.(trail);
  }, [trail]);

  // A screen whose data has gone, after signing out or a refresh without that item, gives way to the last that stands.
  const backlog = state?.backlog;
  const reportRow = (id: string) => state?.team.reports.find((r) => r.id === id && r.status === 'ready');
  const stands = (v: View) => {
    if (v.kind === 'overview') return true;
    if (v.kind === 'report' || v.kind === 'person') return !!reportRow(v.report);
    return backlog?.status === 'ready' && (v.kind === 'backlog' || backlog.items.some((w) => w.id === v.id));
  };
  const shown = trail.filter(stands);
  const view = shown.at(-1) ?? { kind: 'overview' };
  const viewed = view.kind === 'item' ? backlog?.status === 'ready' && backlog.items.find((w) => w.id === view.id) : undefined;

  // Read when the item is opened, when its tab comes back, and after a refresh.
  const readAt = backlog?.status === 'ready' ? backlog.observedAt : undefined;
  const itemId = viewed ? viewed.id : undefined;
  useEffect(() => {
    if (itemId !== undefined) post({ ...stamp(), type: 'backlog.item', payload: { id: itemId } });
  }, [itemId, readAt]);

  // Likewise a report: when it is opened, and whenever anything about it changes.
  const row = view.kind === 'report' || view.kind === 'person' ? reportRow(view.report) : undefined;
  const rowNow = row && JSON.stringify(row);
  useEffect(() => {
    if (row) onReport('team.report', row.id);
  }, [rowNow]);

  const go = (to: View[]) => {
    setTrail(to.slice(0, 1).concat(to.slice(1).slice(-20)));
    setTarget('screen');
  };
  const nav: BacklogNav = {
    act,
    list: () => go([{ kind: 'overview' }, { kind: 'backlog' }]),
    item: (id) => go([...shown, { kind: 'item', id }]),
    browse: (id) => post({ ...stamp(), type: 'backlog.browse', payload: { id } }),
  };

  const team: TeamNav = {
    act,
    on: onReport,
    report: (id) => go([{ kind: 'overview' }, { kind: 'report', report: id }]),
    person: (id, person) => go([...shown, { kind: 'person', report: id, person }]),
  };
  const read = report && report.id === row?.id ? report : undefined;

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
      </header>
      {shown.length > 1 && <Crumbs trail={shown} back={(to) => go(shown.slice(0, to + 1))} />}
      {backlog?.status === 'ready' && view.kind === 'backlog' && <BacklogList state={backlog} nav={nav} />}
      {backlog?.status === 'ready' && viewed && (
        <BacklogItem state={backlog} item={viewed} found={found?.id === viewed.id ? found : undefined} nav={nav} />
      )}
      {row && view.kind === 'report' && <ReportScreen row={row} found={read} nav={team} />}
      {row && view.kind === 'person' && <PersonScreen row={row} index={view.person} found={read} />}
      {state && view.kind === 'overview' && <ProjectNotice project={state.project} act={act} />}
      {state && view.kind === 'overview' && (
        <main className="grid">
          <BacklogCard state={state.backlog} nav={nav} />
          <WikiCard state={state} act={act} openWiki={openWiki} />
          <RepositoriesCard state={state.repositories} act={act} />
          <TeamCard state={state.team} nav={team} />
          {state.sections.map((s) => (
            <PlannedCard key={s.id} section={s} />
          ))}
        </main>
      )}
    </div>
  );
}
