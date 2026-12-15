// The demo panel: the made-up Project Atlas. Every screen says it is a demo: the title, a banner that cannot be
// closed, and a label on every card, so even a cropped screenshot does. Numbers come counted from the extension;
// a click opens the list or item behind a number, or asks the extension to open a wiki page or a file by an opaque
// id. Styling is by class only: the content security policy allows no inline styles.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  DEFINITIONS,
  type Category,
  type DemoState,
  type ItemView,
  type Link,
  type PlannedCard,
  type PullView,
  type Review,
  type RunResult,
  type RunView,
  type StageResult,
} from '../../src/studio/demo.mts';
import { PROTOCOL_VERSION, parseToDemo, type FromDemo } from '../../src/studio/protocol.mts';
import { CAUTION } from '../../src/studio/team.mts';
import { Findings, Limits, PeopleTable, Profile } from '../people.tsx';
import { Brand, Day, When, plural } from '../shared.tsx';

export type Model = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'state'; state: DemoState };

export type View =
  | { kind: 'home' }
  | { kind: 'items' }
  | { kind: 'item'; id: string }
  | { kind: 'pulls' }
  | { kind: 'pull'; id: string }
  | { kind: 'runs' }
  | { kind: 'run'; id: string }
  | { kind: 'team' }
  | { kind: 'person'; id: string };

interface Nav {
  go: (view: View) => void;
  open: (link: Link) => void;
}

const CATEGORY: Record<Category, string> = {
  proposed: 'Not started',
  inProgress: 'In progress',
  resolved: 'Resolved',
  completed: 'Done',
  removed: 'Removed',
};

const REVIEW: Record<Review, string> = {
  awaiting: 'Awaiting review',
  approved: 'Approved',
  changesRequested: 'Changes requested',
};

const RESULT: Record<RunResult | StageResult, { mark: string; word: string; tone: string }> = {
  succeeded: { mark: '✓', word: 'Succeeded', tone: 'ok' },
  partiallySucceeded: { mark: '!', word: 'Partly succeeded', tone: 'warn' },
  failed: { mark: '✗', word: 'Failed', tone: 'bad' },
  canceled: { mark: '–', word: 'Canceled', tone: 'quiet' },
  skipped: { mark: '–', word: 'Skipped', tone: 'quiet' },
};

function Result({ result }: { result: RunResult | StageResult }) {
  const r = RESULT[result];
  return (
    <span className={`result result-${r.tone}`}>
      <span aria-hidden="true">{r.mark}</span> {r.word}
    </span>
  );
}

function Tests({ run }: { run: RunView }) {
  if (!run.tests) return <span className="muted-inline">No test results published</span>;
  const { passed, failed, skipped } = run.tests;
  return (
    <span>
      {passed} passed, {failed > 0 ? <strong className="result-bad">{failed} failed</strong> : '0 failed'}, {skipped} skipped
    </span>
  );
}

function DemoPill() {
  return <span className="pill pill-demo">Demo</span>;
}

function DemoFoot({ state }: { state: DemoState }) {
  return (
    <footer className="card-foot">
      Demo data, made up · dated <Day day={state.datedAt.slice(0, 10)} />
    </footer>
  );
}

function Card({ id, title, state, wide, children }: { id: string; title: string; state: DemoState; wide?: boolean; children: ReactNode }) {
  return (
    <section className={wide ? 'card card-wide' : 'card'} aria-labelledby={`card-${id}`}>
      <header className="card-head">
        <h2 id={`card-${id}`}>{title}</h2>
        <DemoPill />
      </header>
      {children}
      <DemoFoot state={state} />
    </section>
  );
}

function OpenButton({ link, nav, verb = 'Open' }: { link: Link; nav: Nav; verb?: string }) {
  return (
    <button type="button" className="button button-quiet button-small" onClick={() => nav.open(link)}>
      {verb}
      <span className="visually-hidden"> {link.label}</span>
    </button>
  );
}

