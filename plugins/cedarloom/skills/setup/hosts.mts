// Usage: node hosts.mts <agent>... (the selected agents: claude, codex, antigravity, opencode)
// Prints the hosts on this machine (version, account switcher, room now) and the model roles setup proposes in each mode, then, after
// "balanced:" and "strict:", the keys to write into the user config as JSON: the roles it already sets and those that changed.
// Balanced names each role by its grade, whose row runs on each proposed host; strict names each role by a candidate list that gains the
// grade's row on each proposed host it lacks. The proposed hosts are Claude and each other selected host whose model list reads and
// holds every model of its grade rows; OpenCode has no list, so setup proposes no roles on it. It reads no sign-in: cswap's accounts are counted by number, never by address.
// A user config the loader refuses: the hosts, then its errors, and exit 1.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { program } from '../../hooks/git-program.mts';
import { counted } from '../../watcher/account-usage.mts';
import { parseCswap, parseCswapConfig, type Account } from '../../watcher/host-usage.mts';
import { GRADES, listedModels, rank, resolveConfig } from '../workflow/config.mts';

// size and bench: a build candidate for the issues of one size, with the bench run that chose it.
type Candidate = { host: string; model: string; effort?: string; size?: string; bench?: string };
type Grade = (typeof GRADES)[number];
type Value = Grade | Candidate[];
type Reviewer = Value | { command: string };
// The monitor roles, each only where the user config sets it: an unset one runs as light.
const MONITOR_ROLES = ['judge', 'improve', 'analyze'] as const;
type Models = { build: Value; review: Reviewer[]; light: Value } & Partial<Record<(typeof MONITOR_ROLES)[number], Value>>;
type Table = Partial<Record<string, Record<Grade, { model: string; effort?: string }>>>;

const described = (c: Candidate) => [c.host, c.model, c.effort].filter(Boolean).join(' ');
const plain = ({ host, model, effort }: { host: string; model: string; effort?: string | undefined }): Candidate => (effort === undefined ? { host, model } : { host, model, effort });
const isGrade = (v: unknown): v is Grade => GRADES.includes(v as Grade);
const row = (host: string, grade: Grade, table: Table) => plain({ ...(table[host]?.[grade] as { model: string; effort?: string }), host });

// The weakest grade whose Claude row ranks at least the list's first Claude candidate without a size, so a list never moves to a
// weaker model; undefined where no grade does or the list names no such candidate.
function gradeOf(list: Candidate[], table: Table): Grade | undefined {
  const first = list.find((c) => c.host === 'claude' && c.size === undefined);
  return first && GRADES.find((g) => rank(row('claude', g, table)) >= rank(first));
}

// A role in each mode: balanced its grade (a list without one, with a candidate on a host outside hosts or with a size's candidate,
// stays), strict its list with its grade's row on each host its candidates without a size lack.
const balanced = (v: Value, hosts: string[], table: Table): Value => (isGrade(v) || v.some((c) => !hosts.includes(c.host) || c.size !== undefined) ? v : (gradeOf(v, table) ?? v));
function strict(v: Value, hosts: string[], table: Table): Candidate[] {
  const list = isGrade(v) ? [] : v;
  const grade = isGrade(v) ? v : gradeOf(v, table);
  return grade ? [...list, ...hosts.filter((h) => !list.some((c) => c.host === h && c.size === undefined)).map((h) => row(h, grade, table))] : list;
}

// The proposed roles of a mode; command reviewers stay, and a reviewer equal to an earlier one merges with it on reload, so it drops.
export function propose(current: Models, mode: 'balanced' | 'strict', hosts: string[], table: Table): Models {
  const one = (v: Value): Value => (mode === 'balanced' ? balanced(v, hosts, table) : strict(v, hosts, table));
  const review = current.review.map((r) => (isGrade(r) || Array.isArray(r) ? one(r) : r)).filter((r, i, all) => all.findIndex((s) => JSON.stringify(s) === JSON.stringify(r)) === i);
  const monitor = Object.fromEntries(MONITOR_ROLES.flatMap((role) => { const v = current[role]; return v === undefined ? [] : [[role, one(v)]]; }));
  return { build: one(current.build), review, light: one(current.light), ...monitor };
}

