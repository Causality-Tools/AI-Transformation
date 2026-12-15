// A team report's table and profiles, used by the Overview for real reports and by the demo for its made-up one. All of it
// is text a model wrote, so it is only ever drawn as text.

import type { ReactNode } from 'react';
import { RATINGS, overall, ranked, type Confidence, type Person, type Point, type TeamReport } from '../src/studio/team.mts';
import { plural } from './shared.tsx';

const CONFIDENCE: Record<Confidence, string> = { high: 'High', medium: 'Medium', low: 'Low' };

function Score({ value }: { value: number | null }) {
  return value === null ? <span className="muted-inline">Not rated</span> : <>{value}</>;
}

export function PeopleTable({ report, open }: { report: TeamReport; open: (index: number) => void }) {
  if (report.people.length === 0) return <p className="muted">The report names nobody.</p>;
  const grouped = report.people.some((p) => p.group !== null);
  return (
    <>
      <div>
        <h3>Comparison</h3>
        <div className="table-scroll" tabIndex={0} role="region" aria-label="Comparison of everyone in the report">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Name</th>
                {grouped && <th scope="col">Team</th>}
                <th scope="col">Commits</th>
                {RATINGS.map((r) => (
                  <th scope="col" key={r.key}>
                    {r.label}
                  </th>
                ))}
                <th scope="col">Overall</th>
                <th scope="col">Confidence</th>
                <th scope="col">In one line</th>
              </tr>
            </thead>
            <tbody>
              {ranked(report).map(({ person: p, index, overall: mean }) => (
                <tr key={index}>
                  <td>
                    <button type="button" className="link" onClick={() => open(index)}>
                      {p.name}
                    </button>
                    <span className="row-detail">{p.role}</span>
                  </td>
                  {grouped && <td>{p.group}</td>}
                  <td className="num">{p.commits.toLocaleString()}</td>
                  {RATINGS.map((r) => (
                    <td className="num" key={r.key}>
                      <Score value={p[r.key]} />
                    </td>
                  ))}
                  <td className="num">{mean === null ? <span className="muted-inline">–</span> : <strong>{mean}</strong>}</td>
                  <td>{CONFIDENCE[p.confidence]}</td>
                  <td>{p.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="definition">
        Each rating is from 1 to 5. Overall is the mean of the three, shown only where all three are rated and confidence is high or medium. A small
        difference between two people means little.
      </p>
    </>
  );
}

function Points({ title, points }: { title: string; points: Point[] }) {
  return (
    <div>
      <h3>{title}</h3>
      {points.length === 0 ? (
        <p className="muted">None given.</p>
      ) : (
        <ul className="points">
          {points.map((p, i) => (
            <li key={i}>
              <span className="prose">{p.text}</span>
              <span className="row-detail">Evidence: {p.evidence}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Profile({ person: p }: { person: Person }) {
  const mean = overall(p);
  return (
    <>
      <p className="prose">{p.work}</p>
      <dl className="facts">
        <dt>Role</dt>
        <dd>
          {p.role}
          {p.group && `, ${p.group}`}
        </dd>
        {RATINGS.map((r) => (
          <FactRow key={r.key} term={r.label}>
            <Score value={p[r.key]} /> <span className="muted-inline">({r.means})</span>
          </FactRow>
        ))}
        <dt>Overall</dt>
        <dd>{mean ?? <span className="muted-inline">Not given: something is not rated, or confidence is low</span>}</dd>
        <dt>Confidence</dt>
        <dd>{CONFIDENCE[p.confidence]}</dd>
        <dt>Size of the evidence</dt>
        <dd>
          {plural(p.commits, 'commit', 'commits')}
          {p.authoredLines !== null && `, ${p.authoredLines.toLocaleString()} authored lines`}
          {p.onMain !== null && `, ${p.onMain}% of them on the main branch`}
        </dd>
        {p.interest && (
          <>
            <dt>Conflict of interest</dt>
            <dd>{p.interest}</dd>
          </>
        )}
      </dl>
      <Points title="Strengths" points={p.strengths} />
      <Points title="Gaps" points={p.gaps} />
      {p.notes.length > 0 && (
        <div>
          <h3>Notes</h3>
          <ul className="points">
            {p.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function FactRow({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </>
  );
}

export function Findings({ report }: { report: TeamReport }) {
  if (report.findings.length === 0) return null;
  return (
    <div>
      <h3>What stands out</h3>
      <ul className="points">
        {report.findings.map((f, i) => (
          <li key={i}>
            <strong>{f.title}</strong>
            <span className="prose">{f.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Limits({ report }: { report: TeamReport }) {
  if (report.limits.length === 0) return null;
  return (
    <div>
      <h3>Limits</h3>
      <ul className="points">
        {report.limits.map((l, i) => (
          <li key={i} className="prose">
            {l}
          </li>
        ))}
      </ul>
    </div>
  );
}
