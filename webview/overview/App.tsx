// The Overview dashboard. It shows only what the extension observed and sends; a section with no data source says
// so rather than showing made-up numbers. Styling is by class only: the content security policy allows no inline
// styles.

import { useEffect, useRef, useState } from 'react';
import type { OverviewState, SectionCard, WikiSummary } from '../../src/studio/overview.mts';
import { PROTOCOL_VERSION, parseToWebview, type ToExtension } from '../../src/studio/protocol.mts';

type Post = (message: ToExtension) => void;

const KIND: Record<WikiSummary['kind'], string> = { github: 'GitHub wiki', ado: 'Azure DevOps wiki' };

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function Time({ iso }: { iso: string }) {
  const at = new Date(iso);
  return (
    <time dateTime={iso} title={at.toLocaleString()}>
      {at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
    </time>
  );
}

function WikiCard({ state, send }: { state: OverviewState; send: (m: ToExtension['type'], wikiId?: string) => void }) {
  const { wikis } = state;
  const pages = wikis ? wikis.reduce((sum, w) => sum + w.pages, 0) : 0;
  return (
    <section className="card card-wide" aria-labelledby="card-wiki">
      <header className="card-head">
        <h2 id="card-wiki">Living Wiki</h2>
        <span className="pill pill-live">Live</span>
      </header>
      {wikis === null ? (
        <p className="muted" aria-busy="true">
          Reading the workspace…
        </p>
      ) : wikis.length === 0 ? (
        <p className="muted">
          No wiki found in this workspace. Set <code>wikiViewer.roots</code> to name one.
        </p>
      ) : (
        <>
          <p className="metric">
            <span className="metric-value">{pages}</span>
            <span className="metric-label">
              {pages === 1 ? 'page' : 'pages'} in {plural(wikis.length, 'wiki', 'wikis')}
            </span>
          </p>
          <ul className="wiki-list">
            {wikis.map((w) => (
              <li key={w.id} className="wiki-row">
                <span className="wiki-name">
                  <span className="wiki-label">{w.label}</span>
                  <span className="wiki-kind">{KIND[w.kind]}</span>
                </span>
                <span className="wiki-pages">{plural(w.pages, 'page', 'pages')}</span>
                <button type="button" className="button" disabled={!w.hasHome} onClick={() => send('wiki.open', w.id)}>
                  Open<span className="visually-hidden"> {w.label}</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="button button-quiet" onClick={() => send('wiki.show')}>
            Show all pages
          </button>
        </>
      )}
      <footer className="card-foot">
        Source: files in this workspace
        {state.observedAt && (
          <>
            {' '}
            · read at <Time iso={state.observedAt} />
          </>
        )}
      </footer>
    </section>
  );
}

function PlannedCard({ section }: { section: SectionCard }) {
  return (
    <section className="card card-planned" aria-labelledby={`card-${section.id}`}>
      <header className="card-head">
        <h2 id={`card-${section.id}`}>{section.label}</h2>
        <span className="pill pill-planned">Not available yet</span>
      </header>
      <p className="muted">{section.detail}</p>
      <footer className="card-foot">No data source connected.</footer>
    </section>
  );
}

export function App({ post }: { post: Post }) {
  const [state, setState] = useState<OverviewState>();
  const counter = useRef(0);

  const send = (type: ToExtension['type'], wikiId?: string) => {
    const requestId = `req-${++counter.current}`;
    if (type === 'wiki.open' && wikiId) post({ v: PROTOCOL_VERSION, requestId, type, payload: { wikiId } });
    else if (type === 'overview.ready' || type === 'wiki.show') post({ v: PROTOCOL_VERSION, requestId, type });
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const message = parseToWebview(event.data);
      if (message) setState(message.payload);
    };
    window.addEventListener('message', onMessage);
    send('overview.ready');
    return () => window.removeEventListener('message', onMessage);
  }, []);

  return (
    <div className="page">
      <header className="masthead">
        <p className="brand">
          <span className="mark" aria-hidden="true" />
          AI Transformation
        </p>
        <h1>Overview</h1>
        <p className="context" aria-live="polite">
          {state ? (
            <>
              {state.workspace}
              {state.observedAt ? (
                <>
                  {' '}
                  · wikis read at <Time iso={state.observedAt} />
                </>
              ) : (
                ' · reading the wikis…'
              )}
            </>
          ) : (
            'Loading…'
          )}
        </p>
      </header>
      <p className="notice" role="note">
        No project is set up yet, so this shows what can be read from the files in this workspace. The other sections
        arrive with project setup and their data sources.
      </p>
      {state && (
        <main className="grid">
          <WikiCard state={state} send={send} />
          {state.sections.map((s) => (
            <PlannedCard key={s.id} section={s} />
          ))}
        </main>
      )}
    </div>
  );
}
