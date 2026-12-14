// WCAG 2.2 contrast, measured on the tokens rather than assumed from the palette.

import { TOKENS, type ThemeKind, type TokenName } from './tokens.mts';

/** Relative luminance of a `#RRGGBB` colour (WCAG 2.2). */
export function luminance(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`not a #RRGGBB colour: ${hex}`);
  const channel = (h: string | undefined) => {
    const v = parseInt(h ?? '', 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(m[1]) + 0.7152 * channel(m[2]) + 0.0722 * channel(m[3]);
}

/** Contrast ratio between two colours, from 1 to 21. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Normal text needs 4.5:1; a control's boundary or a focus ring needs 3:1 (WCAG 2.2 AA). */
const TEXT = 4.5;
const NON_TEXT = 3;

/** Every pairing the product draws: a foreground token on a background token, and the ratio it must reach. */
export const PAIRS: readonly { fg: TokenName; bg: TokenName; min: number }[] = [
  ...(['text.primary', 'text.secondary', 'brand.accent', 'status.warning', 'status.error'] as const).flatMap((fg) =>
    (['surface.base', 'surface.panel'] as const).map((bg) => ({ fg, bg, min: TEXT })),
  ),
  ...(['text.primary', 'text.secondary', 'brand.accent'] as const).flatMap((fg) =>
    (['surface.hover', 'surface.selected'] as const).map((bg) => ({ fg, bg, min: TEXT })),
  ),
  { fg: 'brand.onAccent', bg: 'brand.accent', min: TEXT },
  ...(['border.control', 'brand.accent'] as const).flatMap((fg) =>
    (['surface.base', 'surface.panel'] as const).map((bg) => ({ fg, bg, min: NON_TEXT })),
  ),
  // Code is drawn on the editor, its current-line highlight (panel) and the selection.
  ...(
    ['syntax.comment', 'syntax.keyword', 'syntax.string', 'syntax.number', 'syntax.type', 'syntax.function'] as const
  ).flatMap((fg) => (['surface.base', 'surface.panel', 'surface.selected'] as const).map((bg) => ({ fg, bg, min: TEXT }))),
];

export interface Measured {
  theme: ThemeKind;
  fg: TokenName;
  bg: TokenName;
  ratio: number;
  min: number;
  ok: boolean;
}

/** Each pairing in each theme, measured. `border.subtle` is left out: it only separates, and marks no control. */
export function audit(): Measured[] {
  return (Object.keys(TOKENS) as ThemeKind[]).flatMap((theme) =>
    PAIRS.map(({ fg, bg, min }) => {
      const ratio = contrast(TOKENS[theme][fg], TOKENS[theme][bg]);
      return { theme, fg, bg, ratio, min, ok: ratio >= min };
    }),
  );
}
