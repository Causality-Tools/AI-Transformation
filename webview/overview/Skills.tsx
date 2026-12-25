// Agent Skills: its card on the Overview, and its page: the skills installed directly first, then a table for each
// category of the rest, every skill with one switch.

import { useState } from 'react';
import { commandsSaid, filesSaid, matches, shortly, versions, type LibraryView, type SkillRow, type SkillState, type SkillsState, type Source } from '../../src/studio/skills.mts';
import type { SkillAction } from '../../src/studio/protocol.mts';
import { Time, plural } from '../shared.tsx';
import type { Act } from './Live.tsx';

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
          {behind(state.rows).length > 0 && <p className="result-warn">{plural(behind(state.rows).length, 'skill has a newer version', 'skills have newer versions')}.</p>}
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

/** Where the skills library on GitHub stands: read when, or why not, and the way to read it again. */
function Library({ library, act }: { library: LibraryView; act: Act }) {
  switch (library.status) {
    case 'off':
      return null;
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

/** The project's copies that an update would bring up to date: newer where they came from, and unchanged here. */
const behind = (rows: SkillRow[]) => rows.filter((r) => r.place === 'project' && r.drift === 'newer');

/** What is newer, above the tables: each skill, what changed in it, and one button for them all. Any changed here too is
 *  named, as that button leaves it alone. */
function Newer({ rows, nav }: { rows: SkillRow[]; nav: SkillsNav }) {
  const newer = behind(rows).sort(byName);
  const both = rows.filter((r) => r.place === 'project' && r.drift === 'both').sort(byName);
  if (!newer.length) return null;
  return (
    <section className="warning newer" aria-labelledby="skills-newer">
      <h3 id="skills-newer">{plural(newer.length, 'skill has a newer version', 'skills have newer versions')}</h3>
      <ul className="points">
        {newer.map((r) => (
          <li key={r.id}>
            <strong>{r.name}</strong>
            {versions(r.change) && `, ${versions(r.change)}`}
            {r.change && (
              <>
                <span className="row-detail">{[filesSaid(r.change), commandsSaid(r.change)].filter(Boolean).join(' ')}</span>
                <button type="button" className="link" onClick={() => nav.on('skills.changes', r)}>
                  See what changed<span className="visually-hidden"> in {r.name}</span>
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {both.length > 0 && (
        <p>
          {both.map((r) => r.name).join(', ')} {both.length === 1 ? 'is newer too, and was' : 'are newer too, and were'} changed here, so {both.length === 1 ? 'it is' : 'they are'} left alone: compare {both.length === 1 ? 'it' : 'them'} with Claude, below.
        </p>
      )}
      <button type="button" className="button button-small" onClick={() => nav.act('skills.updateAll')}>
        {newer.length === 1 ? 'Update it' : 'Update all'}
      </button>
    </section>
  );
}

/** One switch for every skill of a category: on when all are, off when none are, and "Some on" between. A skill set to
 *  another of Claude Code's choices counts as on, as its own switch does, and is left as it is. */
function CategorySwitch({ category, rows, nav }: { category: string; rows: SkillRow[]; nav: SkillsNav }) {
  const on = rows.filter((r) => r.state === 'on' || r.state === 'limited').length;
  const all = rows.length > 0 && on === rows.length;
  const checked = all ? true : on === 0 ? false : 'mixed';
  return (
    <span className="switch-cell">
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        aria-label={`Every skill in ${category}`}
        className="switch"
        onClick={() => nav.all(!all, category === NONE ? null : category)}
      >
        <span className="switch-thumb" />
      </button>
      <span aria-hidden="true">{all ? 'On' : on === 0 ? 'Off' : 'Some on'}</span>
    </span>
  );
}

/** One category, as a card: a heading that folds and unfolds its table, the count, and, for a category, one switch for
 *  all of it. */
function Category({
  index,
  title,
  rows,
  every,
  empty,
  open,
  finding,
  fold,
  nav,
}: {
  index: number;
  title: string;
  rows: SkillRow[];
  /** Every skill of the category, whatever Find shows; none for Directly installed, which has no switch of its own. */
  every?: SkillRow[];
  empty?: string;
  open: boolean;
  finding: boolean;
  fold: (open: boolean) => void;
  nav: SkillsNav;
}) {
  const id = `skills-table-${index}`;
  const body = `skills-body-${index}`;
  // Find opens every category with a match, without changing what was folded.
  const shown = finding || open;
  return (
    <section className="skills-category" aria-labelledby={id}>
      <header className="skills-category-head">
        <h3 id={id}>
          <button type="button" className="fold" aria-expanded={shown} aria-controls={body} disabled={finding} onClick={() => fold(!open)}>
            <span className="fold-mark" aria-hidden="true" />
            {title} ({rows.length})
          </button>
        </h3>
        {every && every.length > 0 && <CategorySwitch category={title} rows={every} nav={nav} />}
      </header>
      {shown && (
        <div id={body}>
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
                    <Row key={`${r.place}/${r.id}`} r={r} nav={nav} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Row({ r, nav }: { r: SkillRow; nav: SkillsNav }) {
  return (
    <tr>
      <td>
        <strong>{r.name}</strong>
        {r.place === 'personal' && <span className="row-detail">Yours, in every workspace</span>}
        <About row={r} />
        {r.usedInstead && <span className="row-detail result-warn">Your own skill of this name is used instead.</span>}
        {r.copied && r.drift === 'newer' && <span className="row-detail result-warn">Newer in {SOURCE[r.copied]}{versions(r.change) && `: ${versions(r.change)}`}.</span>}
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
  );
}

/** The first table: the skills in this workspace's own folder that were not taken from a source, and the person's own. */
const direct = (r: SkillRow) => r.place === 'personal' || (r.place === 'project' && r.copied === null);
const byName = (a: SkillRow, b: SkillRow) => a.name.localeCompare(b.name);
const categoryOf = (r: SkillRow) => r.category ?? NONE;
/** AI Transformation's own skills come first after those installed directly; Uncategorised comes last. */
export const FIRST = 'AI Transformation';
const DIRECT = 'Directly installed';
const rank = (c: string) => (c === FIRST ? 0 : c === NONE ? 2 : 1);
const byCategory = (a: string, b: string) => rank(a) - rank(b) || a.localeCompare(b);

/** Which categories are unfolded, by name. One not named is folded, but for Directly installed and AI Transformation. */
export type Folds = Record<string, boolean>;
const isOpen = (folds: Folds, key: string) => folds[key] ?? (key === DIRECT || key === FIRST);

export function SkillsList({ state, nav, folds = {}, fold = () => {} }: { state: SkillsState; nav: SkillsNav; folds?: Folds; fold?: (key: string, open: boolean) => void }) {
  const [typed, setTyped] = useState('');
  const finding = typed.trim() !== '';
  const shown = state.rows.filter((r) => matches(r, typed));
  const mine = shown.filter(direct).sort(byName);
  const rest = shown.filter((r) => !direct(r));
  const categories = [...new Set(rest.map(categoryOf))].sort(byCategory);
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
          <Newer rows={state.rows} nav={nav} />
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
            <Category
              index={0}
              title={DIRECT}
              rows={mine}
              empty="No skill was put straight into this workspace, and you have none of your own."
              open={isOpen(folds, DIRECT)}
              finding={finding}
              fold={(open) => fold(DIRECT, open)}
              nav={nav}
            />
          )}
          {categories.map((c, i) => (
            <Category
              key={c}
              index={i + 1}
              title={c}
              rows={rest.filter((r) => categoryOf(r) === c).sort(byName)}
              every={state.rows.filter((r) => !direct(r) && categoryOf(r) === c)}
              open={isOpen(folds, c)}
              finding={finding}
              fold={(open) => fold(c, open)}
              nav={nav}
            />
          ))}
          {finding && !shown.length && <p className="muted">No skill matches.</p>}
          <p className="definition">
            A switch is yours, for this workspace only: it is kept in <code>.claude/settings.local.json</code> in the workspace’s folder, where Claude
            Code’s own /skills menu keeps it too. Claude Code takes it up at once. Switching on a skill the workspace does not have copies it into the
            workspace’s own skills first; you are asked the first time. A copy remembers where it came from: one that is newer there can be updated
            while it is unchanged here, and is never written over once it has changed. When a project that has copies opens, you are told once of each
            newer version.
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
