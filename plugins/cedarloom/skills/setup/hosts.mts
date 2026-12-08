// Usage: node hosts.mts
// Prints the hosts on this machine (version, account switcher, room now) and the model roles setup proposes, then the proposed
// models section of the machine config as JSON. Each role keeps its candidates and gains one fallback on another host whose model
// list reads. It reads no sign-in: cswap's accounts are counted by number, never by address.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { program } from '../../hooks/git-program.mts';
import { LINE_5H, LINE_7D, parseCswap } from '../coordinate/account-usage.mts';
import { listedModels, resolveConfig } from '../workflow/config.mts';

type Candidate = { host: string; model: string; effort?: string };
type Reviewer = Candidate[] | { command: string };
export type Models = { build: Candidate[]; review: Reviewer[]; light: Candidate[] };
// The model names of each other host whose list reads.
export type Lists = { codex?: string[]; antigravity?: string[] };

const described = (c: Candidate) => [c.host, c.model, c.effort].filter(Boolean).join(' ');
const plain = ({ host, model, effort }: Candidate): Candidate => (effort === undefined ? { host, model } : { host, model, effort });

// One fallback for a Claude candidate: on Antigravity the same Claude model, for light a Gemini model, at the same effort where
// listed; else Codex's first listed model.
// shortcut: Codex's first listed model stands for the closest one; rank Codex models once a role needs a specific one.
function fallback(c: Candidate, role: keyof Models, lists: Lists): Candidate | undefined {
  const family = role === 'light' ? /^gemini-/ : new RegExp(`^claude-${c.model}-`);
  const fits = (lists.antigravity ?? []).filter((m) => family.test(m));
  const agy = fits.find((m) => m.endsWith(`-${c.effort}`)) ?? fits[0];
  if (agy) return { host: 'antigravity', model: agy };
  const codex = lists.codex?.[0];
  if (codex) return { host: 'codex', model: codex, effort: c.effort === 'max' ? 'xhigh' : (c.effort as string) };
  return undefined;
}

// A list that starts on Claude and has no candidate on another readable host gains that host's fallback.
function withFallback(list: Candidate[], role: keyof Models, lists: Lists): Candidate[] {
  const [first] = list;
  if (first?.host !== 'claude' || list.some((c) => c.host in lists)) return list;
  const extra = fallback(first, role, lists);
  return extra ? [...list, extra] : list;
}

// The proposed models section: build, light and the first candidate-list reviewer each gain a fallback; command reviewers stay.
export function propose(current: Models, lists: Lists): Models {
  const first = current.review.findIndex(Array.isArray);
  return {
    build: withFallback(current.build, 'build', lists),
    review: current.review.map((r, i) => (i === first && Array.isArray(r) ? withFallback(r, 'review', lists) : r)),
    light: withFallback(current.light, 'light', lists),
  };
}

// cswap's room now: the accounts under both switch lines, and per model group the accounts under the 7-day line.
export function cswapRoom(text: string): { accounts: number; room: string[] } {
  const accounts = parseCswap(text);
  const ok = accounts.filter((a) => a.status === 'ok');
  const room = [`${ok.filter((a) => (a.five?.pct ?? 100) < LINE_5H && (a.seven?.pct ?? 100) < LINE_7D).length} of ${accounts.length} under the lines`];
  for (const group of [...new Set(ok.flatMap((a) => Object.keys(a.models)))]) room.push(`${group} ${ok.filter((a) => (a.models[group]?.pct ?? 100) < LINE_7D).length} of ${accounts.length} under the line`);
  return { accounts: accounts.length, room };
}

const output = (file: string, args: string[]) =>
  execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000, killSignal: 'SIGKILL', windowsHide: true });

const version = (file: string) => {
  try { return /\d+(?:\.\d+)+/.exec(output(file, ['--version']))?.[0] ?? 'unknown'; } catch { return 'unknown'; }
};

// room is unknown where main reads no usage for the host.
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
  const rows = [];
  const lists: Lists = {};
  const unread: string[] = [];
  for (const host of ['claude', 'codex', 'antigravity'] as const) {
    const file = program(bins[host]);
    if (!file) continue;
    rows.push(hostRow(host, file));
    if (host === 'claude') continue;
    const names = listedModels(host, process.env);
    if (names) lists[host] = names;
    else unread.push(host);
  }
  // The machine layer over the defaults: the roles setup writes, without a repository's layers.
  const resolved = resolveConfig({ project: null, skipCommitted: true }).models;
  const current: Models = {
    build: resolved.build.candidates.map(plain),
    review: resolved.review.map((r) => ('command' in r ? { command: r.command } : r.candidates.map(plain))),
    light: resolved.light.candidates.map(plain),
  };
  const models = propose(current, lists);

  const lines = ['CedarLoom setup: hosts on this machine', '', ` ${'host'.padEnd(12)}${'version'.padEnd(10)}${'switcher'.padEnd(30)}room now`];
  for (const r of rows) r.room.forEach((room, i) => lines.push(i ? ` ${''.padEnd(52)}${room}` : ` ${r.host.padEnd(12)}${r.version.padEnd(10)}${r.switcher.padEnd(30)}${room}`));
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
  lines.push('', 'models:', JSON.stringify(models, null, 2));
  console.log(lines.join('\n'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    // A machine config the loader refuses: its errors, for the owner to fix before setup proposes roles.
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
