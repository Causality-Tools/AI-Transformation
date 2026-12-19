// Agent Skills on the Overview: its card, and the table of every skill Claude Code would find or could be given.

import { useState } from 'react';
import { matches, shortly, type Place, type SkillRow, type SkillState, type SkillsState, type Source } from '../../src/studio/skills.mts';
import type { SkillAction } from '../../src/studio/protocol.mts';
import { plural } from '../shared.tsx';

export interface SkillsNav {
  list: () => void;
  on: (type: SkillAction, row: SkillRow) => void;
  /** Every skill of one category, on or off. Null is those that give no category. */
  all: (on: boolean, category: string | null) => void;
  create: () => void;
}

const FROM: Record<Place, string> = {
  project: 'This project',
  personal: 'Your own',
  team: 'Your team’s folder',
  library: 'Skills library',
  offered: 'AI Transformation',
};
/** Where a copy came from, in words that follow "from" or "in". */
const SOURCE: Record<Source, string> = { team: 'your team’s folder', library: 'the skills library', offered: 'AI Transformation' };
/** The filter's name for skills whose SKILL.md gives no category. */
const NONE = 'Uncategorised';

/** Skills Claude Code finds now; the rest are offered, and switching one on copies it into the project. */
const found = (r: SkillRow) => r.place === 'project' || r.place === 'personal';
const SAYS: Record<SkillState, string> = { on: 'On', off: 'Off', limited: 'Limited', notAdded: 'Off' };

