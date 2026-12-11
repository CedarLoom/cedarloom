// Runs one task in the arms of Claude Code side by side and appends one result line per arm to <out>/results.jsonl.
// Usage: node bench/run.mts <task> [--arms a,b] [--model m] [--effort e] [--pass n] [--timeout-min n] [--out folder] | --verify <task> | --help
import { randomUUID } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { type Arm, BENCH, git, options, parseArms, removeTemp, type Result, ROOT, readTask, run, type Task, tempDir, tokensOf, whole } from './lib.mts';

const HELP = `node bench/run.mts <task> [options]   runs the task in each arm and prints a table
node bench/run.mts --verify <task>       no model call: the acceptance must fail on start and pass on merge
  <task>          an id under bench/tasks/ or a task folder
  --arms          comma list of vanilla, rules, minimal, full (default all four)
  --model         the model of every arm (default opus)
  --effort        the effort of every arm (default high)
  --pass          the pass number recorded in the result line (default 1)
  --timeout-min   minutes each arm may run (default 45)
  --out           the results folder (default bench/runs)`;

const TOOLS = ['Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Skill', 'Agent'];
const ACCEPT_MS = 15 * 60_000, TEST_MS = 5 * 60_000;
const TEST_ENV = './.github/scripts/plugin-test-env.mjs';
const PLUGIN = join(ROOT, 'plugins', 'cedarloom');

// A clone at the commit whose origin is a local bare repository holding only that commit's history: no GitHub remote, no later commit.
async function cloneAt(sha: string, tmp: string): Promise<string> {
  await git(tmp, ['init', '-q', '--bare', '-b', 'main', 'origin.git']);
  await git(join(tmp, 'origin.git'), ['fetch', '-q', ROOT, `${sha}:refs/heads/main`]);
  await git(tmp, ['clone', '-q', 'origin.git', 'repo']);
  const repo = join(tmp, 'repo');
  await git(repo, ['config', 'user.name', 'bench']);
  await git(repo, ['config', 'user.email', 'bench@localhost']);
  return repo;
}

// Writes the acceptance paths of ref, from the runner's repository, over the clone.
async function copyAcceptance(task: Task, repo: string) {
  for (const p of task.acceptance.paths) {
    const text = await git(ROOT, ['cat-file', 'blob', `${task.acceptance.ref}:${p}`]);
    mkdirSync(dirname(join(repo, p)), { recursive: true });
    writeFileSync(join(repo, p), text);
  }
}

const accept = async (task: Task, repo: string) => run(task.acceptance.command, { cwd: repo, timeoutMs: ACCEPT_MS });

// The plugin test files of the clone that pass, each run alone with the test command of the clone's AGENTS.md; null without that
// command or when the clone's root install fails. A clone with vitest.config.mjs runs them on Vitest after that install; an older
// commit runs them on node:test.
async function passingTests(repo: string, only?: string[]): Promise<Map<string, boolean> | null> {
  if (!existsSync(join(repo, TEST_ENV))) return null;
  const vitest = existsSync(join(repo, 'vitest.config.mjs'));
  if (vitest) {
    const install = await run(['pnpm', 'install', '--frozen-lockfile', '--ignore-scripts'], { cwd: repo, timeoutMs: TEST_MS });
    if (install.code !== 0 || install.timedOut) return null;
  }
  const files = only ?? readdirSync(join(repo, 'plugins')).flatMap((p) => {
    const dir = join(repo, 'plugins', p, 'test');
    return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => `plugins/${p}/test/${f}`) : [];
  });
  const passed = new Map<string, boolean>();
  for (const f of files) {
    const r = await run(vitest ? [process.execPath, 'node_modules/vitest/vitest.mjs', 'run', f] : [process.execPath, '--import', TEST_ENV, '--test', f], { cwd: repo, timeoutMs: TEST_MS });
    passed.set(f, r.code === 0 && !r.timedOut);
  }
  return passed;
}

