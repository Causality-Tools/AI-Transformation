// What Claude Code can see of the project, and what is still to set up for it.

import { TEAM_FOLDER, type ClaudeState, type Part, type PartState, type Sight } from '../../src/studio/claude.mts';
import type { OverviewAction } from '../../src/studio/protocol.mts';
import { plural } from '../shared.tsx';

const SEES: Record<Sight['what'], string> = {
  repositories: 'Repositories',
  wikis: 'Wikis',
  backlog: 'Backlog',
  pulls: 'Pull requests',
  pipelines: 'Pipelines',
};
const REACH: Record<Sight['reach'], { mark: string; text: string; look: string }> = {
  yes: { mark: '✓', text: 'Can see', look: 'result-ok' },
  partly: { mark: '!', text: 'Partly', look: 'result-warn' },
  no: { mark: '✕', text: 'Cannot see', look: 'result-bad' },
  none: { mark: '–', text: 'None to see', look: 'muted' },
};
const PART: Record<Part, string> = {
  map: 'Map of the project',
  connection: 'Connection to Azure DevOps',
  ask: 'Asks before changing things',
  guide: 'Your own rules, CLAUDE.md',
  briefing: 'Your team’s briefing',
  skills: 'Your team’s skills',
};
const STATE: Record<PartState, { mark: string; text: string; look: string }> = {
  ready: { mark: '✓', text: 'Ready', look: 'result-ok' },
  missing: { mark: '–', text: 'Not set up', look: 'muted' },
  old: { mark: '!', text: 'To update', look: 'result-warn' },
  blocked: { mark: '✕', text: 'Left alone', look: 'result-bad' },
};

function Row({ name, says, detail }: { name: string; says: { mark: string; text: string; look: string }; detail: string }) {
  return (
    <li className="row">
      <span className="row-main">
        <span className="row-title">
          {name}:{' '}
          <span className={says.look}>
            <span aria-hidden="true">{says.mark}</span> {says.text}
          </span>
        </span>
        <span className="row-detail">{detail}</span>
      </span>
    </li>
  );
}

export function ClaudeCard({ state, act }: { state: ClaudeState; act: (type: OverviewAction) => void }) {
  const { status, installed, sights, steps } = state;
  const todo = steps.filter((s) => s.state === 'missing' || s.state === 'old');
  const fresh = steps.length > 0 && steps.every((s) => s.state !== 'ready');
  const done = status === 'ready' && todo.length === 0 && steps.every((s) => s.state === 'ready');
  return (
    <section className="card" aria-labelledby="card-claude">
      <header className="card-head">
        <h2 id="card-claude" tabIndex={-1}>
          Claude
        </h2>
        {status === 'ready' && <span className={`pill ${done ? 'pill-live' : 'pill-old'}`}>{done ? 'Set up' : fresh ? 'Not set up' : 'Setup not finished'}</span>}
      </header>
      {status === 'reading' ? (
        <p className="muted" aria-busy="true">
          Reading the project…
        </p>
      ) : status === 'noProject' ? (
        <p className="muted">
          Claude Code works best when it knows where everything is. Once this folder has a project file, one click shows it the wikis, repositories,
          backlog and pipelines.
        </p>
      ) : status === 'restricted' ? (
        <p className="muted">This project is marked restricted, so Claude Code is not set up for it.</p>
      ) : (
        <>
          <h3>What Claude can see</h3>
          <ul className="rows">
            {sights.map((s) => (
              <Row key={s.what} name={SEES[s.what]} says={REACH[s.reach]} detail={s.detail} />
            ))}
          </ul>
          {steps.length > 0 && (
            <details className="more">
              <summary>
                How it is set up: {steps.filter((s) => s.state === 'ready').length} of {plural(steps.length, 'part', 'parts')} ready
              </summary>
              <ul className="rows">
                {steps.map((s) => (
                  <Row key={s.part} name={PART[s.part]} says={STATE[s.state]} detail={s.detail} />
                ))}
              </ul>
            </details>
          )}
          <p className="definition">
            You see each change before it is written. Claude Code asks you once to approve the connection. It sends what it reads to Anthropic, through your
            own Claude account.
          </p>
          {!installed && <p className="muted">The Claude Code extension is not in this VS Code. The files work with Claude Code anywhere.</p>}
          <div className="actions">
            {todo.length > 0 && (
              <button type="button" className="button" onClick={() => act('claude.setUp')}>
                {fresh ? 'Set up Claude' : `Update ${plural(todo.length, 'part', 'parts')}`}
              </button>
            )}
            {installed ? (
              !fresh && (
                <button type="button" className={`button ${todo.length ? 'button-quiet' : ''}`} onClick={() => act('claude.try')}>
                  Check it in Claude Code
                </button>
              )
            ) : (
              <button type="button" className="button button-quiet" onClick={() => act('claude.get')}>
                Show Claude Code
              </button>
            )}
            {TEAM_FOLDER && (
              <button type="button" className="button button-quiet" onClick={() => act('claude.team')}>
                {state.team ? 'Change the team folder' : 'Use a team folder'}
              </button>
            )}
          </div>
          {TEAM_FOLDER && !state.team && <p className="definition">A team folder holds your team’s own briefing and skills, to copy into each project. A skills library can be named here too: its skills are offered in Agent Skills, and copied only when switched on.</p>}
        </>
      )}
      <footer className="card-foot">Source: files in this folder. Whether Claude Code has approved the connection cannot be seen from here.</footer>
    </section>
  );
}