function GoLink({ to, nav, children }: { to: View; nav: Nav; children: ReactNode }) {
  return (
    <button type="button" className="link" onClick={() => nav.go(to)}>
      {children}
    </button>
  );
}

// ——— The cards ———

function BacklogCard({ state, nav }: { state: DemoState; nav: Nav }) {
  const b = state.backlog;
  return (
    <Card id="backlog" title={state.sprint.name} state={state}>
      {b.inScope === 0 ? (
        <p className="muted">No items in this sprint.</p>
      ) : (
        <>
          <p className="metric">
            <span className="metric-value">{b.done}</span>
            <span className="metric-label">of {plural(b.inScope, 'item', 'items')} done</span>
          </p>
          <ul className="breakdown">
            {b.byCategory.map((c) => (
              <li key={c.category}>
                <span className="breakdown-count">{c.count}</span> {CATEGORY[c.category].toLowerCase()}
              </li>
            ))}
          </ul>
          <p className="definition">{DEFINITIONS.backlog}</p>
          <button type="button" className="button button-quiet" onClick={() => nav.go({ kind: 'items' })}>
            See the {plural(b.inScope, 'item', 'items')}
          </button>
        </>
      )}
    </Card>
  );
}

function PullsCard({ state, nav }: { state: DemoState; nav: Nav }) {
  const p = state.pulls;
  return (
    <Card id="pulls" title="Pull requests" state={state}>
      {p.items.length === 0 ? (
        <p className="muted">No pull requests.</p>
      ) : (
        <>
          <p className="metric">
            <span className="metric-value">{p.open}</span>
            <span className="metric-label">open</span>
          </p>
          <p className="muted">
            {p.awaiting} awaiting review · {p.merged} merged this sprint
          </p>
          <p className="definition">{DEFINITIONS.pulls}</p>
          <button type="button" className="button button-quiet" onClick={() => nav.go({ kind: 'pulls' })}>
            See all {plural(p.items.length, 'pull request', 'pull requests')}
          </button>
        </>
      )}
    </Card>
  );
}