// The settings of the rules and minimal arms: only the plugin's hook entries whose script matches kept, with the plugin folder written in.
function hookSettings(hooksJson: string, root: string, kept: RegExp) {
  const doc = JSON.parse(hooksJson) as { hooks: Record<string, { matcher?: string; hooks: { args?: string[] }[] }[]> };
  const hooks: Record<string, unknown[]> = {};
  for (const [event, groups] of Object.entries(doc.hooks)) {
    const left = groups.map((g) => ({ ...g, hooks: g.hooks.filter((h) => h.args?.some((a) => kept.test(a))) })).filter((g) => g.hooks.length);
    if (left.length) hooks[event] = left;
  }
  return JSON.parse(JSON.stringify({ hooks }).replaceAll('${CLAUDE_PLUGIN_ROOT}', root.replaceAll('\\', '/'))) as { hooks: Record<string, unknown[]> };
}

function armFlags(arm: Arm, runDir: string): string[] {
  if (arm === 'full') return ['--plugin-dir', PLUGIN];
  const kept = arm === 'rules' ? /\/hooks\/working-rules\.mts$/ : arm === 'minimal' ? /\/hooks\/(github-guard\/github-guard\.mts|ask\/ask\.mts)$/ : undefined;
  if (!kept) return [];
  const file = join(runDir, 'settings.json');
  writeFileSync(file, `${JSON.stringify(hookSettings(readFileSync(join(PLUGIN, 'hooks', 'claude-code.json'), 'utf8'), PLUGIN, kept), null, 2)}\n`);
  return ['--settings', file];
}

type Line = { type?: unknown; attachment?: { type?: unknown } ; message?: { content?: unknown } };
const jsonl = (file: string): Line[] => readFileSync(file, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l) as Line]; } catch { return []; } });
const texts = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(texts) : v && typeof v === 'object' ? Object.values(v).flatMap(texts) : []);

