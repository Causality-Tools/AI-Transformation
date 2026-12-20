// What every card of live data shares: where it stands, where it came from and when, and what to do when it cannot be
// read. Everything shown is text; what a provider sends is never drawn as HTML.

import type { ReactNode } from 'react';
import type { Absence, Live, Ready, Unread } from '../../src/studio/feed.mts';
import type { OverviewAction } from '../../src/studio/protocol.mts';
import type { Host } from '../../src/studio/pulls.mts';
import { Time, When } from '../shared.tsx';

export type Act = (type: OverviewAction) => void;

export const HOST: Record<Host, string> = { azure: 'Azure DevOps', github: 'GitHub' };
/** Cards that read one place need not name it on their button. */
const AZURE: readonly Host[] = ['azure'];

/** GitHub asks for more than this needs, so that is said before its own page says it. */
export const WIDE = 'GitHub has no read-only choice, so its page will ask for more than this needs. Nothing there is ever changed from here.';

type Any = Live<object>;
type AnyReady = Ready<object>;

function Pill({ state }: { state: Any }) {
  if (state.status === 'signedOut') return <span className="pill pill-planned">Not connected</span>;
  if (state.status !== 'ready') return null;
  return state.outOfDate ? <span className="pill pill-old">Out of date</span> : <span className="pill pill-live">Live</span>;
}

function Foot({ state, absent }: { state: Any; absent: string }) {
  return (
    <footer className="card-foot">
      {state.status === 'absent' ? absent : `Source: ${state.source}`}
      {state.status === 'ready' && (
        <>
          {' '}
          · read at <Time iso={state.observedAt} />
        </>
      )}
    </footer>
  );
}

const Old = ({ state }: { state: AnyReady }) =>
  state.outOfDate ? (
    <p className="warning" role="status">
      The last refresh failed, so this is from <When iso={state.observedAt} />. {state.outOfDate}
    </p>
  ) : null;

export function Refresh({ state, type, act }: { state: AnyReady; type: OverviewAction; act: Act }) {
  return (
    <button type="button" className="button button-quiet" disabled={state.refreshing} onClick={() => act(type)}>
      {state.refreshing ? 'Reading…' : 'Refresh'}
    </button>
  );
}

/** The parts that could not be read, so that nobody takes the rest for everything. */
export function NotRead({ unread }: { unread: readonly Unread[] }) {
  if (!unread.length) return null;
  return (
    <div className="warning" role="status">
      Not read:
      <ul className="plain">
        {unread.map((u) => (
          <li key={u.name}>
            <strong>{u.name}</strong>. {u.why}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Signs in to one place, naming it where there could be doubt. */
export const Connect = ({ host, named, act }: { host: Host; named: boolean; act: Act }) => (
  <button type="button" className="button" onClick={() => act(`${host}.connect`)}>
    Connect{named && ` to ${HOST[host]}`}
  </button>
);

/** One card, in whichever state its data is. `children` draws a reading. */
export function LiveCard<Shown extends object>({
  id,
  title,
  state,
  absent,
  signIn,
  reading,
  refresh,
  hosts = AZURE,
  act,
  extra,
  children,
}: {
  id: string;
  title: string;
  state: Live<Shown>;
  /** Why there is nothing to read, and the foot that goes with it. */
  absent: Record<Absence | 'foot', string>;
  signIn: string;
  reading: string;
  refresh: OverviewAction;
  /** The places this card reads for this project. */
  hosts?: readonly Host[];
  act: Act;
  /** Shown below, whatever the state. */
  extra?: ReactNode;
  children: (state: Ready<Shown>) => ReactNode;
}) {
  const body = () => {
    switch (state.status) {
      case 'absent':
        return <p className="muted">{absent[state.why]}</p>;
      case 'signedOut':
        return (
          <>
            <p className="muted">{signIn}</p>
            {state.note && (
              <p className="warning" role="status">
                {state.note}
              </p>
            )}
            <div className="actions">
              {hosts.map((h) => (
                <Connect key={h} host={h} named={hosts !== AZURE} act={act} />
              ))}
            </div>
          </>
        );
      case 'reading':
        return (
          <p className="muted" aria-busy="true">
            {reading}
          </p>
        );
      case 'failed':
        return (
          <>
            <p className="warning" role="status">
              {state.message}
            </p>
            <div className="actions">
              <button type="button" className="button button-quiet" onClick={() => act(refresh)}>
                Try again
              </button>
              {state.failure === 'denied' &&
                hosts.map((h) => (
                  <button key={h} type="button" className="button button-quiet" onClick={() => act(`${h}.otherAccount`)}>
                    Use another {hosts !== AZURE && `${HOST[h]} `}account
                  </button>
                ))}
            </div>
          </>
        );
      case 'ready':
        return (
          <>
            <Old state={state} />
            {children(state)}
          </>
        );
    }
  };
  return (
    <section className="card" aria-labelledby={`card-${id}`}>
      <header className="card-head">
        <h2 id={`card-${id}`} tabIndex={-1}>
          {title}
        </h2>
        <Pill state={state} />
      </header>
      {body()}
      {extra}
      <Foot state={state} absent={absent.foot} />
    </section>
  );
}

/** A screen behind a card: a list, or one thing in it. */
export function LiveScreen({ title, state, children }: { title: string; state: AnyReady; children: ReactNode }) {
  return (
    <section className="card detail" aria-labelledby="screen-title">
      <header className="card-head">
        <h2 id="screen-title" tabIndex={-1}>
          {title}
        </h2>
        <Pill state={state} />
      </header>
      <Old state={state} />
      {children}
      <Foot state={state} absent="" />
    </section>
  );
}

/** How the rest of one thing is coming along. */
export function Arriving({ found }: { found: { problem: string | null } | undefined }) {
  if (!found) {
    return (
      <p className="muted" aria-busy="true">
        Reading the details…
      </p>
    );
  }
  return found.problem === null ? null : (
    <p className="warning" role="status">
      The details could not be read. {found.problem}
    </p>
  );
}

export const Prose = ({ title, text }: { title: string; text: string }) => (
  <div>
    <h3>{title}</h3>
    {text ? <p className="prose">{text}</p> : <p className="muted">None written.</p>}
  </div>
);
