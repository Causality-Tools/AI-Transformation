// Agent Skills: its card on the Overview, and its page: the skills installed directly first, then a table for each
// category of the rest, every skill with one switch.

import { useState } from 'react';
import { matches, shortly, type LibraryView, type SkillRow, type SkillState, type SkillsState, type Source } from '../../src/studio/skills.mts';
import type { SkillAction } from '../../src/studio/protocol.mts';
import { Time, plural } from '../shared.tsx';
import { Connect, type Act } from './Live.tsx';

export interface SkillsNav {
  act: Act;
  list: () => void;
  on: (type: SkillAction, row: SkillRow) => void;
  /** Every skill of one category, on or off. Null is those that give no category. */
  all: (on: boolean, category: string | null) => void;
  create: () => void;
}

/** Where a copy came from, in words that follow "from" or "in". */
const SOURCE: Record<Source, string> = { team: 'your team’s folder', library: 'the skills library', offered: 'AI Transformation', github: 'the skills library' };
/** The table for skills whose SKILL.md gives no category. */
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
          {offered > 0 && <p className="muted">{plural(offered, 'more skill', 'more skills')} to switch on, from the skills library or AI Transformation.</p>}
          {state.problem && <p className="result-warn">{state.problem}</p>}
          <button type="button" className="button button-quiet" onClick={nav.list}>
            Show all skills
          </button>
        </>
      )}
      <footer className="card-foot">Source: skill folders in this workspace and your own, the skills library on GitHub, and the files that switch them</footer>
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

/** Where the skills library on GitHub stands: read when, or why not, and the way to sign in or read it again. */
function Library({ library, act }: { library: LibraryView; act: Act }) {
  switch (library.status) {
    case 'off':
      return null;
    case 'signedOut':
      return (
        <div className="notice" role="note">
          <p>
            The skills library is on GitHub, read with your own GitHub account. Connect to see its skills here. GitHub has no read-only choice, so its
            page will ask for more than this needs; nothing there is ever changed from here.
          </p>
          {library.problem && <p>{library.problem}</p>}
          <Connect host="github" named act={act} />
        </div>
      );
    case 'reading':
      return (
        <p className="muted" aria-busy="true">
          Reading the skills library on GitHub…
        </p>
      );
    case 'ready':
      return (
        <p className="muted">
          The skills library was read from GitHub at <Time iso={library.at!} />.{' '}
          <button type="button" className="link" onClick={() => act('skills.refresh')}>
            Read it again
          </button>
        </p>
      );
    case 'failed':
      return (
        <div className="warning" role="status">
          <p>
            The skills library could not be read at <Time iso={library.at!} />. {library.problem}
          </p>
          <button type="button" className="button button-quiet button-small" onClick={() => act('skills.refresh')}>
            Try again
          </button>
        </div>
      );
  }
}

/** Parked: one switch for every skill of a category. Kept, switched off, for when it is wanted again. */
const CATEGORY_SWITCH = false;

function SwitchAll({ category, rows, nav }: { category: string; rows: SkillRow[]; nav: SkillsNav }) {
  const toOn = rows.filter((r) => r.state === 'off' || r.state === 'notAdded').length;
  const toOff = rows.filter((r) => found(r) && r.state === 'on').length;
  return (
    <div className="actions switch-all" role="group" aria-label={`Every skill of ${category}`}>
      <span>
        {plural(rows.filter((r) => r.state === 'on').length, 'skill', 'skills')} of {rows.length} on in {category}
      </span>
      {toOn > 0 && (
        <button type="button" className="button button-quiet button-small" onClick={() => nav.all(true, category === NONE ? null : category)}>
          Switch on all {toOn}
        </button>
      )}
      {toOff > 0 && (
        <button type="button" className="button button-quiet button-small" onClick={() => nav.all(false, category === NONE ? null : category)}>
          Switch off all {toOff}
        </button>
      )}
    </div>
  );
}

/** One table: its title and how many it shows, then a row a skill, each with one switch. */
function Table({ index, title, rows, empty, nav }: { index: number; title: string; rows: SkillRow[]; empty?: string; nav: SkillsNav }) {
  const id = `skills-table-${index}`;
  return (
    <>
      <h3 id={id}>
        {title} ({rows.length})
      </h3>
      {!rows.length ? (
        <p className="muted">{empty}</p>
      ) : (
        <div className="table-scroll" tabIndex={0} role="region" aria-labelledby={id}>
          <table className="table table-skills">
            <thead>
              <tr>
                <th scope="col">Skill</th>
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
                    {r.place === 'personal' && <span className="row-detail">Yours, in every workspace</span>}
                    <About row={r} />
                    {r.usedInstead && <span className="row-detail result-warn">Your own skill of this name is used instead.</span>}
                    {r.copied && r.drift === 'newer' && <span className="row-detail result-warn">Newer in {SOURCE[r.copied]}.</span>}
                    {r.copied && r.drift === 'changed' && <span className="row-detail">Changed here since it was copied.</span>}
                    {r.copied && r.drift === 'both' && <span className="row-detail result-warn">Changed here, and newer in {SOURCE[r.copied]}.</span>}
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
      )}
    </>
  );
}

/** The first table: the skills in this workspace's own folder that were not taken from a source, and the person's own. */
const direct = (r: SkillRow) => r.place === 'personal' || (r.place === 'project' && r.copied === null);
const byName = (a: SkillRow, b: SkillRow) => a.name.localeCompare(b.name);
const categoryOf = (r: SkillRow) => r.category ?? NONE;

export function SkillsList({ state, nav }: { state: SkillsState; nav: SkillsNav }) {
  const [typed, setTyped] = useState('');
  const finding = typed.trim() !== '';
  const shown = state.rows.filter((r) => matches(r, typed));
  const mine = shown.filter(direct).sort(byName);
  const rest = shown.filter((r) => !direct(r));
  const categories = [...new Set(rest.map(categoryOf))].sort((a, b) => (a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b)));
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
          <Library library={state.library} act={nav.act} />
          {state.rows.length > 8 && (
            <div className="filters">
              <label className="field">
                <span>Find</span>
                <input type="search" value={typed} maxLength={80} placeholder="A name or a word" onChange={(e) => setTyped(e.target.value)} />
              </label>
              {finding && (
                <span className="muted" role="status">
                  {shown.length} of {plural(state.rows.length, 'skill', 'skills')} shown
                </span>
              )}
            </div>
          )}
          {(!finding || mine.length > 0) && (
            <Table index={0} title="Directly installed" rows={mine} empty="No skill was put straight into this workspace, and you have none of your own." nav={nav} />
          )}
          {categories.map((c, i) => (
            <div key={c}>
              <Table index={i + 1} title={c} rows={rest.filter((r) => categoryOf(r) === c).sort(byName)} nav={nav} />
              {CATEGORY_SWITCH && <SwitchAll category={c} rows={state.rows.filter((r) => !direct(r) && categoryOf(r) === c)} nav={nav} />}
            </div>
          ))}
          {finding && !shown.length && <p className="muted">No skill matches.</p>}
          <p className="definition">
            A switch is yours, for this workspace only: it is kept in <code>.claude/settings.local.json</code> in the workspace’s folder, where Claude
            Code’s own /skills menu keeps it too. Claude Code takes it up at once. Switching on a skill the workspace does not have copies it into the
            workspace’s own skills first; you are asked the first time. A copy remembers where it came from: one that is newer there can be updated
            while it is unchanged here, and is never written over once it has changed.
          </p>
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
      <footer className="card-foot">Source: skill folders in this workspace and your own, the skills library on GitHub, and the files that switch them</footer>
    </section>
  );
}