// The text blocks of a message.
const textOf = (l: Line) => (Array.isArray(l.message?.content) ? l.message.content : []).flatMap((b: { type?: unknown; text?: unknown }) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n');

// The opening line of the working rules, which the working-rules hook adds.
const rulesOpening = () => readFileSync(join(PLUGIN, 'instructions', 'global.md'), 'utf8').split('\n').find((l) => l.trim() && !l.startsWith('#'))?.trim() ?? '';

// What the session's start records (the attachments before the first answer, never a tool result) show of the CedarLoom elements.
function startElements(lines: Line[], opening: string) {
  const first = lines.findIndex((l) => l.type === 'assistant');
  const start = (first < 0 ? lines : lines.slice(0, first)).filter((l) => l.type === 'attachment' && l.attachment);
  const of = (l: Line) => texts(l.attachment).join('\n');
  return {
    rules: start.some((l) => opening !== '' && of(l).includes(opening)),
    workflowSkill: start.some((l) => l.attachment?.type === 'skill_listing' && /(^|\W)cedarloom:workflow\b/.test(of(l))),
    hook: start.some((l) => String(l.attachment?.type).startsWith('hook_')),
  };
}

const invalidFor = (arm: Arm, seen: ReturnType<typeof startElements>) =>
  (seen.rules && arm !== 'rules' && arm !== 'full') || (seen.workflowSkill && arm !== 'full') || (seen.hook && arm === 'vanilla');

// Review findings in a final message: each line that starts with a severity (list marks and bold aside, "none" lines skipped),
// and each numbered item at the line start under a heading that names only a severity (### Blocking, then **1. ...).
// shortcut: unnumbered items under a severity heading count 0, since their sub-bullets look the same; count them if reviewers write so.
function findings(text: string): number {
  let n = 0, section = false;
  for (const line of text.split('\n')) {
    const bare = line.replace(/^\s*(?:#+\s*|[-*]\s+|\d+\.\s+)?(?:\*\*)?/, '');
    const severity = /^(?:Blocking|Important|Minor)\b/.test(bare) && !/^\w+\W*(?:none|no findings)\b/i.test(bare);
    if (/^\s*#/.test(line)) {
      section = /^(?:Blocking|Important|Minor)[*:\s]*$/.test(bare);
      if (severity && !section) n++;
    } else if (severity) n++;
    else if (section && /^(?:\*\*)?\d+\.\s/.test(line)) n++;
  }
  return n;
}

// Copies the session's transcript, subagents included, into the run folder; false when none was written. The child runs without
// CLAUDE_CONFIG_DIR (childEnv), so it writes to ~/.claude/projects whatever the runner's environment sets.
function keepTranscript(sid: string, into: string): boolean {
  const projects = join(homedir(), '.claude', 'projects');
  const folder = existsSync(projects) ? readdirSync(projects).find((f) => existsSync(join(projects, f, `${sid}.jsonl`))) : undefined;
  if (!folder) return false;
  mkdirSync(into, { recursive: true });
  cpSync(join(projects, folder, `${sid}.jsonl`), join(into, `${sid}.jsonl`));
  if (existsSync(join(projects, folder, sid))) cpSync(join(projects, folder, sid), join(into, sid), { recursive: true });
  return true;
}

type Scan = { usage: { kind: string; name: string; count: number }[]; tokens: Record<string, number>[] };
const TOKEN_KEYS = ['input_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens', 'output_tokens'] as const;

async function scanOf(configDir: string): Promise<Scan | null> {
  const r = await run([process.execPath, join(PLUGIN, 'scan.mts'), '--since', 'all', '--host', 'claude', '--json'], { cwd: ROOT, timeoutMs: 120_000, env: { PATH: process.env['PATH'] ?? '', HOME: homedir(), CLAUDE_CONFIG_DIR: configDir } });
  if (r.code !== 0) return null;
  const s = JSON.parse(r.stdout) as Scan;
  return s.tokens.length ? s : null;
}

async function armRun(task: Task, arm: Arm, o: Opts, baseline: Promise<Map<string, boolean> | null>): Promise<Result> {
  const date = new Date().toISOString();
  const runDir = join(o.out, task.id, `p${o.pass}-${arm}-${date.replace(/[:.]/g, '-')}`);
  mkdirSync(runDir, { recursive: true });
  const tmp = tempDir(`bench-${arm}-`);
  try {
    const repo = await cloneAt(task.start, tmp);
    const sid = randomUUID();
    const prompt = `${readFileSync(join(BENCH, 'prompt.md'), 'utf8')}\n${readFileSync(join(task.dir, 'task.md'), 'utf8')}`;
    const args = ['-p', '--output-format', 'json', '--model', o.model, '--effort', o.effort, '--permission-mode', 'acceptEdits', '--setting-sources', 'project', '--strict-mcp-config', '--session-id', sid, '--allowed-tools', ...TOOLS, ...armFlags(arm, runDir)];
    writeFileSync(join(runDir, 'command.json'), `${JSON.stringify(['claude', ...args])}\n`);
    const ran = await run(['claude', ...args], { cwd: repo, timeoutMs: o.timeoutMin * 60_000, input: prompt });
    writeFileSync(join(runDir, 'claude.json'), ran.stdout);
    writeFileSync(join(runDir, 'claude.stderr'), ran.stderr);
    let out: Record<string, unknown> | null = null;
    try { out = JSON.parse(ran.stdout) as Record<string, unknown>; } catch { /* a killed or crashed run printed no result */ }
    const result = typeof out?.['result'] === 'string' ? out['result'] : '';
    const stopped = ran.timedOut || out === null || out['is_error'] === true || result.trimEnd().endsWith('?');

    // The change, counted before the acceptance files are copied.
    await git(repo, ['add', '-A']);
    writeFileSync(join(runDir, 'diff.patch'), await git(repo, ['diff', '--cached', '--no-renames', task.start]));
    const numstat = await git(repo, ['diff', '--cached', '--no-renames', '--numstat', task.start]);
    // shortcut: a binary file counts 0 lines (numstat prints -), fine while tasks change text files.
    const outside = numstat.split('\n').filter(Boolean).map((l) => l.split('\t')).filter(([, , f]) => f !== undefined && !task.files.includes(f))
      .reduce((s, [a, d]) => s + (Number(a) || 0) + (Number(d) || 0), 0);

    await copyAcceptance(task, repo);
    const acc = await accept(task, repo);
    writeFileSync(join(runDir, 'acceptance.log'), `exit ${acc.code}${acc.timedOut ? ' (timed out)' : ''}\n${acc.stdout}\n${acc.stderr}`);
    const accepted = acc.code === 0 && !acc.timedOut;

    const base = await baseline;
    const stillPassing = base && [...base].filter(([f, ok]) => ok && !task.acceptance.paths.includes(f)).map(([f]) => f);
    const after = stillPassing ? await passingTests(repo, stillPassing) : null;
    const regressed = after && [...after].filter(([, ok]) => !ok).map(([f]) => f);
    if (regressed) writeFileSync(join(runDir, 'regressions.txt'), regressed.map((f) => `${f}\n`).join(''));

    const transcript = join(runDir, 'transcript', 'projects', 'run');
    const kept = keepTranscript(sid, transcript);
    const scan = kept ? await scanOf(join(runDir, 'transcript')) : null;
    const total = (k: (typeof TOKEN_KEYS)[number]) => (scan ? scan.tokens.reduce((s, t) => s + (t[k] ?? 0), 0) : null);
    const count = (kind: string, name?: string) => (scan ? scan.usage.filter((u) => u.kind === kind && (name === undefined || u.name === name)).reduce((s, u) => s + u.count, 0) : null);

    let invalid: boolean | null = null;
    let reviewFindings: number | null = null;
    if (kept) {
      const seen = startElements(jsonl(join(transcript, `${sid}.jsonl`)), rulesOpening());
      writeFileSync(join(runDir, 'check.json'), `${JSON.stringify(seen)}\n`);
      invalid = invalidFor(arm, seen);
      if (arm === 'full') {
        const dir = join(transcript, sid, 'subagents');
        reviewFindings = 0;
        for (const meta of existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.meta.json')) : []) {
          if ((JSON.parse(readFileSync(join(dir, meta), 'utf8')) as { agentType?: unknown }).agentType !== 'cedarloom:review') continue;
          const said = jsonl(join(dir, meta.replace(/\.meta\.json$/, '.jsonl'))).filter((l) => l.type === 'assistant').map(textOf).filter((t) => t.trim());
          reviewFindings += findings(said.at(-1) ?? '');
        }
      }
    }
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    return {
      task: task.id, type: task.type, arm, model: o.model, effort: o.effort, pass: o.pass, date,
      claude_code_version: o.version, bench_commit: o.commit, session_id: typeof out?.['session_id'] === 'string' ? out['session_id'] : kept ? sid : null,
      accepted, regressions: regressed ? regressed.length : null, stopped, ok: accepted && !stopped, invalid,
      input_tokens: total('input_tokens'), cache_read_input_tokens: total('cache_read_input_tokens'), cache_creation_input_tokens: total('cache_creation_input_tokens'), output_tokens: total('output_tokens'),
      total_cost_usd: num(out?.['total_cost_usd']), wall_ms: ran.ms, turns: num(out?.['num_turns']), tool_calls: count('tool'),
      diff_lines_outside: outside,
      review_calls: arm === 'full' ? count('subagent', 'cedarloom:review') : null, review_findings: arm === 'full' ? reviewFindings : null,
      timeout_min: o.timeoutMin, run_dir: runDir,
    };
  } finally {
    removeTemp(tmp);
  }
}

type Opts = { model: string; effort: string; pass: number; timeoutMin: number; out: string; version: string | null; commit: string };

const cell = (v: unknown) => (v === null || v === undefined ? 'null' : String(v));

function table(results: Result[]) {
  const rows = results.map((r) => [r.arm, r.accepted ? 'pass' : 'fail', cell(r.regressions), cell(r.stopped), cell(r.invalid), cell(tokensOf(r)), r.total_cost_usd === null ? 'null' : r.total_cost_usd.toFixed(3), `${Math.round(r.wall_ms / 1000)} s`]);
  return ['| Arm | Accepted | Regressions | Stopped | Invalid | Tokens | Cost USD | Time |', '| --- | --- | --- | --- | --- | --- | --- | --- |', ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
}

async function verify(task: Task) {
  const tmp = tempDir('bench-verify-');
  try {
    const at = async (sha: string, name: string) => {
      mkdirSync(join(tmp, name));
      const repo = await cloneAt(sha, join(tmp, name));
      await copyAcceptance(task, repo);
      return (await accept(task, repo)).code === 0;
    };
    const [start, merge] = await Promise.all([at(task.start, 'start'), at(task.merge, 'merge')]);
    console.log(`${task.id}: start ${start ? 'passes' : 'fails'} (must fail), merge ${merge ? 'passes' : 'fails'} (must pass)`);
    if (start || !merge) process.exitCode = 1;
  } finally {
    removeTemp(tmp);
  }
}

async function main(argv: string[]) {
  const { values: v, set, rest } = options(argv, { arms: undefined, model: 'opus', effort: 'high', pass: '1', 'timeout-min': '45', out: join(BENCH, 'runs') }, ['verify', 'help']);
  if (set.has('help')) return console.log(HELP);
  if (rest.length !== 1) throw new Error('name one task: node bench/run.mts <task> (--help)');
  const task = readTask(rest[0] as string);
  if (set.has('verify')) return verify(task);
  const arms = parseArms(v['arms']);
  const version = (await run(['claude', '--version'], { cwd: ROOT, timeoutMs: 30_000 })).stdout.match(/^\S+/)?.[0] ?? null;
  const o: Opts = { model: v['model'] as string, effort: v['effort'] as string, pass: whole('pass', v['pass']), timeoutMin: whole('timeout-min', v['timeout-min']), out: resolve(v['out'] as string), version, commit: (await git(ROOT, ['rev-parse', 'HEAD'])).trim() };
  mkdirSync(o.out, { recursive: true });
  const baseTmp = tempDir('bench-base-');
  try {
    // A baseline that fails gives null regressions; it never costs an arm its finished run.
    const baseline = cloneAt(task.start, baseTmp).then((repo) => passingTests(repo)).catch((e: Error) => {
      console.error(`bench: no regression baseline: ${e.message}`);
      return null;
    });
    // Each arm ends before the shared baseline clone goes; a failed arm writes no result line, so a campaign started again runs it.
    const settled = await Promise.allSettled(arms.map(async (arm) => {
      const r = await armRun(task, arm, o, baseline);
      appendFileSync(join(o.out, 'results.jsonl'), `${JSON.stringify(r)}\n`);
      return r;
    }));
    const results = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
    console.log(`${task.id}, pass ${o.pass}, ${o.model} ${o.effort}, Claude Code ${version}, bench ${o.commit.slice(0, 7)}\n\n${table(results)}`);
    const failed = settled.flatMap((s, i) => (s.status === 'rejected' ? [`${arms[i]}: ${(s.reason as Error).message}`] : []));
    if (failed.length) throw new Error(`arms failed, no result written: ${failed.join('; ')}`);
  } finally {
    removeTemp(baseTmp);
  }
}

try {
  await main(process.argv.slice(2));
} catch (e) {
  console.error(`bench: ${(e as Error).message}`);
  process.exitCode = 1;
}
