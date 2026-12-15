// The tokens as CSS custom properties for webviews. VS Code marks a webview's body with the theme's kind; in the
// high-contrast themes the tokens defer to the theme's own colours, which the person chose for legibility.

import { TOKENS, TOKEN_NAMES, cssVar, type TokenName } from './tokens.mts';

const HIGH_CONTRAST: Readonly<Record<TokenName, string>> = {
  'surface.base': 'var(--vscode-editor-background)',
  'surface.panel': 'var(--vscode-sideBar-background, var(--vscode-editor-background))',
  'surface.hover': 'var(--vscode-list-hoverBackground, transparent)',
  'surface.selected': 'var(--vscode-list-activeSelectionBackground, transparent)',
  'text.primary': 'var(--vscode-foreground)',
  'text.secondary': 'var(--vscode-descriptionForeground, var(--vscode-foreground))',
  'brand.accent': 'var(--vscode-textLink-foreground)',
  'brand.onAccent': 'var(--vscode-button-foreground)',
  'border.subtle': 'var(--vscode-contrastBorder)',
  'border.control': 'var(--vscode-contrastBorder)',
  'status.warning': 'var(--vscode-editorWarning-foreground)',
  'status.error': 'var(--vscode-errorForeground)',
  'syntax.comment': 'var(--vscode-foreground)',
  'syntax.keyword': 'var(--vscode-foreground)',
  'syntax.string': 'var(--vscode-foreground)',
  'syntax.number': 'var(--vscode-foreground)',
  'syntax.type': 'var(--vscode-foreground)',
  'syntax.function': 'var(--vscode-foreground)',
  'mark.top': 'var(--vscode-foreground)',
  'mark.left': 'var(--vscode-foreground)',
  'mark.right': 'var(--vscode-foreground)',
  'mark.line': 'var(--vscode-foreground)',
};

function block(selector: string, values: Readonly<Record<TokenName, string>>): string {
  const lines = TOKEN_NAMES.map((name) => `  ${cssVar(name)}: ${values[name]};`);
  return `${selector} {\n${lines.join('\n')}\n}\n`;
}

/** The stylesheet that defines every token for the current VS Code theme. */
export function tokensCss(): string {
  return [
    '/* Generated from src/design/tokens.mts by scripts/build.mjs. */\n',
    block('body.vscode-dark', TOKENS.dark),
    block('body.vscode-light', TOKENS.light),
    block('body.vscode-high-contrast, body.vscode-high-contrast-light', HIGH_CONTRAST),
  ].join('\n');
}
