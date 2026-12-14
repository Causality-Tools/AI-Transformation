// The tokens as VS Code colour themes, so the native workbench carries the same palette as the Studio views.
// scripts/build.mjs writes them to themes/; a unit test checks the committed files match.

import { TOKENS, type ThemeKind } from './tokens.mts';

export interface ColorTheme {
  $schema: string;
  name: string;
  type: ThemeKind;
  semanticHighlighting: boolean;
  colors: Record<string, string>;
  tokenColors: { name: string; scope: string[]; settings: { foreground?: string; fontStyle?: string } }[];
}

export const THEME_LABEL: Readonly<Record<ThemeKind, string>> = {
  dark: 'AI Transformation Dark',
  light: 'AI Transformation Light',
};

export function colorTheme(kind: ThemeKind): ColorTheme {
  const t = TOKENS[kind];
  const base = t['surface.base'];
  const panel = t['surface.panel'];
  const text = t['text.primary'];
  const muted = t['text.secondary'];
  const accent = t['brand.accent'];
  const onAccent = t['brand.onAccent'];
  const subtle = t['border.subtle'];
  const control = t['border.control'];

  const colors: Record<string, string> = {
    foreground: text,
    descriptionForeground: muted,
    errorForeground: t['status.error'],
    focusBorder: accent,
    'widget.border': subtle,
    'sash.hoverBorder': accent,
    'textLink.foreground': accent,
    'textLink.activeForeground': accent,
    'progressBar.background': accent,
    'badge.background': accent,
    'badge.foreground': onAccent,

    'titleBar.activeBackground': base,
    'titleBar.activeForeground': text,
    'titleBar.inactiveBackground': base,
    'titleBar.inactiveForeground': muted,
    'titleBar.border': subtle,

    'activityBar.background': base,
    'activityBar.foreground': accent,
    'activityBar.inactiveForeground': muted,
    'activityBar.activeBorder': accent,
    'activityBar.border': subtle,
    'activityBarBadge.background': accent,
    'activityBarBadge.foreground': onAccent,

    'sideBar.background': panel,
    'sideBar.foreground': text,
    'sideBar.border': subtle,
    'sideBarTitle.foreground': text,
    'sideBarSectionHeader.background': panel,
    'sideBarSectionHeader.foreground': text,
    'sideBarSectionHeader.border': subtle,

    'list.hoverBackground': t['surface.hover'],
    'list.activeSelectionBackground': t['surface.selected'],
    'list.activeSelectionForeground': text,
    'list.inactiveSelectionBackground': t['surface.hover'],
    'list.inactiveSelectionForeground': text,
    'list.focusOutline': accent,
    'list.highlightForeground': accent,
    'list.warningForeground': t['status.warning'],
    'list.errorForeground': t['status.error'],

    'editor.background': base,
    'editor.foreground': text,
    'editor.lineHighlightBackground': panel,
    'editor.selectionBackground': t['surface.selected'],
    'editorCursor.foreground': accent,
    'editorLineNumber.foreground': t['syntax.comment'],
    'editorLineNumber.activeForeground': text,
    'editorWarning.foreground': t['status.warning'],
    'editorError.foreground': t['status.error'],
    'editorWidget.background': panel,
    'editorWidget.border': subtle,
    'editorGroup.border': subtle,
    'editorGroupHeader.tabsBackground': panel,
    'editorGroupHeader.tabsBorder': subtle,

    'tab.activeBackground': base,
    'tab.activeForeground': text,
    'tab.activeBorderTop': accent,
    'tab.inactiveBackground': panel,
    'tab.inactiveForeground': muted,
    'tab.border': subtle,

    'panel.background': panel,
    'panel.border': subtle,
    'panelTitle.activeBorder': accent,
    'panelTitle.activeForeground': text,
    'panelTitle.inactiveForeground': muted,

    'statusBar.background': panel,
    'statusBar.foreground': muted,
    'statusBar.border': subtle,
    'statusBar.noFolderBackground': panel,

    'button.background': accent,
    'button.foreground': onAccent,
    'button.secondaryBackground': t['surface.hover'],
    'button.secondaryForeground': text,

    'input.background': base,
    'input.foreground': text,
    'input.border': control,
    'input.placeholderForeground': muted,
    'dropdown.background': panel,
    'dropdown.border': control,
    'dropdown.foreground': text,
    'checkbox.border': control,

    'notifications.background': panel,
    'notifications.foreground': text,
    'notifications.border': subtle,
    'quickInput.background': panel,
    'quickInput.foreground': text,

    'terminal.background': base,
    'terminal.foreground': text,
  };

  const rule = (name: string, scope: string[], foreground?: string, fontStyle?: string) => ({
    name,
    scope,
    settings: { ...(foreground ? { foreground } : {}), ...(fontStyle ? { fontStyle } : {}) },
  });

  return {
    $schema: 'vscode://schemas/color-theme',
    name: THEME_LABEL[kind],
    type: kind,
    semanticHighlighting: true,
    colors,
    tokenColors: [
      rule('Comments', ['comment', 'punctuation.definition.comment'], t['syntax.comment'], 'italic'),
      rule('Keywords', ['keyword', 'storage.type', 'storage.modifier'], t['syntax.keyword']),
      rule('Strings', ['string', 'markup.inline.raw'], t['syntax.string']),
      rule('Numbers and constants', ['constant.numeric', 'constant.language', 'constant.character'], t['syntax.number']),
      rule('Types', ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'], t['syntax.type']),
      rule('Functions', ['entity.name.function', 'support.function', 'meta.function-call'], t['syntax.function']),
      rule('Variables', ['variable', 'variable.parameter'], text),
      rule('Headings', ['markup.heading', 'entity.name.section'], accent, 'bold'),
      rule('Links', ['markup.underline.link', 'string.other.link'], accent),
      rule('Bold', ['markup.bold'], undefined, 'bold'),
      rule('Italic', ['markup.italic'], undefined, 'italic'),
      rule('Invalid', ['invalid'], t['status.error']),
    ],
  };
}