function PipelinesCard({ state, nav }: { state: DemoState; nav: Nav }) {
  const p = state.pipelines;
  const run = (id: string | null) => p.runs.find((r) => r.id === id);
  return (
    <Card id="pipelines" title="Pipelines and tests" state={state}>
      {p.items.length === 0 ? (
        <p className="muted">No pipelines.</p>
      ) : (
        <>
          <p className="metric">
            <span className="metric-value">{p.failing}</span>
            <span className="metric-label">of {plural(p.items.length, 'pipeline', 'pipelines')} failed on the latest run</span>
          </p>
          <ul className="rows">
            {p.items.map((d) => {
              const latest = run(d.latest);
              const good = run(d.lastSucceeded);
              return (
                <li key={d.id} className="row">
                  <span className="row-main">
                    <span className="row-title">{d.name}</span>
                    {latest ? (
                      <span className="row-detail">
                        Latest <GoLink to={{ kind: 'run', id: latest.id }} nav={nav}>{latest.number}</GoLink>: <Result result={latest.result} />
                      </span>
                    ) : (
                      <span className="row-detail">No runs yet</span>
                    )}
                    {latest && latest.result !== 'succeeded' && (
                      <span className="row-detail">
                        {good ? (
                          <>
                            Last succeeded <When iso={good.finishedAt} />
                          </>
                        ) : (
                          'No run has succeeded'
                        )}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="definition">{DEFINITIONS.pipelines}</p>
          <button type="button" className="button button-quiet" onClick={() => nav.go({ kind: 'runs' })}>
            See all {plural(p.runs.length, 'run', 'runs')}
          </button>
        </>
      )}
    </Card>
  );
}

function WikiCard({ state, nav }: { state: DemoState; nav: Nav }) {
  const pages = state.wiki.pages;
  return (
    <Card id="wiki" title="Living Wiki" state={state}>
      {pages.length === 0 ? (
        <p className="muted">The demo wiki has no pages.</p>
      ) : (
        <>
          <p className="metric">
            <span className="metric-value">{pages.length}</span>
            <span className="metric-label">{pages.length === 1 ? 'page' : 'pages'} in the demo wiki</span>
          </p>
          <ul className="wiki-list">
            {pages.map((page) => (
              <li key={page.target} className="wiki-row wiki-row-page">
                <span className="wiki-label">{page.label}</span>
                <OpenButton link={page} nav={nav} />
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function TeamCard({ state, nav }: { state: DemoState; nav: Nav }) {
  const { people } = state.team.report;
  return (
    <Card id="team" title="Team Skills" state={state}>
      {people.length === 0 ? (
        <p className="muted">The report names nobody.</p>
      ) : (
        <>
          <p className="metric">
            <span className="metric-value">{people.length}</span>
            <span className="metric-label">{people.length === 1 ? 'person' : 'people'} in the latest report</span>
          </p>
          <p className="definition">{CAUTION}</p>
          <button type="button" className="button button-quiet" onClick={() => nav.go({ kind: 'team' })}>
            See the report
          </button>
        </>
      )}
    </Card>
  );
}

function Planned({ card }: { card: PlannedCard }) {
  return (
    <section className="card card-planned" aria-labelledby={`card-${card.id}`}>
      <header className="card-head">
        <h2 id={`card-${card.id}`}>{card.label}</h2>
        <span className="pill pill-planned">Not available yet</span>
      </header>
      <p className="muted">{card.detail}</p>
      <footer className="card-foot">Not part of the demo yet.</footer>
    </section>
  );
}

function Home({ state, nav }: { state: DemoState; nav: Nav }) {
  return (
    <div className="grid">
      <BacklogCard state={state} nav={nav} />
      <PullsCard state={state} nav={nav} />
      <PipelinesCard state={state} nav={nav} />
      <WikiCard state={state} nav={nav} />
      <TeamCard state={state} nav={nav} />
      {state.planned.map((card) => (
        <Planned key={card.id} card={card} />
      ))}
    </div>
  );
}

// ——— The lists and details behind the cards ———

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </>
  );
}

function Detail({ title, heading, state, children }: { title: string; heading: (el: HTMLHeadingElement | null) => void; state: DemoState; children: ReactNode }) {
  return (
    <section className="card detail" aria-labelledby="detail-title">
      <header className="card-head">
        <h2 id="detail-title" ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <DemoPill />
      </header>
      {children}
      <DemoFoot state={state} />
    </section>
  );
}

function ItemRows({ items, nav }: { items: ItemView[]; nav: Nav }) {
  return (
    <table className="table">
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
        {items.map((w) => (
          <tr key={w.id}>
            <td className="num">{w.id}</td>
            <td>{w.type}</td>
            <td>
              <GoLink to={{ kind: 'item', id: w.id }} nav={nav}>
                {w.title}
              </GoLink>
            </td>
            <td>
              {w.state} <span className="muted-inline">({CATEGORY[w.category].toLowerCase()})</span>
            </td>
            <td>{w.assignedTo ?? <span className="muted-inline">Unassigned</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Items({ state, nav, heading }: { state: DemoState; nav: Nav; heading: (el: HTMLHeadingElement | null) => void }) {
  const b = state.backlog;
  return (
    <Detail title={`${state.sprint.name}: ${plural(b.inScope, 'item', 'items')}`} heading={heading} state={state}>
      <p className="definition">{DEFINITIONS.backlog}</p>
      {b.items.length === 0 ? <p className="muted">No items in this sprint.</p> : <ItemRows items={b.items} nav={nav} />}
      {b.removed.length > 0 && (
        <>
          <h3>Left out of the count</h3>
          <ItemRows items={b.removed} nav={nav} />
        </>
      )}
    </Detail>
  );
}

function Item({ state, id, nav, heading }: { state: DemoState; id: string; nav: Nav; heading: (el: HTMLHeadingElement | null) => void }) {
  const w = [...state.backlog.items, ...state.backlog.removed].find((x) => x.id === id);
  if (!w) return <Missing what="work item" heading={heading} state={state} />;
  const pulls = state.pulls.items.filter((r) => w.pulls.includes(r.id));
  return (
    <Detail title={`${w.type} ${w.id}: ${w.title}`} heading={heading} state={state}>
      <dl className="facts">
        <Fact term="State">
          {w.state} <span className="muted-inline">({CATEGORY[w.category].toLowerCase()})</span>
        </Fact>
        <Fact term="Assigned to">{w.assignedTo ?? 'Unassigned'}</Fact>
        <Fact term="Acceptance criteria">
          {w.criteria ? (
            <>
              {w.criteria.label} <OpenButton link={w.criteria} nav={nav} verb="Open the page" />
            </>
          ) : (
            <span className="muted-inline">No wiki page linked</span>
          )}
        </Fact>
        <Fact term="Pull requests">
          {pulls.length === 0 ? (
            <span className="muted-inline">None linked</span>
          ) : (
            <ul className="plain">
              {pulls.map((r) => (
                <li key={r.id}>
                  <GoLink to={{ kind: 'pull', id: r.id }} nav={nav}>
                    !{r.id} {r.title}
                  </GoLink>
                </li>
              ))}
            </ul>
          )}
        </Fact>
      </dl>
    </Detail>
  );
}

function PullRows({ items, nav }: { items: PullView[]; nav: Nav }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th scope="col">ID</th>
          <th scope="col">Repository</th>
          <th scope="col">Title</th>
          <th scope="col">Review</th>
          <th scope="col">Closed</th>
        </tr>
      </thead>
      <tbody>
        {items.map((r) => (
          <tr key={r.id}>
            <td className="num">!{r.id}</td>
            <td>{r.repository}</td>
            <td>
              <GoLink to={{ kind: 'pull', id: r.id }} nav={nav}>
                {r.title}
              </GoLink>
            </td>
            <td>{REVIEW[r.review]}</td>
            <td>{r.closedAt ? <When iso={r.closedAt} /> : <span className="muted-inline">Open</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Pulls({ state, nav, heading }: { state: DemoState; nav: Nav; heading: (el: HTMLHeadingElement | null) => void }) {
  const all = state.pulls.items;
  const groups: [string, PullView[]][] = [
    ['Open', all.filter((r) => r.status === 'active')],
    ['Merged this sprint', all.filter((r) => r.mergedInSprint)],
    ['Earlier or abandoned', all.filter((r) => r.status !== 'active' && !r.mergedInSprint)],
  ];
  return (
    <Detail title="Pull requests" heading={heading} state={state}>
      <p className="definition">{DEFINITIONS.pulls}</p>
      {all.length === 0 && <p className="muted">No pull requests.</p>}
      {groups
        .filter(([, items]) => items.length > 0)
        .map(([label, items]) => (
          <div key={label}>
            <h3>
              {label} <span className="muted-inline">({items.length})</span>
            </h3>
            <PullRows items={items} nav={nav} />
          </div>
        ))}
    </Detail>
  );
}

function Pull({ state, id, nav, heading }: { state: DemoState; id: string; nav: Nav; heading: (el: HTMLHeadingElement | null) => void }) {
  const r = state.pulls.items.find((x) => x.id === id);
  if (!r) return <Missing what="pull request" heading={heading} state={state} />;
  const items = [...state.backlog.items, ...state.backlog.removed].filter((w) => r.items.includes(w.id));
  const run = state.pipelines.runs.find((x) => x.id === r.run);
  return (
    <Detail title={`Pull request !${r.id}: ${r.title}`} heading={heading} state={state}>
      <dl className="facts">
        <Fact term="Repository">{r.repository}</Fact>
        <Fact term="Branches">
          <code>{r.sourceBranch}</code> into <code>{r.targetBranch}</code>
        </Fact>
        <Fact term="Status">
          {r.status === 'active' ? 'Open' : r.status === 'completed' ? 'Merged' : 'Abandoned'}
          {r.closedAt && (
            <>
              , <When iso={r.closedAt} />
            </>
          )}
        </Fact>
        <Fact term="Review">{REVIEW[r.review]}</Fact>
        <Fact term="Opened">
          <When iso={r.createdAt} />
        </Fact>
        <Fact term="Work items">
          {items.length === 0 ? (
            <span className="muted-inline">None linked</span>
          ) : (
            <ul className="plain">
              {items.map((w) => (
                <li key={w.id}>
                  <GoLink to={{ kind: 'item', id: w.id }} nav={nav}>
                    {w.type} {w.id}: {w.title}
                  </GoLink>
                </li>
              ))}
            </ul>
          )}
        </Fact>
        <Fact term="Files changed">
          <ul className="plain">
            {r.files.map((f) => (
              <li key={f.target}>
                <code>{f.label}</code> <OpenButton link={f} nav={nav} verb="Open read-only" />
              </li>
            ))}
          </ul>
        </Fact>
        <Fact term="Checked by">
          {run ? (
            <>
              <GoLink to={{ kind: 'run', id: run.id }} nav={nav}>
                Run {run.number}
              </GoLink>
              : <Result result={run.result} />
            </>
          ) : (
            <span className="muted-inline">No run recorded</span>
          )}
        </Fact>
      </dl>
    </Detail>
  );
}

function Runs({ state, nav, heading }: { state: DemoState; nav: Nav; heading: (el: HTMLHeadingElement | null) => void }) {
  const p = state.pipelines;
  return (
    <Detail title="Pipeline runs" heading={heading} state={state}>
      <p className="definition">{DEFINITIONS.pipelines}</p>
      {p.items.length === 0 && <p className="muted">No pipelines.</p>}
      {p.items.map((d) => {
        const runs = p.runs.filter((r) => r.pipeline === d.id);
        return (
          <div key={d.id}>
            <h3 className="heading-row">
              {d.name}
              <OpenButton link={d.definition} nav={nav} verb="Open the definition read-only" />
            </h3>
            {runs.length === 0 ? (
              <p className="muted">No runs yet.</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Run</th>
                    <th scope="col">Branch</th>
                    <th scope="col">Result</th>
                    <th scope="col">Tests</th>
                    <th scope="col">Finished</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.id}>
                      <td className="num">
                        <GoLink to={{ kind: 'run', id: r.id }} nav={nav}>
                          {r.number}
                        </GoLink>
                      </td>
                      <td>
                        <code>{r.branch}</code>
                      </td>
                      <td>
                        <Result result={r.result} />
                      </td>
                      <td>
                        <Tests run={r} />
                      </td>
                      <td>
                        <When iso={r.finishedAt} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        );
      })}
    </Detail>
  );
}

function Run({ state, id, nav, heading }: { state: DemoState; id: string; nav: Nav; heading: (el: HTMLHeadingElement | null) => void }) {
  const r = state.pipelines.runs.find((x) => x.id === id);
  const d = r && state.pipelines.items.find((x) => x.id === r.pipeline);
  if (!r || !d) return <Missing what="run" heading={heading} state={state} />;
  const pulls = state.pulls.items.filter((x) => r.pulls.includes(x.id));
  return (
    <Detail title={`${d.name}, run ${r.number}`} heading={heading} state={state}>
      <dl className="facts">
        <Fact term="Result">
          <Result result={r.result} />
        </Fact>
        <Fact term="Branch">
          <code>{r.branch}</code> at <code>{r.commit}</code>
        </Fact>
        <Fact term="Ran">
          <When iso={r.startedAt} /> to <When iso={r.finishedAt} />
        </Fact>
        <Fact term="Stages">
          <ol className="stages">
            {r.stages.map((s) => (
              <li key={s.name}>
                {s.name}: <Result result={s.result} />
              </li>
            ))}
          </ol>
        </Fact>
        <Fact term="Tests">{r.tests ? <Tests run={r} /> : <span className="muted-inline">No test results were published for this run</span>}</Fact>
        <Fact term="Pipeline definition">
          <code>{d.definition.label}</code> <OpenButton link={d.definition} nav={nav} verb="Open read-only" />
          <p className="definition">The definition is the file in the repository today; this run is a record of what happened once.</p>
        </Fact>
        <Fact term="Pull requests">
          {pulls.length === 0 ? (
            <span className="muted-inline">None</span>
          ) : (
            <ul className="plain">
              {pulls.map((x) => (
                <li key={x.id}>
                  <GoLink to={{ kind: 'pull', id: x.id }} nav={nav}>
                    !{x.id} {x.title}
                  </GoLink>
                </li>
              ))}
            </ul>
          )}
        </Fact>
      </dl>
    </Detail>
  );
}

function Team({ state, nav, heading }: { state: DemoState; nav: Nav; heading: (el: HTMLHeadingElement | null) => void }) {
  const { report } = state.team;
  return (
    <Detail title={report.title} heading={heading} state={state}>
      <p className="warning">
        <strong>Made up: nobody was assessed.</strong> {CAUTION}
      </p>
      <Findings report={report} />
      <PeopleTable report={report} open={(i) => nav.go({ kind: 'person', id: String(i) })} />
      <Limits report={report} />
    </Detail>
  );
}

function PersonView({ state, id, heading }: { state: DemoState; id: string; heading: (el: HTMLHeadingElement | null) => void }) {
  const person = state.team.report.people[Number(id)];
  if (!person) return <Missing what="person" heading={heading} state={state} />;
  return (
    <Detail title={person.name} heading={heading} state={state}>
      <p className="warning">
        <strong>Made up: nobody was assessed.</strong> {CAUTION}
      </p>
      <Profile person={person} />
    </Detail>
  );
}

function Missing({ what, heading, state }: { what: string; heading: (el: HTMLHeadingElement | null) => void; state: DemoState }) {
  return (
    <Detail title={`No such ${what}`} heading={heading} state={state}>
      <p className="muted">This {what} is not in the demo data.</p>
    </Detail>
  );
}

// ——— The panel ———

const KINDS = ['home', 'items', 'item', 'pulls', 'pull', 'runs', 'run', 'team', 'person'] as const;
const WITH_ID = new Set<string>(['item', 'pull', 'run', 'person']);
const SAVED_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

/** The screens saved before the tab was hidden, if they are well formed; otherwise the cards. */
export function savedTrail(raw: unknown): View[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) return undefined;
  const trail: View[] = [];
  for (const v of raw) {
    if (typeof v !== 'object' || v === null) return undefined;
    const { kind, id } = v as { kind?: unknown; id?: unknown };
    if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind)) return undefined;
    if (WITH_ID.has(kind)) {
      if (typeof id !== 'string' || !SAVED_ID.test(id)) return undefined;
      trail.push({ kind, id } as View);
    } else {
      trail.push({ kind } as View);
    }
  }
  return trail[0]?.kind === 'home' ? trail : undefined;
}

const TITLE: Record<View['kind'], string> = {
  home: 'Overview',
  items: 'Sprint items',
  item: 'Work item',
  pulls: 'Pull requests',
  pull: 'Pull request',
  runs: 'Pipeline runs',
  run: 'Run',
  team: 'Team Skills',
  person: 'Profile',
};

function Crumbs({ trail, back }: { trail: View[]; back: (to: number) => void }) {
  return (
    <nav className="crumbs" aria-label="Where you are">
      <ol>
        {trail.map((view, i) => (
          <li key={i}>
            {i === trail.length - 1 ? (
              <span aria-current="page">{TITLE[view.kind]}</span>
            ) : (
              <button type="button" className="link" onClick={() => back(i)}>
                {TITLE[view.kind]}
              </button>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * `saved` is the screens the reader was on before VS Code hid the tab, and `remember` keeps them for next time.
 * `initial` is for tests, which render the panel without a running extension.
 */
export function Demo({
  post,
  initial,
  saved,
  remember,
}: {
  post: (message: FromDemo) => void;
  initial?: Model;
  saved?: View[];
  remember?: (trail: View[]) => void;
}) {
  const [model, setModel] = useState<Model>(initial ?? { kind: 'loading' });
  const [trail, setTrail] = useState<View[]>(saved ?? [{ kind: 'home' }]);
  const counter = useRef(0);
  const heading = useRef<HTMLHeadingElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const moved = useRef(false);

  const requestId = () => `req-${++counter.current}`;
  const nav: Nav = {
    go: (view) => {
      moved.current = true;
      setTrail((t) => [...t, view]);
    },
    open: (link) => post({ v: PROTOCOL_VERSION, requestId: requestId(), type: 'demo.open', payload: { target: link.target } }),
  };
  const back = (to: number) => {
    moved.current = true;
    setTrail((t) => t.slice(0, to + 1));
  };
  const retry = () => {
    setModel({ kind: 'loading' });
    post({ v: PROTOCOL_VERSION, requestId: requestId(), type: 'demo.retry' });
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = parseToDemo(event.data);
      if (!message) return;
      setModel(message.type === 'demo.state' ? { kind: 'state', state: message.payload } : { kind: 'error', message: message.payload.message });
    };
    window.addEventListener('message', onMessage);
    post({ v: PROTOCOL_VERSION, requestId: requestId(), type: 'demo.ready' });
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // Braces matter: VS Code's setState returns the state, and React would call a returned value as a cleanup.
  useEffect(() => {
    remember?.(trail);
  }, [trail]);

  // After moving between screens, put the keyboard and screen reader on the new screen's heading.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    window.scrollTo(0, 0);
    (heading.current ?? title.current)?.focus();
  }, [trail]);

  const setHeading = (el: HTMLHeadingElement | null) => {
    heading.current = el;
  };
  const state = model.kind === 'state' ? model.state : undefined;
  const view = trail[trail.length - 1] ?? { kind: 'home' };

  let body: ReactNode;
  if (model.kind === 'loading') {
    body = (
      <p className="muted" aria-busy="true">
        Reading the demo data…
      </p>
    );
  } else if (model.kind === 'error') {
    body = (
      <section className="card card-error" role="alert" aria-labelledby="error-title">
        <h2 id="error-title">The demo data could not be read</h2>
        <p>{model.message}</p>
        <p className="muted">The same reason is in the extension log.</p>
        <button type="button" className="button" onClick={retry}>
          Retry
        </button>
      </section>
    );
  } else if (state) {
    const props = { state, nav, heading: setHeading };
    body =
      view.kind === 'home' ? (
        <Home state={state} nav={nav} />
      ) : view.kind === 'items' ? (
        <Items {...props} />
      ) : view.kind === 'item' ? (
        <Item {...props} id={view.id} />
      ) : view.kind === 'pulls' ? (
        <Pulls {...props} />
      ) : view.kind === 'pull' ? (
        <Pull {...props} id={view.id} />
      ) : view.kind === 'runs' ? (
        <Runs {...props} />
      ) : view.kind === 'run' ? (
        <Run {...props} id={view.id} />
      ) : view.kind === 'team' ? (
        <Team {...props} />
      ) : (
        <PersonView {...props} id={view.id} />
      );
  }

  return (
    <div className="page">
      <header className="masthead">
        <Brand />
        <div className="title-row">
          <h1 ref={title} tabIndex={-1}>
            {state ? state.name : 'Demo project'}
          </h1>
          <span className="pill pill-demo pill-large">Demo</span>
        </div>
        {state && (
          <p className="context">
            {state.milestone.name}, due <Day day={state.milestone.due} /> · {state.sprint.name}, <Day day={state.sprint.start} /> to{' '}
            <Day day={state.sprint.end} />
          </p>
        )}
      </header>
      <p className="demo-banner" role="note">
        <strong>Demo project.</strong> Everything here is made up
        {state && (
          <>
            {' '}
            and dated <Day day={state.datedAt.slice(0, 10)} />
          </>
        )}
        , to show how the Studio will look with a project connected. Nothing is read from Azure DevOps or GitHub.
      </p>
      {state && trail.length > 1 && <Crumbs trail={trail} back={back} />}
      <main>{body}</main>
    </div>
  );
}
