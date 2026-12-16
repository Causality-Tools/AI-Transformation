// Home: the Causality Tools mark, Complete Setup while it is still to do, and the ways into the rest.

import { useEffect, useRef, useState } from 'react';
import { MARK_CIRCLES, MARK_LINES, MARK_LINE_WIDTH, MARK_RADIUS, MARK_VIEW_BOX } from '../../src/design/mark.mts';
import type { HomeState } from '../../src/studio/home.mts';
import { PROTOCOL_VERSION, parseToHome, type FromHome } from '../../src/studio/protocol.mts';
import { plural } from '../shared.tsx';

type Action = Exclude<FromHome['type'], 'wiki.open'>;
type Send = (type: Action) => void;

/** More than this, and the side bar's list is the better way in. */
const WIKIS_SHOWN = 4;

function Mark() {
  return (
    <svg className="home-mark" viewBox={MARK_VIEW_BOX} aria-hidden="true">
      <path className="mark-line" d={MARK_LINES} strokeWidth={MARK_LINE_WIDTH} />
      {MARK_CIRCLES.map((c) => (
        <circle key={c.token} className={c.token.replace('.', '-')} cx={c.cx} cy={c.cy} r={MARK_RADIUS} />
      ))}
    </svg>
  );
}

function SetupCard({ setup, send }: { setup: HomeState['setup']; send: Send }) {
  const [asked, setAsked] = useState(false);
  // Any new state is the answer to the click, done or not.
  useEffect(() => setAsked(false), [setup]);

  if (setup.status === 'pending') {
    return (
      <section className="card setup" aria-labelledby="setup-title">
        <h2 id="setup-title">Finish setting up</h2>
        <ul className="setup-changes">
          {setup.changes.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
        {setup.problem && (
          <p className="problem" role="alert">
            {setup.problem}
          </p>
        )}
        <div className="setup-go">
          <button
            type="button"
            className="button button-large"
            disabled={asked}
            onClick={() => {
              setAsked(true);
              send('setup.complete');
            }}
          >
            Complete Setup
          </button>
          <span className="muted">Changes your VS Code settings. You can undo it.</span>
        </div>
      </section>
    );
  }
  if (!setup.fresh && !setup.note) return null;
  return (
    <section className="card setup" aria-labelledby="setup-title">
      <h2 id="setup-title">{setup.fresh ? 'Setup is complete' : 'Setup'}</h2>
      {setup.note && <p className="muted">{setup.note}</p>}
      {setup.canUndo && (
        <button type="button" className="button button-quiet" onClick={() => send('setup.undo')}>
          Undo Setup
        </button>
      )}
    </section>
  );
}

function Way({ title, detail, onClick, disabled }: { title: string; detail: string; onClick: () => void; disabled?: boolean }) {
  return (
    <li>
      <button type="button" className="way" onClick={onClick} disabled={disabled}>
        <span className="way-title">{title}</span>
        <span className="way-detail">{detail}</span>
      </button>
    </li>
  );
}

/** `initial` is for tests, which render the page without a running extension. */
export function Home({ post, initial }: { post: (message: FromHome) => void; initial?: HomeState }) {
  const [state, setState] = useState<HomeState | undefined>(initial);
  const counter = useRef(0);
  const requestId = () => `req-${++counter.current}`;
  const send: Send = (type) => post({ v: PROTOCOL_VERSION, requestId: requestId(), type });
  const openWiki = (wikiId: string) =>
    post({ v: PROTOCOL_VERSION, requestId: requestId(), type: 'wiki.open', payload: { wikiId } });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = parseToHome(event.data);
      if (message) setState(message.payload);
    };
    window.addEventListener('message', onMessage);
    send('home.ready');
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const wikis = state?.wikis ?? [];
  return (
    <div className="home">
      <header className="home-head">
        <Mark />
        <h1>Causality Tools</h1>
        <p className="context">
          AI Transformation
          {state?.workspace && <> · {state.workspace}</>}
        </p>
      </header>
      {state && (
        <main>
          <div aria-live="polite">
            <SetupCard setup={state.setup} send={send} />
          </div>
          <ul className="ways">
            {state.workspace === null ? (
              <Way title="Open a folder" detail="Its wikis are found and listed." onClick={() => send('folder.open')} />
            ) : (
              <Way title="Overview" detail="This workspace at a glance." onClick={() => send('overview.show')} />
            )}
            <Way title="New project" detail="Paste your Azure DevOps and GitHub addresses. Claude is set up from them." onClick={() => send('project.new')} />
            <Way title="Demo project" detail="A made-up project, to see how this will look." onClick={() => send('demo.show')} />
            {wikis.slice(0, WIKIS_SHOWN).map((w) => (
              <Way
                key={w.id}
                title={w.label}
                detail={`${w.kind === 'github' ? 'GitHub' : 'Azure DevOps'} wiki, ${plural(w.pages, 'page', 'pages')}`}
                disabled={!w.hasHome}
                onClick={() => openWiki(w.id)}
              />
            ))}
            {wikis.length > WIKIS_SHOWN && (
              <Way title="All wikis" detail={`${wikis.length} in this workspace, in the side bar.`} onClick={() => send('wiki.show')} />
            )}
          </ul>
        </main>
      )}
    </div>
  );
}