// cswap's room now among all its accounts (`cswap list --json`): the ones with a fresh reading, on, under both of their lines (`cswap
// config list --json` and their own threshold), and per model group the ones under their weekly line.
export function cswapRoom(listText: string, configText: string): { accounts: number; room: string[] } {
  const accounts = parseCswap(listText, parseCswapConfig(configText));
  const on = counted(accounts).filter((a) => !a.disabled);
  const weekly = (a: Account) => a.lines?.weekly ?? 0;
  const room = [`${on.filter((a) => (a.five?.pct ?? 100) < (a.lines?.fiveHour ?? 0) && (a.seven?.pct ?? 100) < weekly(a)).length} of ${accounts.length} under the lines`];
  for (const group of [...new Set(on.flatMap((a) => Object.keys(a.models)))]) room.push(`${group} ${on.filter((a) => (a.models[group]?.seven?.pct ?? 100) < weekly(a)).length} of ${accounts.length} under the line`);
  return { accounts: accounts.length, room };
}

// HOME for cswap's accounts, PATH for a program started through /usr/bin/env.
const output = (file: string, args: string[]) =>
  execFileSync(file, args, { encoding: 'utf8', env: { HOME: homedir(), PATH: process.env['PATH'] ?? '' }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });

const version = (file: string) => {
  try { return /\d+(?:\.\d+)+/.exec(output(file, ['--version']))?.[0] ?? 'unknown'; } catch { return 'unknown'; }
};

// room is unknown where no usage reader exists for the host yet.
function hostRow(host: 'claude' | 'codex' | 'antigravity' | 'opencode', file: string) {
  const row = { host, version: version(file), switcher: 'none', room: ['unknown'] };
  const switcher = host === 'claude' ? 'cswap' : host === 'codex' ? 'codex-auth' : undefined;
  const found = switcher && program(switcher);
  if (!found) return row;
  if (switcher === 'codex-auth') return { ...row, switcher: 'codex-auth, accounts not read' };
  try {
    const { accounts, room } = cswapRoom(output(found, ['list', '--json']), output(found, ['config', 'list', '--json']));
    return { ...row, switcher: `cswap, ${accounts} accounts`, room };
  } catch {
    return { ...row, switcher: 'cswap, accounts not read' };
  }
}

