// The Causality Tools mark, redrawn from the Causality Tools app icon. The webviews draw it from these shapes, and
// scripts/build.mjs writes it to media/ for tab icons. The repository's licence does not cover it (see the README).

import { TOKENS, type ThemeKind, type TokenName } from './tokens.mts';

export const MARK_VIEW_BOX = '0 0 320 240';

export interface MarkShape {
  /** The design token that colours it. */
  token: Extract<TokenName, `mark.${string}`>;
  cx: number;
  cy: number;
}

export const MARK_RADIUS = 43;
export const MARK_LINE_WIDTH = 15;

const TOP = { cx: 160, cy: 60 };
const LEFT = { cx: 52, cy: 192 };
const RIGHT = { cx: 268, cy: 192 };

export const MARK_CIRCLES: readonly MarkShape[] = [
  { token: 'mark.top', ...TOP },
  { token: 'mark.left', ...LEFT },
  { token: 'mark.right', ...RIGHT },
];

/** The two lines, drawn first, under the circles. */
export const MARK_LINES = `M${TOP.cx} ${TOP.cy} ${LEFT.cx} ${LEFT.cy}M${TOP.cx} ${TOP.cy} ${RIGHT.cx} ${RIGHT.cy}`;

/** The mark as an SVG file, in a theme's own colours. */
export function markSvg(kind: ThemeKind): string {
  const t = TOKENS[kind];
  const circles = MARK_CIRCLES.map((c) => `<circle cx="${c.cx}" cy="${c.cy}" r="${MARK_RADIUS}" fill="${t[c.token]}"/>`);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEW_BOX}">`,
    '  <!-- The Causality Tools mark. Generated from src/design/mark.mts; not covered by the Apache-2.0 licence. -->',
    `  <path d="${MARK_LINES}" stroke="${t['mark.line']}" stroke-width="${MARK_LINE_WIDTH}"/>`,
    ...circles.map((c) => `  ${c}`),
    '</svg>',
    '',
  ].join('\n');
}
