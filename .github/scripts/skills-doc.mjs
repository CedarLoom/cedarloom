// Writes the skill table of docs/skills.md from the SKILL.md front matter of the plugins' skills, what each risk class means in the spec
// skill's risk-classes.md from packages/shared/src/ranks.mts, and the config's generated files: the
// cedarloom.json schema with its copies and the validators (skills-doc-config.mjs). Checks the shipped flow templates against their
// schema, and the schema's features against the config loader's list: the features a project config may set, those that call no
// model, with their defaults.
// Usage: node .github/scripts/skills-doc.mjs [--check]   (--check: exit 1 when a file differs)
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';
import { flag, frontMatter } from '../../packages/shared/src/front-matter.mts';
import { RISK_MEANS } from '../../packages/shared/src/ranks.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const START = '<!-- generated:skills -->';
const END = '<!-- /generated:skills -->';

const row = (cells) => `| ${cells.join(' | ')} |`;
// A value's text, empty for a value that is none.
const yamlText = (v) => (typeof v === 'string' ? v : '');

// A description is what the skill does, then its trigger: the sentence that starts with "Use when", "Use before" or "Use for"
// after a period, and all text after it. The model's listing, the / menu and docs/skills.md show both. A user-only skill may do
// without the trigger: no model reads its description to decide.
const TRIGGER = /\.\s+(?=Use (?:when|before|for)\b)/;
/** @param {string} description */
export function splitDescription(description) {
  const at = TRIGGER.exec(description);
  return at ? { purpose: description.slice(0, at.index + 1), when: description.slice(at.index + at[0].length) } : undefined;
}

// One skill's row fields.
/** @param {string} text @param {string} plugin */
export function skillEntry(text, plugin) {
  const fm = frontMatter(text);
  const name = typeof fm?.name === 'string' ? fm.name : undefined;
  const metadata = fm?.metadata ?? {};
  const writes = yamlText(metadata.writes);
  if (!name || !fm.description || !writes) throw new Error(`${name ?? 'a skill'}: front matter needs name, description and metadata.writes`);
  const parts = splitDescription(yamlText(fm.description));
  const user = flag(fm, 'disable-model-invocation') === true;
  if (!parts && !user) throw new Error(`${name}: the description needs, after what the skill does, a sentence that starts with "Use when", "Use before" or "Use for"`);
  const { purpose, when } = parts ?? { purpose: fm.description, when: 'When you start it.' };
  const agents = ` (Codex \`$${plugin}:${name}\`, Antigravity \`/${name}\`, OpenCode \`@${plugin}-${name}\`, Copilot CLI \`/${name}\`)`;
  // The bare form first; the skill lint keeps it free of built-in commands, and the namespaced form starts the skill too.
  const slash = `\`/${name}\` or \`/${plugin}:${name}\``;
  // `user-invocable: false` hides the skill from the / menu: only the agent starts it.
  const start = user ? `you: ${slash}${agents}` : flag(fm, 'user-invocable') === false ? 'the agent' : `the agent, or you with ${slash}${agents}`;
  return { name, plugin, purpose, start, when, writes };
}

function render(skills) {
  const out = [row(['Skill', 'What it is for', 'Started by', 'When it runs', 'What it writes']), row(['---', '---', '---', '---', '---'])];
  for (const s of skills) out.push(row([`[${s.name}](../plugins/${s.plugin}/skills/${s.name}/SKILL.md)`, s.purpose, s.start, s.when, s.writes]));
  return out.join('\n');
}

function update(page, skills) {
  const a = page.indexOf(START);
  const b = page.indexOf(END);
  if (a < 0 || b < a) throw new Error(`docs/skills.md needs ${START} and ${END}`);
  return `${page.slice(0, a + START.length)}\n${render(skills)}\n${page.slice(b)}`;
}

// The errors of the schema's features against the loader's FEATURES: each feature a project config may set, with its default, and no other.
export function featureErrors(schema, features) {
  const props = schema.properties?.features?.properties ?? {};
  const want = Object.entries(features).filter(([, f]) => !f.model && !f.userOnly);
  return [
    ...Object.keys(props).filter((k) => !want.some(([w]) => w === k)).map((k) => `features.${k}: not a feature a project config may set`),
    ...want.map(([k, f]) => (!props[k] ? `features.${k}: missing` : props[k].default !== f.default ? `features.${k}: needs default ${f.default}` : '')).filter(Boolean),
  ];
}

/** @public Every plugin's skills in one table, sorted by name. site/skills-plugin.ts imports it by a computed path. */
export function sources() {
  const plugins = readdirSync(`${root}/plugins`).sort();
  return plugins.filter((p) => existsSync(`${root}/plugins/${p}/skills`))
    .flatMap((p) => readdirSync(`${root}/plugins/${p}/skills`).map((n) => skillEntry(readFileSync(`${root}/plugins/${p}/skills/${n}/SKILL.md`, 'utf8'), p)))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// What each class means, in the list under "## Classes": its line up to the example in brackets; text after that is the skill's own.
const RISK_CLASSES = 'plugins/cedarloom-skills/skills/spec/references/risk-classes.md';
/** @param {string} page */
function riskClasses(page) {
  return Object.entries(RISK_MEANS).reduce((text, [risk, { means, example }]) => {
    const line = new RegExp(`^- \\*\\*${risk}\\*\\*: [^\\n(]*\\([^)\\n]*\\)`, 'im');
    if (!line.test(text)) throw new Error(`${RISK_CLASSES} needs the line of the class ${risk}: - **${risk}**: <means> (<example>)`);
    return text.replace(line, () => `- **${risk[0].toUpperCase()}${risk.slice(1)}**: ${means.replace(/\.$/, '')} (${example})`);
  }, page);
}

const VALIDATORS = `${root}/packages/config/src/validators.mts`;
async function main() {
  const { values: { check } } = parseArgs({ options: { check: { type: 'boolean' } } });
  const fail = (text) => { console.log(`::error::${text}`); process.exitCode = 1; };
  // A missing copy reads as empty: --check then fails and the write creates it.
  const textOf = (file) => { try { return readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; return ''; } };
  // The loader imports the validators this script writes: an empty module first, so a missing or broken one never keeps it from running.
  // A run that fails before it writes them puts the former ones back.
  if (!check) {
    const former = textOf(VALIDATORS), none = 'export const validators = {};\n';
    writeFileSync(VALIDATORS, none);
    process.once('exit', () => { if (former && textOf(VALIDATORS) === none) writeFileSync(VALIDATORS, former); });
  }
  // Imported here, so the site, which imports sources from this file, loads no loader.
  const { configErrors, configFiles } = await import('./skills-doc-config.mjs');
  /** @type {[string, string, () => string][]} */
  const table = [['docs/skills.md', 'the skill front matter', () => update(textOf(`${root}/docs/skills.md`), sources())],
    [RISK_CLASSES, 'packages/shared/src/ranks.mts', () => riskClasses(textOf(`${root}/${RISK_CLASSES}`))]];
  for (const [name, source, made] of [...table, ...configFiles()]) {
    const file = `${root}/${name}`, next = made();
    if (!check) {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, next);
    } else if (next !== textOf(file)) fail(`${name} differs from ${source}: run node .github/scripts/skills-doc.mjs`);
  }
  configErrors().forEach(fail);
}
// No top-level await, which does not parse once the site's loader (jiti) compiles this file to CommonJS. A rejection ends the process
// with status 1, as Node.js does.
if (isMain(import.meta.url)) void main();
