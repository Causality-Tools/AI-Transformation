// Team Skills on the Overview: its card, one report, and one person in it. The card gives counts only: names are a click
// away, so they are not on screen whenever the Overview is.

import type { ReactNode } from 'react';
import type { OverviewAction, ReportAction } from '../../src/studio/protocol.mts';
import { CAUTION, type ReportRow, type ReportState, type TeamReport, type TeamState } from '../../src/studio/team.mts';
import { Findings, Limits, PeopleTable, Profile } from '../people.tsx';
import { Day, When, plural } from '../shared.tsx';

export interface TeamNav {
  act: (type: OverviewAction) => void;
  on: (type: ReportAction, report: string) => void;
  report: (id: string) => void;
  person: (id: string, person: number) => void;
}

/** How many reports the card lists; the rest are in the folder. */
const LISTED = 5;

function Checked({ row }: { row: ReportRow }) {
  return row.checkedAt ? <span className="pill pill-live">Checked by a person</span> : <span className="pill pill-old">Not checked by a person</span>;
}

function Row({ row, nav, canAsk }: { row: ReportRow; nav: TeamNav; canAsk: boolean }) {
  const folder = (
    <button type="button" className="button button-quiet button-small" onClick={() => nav.on('team.folder', row.id)}>
      Show in folder
    </button>
  );
  if (row.status === 'ready') {
    return (
      <span className="row-main">
        <button type="button" className="link row-title" onClick={() => nav.report(row.id)}>
          {row.title}
        </button>
        <span className="row-detail">
          {plural(row.people, 'person', 'people')} · asked for <When iso={row.askedAt} /> · {row.checkedAt ? 'checked by a person' : 'not checked by a person'}
        </span>
      </span>
    );
  }
  return (
    <span className="row-main">
      <span className="row-title">{row.status === 'waiting' ? 'No report yet' : 'A report that cannot be shown'}</span>
      <span className="row-detail">
        Asked for <When iso={row.askedAt} />.{' '}
        {row.status === 'waiting' ? 'It appears here when Claude Code has written it.' : `Its data is not in the expected form: ${row.problem}.`}
      </span>
      <span className="actions">
        {canAsk && (
          <button type="button" className="button button-quiet button-small" onClick={() => nav.on('team.again', row.id)}>
            {row.status === 'waiting' ? 'Open Claude Code again' : 'Ask Claude Code to put it right'}
          </button>
        )}
        {row.page && (
          <button type="button" className="button button-quiet button-small" onClick={() => nav.on('team.page', row.id)}>
            Open the full report
          </button>
        )}
        {folder}
      </span>
    </span>
  );
}

export function TeamCard({ state, nav }: { state: TeamState; nav: TeamNav }) {
  const { assess, reports } = state;
  const latest = reports.find((r) => r.status === 'ready');
  return (
    <section className="card card-wide" aria-labelledby="card-team">
      <header className="card-head">
        <h2 id="card-team" tabIndex={-1}>
          Team Skills
        </h2>
        {latest && <Checked row={latest} />}
      </header>
      {latest && (
        <p className="metric">
          <span className="metric-value">{latest.people}</span>
          <span className="metric-label">{latest.people === 1 ? 'person' : 'people'} in the latest report</span>
        </p>
      )}
      {reports.length === 0 && (
        <p className="muted">
          Who built what, and how well: a report on each contributor’s skill level, competency and effectiveness, with the evidence. Claude Code writes it
          from the repositories you choose.
        </p>
      )}
      {reports.length > 0 && (
        <ul className="rows">
          {reports.slice(0, LISTED).map((r) => (
            <li key={r.id} className="row">
              <Row row={r} nav={nav} canAsk={assess === 'ready'} />
            </li>
          ))}
        </ul>
      )}
      {reports.length > LISTED && <p className="muted">Earlier reports are in the folder “team-skills”.</p>}
      <p className="definition">
        {CAUTION}
        {assess === 'ready' && ' Claude Code sends what it reads to Anthropic, through your own Claude account.'}
      </p>
      {assess === 'restricted' ? (
        <p className="muted">This project is marked restricted, so its repositories are not given to Claude Code.</p>
      ) : assess === 'noFolder' ? (
        <p className="muted">Open a folder first. Reports are kept in it.</p>
      ) : (
        <button type="button" className="button" onClick={() => nav.act('team.assess')}>
          Assess team
        </button>
      )}
      <footer className="card-foot">{reports.length ? 'Source: reports Claude Code wrote on this computer' : 'No report yet. Reports stay on this computer.'}</footer>
    </section>
  );
}

