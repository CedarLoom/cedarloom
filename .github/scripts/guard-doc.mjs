// Writes the tables of docs/plugins/guard.md: the rules guard list prints, and the MCP tools the guard knows. docs-check.mjs fails where one is stale.
// Usage: node .github/scripts/guard-doc.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { KNOWN_TOOLS } from '../../packages/guard/src/mcp-tools.mts';
import { exampleText, ruleRows } from '../../packages/guard/src/rules.mts';
import { isMain } from './main.mjs';

const PAGE = new URL('../../docs/plugins/guard.md', import.meta.url);
const cells = (list) => `| ${list.map((c) => c.replaceAll('|', '\\|').replace(/`[^`]*`|</g, (m) => (m === '<' ? '&lt;' : m))).join(' | ')} |`;
const code = (names) => names.map((name) => `\`${name}\``).join(', ');

/** The page with rows between the marks of the table name. */
function withTable(page, name, rows) {
  const start = `<!-- generated:${name} -->`, end = `<!-- /generated:${name} -->`, a = page.indexOf(start), b = page.indexOf(end);
  if (a < 0 || b < a) throw new Error(`docs/plugins/guard.md needs ${start} and ${end}`);
  return `${page.slice(0, a + start.length)}\n${rows.join('\n')}\n${page.slice(b)}`;
}
/** The known tools, one row for those of a server whose inputs are the same. */
function toolRows() {
  return KNOWN_TOOLS.flatMap(({ server, tools }) => [...Map.groupBy(Object.entries(tools), ([, inputs]) => JSON.stringify(inputs)).values()].map((alike) => {
    const [, { command = [], folder = [], path = [], reads }] = alike[0];
    return cells([server, code(alike.map(([tool]) => tool)), reads ? 'only reads' : code(command) || '-', code(folder) || '-', code(path) || '-']);
  }));
}

/** The page with the tables of today's rules and tools. @param {string} page */
export async function withRules(page) {
  const rows = (await ruleRows()).map((r) => cells([`\`${r.id}\``, r.provider, r.match[0].check + (r.logs ? `. Logged: ${r.logs}` : ''), r.row ? `\`autonomy.actions.${r.row}\`` : r.state === 'locked' ? 'none, locked' : r.action === 'allow' ? 'none needed, it passes as shipped' : 'none', r.examples.refused.length ? `\`${exampleText(r.examples.refused[0])}\`` : 'none']));
  const rules = withTable(page, 'guard-rules', [cells(['Rule', 'Provider', 'What it matches', 'Setting that passes it', 'Refused, for example']), '| --- | --- | --- | --- | --- |', ...rows]);
  return withTable(rules, 'guard-tools', [cells(['Server', 'Tools', 'Command', 'Folder', 'Files it writes']), '| --- | --- | --- | --- | --- |', ...toolRows()]);
}

if (isMain(import.meta.url)) writeFileSync(PAGE, await withRules(readFileSync(PAGE, 'utf8')));
