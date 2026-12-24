// Writes the rule table of docs/plugins/guard.md from the rules guard list prints. docs-check.mjs fails where the table is stale.
// Usage: node .github/scripts/guard-doc.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { ruleRows } from '../../packages/guard/src/rules.mts';
import { isMain } from './main.mjs';

const PAGE = new URL('../../docs/plugins/guard.md', import.meta.url);
const START = '<!-- generated:guard-rules -->', END = '<!-- /generated:guard-rules -->';

/** The page with the table of today's rules. @param {string} page */
export async function withRules(page) {
  const a = page.indexOf(START), b = page.indexOf(END);
  if (a < 0 || b < a) throw new Error(`docs/plugins/guard.md needs ${START} and ${END}`);
  const line = (cells) => `| ${cells.map((c) => c.replaceAll('|', '\\|').replaceAll('<', '&lt;')).join(' | ')} |`;
  const rows = (await ruleRows()).map((r) => line([`\`${r.id}\``, r.provider, r.match.map((m) => m.check).join('; ') + (r.logs ? `. Logged: ${r.logs}` : ''), r.row ? `\`actions.${r.row}\`` : r.state === 'locked' ? 'none, locked' : 'none']));
  return `${page.slice(0, a + START.length)}\n${[line(['Rule', 'Provider', 'What it matches', 'Setting that passes it']), '| --- | --- | --- | --- |', ...rows].join('\n')}\n${page.slice(b)}`;
}

if (isMain(import.meta.url)) writeFileSync(PAGE, await withRules(readFileSync(PAGE, 'utf8')));
