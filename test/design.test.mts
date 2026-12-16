import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { colorTheme } from '../src/design/colorTheme.mts';
import { audit, contrast } from '../src/design/contrast.mts';
import { tokensCss } from '../src/design/css.mts';
import { ICON_SIZE, iconPixels } from '../src/design/icon.mts';
import { markSvg } from '../src/design/mark.mts';
import { TOKENS, TOKEN_NAMES, cssVar, type ThemeKind } from '../src/design/tokens.mts';

const KINDS: ThemeKind[] = ['dark', 'light'];
const HEX = /^#[0-9A-F]{6}$/;

test('tokens: every name has a #RRGGBB value in both themes', () => {
  for (const kind of KINDS) {
    assert.deepEqual(Object.keys(TOKENS[kind]).sort(), [...TOKEN_NAMES].sort());
    for (const name of TOKEN_NAMES) assert.match(TOKENS[kind][name], HEX, `${kind} ${name}`);
  }
});

test('contrast: the WCAG formula gives 21 for black on white and 1 for a colour on itself', () => {
  assert.equal(contrast('#000000', '#FFFFFF'), 21);
  assert.equal(contrast('#FFFFFF', '#000000'), 21);
  assert.equal(contrast('#39DFBF', '#39DFBF'), 1);
  assert.throws(() => contrast('red', '#000000'));
});

test('contrast: every pairing the product draws reaches WCAG 2.2 AA in both themes', () => {
  const measured = audit();
  assert.ok(measured.length >= 50, 'too few pairings measured');
  const failing = measured.filter((m) => !m.ok).map((m) => `${m.theme} ${m.fg} on ${m.bg}: ${m.ratio.toFixed(2)} < ${m.min}`);
  assert.deepEqual(failing, []);
});

test('css: each theme kind defines every token, and names become --at- properties', () => {
  assert.equal(cssVar('surface.base'), '--at-surface-base');
  assert.equal(cssVar('brand.onAccent'), '--at-brand-on-accent');
  const css = tokensCss();
  for (const selector of ['body.vscode-dark {', 'body.vscode-light {', 'body.vscode-high-contrast, body.vscode-high-contrast-light {']) {
    const start = css.indexOf(selector);
    assert.ok(start >= 0, selector);
    const body = css.slice(start, css.indexOf('}', start));
    for (const name of TOKEN_NAMES) assert.ok(body.includes(`${cssVar(name)}:`), `${selector} ${name}`);
  }
  assert.ok(css.includes(`--at-surface-base: ${TOKENS.dark['surface.base']};`));
});

test('colour themes: built from the tokens, and the committed files are up to date', () => {
  for (const kind of KINDS) {
    const theme = colorTheme(kind);
    assert.equal(theme.type, kind);
    for (const [key, value] of Object.entries(theme.colors)) assert.match(value, HEX, `${kind} ${key}`);
    assert.equal(theme.colors['editor.background'], TOKENS[kind]['surface.base']);
    assert.equal(theme.colors['focusBorder'], TOKENS[kind]['brand.accent']);
    const file = new URL(`../themes/ai-transformation-${kind}.json`, import.meta.url);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), theme, `run npm run build to refresh themes/ (${kind})`);
  }
});

test('mark: the committed files are up to date, and use the tokens', () => {
  for (const kind of KINDS) {
    const svg = readFileSync(new URL(`../media/mark-${kind}.svg`, import.meta.url), 'utf8');
    assert.equal(svg, markSvg(kind), `run npm run build to refresh media/mark-${kind}.svg`);
    assert.equal(svg.split('<circle').length - 1, 3);
    for (const name of ['mark.top', 'mark.left', 'mark.right', 'mark.line'] as const) assert.ok(svg.includes(TOKENS[kind][name]), name);
  }
  // The circle nearest the background's own colour still stands out from it.
  for (const kind of KINDS) assert.ok(contrast(TOKENS[kind]['mark.top'], TOKENS[kind]['surface.base']) >= 3, kind);
});

test('icon: media/icon.png is the mark as it is drawn now, at a size the Marketplace takes', () => {
  const png = readFileSync(new URL('../media/icon.png', import.meta.url));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), ICON_SIZE >= 128], [ICON_SIZE, ICON_SIZE, true]);
  const data = png.subarray(41, 41 + png.readUInt32BE(33));
  const rows = inflateSync(data);
  const pixels = Buffer.concat(Array.from({ length: ICON_SIZE }, (_, y) => rows.subarray(y * (ICON_SIZE * 4 + 1) + 1, (y + 1) * (ICON_SIZE * 4 + 1))));
  assert.ok(pixels.equals(iconPixels()), 'run npm run build to refresh media/icon.png');
});