// The derived verifier, by the loader itself from the keys a mode writes over the grade table alone, which also checks them.
function verifierOf(doc: object, grades: Table): string {
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-setup-'));
  try {
    mkdirSync(join(folder, 'cedarloom'));
    writeFileSync(join(folder, 'cedarloom', 'cedarloom.json'), JSON.stringify({ ...doc, grades }));
    return described(resolveConfig({ project: null, env: { XDG_CONFIG_HOME: folder }, skipProject: true }).verifier);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function main() {
  const bins = { claude: 'claude', codex: 'codex', antigravity: 'agy', opencode: 'opencode' } as const;
  const selected = process.argv.slice(2);
  const unknown = selected.filter((a) => !(a in bins));
  if (!selected.length || unknown.length) throw new Error(`usage: node hosts.mts <agent>..., each of ${Object.keys(bins).join(', ')}${unknown.length ? `; unknown: ${unknown.join(', ')}` : ''}`);
  const others: { host: string; names: string[] | undefined }[] = [];
  const lines = ['CedarLoom setup: hosts on this machine', '', ` ${'host'.padEnd(12)}${'version'.padEnd(10)}${'switcher'.padEnd(30)}room now`];
  for (const host of ['claude', 'codex', 'antigravity', 'opencode'] as const) {
    const file = program(bins[host]);
    if (!file) continue;
    const r = hostRow(host, file);
    r.room.forEach((room, i) => lines.push(i ? ` ${''.padEnd(52)}${room}` : ` ${r.host.padEnd(12)}${r.version.padEnd(10)}${r.switcher.padEnd(30)}${room}`));
    if (host !== 'claude' && host !== 'opencode' && selected.includes(host)) others.push({ host, names: listedModels(host, process.env) });
  }
  // The table comes first, so a refused user config still shows the hosts.
  console.log(lines.join('\n'));
  lines.length = 0;
  // The user layer over the defaults: the roles setup writes, without a repository's layers.
  const config = resolveConfig({ project: null, skipProject: true });
  const { models: resolved, grades } = config;
  const value = (r: { grade?: Grade; candidates: Candidate[]; sized?: (Candidate & { size: string; bench: string })[] }): Value => r.grade ?? [...r.candidates.map(plain), ...(r.sized ?? []).map((c) => ({ ...plain(c), size: c.size, bench: c.bench }))];
  const monitor = Object.fromEntries(MONITOR_ROLES.flatMap((role) => (resolved[role].from ? [] : [[role, value(resolved[role])]])));
  const current: Models = { build: value(resolved.build), review: resolved.review.map((r) => ('command' in r ? { command: r.command } : value(r))), light: value(resolved.light), ...monitor };
  const notProposed: string[] = [];
  const proposable: string[] = [];
  for (const { host, names } of others) {
    const missing = GRADES.map((g) => grades[host as 'codex']?.[g]?.model ?? '').filter((m) => !names?.includes(m));
    if (!names) notProposed.push(`${host} (no model list read)`);
    else if (missing.length) notProposed.push(`${host} (lists no model ${missing.join(', ')} of its grade rows; set grades.${host} in the user config)`);
    else proposable.push(host);
  }
  if (selected.includes('opencode') && program('opencode') && !(config.hosts as string[]).includes('opencode')) notProposed.push('opencode (no model list read; set grades.opencode and hosts in the user config)');
  // The current hosts stay in their order, Codex and Antigravity only where proposable; OpenCode, on which setup proposes no roles, stays.
  const hosts = [...config.hosts.filter((h) => h === 'claude' || h === 'opencode' || proposable.includes(h)), ...proposable.filter((h) => !(config.hosts as string[]).includes(h))];
  for (const h of config.hosts) if (!hosts.includes(h)) notProposed.push(`${h} (leaves hosts: not selected, or its list does not hold its grade rows)`);
  // A role the user config leaves to the defaults stays unwritten unless it changes, so later defaults still reach it.
  const set: Partial<Record<keyof Models, boolean>> = { build: resolved.build.layer !== 'default', review: resolved.review.some((r) => r.layer !== 'default'), light: resolved.light.layer !== 'default', ...Object.fromEntries(Object.keys(monitor).map((role) => [role, true])) };
  const changed = (models: Models) => Object.fromEntries((Object.keys(models) as (keyof Models)[]).filter((role) => set[role] || JSON.stringify(models[role]) !== JSON.stringify(current[role])).map((role) => [role, models[role]]));
  const modes = (['balanced', 'strict'] as const).map((mode) => {
    const models = propose(current, mode, hosts, grades);
    const written = changed(models);
    // Only a grade reads hosts, so strict leaves them as they are.
    const withHosts = mode === 'balanced' && (hosts.length > 1 || config.hosts.length > 1);
    return { mode, models, doc: { ...(withHosts ? { hosts } : {}), ...(Object.keys(written).length ? { models: written } : {}) } };
  });

  const shown = (v: Value) => (isGrade(v) ? [`${v}: ${hosts.map((h) => described(row(h, v, grades))).join(', ')}`] : v.map((c, i) => `${i + 1} ${described(c)}`));
  for (const { mode, models, doc } of modes) {
    lines.push('', mode === 'balanced' ? `Proposed roles, balanced: each role a grade, its row on each host; a run goes to the host with the most room, the first host unless another leads by 10 points, ties in this order: ${hosts.join(', ')}` : 'Proposed roles, strict: each role a candidate list, first with room wins');
    const role = (name: string, v: Value) => shown(v).forEach((line, i) => lines.push(` ${(i ? '' : name).padEnd(10)}${line}`));
    role('build', models.build);
    models.review.forEach((r, i) => {
      const head = ` ${(i ? '' : 'review').padEnd(10)}reviewer ${i + 1}: `;
      if (!isGrade(r) && !Array.isArray(r)) lines.push(`${head}command ${r.command} (kept)`);
      else shown(r).forEach((line, j) => lines.push(`${j ? ''.padEnd(head.length) : head}${line}`));
    });
    role('light', models.light);
    for (const name of MONITOR_ROLES) { const v = models[name]; if (v !== undefined) role(name, v); }
    lines.push(` ${'verifier'.padEnd(10)}${verifierOf(doc, grades)} (derived)`);
  }
  if (notProposed.length) lines.push('', `Not proposed: ${notProposed.join('; ')}.`);
  for (const { mode, doc } of modes) lines.push('', Object.keys(doc).length ? `${mode}:\n${JSON.stringify(doc, null, 2)}` : `${mode}: unchanged`);
  console.log(lines.join('\n'));
}

// Compared as real paths, so the script also runs through a symlinked folder.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    main();
  } catch (error) {
    // A user config the loader refuses: its errors, for the owner to fix before setup proposes roles.
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
