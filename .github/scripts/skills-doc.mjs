// Writes the skill table of docs/skills.md from the SKILL.md front matter of the plugins' skills, and the site's copy of the cedarloom.json schema from the plugin's.
// Checks the schema's features against the config loader's list: the features a project config may set, those that call no model, with their defaults.
// Usage: node .github/scripts/skills-doc.mjs [--check]   (--check: exit 1 when a file differs)
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';
import { flag, frontMatter } from '../../plugins/cedarloom/lint.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const START = '<!-- generated:skills -->';
const END = '<!-- /generated:skills -->';

const row = (cells) => `| ${cells.join(' | ')} |`;
const unquote = (v) => (v ?? '').replace(/^"(.*)"$/, '$1');

// One skill's row fields; the "when" comes from `metadata.when`, else from the description after its first sentence.
/** @param {string} text @param {string} plugin */
export function skillEntry(text, plugin) {
  const fm = frontMatter(text);
  const name = typeof fm?.name === 'string' ? fm.name : undefined;
  const metadata = fm?.metadata ?? {};
  const writes = unquote(metadata.writes);
  if (!name || !fm.description || !writes) throw new Error(`${name ?? 'a skill'}: front matter needs name, description and metadata.writes`);
  // The first sentence ends at the first period followed by white space or the end.
  const description = unquote(fm.description), end = /\.(?:\s+|$)/.exec(description);
  if (!end) throw new Error(`${name}: the description needs a sentence that ends with a period`);
  const purpose = description.slice(0, end.index + 1), rest = description.slice(end.index + end[0].length);
  const when = unquote(metadata.when) || rest;
  if (!when) throw new Error(`${name}: needs metadata.when or a second sentence in the description`);
  const user = flag(fm, 'disable-model-invocation') === true;
  const agents = ` (Codex \`$${plugin}:${name}\`, Antigravity \`/${name}\`, OpenCode \`@${plugin}-${name}\`)`;
  // The bare form first; the skill lint keeps it free of built-in commands, and the namespaced form starts the skill too.
  const slash = `\`/${name}\` or \`/${plugin}:${name}\``;
  // `user-invocable: false` hides the skill from the / menu: only the agent starts it.
  const start = user ? `you: ${slash}${agents}` : flag(fm, 'user-invocable') === false ? 'the agent' : `the agent, or you with ${slash}${agents}`;
  return { name, plugin, purpose, start, when, writes };
}

export function render(skills) {
  const out = [row(['Skill', 'What it is for', 'Started by', 'When it runs', 'What it writes']), row(['---', '---', '---', '---', '---'])];
  for (const s of skills) out.push(row([`[${s.name}](../plugins/${s.plugin}/skills/${s.name}/SKILL.md)`, s.purpose, s.start, s.when, s.writes]));
  return out.join('\n');
}

export function update(page, skills) {
  const a = page.indexOf(START);
  const b = page.indexOf(END);
  if (a < 0 || b < a) throw new Error(`docs/skills.md needs ${START} and ${END}`);
  return `${page.slice(0, a + START.length)}\n${render(skills)}\n${page.slice(b)}`;
}

// The errors of the schema's features against the loader's FEATURES: each feature without model use, with its default, and no other.
export function featureErrors(schema, features) {
  const props = schema.properties?.features?.properties ?? {};
  const want = Object.entries(features).filter(([, f]) => !f.model);
  return [
    ...Object.keys(props).filter((k) => !want.some(([w]) => w === k)).map((k) => `features.${k}: not a feature a project config may set`),
    ...want.map(([k, f]) => (!props[k] ? `features.${k}: missing` : props[k].default !== f.default ? `features.${k}: needs default ${f.default}` : '')).filter(Boolean),
  ];
}

// Every plugin's skills in one table, sorted by name.
export function sources() {
  const plugins = readdirSync(`${root}/plugins`).sort();
  return plugins.filter((p) => existsSync(`${root}/plugins/${p}/skills`))
    .flatMap((p) => readdirSync(`${root}/plugins/${p}/skills`).map((n) => skillEntry(readFileSync(`${root}/plugins/${p}/skills/${n}/SKILL.md`, 'utf8'), p)))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

if (isMain(import.meta.url)) {
  // The site serves its copy at the URL a cedarloom.json names in "$schema", for editors; the loader checks the file in code.
  /** @type {[string, string, (page: string) => string][]} */
  const files = [
    ['docs/skills.md', 'the skill front matter', (page) => update(page, sources())],
    ['site/static/schema/cedarloom.json', 'plugins/cedarloom/skills/workflow/cedarloom.schema.json', () => readFileSync(`${root}/plugins/cedarloom/skills/workflow/cedarloom.schema.json`, 'utf8')],
  ];
  for (const [name, source, expected] of files) {
    const file = `${root}/${name}`;
    // A missing copy reads as empty: --check then fails and the write creates it.
    let page = '';
    try { page = readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const next = expected(page);
    if (process.argv[2] !== '--check') {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, next);
    } else if (next !== page) {
      console.log(`::error::${name} differs from ${source}: run node .github/scripts/skills-doc.mjs`);
      process.exitCode = 1;
    }
  }
  // The schema is written by hand: its features are checked, not written, in both modes.
  const schema = 'plugins/cedarloom/skills/workflow/cedarloom.schema.json';
  // Imported here, so the site, which imports sources from this file, loads no loader; without a top-level await, which does not
  // parse once the site's loader (jiti) compiles this file to CommonJS. A rejection ends the process with status 1, as Node.js does.
  void import('../../plugins/cedarloom/skills/workflow/config.mts').then(({ FEATURES }) => {
    for (const error of featureErrors(JSON.parse(readFileSync(`${root}/${schema}`, 'utf8')), FEATURES)) {
      console.log(`::error::${schema}: ${error}, as FEATURES in skills/workflow/config.mts gives it`);
      process.exitCode = 1;
    }
  });
}
