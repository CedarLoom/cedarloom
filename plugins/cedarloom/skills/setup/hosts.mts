// Usage: node hosts.mts <agent>... (the selected agents: claude, codex, antigravity)
// Prints the hosts on this machine (version, account switcher, room now) and the model roles setup proposes, then, after "models:",
// the models section to write into the machine config as JSON: the roles it already sets and those that gained a fallback. Each
// role keeps its candidates, and a role that starts on Claude gains one fallback on another selected host whose model list reads:
// Claude's account limits are what a fallback covers. It reads no sign-in: cswap's accounts are counted by number, never by address.
// A machine config the loader refuses: the hosts, then its errors, and exit 1.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { program } from '../../hooks/git-program.mts';
import { counted, LINE_5H, LINE_7D } from '../coordinate/account-usage.mts';
import { parseCswap } from '../coordinate/host-usage.mts';
import { EFFORTS, listedModels, MODELS, resolveConfig } from '../workflow/config.mts';

type Candidate = { host: string; model: string; effort?: string };
type Reviewer = Candidate[] | { command: string };
type Models = { build: Candidate[]; review: Reviewer[]; light: Candidate[] };
// The model names of each other host whose list reads.
type Lists = { codex?: string[]; antigravity?: string[] };

const described = (c: Candidate) => [c.host, c.model, c.effort].filter(Boolean).join(' ');
const plain = ({ host, model, effort }: { host: string; model: string; effort?: string | undefined }): Candidate => (effort === undefined ? { host, model } : { host, model, effort });

// The listed model of a family whose effort suffix is the nearest at or above effort, else the family's highest.
function nearest(list: string[], prefix: string, effort: string | undefined): string | undefined {
  const ranked = list.filter((m) => m.startsWith(prefix)).map((m) => ({ m, e: EFFORTS.indexOf(m.slice(m.lastIndexOf('-') + 1)) })).filter(({ e }) => e >= 0).sort((a, b) => a.e - b.e);
  return (ranked.find(({ e }) => e >= EFFORTS.indexOf(effort ?? '')) ?? ranked.at(-1))?.m;
}

// One fallback for a Claude candidate: on Antigravity the same Claude model, else the strongest one below it, and a Gemini model for
// light; else Codex's first listed model.
// shortcut: Codex's first listed model stands for the closest one; rank Codex models once a role needs a specific one.
function fallback(c: Candidate, role: keyof Models, lists: Lists): Candidate | undefined {
  const families = role === 'light' ? ['gemini-'] : MODELS.slice(0, MODELS.indexOf(c.model) + 1).reverse().map((m) => `claude-${m}-`);
  for (const prefix of families) {
    const model = nearest(lists.antigravity ?? [], prefix, c.effort);
    if (model) return { host: 'antigravity', model };
  }
  const codex = lists.codex?.[0];
  return codex ? plain({ host: 'codex', model: codex, effort: c.effort === 'max' ? 'xhigh' : c.effort }) : undefined;
}

// A list that starts on Claude and has no candidate on another readable host gains that host's fallback.
function withFallback(list: Candidate[], role: keyof Models, lists: Lists): Candidate[] {
  const [first] = list;
  if (first?.host !== 'claude' || list.some((c) => c.host in lists)) return list;
  const extra = fallback(first, role, lists);
  return extra ? [...list, extra] : list;
}

// The proposed roles: build, light and the first candidate-list reviewer each gain a fallback; command reviewers stay.
export function propose(current: Models, lists: Lists): Models {
  const first = current.review.findIndex(Array.isArray);
  const review = (r: Reviewer, i: number) => {
    if (i !== first || !Array.isArray(r)) return r;
    const added = withFallback(r, 'review', lists);
    // A reviewer equal to another one merges with it on reload, so the fallback stays out.
    return current.review.some((s) => JSON.stringify(s) === JSON.stringify(added)) ? r : added;
  };
  return {
    build: withFallback(current.build, 'build', lists),
    review: current.review.map(review),
    light: withFallback(current.light, 'light', lists),
  };
}

// cswap's room now among all its accounts: the ones with a fresh reading, on, under both switch lines, and per model group the ones
// under the 7-day line.
export function cswapRoom(text: string): { accounts: number; room: string[] } {
  const accounts = parseCswap(text);
  const on = counted(accounts).filter((a) => !a.disabled);
  const room = [`${on.filter((a) => (a.five?.pct ?? 100) < LINE_5H && (a.seven?.pct ?? 100) < LINE_7D).length} of ${accounts.length} under the lines`];
  for (const group of [...new Set(on.flatMap((a) => Object.keys(a.models)))]) room.push(`${group} ${on.filter((a) => (a.models[group]?.seven?.pct ?? 100) < LINE_7D).length} of ${accounts.length} under the line`);
  return { accounts: accounts.length, room };
}

// HOME for cswap's accounts, PATH for a program started through /usr/bin/env.
const output = (file: string, args: string[]) =>
  execFileSync(file, args, { encoding: 'utf8', env: { HOME: homedir(), PATH: process.env['PATH'] ?? '' }, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });

