// Pieces both Studio webviews use.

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
