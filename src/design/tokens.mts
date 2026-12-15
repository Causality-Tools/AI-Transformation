// The design tokens: one named colour per role, for the dark and the light theme. The webviews, the colour themes
// and the contrast test all read them from here. The values are a starting palette, not an approved
// brand, except the mark's, which come from the Causality Tools app icon.

export const TOKEN_NAMES = [
  'surface.base',
  'surface.panel',
  'surface.hover',
  'surface.selected',
  'text.primary',
  'text.secondary',
  'brand.accent',
  'brand.onAccent',
  'border.subtle',
  'border.control',
  'status.warning',
  'status.error',
  'syntax.comment',
  'syntax.keyword',
  'syntax.string',
  'syntax.number',
  'syntax.type',
  'syntax.function',
  'mark.top',
  'mark.left',
  'mark.right',
  'mark.line',
] as const;

export type TokenName = (typeof TOKEN_NAMES)[number];
export type ThemeKind = 'dark' | 'light';
export type Tokens = Readonly<Record<TokenName, string>>;

export const TOKENS: Readonly<Record<ThemeKind, Tokens>> = {
  dark: {
    'surface.base': '#10151E',
    'surface.panel': '#172231',
    'surface.hover': '#1D2A3B',
    'surface.selected': '#1C3B45',
    'text.primary': '#EDF4FA',
    'text.secondary': '#A4B7C8',
    'brand.accent': '#39DFBF',
    'brand.onAccent': '#10151E',
    'border.subtle': '#344458',
    'border.control': '#6B8096',
    'status.warning': '#F8CC7E',
    'status.error': '#FF9B95',
    'syntax.comment': '#93A6B8',
    'syntax.keyword': '#8FB8FF',
    'syntax.string': '#E9B97A',
    'syntax.number': '#F49AC1',
    'syntax.type': '#39DFBF',
    'syntax.function': '#C9A8FF',
    // The Causality Tools mark's own colours.
    'mark.top': '#E2E8F0',
    'mark.left': '#38BDF8',
    'mark.right': '#F59E0B',
    'mark.line': '#94A3B8',
  },
  light: {
    'surface.base': '#F5F7FA',
    'surface.panel': '#FFFFFF',
    'surface.hover': '#E8EEF4',
    'surface.selected': '#D3EEE7',
    'text.primary': '#162331',
    'text.secondary': '#42566B',
    'brand.accent': '#006B59',
    'brand.onAccent': '#FFFFFF',
    'border.subtle': '#D5DFE9',
    'border.control': '#7A8CA0',
    'status.warning': '#805000',
    'status.error': '#B3261E',
    'syntax.comment': '#57677A',
    'syntax.keyword': '#1F4FB8',
    'syntax.string': '#8A4B00',
    'syntax.number': '#A0306A',
    'syntax.type': '#006B59',
    'syntax.function': '#6B3FB0',
    // As in the dark theme, but for the top circle, which would barely show on a light background.
    'mark.top': '#475569',
    'mark.left': '#38BDF8',
    'mark.right': '#F59E0B',
    'mark.line': '#94A3B8',
  },
};

/** The CSS custom property for a token: `surface.base` is `--at-surface-base`. */
export function cssVar(name: TokenName): string {
  return `--at-${name.replace(/\./g, '-').replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}