const version = (file: string) => {
  try { return /\d+(?:\.\d+)+/.exec(output(file, ['--version']))?.[0] ?? 'unknown'; } catch { return 'unknown'; }
};

// room is unknown where no usage reader exists for the host yet.
function hostRow(host: 'claude' | 'codex' | 'antigravity', file: string) {
  const row = { host, version: version(file), switcher: 'none', room: ['unknown'] };
  const switcher = host === 'claude' ? 'cswap' : host === 'codex' ? 'codex-auth' : undefined;
  const found = switcher && program(switcher);
  if (!found) return row;
  if (switcher === 'codex-auth') return { ...row, switcher: 'codex-auth, accounts not read' };
  try {
    const { accounts, room } = cswapRoom(output(found, ['list', '--json']));
    return { ...row, switcher: `cswap, ${accounts} accounts`, room };
  } catch {
    return { ...row, switcher: 'cswap, accounts not read' };
  }
}

// The derived verifier, by the loader itself from the proposal alone, which also checks the proposal.
function verifierOf(models: Models): string {
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-setup-'));
  try {
    mkdirSync(join(folder, 'cedarloom'));
    writeFileSync(join(folder, 'cedarloom', 'cedarloom.json'), JSON.stringify({ models }));
    return described(resolveConfig({ project: null, env: { XDG_CONFIG_HOME: folder }, skipCommitted: true }).verifier);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function main() {
  const bins = { claude: 'claude', codex: 'codex', antigravity: 'agy' } as const;
  const selected = process.argv.slice(2);
  const unknown = selected.filter((a) => !(a in bins));
  if (!selected.length || unknown.length) throw new Error(`usage: node hosts.mts <agent>..., each of ${Object.keys(bins).join(', ')}${unknown.length ? `; unknown: ${unknown.join(', ')}` : ''}`);
  const lists: Lists = {};
  const unread: string[] = [];
  const lines = ['CedarLoom setup: hosts on this machine', '', ` ${'host'.padEnd(12)}${'version'.padEnd(10)}${'switcher'.padEnd(30)}room now`];
  for (const host of ['claude', 'codex', 'antigravity'] as const) {
    const file = program(bins[host]);
    if (!file) continue;
    const r = hostRow(host, file);
    r.room.forEach((room, i) => lines.push(i ? ` ${''.padEnd(52)}${room}` : ` ${r.host.padEnd(12)}${r.version.padEnd(10)}${r.switcher.padEnd(30)}${room}`));
    if (host === 'claude' || !selected.includes(host)) continue;
    const names = listedModels(host, process.env);
    if (names) lists[host] = names;
    else unread.push(host);
  }
  // The table comes first, so a refused machine config still shows the hosts.
  console.log(lines.join('\n'));
  lines.length = 0;
  // The machine layer over the defaults: the roles setup writes, without a repository's layers.
  const resolved = resolveConfig({ project: null, skipCommitted: true }).models;
  const current: Models = {
    build: resolved.build.candidates.map(plain),
    review: resolved.review.map((r) => ('command' in r ? { command: r.command } : r.candidates.map(plain))),
    light: resolved.light.candidates.map(plain),
  };
  const models = propose(current, lists);
  // A role the machine config leaves to the defaults stays unwritten unless it changes, so later defaults still reach it.
  const set = { build: resolved.build.layer !== 'default', review: resolved.review.some((r) => r.layer !== 'default'), light: resolved.light.layer !== 'default' };
  const written = Object.fromEntries((Object.keys(models) as (keyof Models)[]).filter((role) => set[role] || JSON.stringify(models[role]) !== JSON.stringify(current[role])).map((role) => [role, models[role]]));

  lines.push('', 'Proposed roles (first with room wins)');
  const list = (role: string, cs: Candidate[]) => cs.forEach((c, i) => lines.push(` ${(i ? '' : role).padEnd(10)}${i + 1} ${described(c)}`));
  list('build', models.build);
  models.review.forEach((r, i) => {
    const head = ` ${(i ? '' : 'review').padEnd(10)}reviewer ${i + 1}: `;
    if (!Array.isArray(r)) lines.push(`${head}command ${r.command} (kept)`);
    else r.forEach((c, j) => lines.push(j ? `${''.padEnd(head.length)}> ${described(c)}` : `${head}${described(c)}`));
  });
  list('light', models.light);
  lines.push(` ${'verifier'.padEnd(10)}${verifierOf(models)} (derived)`);
  if (unread.length) lines.push('', `Not proposed: ${unread.join(', ')} (no model list read).`);
  lines.push('', Object.keys(written).length ? `models:\n${JSON.stringify(written, null, 2)}` : 'models: unchanged');
  console.log(lines.join('\n'));
}

// Compared as real paths, so the script also runs through a symlinked folder.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  try {
    main();
  } catch (error) {
    // A machine config the loader refuses: its errors, for the owner to fix before setup proposes roles.
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
