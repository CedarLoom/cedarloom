#!/usr/bin/env node
// What Kaizen does by itself (docs/watcher/scheduled.md#kaizen-by-itself), within the rules of kaizen.auto in the user config: it scores the
// finished tasks no one scored and finds the causes of each project's new failures, each once in 7 days, while the tokens it spent
// in the last 7 days leave room for it. kaizen-auto.jsonl in the CedarLoom state folder keeps what each cost. It never files an issue.
// Usage: node kaizen-auto.mts run [--model <agent>:<model>]...   (--model: the models with room for a call, all by default)
//        node kaizen-auto.mts state   (as JSON: its rules, the tokens spent, whether it stopped at the limit and, while it is off, what waits)
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { sameRepo } from '@cedarloom/shared/repository';
import { stateFolder } from '@cedarloom/shared/state';
import { improverOf, modelName } from '@cedarloom/watcher/judges';
import { since } from '@cedarloom/watcher/tasks';
import { find, findPlan } from './improve.mts';
import { type Planned, score, scoreReport, type Shared, sharedReads, unscored } from './score.mts';

// The tokens counted for a model call besides its prompt: the agent's own instructions and the answer.
// shortcut: a flat number; take it from the calls scores.jsonl holds once it is far from them.
const PER_CALL = 5_000;
// A line of kaizen-auto.jsonl: work as it starts, with its estimate, then as it ends (done), with its tokens; or the limit reached, with
// the tokens the work left out needed.
type Entry = { at: string; what: string; tokens: number; done?: true } | { at: string; limit: number };

