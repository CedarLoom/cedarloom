// Writes the skill table of docs/skills.md from the SKILL.md front matter of the plugins' skills, the site's copy of the cedarloom.json schema from the plugin's,
// and each marked copy under plugins/cl-skills/skills/*/ from the source its first line names.
// Usage: node .github/scripts/skills-doc.mjs [--check]   (--check: exit 1 when a file differs)
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';
import { BUILT_IN, flag, frontMatter } from './skill-lint.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const START = '<!-- generated:skills -->';
const END = '<!-- /generated:skills -->';

const row = (cells) => `| ${cells.join(' | ')} |`;
const unquote = (v) => (v ?? '').replace(/^"(.*)"$/, '$1');

// One skill's row fields; the "when" comes from `metadata.when`, else from the description after its first sentence.
export function skillEntry(text, plugin) {
  const fm = frontMatter(text);
  const name = fm?.name;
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
  // `metadata.codex: "false"` marks a skill that runs only in Claude Code.
  const codex = unquote(metadata.codex) === 'false' ? '' : ` (Codex \`$${plugin}:${name}\`)`;
  // The bare form starts the skill too, unless a built-in command takes its name.
  const slash = `\`/${plugin}:${name}\`${BUILT_IN.has(name) ? '' : ` or \`/${name}\``}`;
  // `user-invocable: false` hides the skill from the / menu: only the agent starts it.
  const start = user ? `you: ${slash}${codex}` : flag(fm, 'user-invocable') === false ? 'the agent' : `the agent, or you with ${slash}`;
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

// A cl-skills guide that another plugin's skill also needs: its first line names the one source, and the rest is that source.
// A near-miss marker (no colon, a leading BOM) still counts, so the check reports it instead of skipping the file.
const COPY = /^\uFEFF?<!-- copy of (\S+?):?\s/;
const marker = (source) => `<!-- copy of ${source}: edit the source, then run node .github/scripts/skills-doc.mjs -->`;

// The marked Markdown copies of the cl-skills skills, each with the repository path of its source.
function copies() {
  const dir = `${root}/plugins/cl-skills/skills`;
  if (!existsSync(dir)) return [];
  // A link at the folder or above it would send the writes into its target, which the per-entry check below cannot see.
  if (realpathSync(dir) !== `${realpathSync(root)}/plugins/cl-skills/skills`) throw new Error('plugins/cl-skills/skills or a folder above it is a symbolic link: keep plain directories');
  return readdirSync(dir, { recursive: true }).sort().flatMap((f) => {
    const file = `plugins/cl-skills/skills/${f}`;
    // The write follows a link, which could overwrite a file outside cl-skills.
    if (lstatSync(`${root}/${file}`).isSymbolicLink()) throw new Error(`${file} is a symbolic link: keep plain files under plugins/cl-skills/skills`);
    if (!f.endsWith('.md')) return [];
    const source = COPY.exec(readFileSync(`${root}/${file}`, 'utf8'))?.[1];
    if (!source) return [];
    if (!resolve(root, source).startsWith(`${root}/plugins/`)) throw new Error(`${file}: the copy marker names ${source}, which is outside plugins/`);
    return [{ file, source }];
  });
}

// A relative link in a copied source resolves next to the copy, where its target is missing or a different file.
// Fenced blocks and code spans are examples, not links.
const relativeLinks = (text) => [...text.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '').replace(/(?<!\\)(`+)[^\n]*?\1/g, '').matchAll(/\]\(\s*<?([^)\s>]+)|^\s*\[[^\]]+\]:\s*<?([^\s>]+)/gm)]
  .map((m) => m[1] ?? m[2]).filter((target) => !/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(target));

// Every plugin's skills in one table, sorted by name.
export function sources() {
  const plugins = readdirSync(`${root}/plugins`).sort();
  return plugins.filter((p) => existsSync(`${root}/plugins/${p}/skills`))
    .flatMap((p) => readdirSync(`${root}/plugins/${p}/skills`).map((n) => skillEntry(readFileSync(`${root}/plugins/${p}/skills/${n}/SKILL.md`, 'utf8'), p)))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

if (isMain(import.meta.url)) {
  // The site serves its copy at the URL a cedarloom.json names in "$schema"; the plugin validates against its own.
  const files = [
    ['docs/skills.md', 'the skill front matter', (page) => update(page, sources())],
    ['site/static/schema/cedarloom.json', 'plugins/cl-orchestration/skills/coordinate/cedarloom.schema.json', () => readFileSync(`${root}/plugins/cl-orchestration/skills/coordinate/cedarloom.schema.json`, 'utf8')],
  ];
  for (const { file, source } of copies()) {
    const text = readFileSync(`${root}/${source}`, 'utf8');
    files.push([file, source, () => `${marker(source)}\n${text}`]);
    const links = relativeLinks(text);
    if (links.length) {
      console.log(`::error::${source} has a copy in ${file} and holds relative links (${links.join(', ')}): link with full URLs`);
      process.exitCode = 1;
    }
  }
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
}