function Screen({ title, row, children }: { title: string; row: ReportRow; children: ReactNode }) {
  return (
    <section className="card detail" aria-labelledby="screen-title">
      <header className="card-head">
        <h2 id="screen-title" tabIndex={-1}>
          {title}
        </h2>
        <Checked row={row} />
      </header>
      <p className="warning">
        {row.checkedAt ? (
          <>
            An AI assessment, marked as checked by a person <When iso={row.checkedAt} />.
          </>
        ) : (
          <strong>AI assessment, not checked by a person.</strong>
        )}{' '}
        {CAUTION}
      </p>
      {children}
      <footer className="card-foot">
        Source: a report Claude Code wrote on this computer · asked for <When iso={row.askedAt} />
      </footer>
    </section>
  );
}

const Waiting = ({ found }: { found: ReportState | undefined }) =>
  found?.problem ? (
    <p className="warning" role="status">
      The report could not be read: {found.problem}.
    </p>
  ) : (
    <p className="muted" aria-busy="true">
      Reading the report…
    </p>
  );

function period({ from, to }: TeamReport['period']): ReactNode {
  if (from && to) {
    return (
      <>
        <Day day={from} /> to <Day day={to} />
      </>
    );
  }
  if (from) {
    return (
      <>
        Since <Day day={from} />
      </>
    );
  }
  if (to) {
    return (
      <>
        Up to <Day day={to} />
      </>
    );
  }
  return 'The whole history';
}

export function ReportScreen({ row, found, nav }: { row: ReportRow; found: ReportState | undefined; nav: TeamNav }) {
  const report = found?.report;
  return (
    <Screen title={row.title ?? 'Team report'} row={row}>
      <div className="actions">
        {row.page && (
          <button type="button" className="button" onClick={() => nav.on('team.page', row.id)}>
            Open the full report
          </button>
        )}
        <button type="button" className="button button-quiet" onClick={() => nav.on(row.checkedAt ? 'team.uncheck' : 'team.check', row.id)}>
          {row.checkedAt ? 'Mark as not checked' : 'Mark as checked'}
        </button>
        <button type="button" className="button button-quiet" onClick={() => nav.on('team.folder', row.id)}>
          Show in folder
        </button>
      </div>
      {!report ? (
        <Waiting found={found} />
      ) : (
        <>
          <dl className="facts">
            <dt>Period</dt>
            <dd>{period(report.period)}</dd>
            <dt>Repositories</dt>
            <dd>{report.repositories.join(', ')}</dd>
            <dt>Assessed</dt>
            <dd>
              <Day day={report.assessedOn} />
            </dd>
          </dl>
          <Findings report={report} />
          <PeopleTable report={report} open={(i) => nav.person(row.id, i)} />
          <Limits report={report} />
        </>
      )}
    </Screen>
  );
}

export function PersonScreen({ row, index, found }: { row: ReportRow; index: number; found: ReportState | undefined }) {
  const person = found?.report?.people[index];
  return (
    <Screen title={person?.name ?? 'Profile'} row={row}>
      {person ? <Profile person={person} /> : found?.report ? <p className="muted">This person is no longer in the report.</p> : <Waiting found={found} />}
    </Screen>
  );
}