const FILE = () => join(stateFolder(), 'kaizen-auto.jsonl');
function write(entry: Entry) {
  mkdirSync(stateFolder(), { recursive: true, mode: 0o700 });
  // Each row after a line break, as scores.jsonl: a write a crash cut off stays a line of its own.
  appendFileSync(FILE(), `\n${JSON.stringify(entry)}`);
}
// The entries of the last 7 days and the tokens they cost: work that never ended, as a stopped run's, costs its estimate.
function week() {
  let text = '';
  try { text = readFileSync(FILE(), 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
  const from = since('7d');
  const entries = text.split('\n').flatMap((line): Entry[] => { try { const e = JSON.parse(line) as Entry | null; return typeof e?.at === 'string' && e.at >= from ? [e] : []; } catch { return []; } });
  let spent = 0;
  const open = new Map<string, number>(), done = new Set<string>();
  for (const e of entries) {
    if ('limit' in e) continue;
    spent += e.tokens;
    if (!e.done) { open.set(e.what, e.tokens); continue; }
    spent -= open.get(e.what) ?? 0;
    open.delete(e.what);
    done.add(e.what);
  }
  const last = entries.at(-1);
  return { spent, done, needed: last && 'limit' in last ? last.limit : null };
}

// Each task no one scored that a judge can grade, with what a grade of it runs and its tokens. With models, a task waits until each judge
// of its jobs is one of them: once one job is graded, the task counts as scored.
function* tasks(shared: Shared, repos: string[] | null, models?: string[]) {
  for (const task of unscored(shared)) {
    const [repo = '', n] = task.split('#');
    if ((repos && !repos.some((r) => sameRepo(r, repo))) || !shared.configOf(repo).features.judge) continue;
    const of = { shared, task: { repo, n: Number(n) } }, plan: Planned[] = [];
    score({ ...of, plan, log: () => {} });
    if (models && plan.some(({ judge }) => judge !== undefined && !models.includes(judge))) continue;
    if (plan.length) yield { what: `score ${task}`, tokens: plan.reduce((sum, p) => sum + p.tokens + (p.tokens ? p.scorers.length * PER_CALL : 0), 0), of, checks: plan.reduce((sum, p) => sum + p.scorers.length, 0) };
  }
}

function run(models?: string[]) {
  const shared = sharedReads(), { kaizen: { auto }, features } = shared.configOf(null);
  if (!auto) return console.log('kaizen.auto is not set, nothing to do');
  let needed = 0;
  // Does work once in 7 days, where its estimate fits in what the week has left. act gives the tokens it took, null where they were not read.
  const once = (what: string, estimate: number, act: () => number | null) => {
    const { spent, done } = week();
    if (done.has(what)) return;
    if (spent + estimate > auto.tokensPerWeek) { needed = needed ? Math.min(needed, estimate) : estimate; return; }
    write({ at: new Date().toISOString(), what, tokens: estimate });
    let tokens: number | null = null;
    try { tokens = act(); } catch (e) { console.error(`${what}: ${(e as Error).message}`); }
    write({ at: new Date().toISOString(), what, tokens: tokens ?? estimate, done: true });
    console.log(`${what}: ${tokens ?? `about ${estimate}`} tokens`);
  };
  // A default pass from now grades no new run: only again what an earlier version of a script scorer graded, at no tokens.
  if (auto.actions.includes('score')) try { score({ shared, since: new Date().toISOString() }); } catch (e) { console.error(`score: ${(e as Error).message}`); }
  if (auto.actions.includes('score')) for (const { what, tokens, of, checks } of tasks(shared, auto.repos, models)) once(what, tokens, () => {
    const rows = score(of);
    // A judge call that failed, or whose tokens were not read, leaves the estimate.
    return rows.length < checks || rows.some((r) => r.tokens === null) ? null : rows.reduce((sum, { tokens: t }) => sum + t!.input + t!.output + t!.cacheWrite, 0);
  });
  if (auto.actions.includes('causes') && features.kaizen) {
    const from = since('7d'), until = new Date().toISOString();
    for (const { repo, waiting, ...plan } of findPlan(from, until).projects) {
      if (!waiting || (auto.repos && !auto.repos.some((r) => sameRepo(r, repo)))) continue;
      const improver = improverOf(shared.configOf(repo).models.improve);
      if (!improver || (models && !models.includes(modelName(improver)))) continue;
      if (!('tokens' in plan)) { console.log(`causes ${repo}: ${plan.error}`); continue; }
      once(`causes ${repo.toLowerCase()}`, plan.tokens + PER_CALL, () => {
        const began = new Date().toISOString();
        find(repo, from, until, () => {});
        const { input, output, cacheWrite, unread } = scoreReport({ since: began, until: new Date(Date.now() + 1).toISOString() }).tokens.kaizen;
        return unread || !(input + output) ? null : input + output + cacheWrite;
      });
    }
  }
  if (!needed) return;
  const { spent } = week();
  write({ at: new Date().toISOString(), limit: needed });
  console.log(`stopped at the limit of ${auto.tokensPerWeek} tokens in 7 days: ${spent} spent, the next work needs about ${needed}`);
}

function state() {
  const shared = sharedReads(), { kaizen: { auto }, features } = shared.configOf(null);
  const { spent, needed } = week();
  const waits = () => ({
    score: [...tasks(shared, null)].length,
    causes: features.kaizen ? findPlan(since('7d'), new Date().toISOString()).projects.reduce((sum, p) => sum + p.waiting, 0) : 0,
  });
  return { auto, spent, limited: auto !== null && needed !== null && spent + needed > auto.tokensPerWeek, waits: auto ? null : waits() };
}

if (import.meta.main) {
  try {
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { model: { type: 'string', multiple: true } } });
    if (positionals.length === 1 && positionals[0] === 'run') run(values.model);
    else if (positionals.length === 1 && positionals[0] === 'state' && !values.model) console.log(JSON.stringify(state(), null, 2));
    else throw new Error('usage: kaizen-auto.mts run [--model <agent>:<model>]... | state');
  } catch (e) {
    console.error(`kaizen: ${(e as Error).message}`);
    process.exitCode = 1;
  }
}
