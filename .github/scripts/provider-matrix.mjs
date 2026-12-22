// Writes the support matrix of docs/providers/matrix.md from the repository and issue provider declarations: each provider's
// operations as the registry makes them, its supportedEvents, whether the guard covers it, and its support entries
// (packages/providers/src/registry.mts Support). A row a provider declares nothing for is native; a declaration for a row that does not exist, an
// unsupported event without one, or a provider whose operations differ from GitHub's fails.
// Usage: node .github/scripts/provider-matrix.mjs [--check | --summary]   (--check: exit 1 when the page differs; --summary: counts)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { isMain } from './main.mjs';
import { hosted } from '../../packages/providers/src/registry.mts';
import { names } from '../../packages/contracts/src/names.mts';
import { TRIGGER_EVENTS } from '../../packages/contracts/src/trigger-events.mts';
import { ISSUE_FEATURES, ISSUE_PROVIDERS } from '../../packages/contracts/src/tracker.mts';
import { BRANCH_RULES, REPOSITORY_FEATURES, REPOSITORY_PROVIDERS } from '../../packages/contracts/src/tracker.mts';
import { githubLinks } from '../../packages/providers/src/tracker/github/repository.mts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PAGE = 'docs/providers/matrix.md';
const START = '<!-- generated:provider-matrix -->';
const END = '<!-- /generated:provider-matrix -->';
const ISSUES = 'https://github.com/CedarLoom/cedarloom/issues/';
const TITLES = { github: 'GitHub', linear: 'Linear', jira: 'Jira', gitlab: 'GitLab', gitea: 'Gitea', forgejo: 'Forgejo', azure: 'Azure DevOps' };
const LEVELS = { native: 'native', emulated: 'emulated', host: 'host lacks', unbuilt: 'not built', none: 'n/a' };
const CAPABILITIES = {
  repository: { title: 'Repository providers', declared: REPOSITORY_PROVIDERS, features: REPOSITORY_FEATURES, rules: BRANCH_RULES, skip: Object.keys(githubLinks) },
  issues: { title: 'Issue providers', declared: ISSUE_PROVIDERS, features: ISSUE_FEATURES, rules: {}, skip: [] },
};
const GUARD = 'The guard refuses its owner steps, so the watcher starts workers on it';

// A provider's operation names, made over a runner that refuses every call: making one calls nothing.
function operations(capability, name) {
  const refuse = () => { throw new Error('no call'); };
  const pick = { repository: 'github', issues: 'github', [capability]: name };
  return Object.keys(hosted(pick, { repository: refuse, issues: refuse })[capability]).filter((k) => !CAPABILITIES[capability].skip.includes(k)).sort();
}

// The matrix of a capability: its providers, its row groups, each row's cell per provider; and the errors of its declarations.
function matrix(capability) {
  const { declared, features, rules } = CAPABILITIES[capability];
  const providers = names(capability);
  const errors = [];
  const ops = operations(capability, providers[0]);
  for (const p of providers) if (operations(capability, p).join() !== ops.join()) errors.push(`${capability} ${p}: its operations differ from ${providers[0]}'s`);
  const events = Object.entries(TRIGGER_EVENTS).filter(([, e]) => e.capability === capability).map(([k]) => k);
  const groups = [
    { title: 'Operations', rows: ops.map((k) => ({ key: k, label: `\`${k}\`` })) },
    { title: 'Trigger events', rows: events.map((k) => ({ key: k, label: `\`${k}\`` })) },
    { title: 'Features', rows: [{ key: 'guard', label: GUARD }, ...Object.entries(features).map(([k, label]) => ({ key: k, label }))] },
    { title: 'Branch rules', rows: Object.entries(rules).map(([k, label]) => ({ key: k, label })) },
  ].filter((g) => g.rows.length);
  const keys = new Set(groups.flatMap((g) => g.rows.map((r) => r.key)));
  const cell = (p, key) => {
    const d = declared[p];
    const own = Object.hasOwn(d.support, key) ? d.support[key] : undefined;
    if (events.includes(key)) {
      const reported = d.supportedEvents.includes(key);
      if (reported && own) errors.push(`${capability} ${p}: ${key} is in supportedEvents and declared ${own.level}`);
      if (!reported && !own) errors.push(`${capability} ${p}: ${key} is not in supportedEvents and has no support entry`);
      return reported ? { level: 'native' } : own ?? { level: 'unbuilt', note: '' };
    }
    if (key === 'guard') return d.guarded ? { level: 'native' } : { level: 'unbuilt', note: 'the watcher starts no worker on it' };
    if (key === 'selfHosted' && !own) return { level: 'native', note: `\`${d.env.host}\`` };
    return own ?? { level: 'native' };
  };
  for (const p of providers) for (const key of Object.keys(declared[p].support)) if (!keys.has(key)) errors.push(`${capability} ${p}: support names ${key}, which is no row`);
  for (const p of providers) for (const [key, s] of Object.entries(declared[p].support)) if (s.level === 'unbuilt' && !s.issue) errors.push(`${capability} ${p}: ${key} is not built and names no issue`);
  return { providers, groups: groups.map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, cells: providers.map((p) => cell(p, r.key)) })) })), errors };
}

