// Writes brand/tokens.css (in the format Biome prints) from brand/tokens.json, every token as a --cl- custom property; with --check it writes nothing and fails when tokens.css differs.
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const source = fileURLToPath(new URL('tokens.json', import.meta.url));
const target = fileURLToPath(new URL('tokens.css', import.meta.url));

// The unicode ranges of the Albert Sans subsets in brand/fonts/.
const subsets = [
  [
    'latin',
    'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD',
  ],
  [
    'latin-ext',
    'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF',
  ],
];

function lookup(tokens, path) {
  const token = path.split('.').reduce((group, key) => group?.[key], tokens);
  if (token?.$value === undefined) throw new Error(`tokens.json: no token at {${path}}`);
  return token;
}

function color(tokens, value) {
  if (typeof value === 'string') {
    const alias = /^\{(.+)\}$/.exec(value);
    if (!alias) throw new Error(`tokens.json: ${value} is neither a color object nor an alias`);
    return color(tokens, lookup(tokens, alias[1]).$value);
  }
  if (value.colorSpace === 'srgb' && value.alpha !== undefined) {
    return `rgb(${value.components.map((component) => Math.round(component * 255)).join(' ')} / ${value.alpha})`;
  }
  if (value.hex) return value.hex;
  if (value.colorSpace === 'oklch') return `oklch(${value.components.join(' ')})`;
  throw new Error(`tokens.json: color space ${value.colorSpace} needs a hex value`);
}

function dimension({value, unit}) {
  return `${value}${unit}`;
}

// The CSS values of a token, one per list item: a shadow layer or a font family.
function cssValues(tokens, token) {
  const value = token.$value;
  if (typeof value === 'string') {
    const alias = /^\{(.+)\}$/.exec(value);
    if (!alias) throw new Error(`tokens.json: ${value} is neither a value nor an alias`);
    return cssValues(tokens, lookup(tokens, alias[1]));
  }
  if (typeof value === 'number') return [`${value}${token.$extensions?.cedarloom?.unit ?? ''}`];
  if (Array.isArray(value) && typeof value[0] === 'string') return fontFamily(value);
  if (Array.isArray(value)) {
    return value.map((layer) =>
      [...[layer.offsetX, layer.offsetY, layer.blur, layer.spread].map(dimension), color(tokens, layer.color)].join(' '),
    );
  }
  if (value.colorSpace) return [color(tokens, value)];
  if (value.unit) return [dimension(value)];
  throw new Error(`tokens.json: no CSS form for ${JSON.stringify(value)}`);
}

// The tokens of a group as [name, token], the name joined from the path below the group.
function* leaves(group, path = []) {
  for (const [key, node] of Object.entries(group)) {
    if (key.startsWith('$')) continue;
    if (node.$value === undefined) yield* leaves(node, [...path, key]);
    else yield [[...path, key].join('-'), node];
  }
}

function declarations(tokens, scheme) {
  return [...leaves(tokens.color[scheme]), ...leaves(tokens.shadow[scheme], ['shadow'])]
    .map(([name, token]) => listDeclaration(`--cl-${name}`, cssValues(tokens, token)))
    .join('\n');
}

function fontFamily(family) {
  return family.map((name) => (/^[\w-]+$/.test(name) ? name : `"${name}"`));
}

// As Biome prints it at 120 columns: a longer list moves below the name and fills lines indented by four spaces.
function listDeclaration(name, items) {
  const line = `  ${name}: ${items.join(', ')};`;
  if (line.length <= 120) return line;
  const lines = [];
  for (const [index, item] of items.entries()) {
    const text = `${item}${index === items.length - 1 ? ';' : ','}`;
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${text}`.length <= 120) lines[lines.length - 1] = `${last} ${text}`;
    else lines.push(`    ${text}`);
  }
  return [`  ${name}:`, ...lines].join('\n');
}

function tokensCss(tokens) {
  const [family, ...fallbacks] = tokens.font.family.$value;
  // The tokens that hold in both schemes; the family gets the fallback face after Albert Sans.
  const shared = Object.entries(tokens)
    .filter(([group]) => !group.startsWith('$') && group !== 'color' && group !== 'shadow')
    .flatMap(([group, tokensOfGroup]) => [...leaves(tokensOfGroup, [group])])
    .filter(([name]) => name !== 'font-family')
    .map(([name, token]) => listDeclaration(`--cl-${name}`, cssValues(tokens, token)));
  const faces = subsets.flatMap(([subset, range]) =>
    ['normal', 'italic'].map(
      (style) => `@font-face {
  font-family: "${family}";
  font-style: ${style};
  font-weight: 100 900;
  font-display: swap;
  src: url("fonts/albert-sans-${subset}-wght-${style}.woff2") format("woff2");
  unicode-range:
    ${range};
}`,
    ),
  );
  // Arial (Liberation Sans has its metrics) scaled to Albert Sans, so text keeps its size and lines when the web font swaps in.
  // From the regular faces: average width 463/1000 and 913/2048 em, ascent 950 and descent 250 per 1000 em (@capsizecss/metrics).
  const fallbackFace = `@font-face {
  font-family: "${family} Fallback";
  src: local("Arial"), local("Liberation Sans");
  size-adjust: 103.86%;
  ascent-override: 91.47%;
  descent-override: 24.07%;
  line-gap-override: 0%;
}`;
  const light = declarations(tokens, 'light');
  const dark = declarations(tokens, 'dark');
  return `/* Generated from brand/tokens.json by brand/build-tokens.mjs: edit the JSON, then run node brand/build-tokens.mjs. */
${[...faces, fallbackFace].join('\n\n')}

:root {
${listDeclaration('--cl-font-family', fontFamily([family, `${family} Fallback`, ...fallbacks]))}
${shared.join('\n')}
${light}
}

/* The system scheme applies unless the page sets a light scheme: Docusaurus sets data-theme, Mantine data-mantine-color-scheme. */
@media (prefers-color-scheme: dark) {
  :root:not([data-theme="light"]):not([data-mantine-color-scheme="light"]) {
${dark.replaceAll('\n', '\n  ').replace(/^/, '  ')}
  }
}

[data-theme="dark"],
[data-mantine-color-scheme="dark"] {
${dark}
}
`;
}

const css = tokensCss(JSON.parse(readFileSync(source, 'utf8')));
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== css) {
    console.error(
      'brand/tokens.css differs from brand/tokens.json: run node brand/build-tokens.mjs and commit the result',
    );
    process.exit(1);
  }
} else {
  writeFileSync(target, css);
}