/** On or off, for one skill. The thumb's side and the word beside it say which, so it does not rest on colour. */
function Switch({ row, nav }: { row: SkillRow; nav: SkillsNav }) {
  const on = row.state === 'on' || row.state === 'limited';
  return (
    <>
      <span className="switch-cell">
        <button type="button" role="switch" aria-checked={on} aria-label={row.name} className="switch" onClick={() => nav.on(on ? 'skills.off' : 'skills.on', row)}>
          <span className="switch-thumb" />
        </button>
        <span className={on ? undefined : 'muted'} aria-hidden="true">
          {SAYS[row.state]}
        </span>
      </span>
      {row.setting && <span className="row-detail result-warn">Set to “{row.setting}” in Claude Code</span>}
    </>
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
  const used = state.rows.filter(found);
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
          {offered > 0 && <p className="muted">{plural(offered, 'more skill', 'more skills')} to switch on, from your team, a skills library or AI Transformation.</p>}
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

/** A description, whole when it is short. A long one shows its start, and the rest when asked. */
function About({ row }: { row: SkillRow }) {
  const [whole, setWhole] = useState(false);
  if (!row.description) return null;
  const start = shortly(row.description);
  return (
    <span className="row-detail">
      {start === null || whole ? row.description : start}
      {start !== null && (
        <>
          {' '}
          <button type="button" className="link-button" aria-expanded={whole} onClick={() => setWhole(!whole)}>
            {whole ? 'Less' : 'More'}
            <span className="visually-hidden"> about {row.name}</span>
          </button>
        </>
      )}
    </span>
  );
}

function Table({ rows, nav }: { rows: SkillRow[]; nav: SkillsNav }) {
  if (!rows.length) return null;
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label="Skills">
      <table className="table table-skills">
        <thead>
          <tr>
            <th scope="col">Skill</th>
            <th scope="col">Category</th>
            <th scope="col">From</th>
            <th scope="col">Use</th>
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
                <About row={r} />
                {r.usedInstead && <span className="row-detail result-warn">Your own skill of this name is used instead.</span>}
                {r.copied && r.drift === 'newer' && <span className="row-detail result-warn">Newer in {SOURCE[r.copied]}.</span>}
                {r.copied && r.drift === 'changed' && <span className="row-detail">Changed here since it was copied.</span>}
                {r.copied && r.drift === 'both' && <span className="row-detail result-warn">Changed here, and newer in {SOURCE[r.copied]}.</span>}
              </td>
              <td>{r.category ?? <span className="muted">None given</span>}</td>
              <td>
                {FROM[r.place]}
                {r.copied && <span className="row-detail">Copied from {SOURCE[r.copied]}</span>}
              </td>
              <td>
                <Switch row={r} nav={nav} />
              </td>
              <td>
                <div className="actions">
                  <button type="button" className="button button-quiet button-small" onClick={() => nav.on('skills.open', r)}>
                    {found(r) ? 'Edit' : 'Read'}
                    <span className="visually-hidden"> {r.name}</span>
                  </button>
                  {r.drift === 'newer' && (
                    <button type="button" className="button button-small" onClick={() => nav.on('skills.update', r)}>
                      Update<span className="visually-hidden"> {r.name}</span>
                    </button>
                  )}
                  {r.drift === 'both' && (
                    <button type="button" className="button button-quiet button-small" onClick={() => nav.on('skills.compare', r)}>
                      Compare with Claude<span className="visually-hidden"> {r.name}</span>
                    </button>
                  )}
                  {found(r) && (
                    <button type="button" className="button button-quiet button-small" onClick={() => nav.on('skills.improve', r)}>
                      Improve with Claude<span className="visually-hidden"> {r.name}</span>
                    </button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SkillsList({ state, nav }: { state: SkillsState; nav: SkillsNav }) {
  const [only, setOnly] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const categories = [...new Set(state.rows.map((r) => r.category ?? NONE))].sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b)));
  const chosen = only !== null && categories.includes(only) ? only : null;
  const of = (c: string) => state.rows.filter((r) => (r.category ?? NONE) === c);
  // The whole category, whatever is typed: its switch changes all of it.
  const inCategory = chosen === null ? state.rows : of(chosen);
  const shown = inCategory.filter((r) => matches(r, typed));
  const used = shown.filter(found);
  const toOn = inCategory.filter((r) => r.state === 'off' || r.state === 'notAdded').length;
  const toOff = inCategory.filter((r) => found(r) && r.state === 'on').length;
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
          <div className="filters">
            {categories.length > 1 && (
              <label className="field">
                <span>Category</span>
                <select value={chosen ?? ''} onChange={(e) => setOnly(e.target.value || null)}>
                  <option value="">All ({state.rows.length})</option>
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      {c} ({of(c).length})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {state.rows.length > 8 && (
              <label className="field">
                <span>Find</span>
                <input type="search" value={typed} maxLength={80} placeholder="A name or a word" onChange={(e) => setTyped(e.target.value)} />
              </label>
            )}
            {shown.length < state.rows.length && (
              <span className="muted" role="status">
                {shown.length} of {plural(state.rows.length, 'skill', 'skills')} shown
              </span>
            )}
          </div>
          {chosen !== null && (
            <div className="actions switch-all" role="group" aria-label={`Every skill of ${chosen}`}>
              <span>
                {plural(inCategory.filter((r) => r.state === 'on').length, 'skill', 'skills')} of {inCategory.length} on in {chosen}
              </span>
              {toOn > 0 && (
                <button type="button" className="button button-quiet button-small" onClick={() => nav.all(true, chosen === NONE ? null : chosen)}>
                  Switch on all {toOn}
                </button>
              )}
              {toOff > 0 && (
                <button type="button" className="button button-quiet button-small" onClick={() => nav.all(false, chosen === NONE ? null : chosen)}>
                  Switch off all {toOff}
                </button>
              )}
            </div>
          )}
          {used.length === 0 && (
            <p className="muted">
              {typed.trim() ? 'Claude Code finds none here that match.' : chosen === null ? 'Claude Code finds no skills for this project yet.' : 'Claude Code finds none of this category here.'}
            </p>
          )}
          <Table rows={shown} nav={nav} />
          {shown.length > 0 && (
            <p className="definition">
              A switch is yours, for this project only: it is kept in <code>.claude/settings.local.json</code> in the project’s folder, where Claude
              Code’s own /skills menu keeps it too. Claude Code takes it up at once. Switching on a skill the project does not have copies it into the
              project’s own skills first, where everyone who opens the project’s folder gets it; you are asked the first time. A copy
              remembers where it came from: one that is newer there can be updated while it is unchanged here, and is never written over once it
              has changed.
            </p>
          )}
          <div className="actions">
            <button type="button" className="button" onClick={nav.create}>
              New skill with Claude
            </button>
          </div>
          <p className="definition">
            Improve with Claude, Compare with Claude and New skill with Claude open Claude Code with a request filled in. You read it and send it; Claude asks what you
            want before it changes anything. It sends what it reads to Anthropic, through your own Claude account.
          </p>
        </>
      )}
      <footer className="card-foot">Source: skill folders in this project, your own and your team’s, and the files that switch them</footer>
    </section>
  );
}