// Each provider's count of cells by level.
function counts(m) {
  return m.providers.map((p, i) => {
    const c = { native: 0, emulated: 0, host: 0, unbuilt: 0, none: 0 };
    for (const g of m.groups) for (const r of g.rows) c[r.cells[i].level]++;
    return [p, c];
  });
}

const row = (cells) => `| ${cells.join(' | ')} |`;
const issue = (n) => `[#${n}](${ISSUES}${n})`;
// A native cell carries its note; another links its issue, and its note goes below the table.
const text = (s) => (s.level === 'native' ? `native${s.note ? `, ${s.note}` : ''}` : `${LEVELS[s.level]}${s.issue ? ` (${issue(s.issue)})` : ''}`);
// The notes of a row group, one line for each row, level, note and issue, naming its providers each with its source.
function notes(providers, rows) {
  const lines = new Map();
  for (const r of rows) r.cells.forEach((s, i) => {
    if (s.level === 'native') return;
    const key = JSON.stringify([r.label, s.level, s.note, s.issue]);
    const at = `${TITLES[providers[i]]}${s.source ? ` ([docs](${s.source}))` : ''}`;
    lines.set(key, [...(lines.get(key) ?? []), at]);
  });
  return [...lines].map(([key, at]) => {
    const [label, level, note, n] = JSON.parse(key);
    return `- ${label} on ${at.join(', ')}: ${LEVELS[level]}, ${note}${n ? `, ${issue(n)}` : ''}.`;
  });
}

function render() {
  const out = [];
  for (const capability of Object.keys(CAPABILITIES)) {
    const m = matrix(capability);
    const head = m.providers.map((p) => TITLES[p]);
    out.push(`## ${CAPABILITIES[capability].title}`, '', row(['Cells', ...head]), row(['---', ...head.map(() => '---')]));
    const tally = counts(m);
    for (const level of Object.keys(LEVELS)) out.push(row([LEVELS[level], ...tally.map(([, c]) => String(c[level]))]));
    for (const g of m.groups) {
      out.push('', `### ${CAPABILITIES[capability].title.split(' ')[0]} ${g.title.toLowerCase()}`, '', row([g.title.replace(/s$/, ''), ...head]), row(['---', ...head.map(() => '---')]));
      for (const r of g.rows) out.push(row([r.label, ...r.cells.map(text)]));
      const below = notes(m.providers, g.rows);
      if (below.length) out.push('', ...below);
    }
    out.push('');
  }
  return out.join('\n').trimEnd();
}

function errors() {
  return Object.keys(CAPABILITIES).flatMap((c) => matrix(c).errors);
}

if (isMain(import.meta.url)) {
  const { values } = parseArgs({ options: { summary: { type: 'boolean' }, check: { type: 'boolean' } } });
  const found = errors();
  if (found.length) { console.error(found.join('\n')); process.exit(1); }
  if (values.summary) {
    for (const c of Object.keys(CAPABILITIES)) for (const [p, n] of counts(matrix(c))) console.log(`${c} ${p}: ${Object.entries(n).map(([k, v]) => `${LEVELS[k]} ${v}`).join(', ')}`);
    process.exit(0);
  }
  const path = resolve(root, PAGE);
  const page = readFileSync(path, 'utf8');
  const a = page.indexOf(START);
  const b = page.indexOf(END);
  if (a < 0 || b < a) throw new Error(`${PAGE} needs ${START} and ${END}`);
  const next = `${page.slice(0, a + START.length)}\n${render()}\n${page.slice(b)}`;
  if (values.check) {
    if (next !== page) { console.error(`${PAGE} is stale: node .github/scripts/provider-matrix.mjs`); process.exit(1); }
  } else writeFileSync(path, next);
}
