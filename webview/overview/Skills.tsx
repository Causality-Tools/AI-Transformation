// Agent Skills on the Overview: its card, and the table of every skill Claude Code would find or could be given.

import { useState, type ReactNode } from 'react';
import type { Place, SkillRow, SkillState, SkillsState } from '../../src/studio/skills.mts';
import type { SkillAction } from '../../src/studio/protocol.mts';
import { plural } from '../shared.tsx';

export interface SkillsNav {
  list: () => void;
  on: (type: SkillAction, row: SkillRow) => void;
  create: () => void;
}

const FROM: Record<Place, string> = {
  project: 'This project',
  personal: 'Your own',
  team: 'Your team’s folder',
  offered: 'AI Transformation',
};
/** The filter's name for skills whose SKILL.md gives no category. */
const NONE = 'Uncategorised';

const STATE: Record<SkillState, { mark: string; text: string; look: string }> = {
  on: { mark: '✓', text: 'On', look: 'result-ok' },
  off: { mark: '–', text: 'Off', look: 'muted' },
  limited: { mark: '!', text: 'Limited', look: 'result-warn' },
  notAdded: { mark: '+', text: 'Not added', look: 'muted' },
};

function Says({ row }: { row: SkillRow }) {
  const says = STATE[row.state];
  return (
    <span className={says.look}>
      <span aria-hidden="true">{says.mark}</span> {says.text}
      {row.setting && <span className="row-detail">Set to “{row.setting}” in Claude Code</span>}
    </span>
  );
}

function Message({ state }: { state: SkillsState }) {
  if (state.status === 'reading')
    return (
      <p className="muted" aria-busy="true">
        Reading the project…
      </p>
    );
  if (state.status === 'noProject') return <p className="muted">Once this folder has a project file, its Claude Code skills are listed here.</p>;
  return <p className="muted">This project is marked restricted, so Claude Code is not used on it and its skills are not listed.</p>;
}

export function SkillsCard({ state, nav }: { state: SkillsState; nav: SkillsNav }) {
  const used = state.rows.filter((r) => r.place === 'project' || r.place === 'personal');
  const on = used.filter((r) => r.state === 'on').length;
  const offered = state.rows.length - used.length;
  return (
    <section className="card" aria-labelledby="card-skills">
      <header className="card-head">
        <h2 id="card-skills" tabIndex={-1}>
          Agent Skills
        </h2>
        {state.status === 'ready' && <span className="pill pill-live">Live</span>}
      </header>
      {state.status !== 'ready' ? (
        <Message state={state} />
      ) : (
        <>
          <p className="metric">
            <span className="metric-value">{on}</span>
            <span className="metric-label">of {plural(used.length, 'skill', 'skills')} Claude Code finds here switched on</span>
          </p>
          {offered > 0 && <p className="muted">{plural(offered, 'more skill', 'more skills')} to add, from your team or AI Transformation.</p>}
          {state.problem && <p className="result-warn">{state.problem}</p>}
          <button type="button" className="button button-quiet" onClick={nav.list}>
            Show all skills
          </button>
        </>
      )}
      <footer className="card-foot">Source: skill folders in this project, your own and your team’s, and the files that switch them</footer>
    </section>
  );
}

