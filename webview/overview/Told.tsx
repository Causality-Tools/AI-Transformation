// On the Claude page: every file Claude Code reads as instructions or memory here, by where it comes from, each to open
// in VS Code's own editor or delete.

import { TOLD_GROUPS, type ToldFile, type ToldGroup, type ToldKind, type ToldState, type ToldWhen } from '../../src/studio/told.mts';

export interface ToldNav {
  open: (id: string) => void;
  remove: (id: string) => void;
  refresh: () => void;
  skills: () => void;
}

const GROUP: Record<ToldGroup, { title: string; about: string; none: string }> = {
  organisation: { title: 'Your organisation', about: 'Set by an administrator for everyone on this computer.', none: 'None on this computer.' },
  personal: { title: 'You, in every project', about: 'Yours, in your own Claude Code folder.', none: 'None of your own.' },
  above: { title: 'Folders above this one', about: 'Claude Code reads these too, from the top folder down.', none: 'None.' },
  workspace: { title: 'This workspace', about: 'In this folder and the folders in it.', none: 'None.' },
  memory: { title: 'Claude’s memory of this workspace', about: 'Claude writes these itself as it works.', none: 'None yet.' },
};

const KIND: Record<ToldKind, string> = {
  instructions: 'Instructions',
  local: 'Instructions, yours only',
  rule: 'Rule',
  imported: 'Pulled in',
  index: 'Memory index',
  memory: 'Memory',
  agent: 'Subagent',
  command: 'Command',
  style: 'Output style',
};

const WHEN: Record<ToldWhen, string> = {
  always: 'Always',
  folder: 'When it works in that folder',
  paths: 'When it works on files the rule names',
  needed: 'When it needs it',
  used: 'When asked for',
  chosen: 'When chosen as the output style',
};

const when = (f: ToldFile) => (f.kind === 'index' ? 'Always: the first 200 lines' : WHEN[f.when]);

function Row({ f, nav }: { f: ToldFile; nav: ToldNav }) {
  return (
    <tr>
      <td>
        <strong>{f.name}</strong>
        <span className="row-detail">
          {f.kind === 'imported' && f.by ? `Pulled in by ${f.by}` : KIND[f.kind]}
          {f.of && ` · of ${f.of}`}
        </span>
        {f.description && <span className="row-detail">{f.description}</span>}
      </td>
      <td>{when(f)}</td>
      <td>
        <div className="actions">
          <button type="button" className="button button-quiet button-small" onClick={() => nav.open(f.id)}>
            Open<span className="visually-hidden"> {f.name}</span>
          </button>
          {f.canDelete && (
            <button type="button" className="button button-quiet button-small" onClick={() => nav.remove(f.id)}>
              Delete<span className="visually-hidden"> {f.name}</span>
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

function Group({ group, files, nav }: { group: ToldGroup; files: ToldFile[]; nav: ToldNav }) {
  const id = `told-${group}`;
  const g = GROUP[group];
  return (
    <section className="told-group" aria-labelledby={id}>
      <h3 id={id}>
        {g.title} ({files.length})
      </h3>
      <p className="muted">{files.length ? g.about : g.none}</p>
      {files.length > 0 && (
        <div className="table-scroll" tabIndex={0} role="region" aria-labelledby={id}>
          <table className="table table-skills table-told">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Read</th>
                <th scope="col">
                  <span className="visually-hidden">What you can do</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {files.map((f) => (
                <Row key={f.id} f={f} nav={nav} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function ToldList({ state, nav }: { state: ToldState; nav: ToldNav }) {
  return (
    <section className="card detail" aria-labelledby="told-title">
      <header className="card-head">
        <h2 id="told-title">What Claude is told</h2>
        <button type="button" className="button button-quiet button-small" onClick={nav.refresh}>
          Refresh
        </button>
      </header>
      {state.status === 'reading' ? (
        <p className="muted" aria-busy="true">
          Reading…
        </p>
      ) : !state.open ? (
        <p className="muted">Open a folder to see what Claude Code is told there.</p>
      ) : (
        <>
          <p>
            Every file Claude Code reads as instructions or memory when it works in this folder. Open one to edit it; Delete moves it to the Trash, after you
            say yes.
          </p>
          {TOLD_GROUPS.map((g) => (
            <Group key={g} group={g} files={state.files.filter((f) => f.group === g)} nav={nav} />
          ))}
          {state.cut && <p className="muted">There are more than these; the rest are not shown.</p>}
          <p className="definition">
            Skills are on their own page.{' '}
            <button type="button" className="link" onClick={nav.skills}>
              Show Agent Skills
            </button>
          </p>
        </>
      )}
      <footer className="card-foot">Source: files on this computer, where Claude Code’s own pages say it reads them. Nothing is sent anywhere.</footer>
    </section>
  );
}
