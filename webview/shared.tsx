// Pieces both Studio webviews use.

import { Fragment, useEffect, useState, type ReactNode } from 'react';

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function Brand() {
  return (
    <p className="brand">
      <span className="mark" aria-hidden="true" />
      AI Transformation
    </p>
  );
}

/** A time of day, with the full date and time on hover. */
export function Time({ iso }: { iso: string }) {
  const at = new Date(iso);
  return (
    <time dateTime={iso} title={at.toLocaleString()}>
      {at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
    </time>
  );
}

/** A calendar day, YYYY-MM-DD, shown as the same day wherever the reader is. */
export function Day({ day }: { day: string }) {
  const text = new Date(`${day}T00:00:00Z`).toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return <time dateTime={day}>{text}</time>;
}

/** A moment, as day and time in the reader's time zone. */
export function When({ iso }: { iso: string }) {
  const text = new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return <time dateTime={iso}>{text}</time>;
}

/** The narrowest page, in CSS pixels, that takes two columns of cards, and three. */
const TWO = '(min-width: 640px)';
const THREE = '(min-width: 1060px)';

/** How many columns there is room for. Without a window, in the tests, it is three. */
function useRoom(): 1 | 2 | 3 {
  const read = () => (typeof window === 'undefined' || window.matchMedia(THREE).matches ? 3 : window.matchMedia(TWO).matches ? 2 : 1);
  const [room, setRoom] = useState<1 | 2 | 3>(read);
  useEffect(() => {
    const queries = [window.matchMedia(TWO), window.matchMedia(THREE)];
    const onChange = () => setRoom(read());
    for (const q of queries) q.addEventListener('change', onChange);
    return () => {
      for (const q of queries) q.removeEventListener('change', onChange);
    };
  }, []);
  return room;
}

/** Which card goes in which column, for two columns and for three. One column takes them in the order of three. */
export interface Places<Id extends string> {
  two: readonly (readonly Id[])[];
  three: readonly (readonly Id[])[];
}

/** Cards in columns of one width, each stacked with no gaps. A card's column is fixed, so nothing moves across the page
 *  when one of them fills with data, and the keyboard goes down one column and then the next, as the eye does. */
export function Columns<Id extends string>({ cards, places }: { cards: Record<Id, ReactNode>; places: Places<Id> }) {
  const room = useRoom();
  const columns = room === 3 ? places.three : room === 2 ? places.two : [places.three.flat()];
  return (
    <div className={`columns columns-${room}`}>
      {columns.map((ids, i) => (
        <div key={i} className="column">
          {ids.map((id) => (
            <Fragment key={id}>{cards[id]}</Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

/** Everything still planned, on one quiet card: named, so nobody looks for it, and never mistaken for data. */
export function ToCome({ sections, foot }: { sections: readonly { id: string; label: string; detail: string }[]; foot: string }) {
  if (!sections.length) return null;
  return (
    <section className="card card-planned" aria-labelledby="card-planned">
      <header className="card-head">
        <h2 id="card-planned">Still to come</h2>
        <span className="pill pill-planned">Not available yet</span>
      </header>
      <ul className="rows">
        {sections.map((s) => (
          <li key={s.id} className="row">
            <span className="row-main">
              <span className="row-title">{s.label}</span>
              <span className="row-detail">{s.detail}</span>
            </span>
          </li>
        ))}
      </ul>
      <footer className="card-foot">{foot}</footer>
    </section>
  );
}