function Group({ title, rows, children }: { title: string; rows: SkillRow[]; children: (row: SkillRow) => ReactNode }) {
  if (!rows.length) return null;
  return (
    <>
      <h3>{title}</h3>
      <div className="table-scroll" tabIndex={0} role="region" aria-label={title}>
        <table className="table table-skills">
          <thead>
            <tr>
              <th scope="col">Skill</th>
              <th scope="col">Category</th>
              <th scope="col">From</th>
              <th scope="col">State</th>
              <th scope="col">
                <span className="visually-hidden">What you can do</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.place}/${r.id}`}>
                <td>
                  <strong>{r.name}</strong>
                  {r.description && <span className="row-detail">{r.description}</span>}
                  {r.usedInstead && <span className="row-detail result-warn">Your own skill of this name is used instead.</span>}
                </td>
                <td>{r.category ?? <span className="muted">None given</span>}</td>
                <td>{FROM[r.place]}</td>
                <td>
                  <Says row={r} />
                </td>
                <td>
                  <div className="actions">{children(r)}</div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export function SkillsList({ state, nav }: { state: SkillsState; nav: SkillsNav }) {
  const open = (r: SkillRow) => (
    <button type="button" className="button button-quiet button-small" onClick={() => nav.on('skills.open', r)}>
      {r.place === 'project' || r.place === 'personal' ? 'Edit' : 'Read'}
      <span className="visually-hidden"> {r.name}</span>
    </button>
  );
  const [only, setOnly] = useState<string | null>(null);
  const categories = [...new Set(state.rows.map((r) => r.category ?? NONE))].sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b)));
  const shown = only === null || !categories.includes(only) ? state.rows : state.rows.filter((r) => (r.category ?? NONE) === only);
  const used = shown.filter((r) => r.place === 'project' || r.place === 'personal');
  const more = shown.filter((r) => r.place === 'team' || r.place === 'offered');
  return (
    <section className="card detail" aria-labelledby="screen-title">
      <header className="card-head">
        <h2 id="screen-title" tabIndex={-1}>
          Agent Skills
        </h2>
      </header>
      {state.status !== 'ready' ? (
        <Message state={state} />
      ) : (
        <>
          <p className="definition">
            A skill teaches Claude Code one kind of task. Claude reads its description and uses it when the task comes up; you can also run it by
            typing / and its name.
          </p>
          {state.problem && <p className="result-warn">{state.problem}</p>}
          {categories.length > 1 && (
            <div className="look" role="group" aria-label="Show skills of one category">
              {[null, ...categories].map((c) => (
                <button key={c ?? ''} type="button" className="look-choice" aria-pressed={(only !== null && categories.includes(only) ? only : null) === c} onClick={() => setOnly(c)}>
                  {c ?? 'All'}
                </button>
              ))}
            </div>
          )}
          {used.length === 0 && <p className="muted">{only === null ? 'Claude Code finds no skills for this project yet.' : 'Claude Code finds none of this category here.'}</p>}
          <Group title="Skills Claude Code finds here" rows={used}>
            {(r) => (
              <>
                <button type="button" className="button button-quiet button-small" onClick={() => nav.on(r.state === 'off' ? 'skills.on' : 'skills.off', r)}>
                  {r.state === 'off' ? 'Switch on' : 'Switch off'}
                  <span className="visually-hidden"> {r.name}</span>
                </button>
                {open(r)}
                <button type="button" className="button button-quiet button-small" onClick={() => nav.on('skills.improve', r)}>
                  Improve with Claude<span className="visually-hidden"> {r.name}</span>
                </button>
              </>
            )}
          </Group>
          {used.length > 0 && (
            <p className="definition">
              A switch is yours, for this project only: it is kept in <code>.claude/settings.local.json</code> in the project’s folder, where Claude
              Code’s own /skills menu keeps it too. Claude Code takes it up at once.
            </p>
          )}
          <div className="actions">
            <button type="button" className="button" onClick={nav.create}>
              New skill with Claude
            </button>
          </div>
          <p className="definition">
            Improve with Claude and New skill with Claude open Claude Code with a request filled in. You read it and send it; Claude asks what you
            want before it changes anything. It sends what it reads to Anthropic, through your own Claude account.
          </p>
          <Group title="Skills you can add" rows={more}>
            {(r) => (
              <>
                <button type="button" className="button button-small" onClick={() => nav.on('skills.add', r)}>
                  Add<span className="visually-hidden"> {r.name}</span>
                </button>
                {open(r)}
              </>
            )}
          </Group>
        </>
      )}
      <footer className="card-foot">Source: skill folders in this project, your own and your team’s, and the files that switch them</footer>
    </section>
  );
}
