// cedarloom merge: merges the merge steps the owner confirms, or sets what the watcher merges by itself in a repository.
import { createInterface } from 'node:readline/promises';
import { levelOf, MERGES } from '@cedarloom/config/action-rows';
import { exactly, repoArg, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { write } from '../config-write.mts';
import { takenByMerge } from '../open-pulls.mts';
import { allowMismatch, host, labelsFor, repoConfigOf, resolved } from '../plugin.mts';
import { forget, prOf } from '../pulls.mts';
import { cedarloomFile, refuseUndiscovered } from '../repositories.mts';
import { forMergeCommand, openSteps, TODO_KINDS } from '../steps.mts';
import { warn } from '../values.mts';

// A merge step of cedarloom merge, with its pull request as listed: head, base, and whether it may change the watcher's own code (a
// file under WATCHER_CODE, or more changed files than the listing read).
type MergeStep = { target: string; head: string; base: string; watcher: boolean };
// A merge step read again: its head and base, why it is still the owner's merge step (null: no longer one), and whether the host still
// computes its merge state (UNKNOWN), which a merge to its base leaves for a while.
type Reread = { head: string; base: string; why: string | null; unknown: boolean };
// The watcher's own code: its package and the packages it loads, tracker- each forge's; most of config and flow is owner-only, the rest in part (packages/contracts/src/owner-paths.mts,
// which the CLI does not import: a test holds the two together).
export const WATCHER_CODE = ['watcher', 'shared', 'hosts', 'contracts', 'config', 'flow', 'providers', 'tracker-', 'session-orca'].map((name) => `packages/${name}`);
// A merge of the watcher's own code restarts the watcher, so those merge after the others.
const watcherLast = <T extends MergeStep>(steps: T[]): T[] => [...steps.filter((s) => !s.watcher), ...steps.filter((s) => s.watcher)];
// Waits for the host's merge state: at most this many reads again, each after a pause.
const UNKNOWN_READS = 5;
// The merges cedarloom merge makes of listed, the watcher's own code last, for an answer: all, the numbers of steps in that order (1 3),
// or none (empty). Each step is read again first, its merge state up to UNKNOWN_READS times more while the host computes it; a changed head
// or base, a step no longer open, a failed read or merge stops the run, which names the steps not merged. False when it stopped or the answer is none of these.
export async function mergeRun(listed: MergeStep[], answer: string, io: { reread: (target: string) => Promise<Reread>; merge: (step: MergeStep) => Promise<string | null>; say: (line: string) => void; pause: () => Promise<void> }): Promise<boolean> {
  const steps = watcherLast(listed);
  const words = answer.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  const numbers = words.map(Number);
  let chosen: MergeStep[];
  if (!words.length || (words.length === 1 && words[0] === 'none')) chosen = [];
  else if (words.length === 1 && words[0] === 'all') chosen = steps;
  else if (numbers.every((n) => Number.isInteger(n) && n >= 1 && n <= steps.length) && new Set(numbers).size === numbers.length) chosen = steps.filter((_, i) => numbers.includes(i + 1));
  else {
    io.say(`not an answer: ${answer.trim()}; nothing merged`);
    return false;
  }
  if (!chosen.length) io.say('nothing merged');
  for (const [i, step] of chosen.entries()) {
    const stop = (why: string) => {
      io.say(`stopped at ${step.target}: ${why}; not merged: ${chosen.slice(i).map((s) => s.target).join(', ')}`);
      return false;
    };
    let now: Reread;
    try {
      now = await io.reread(step.target);
      for (let read = 0; now.unknown && read < UNKNOWN_READS; read += 1) {
        await io.pause();
        now = await io.reread(step.target);
      }
    } catch (e) { return stop(`not read again: ${(e as Error).message}`); }
    if (now.head !== step.head) return stop(`its head is ${now.head} now, not the listed ${step.head}`);
    if (now.base !== step.base) return stop(`its base is ${now.base} now, not the listed ${step.base}`);
    if (now.why === null) return stop(now.unknown ? 'the host still computes its merge state' : 'no longer a merge step of yours');
    let failed: string | null;
    try { failed = await io.merge(step); } catch (e) { failed = (e as Error).message; }
    if (failed !== null) return stop(failed);
    io.say(`merged ${step.target}`);
  }
  return true;
}
// cedarloom merge: in a terminal only, before any read, lists the merge steps it may take (takenByMerge), the watcher's own code last, asks
// once which to merge and merges them by mergeRun, each pinned to its listed head.
async function mergeSteps() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    process.exitCode = 1;
    return console.error('cedarloom merge asks you which to merge; run it in a terminal');
  }
  const kind = TODO_KINDS.find((k) => k.id === 'merge');
  if (!kind) throw new Error('todo has no merge kind');
  const listed: (MergeStep & { reason: string })[] = [];
  for (const s of (await openSteps(warn, true, [kind])).filter(forMergeCommand)) {
    const [, , pr] = await prOf(s.target);
    listed.push({ target: s.target, reason: s.reason, head: pr.headRefOid, base: pr.baseRefName, watcher: pr.changedFiles === null || pr.changedFiles > pr.files.length || pr.files.some((f) => WATCHER_CODE.some((code) => f.path.startsWith(code))) });
  }
  const steps = watcherLast(listed);
  if (!steps.length) return console.log('no merge steps');
  for (const [i, s] of steps.entries()) console.log(`${i + 1}. ${s.target} ${s.reason}${s.watcher ? ' (the watcher\'s own code: last)' : ''}`);
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  let answer: string;
  try { answer = await terminal.question('merge which? all, numbers (1 3), or none: '); } finally { terminal.close(); }
  const done = await mergeRun(steps, answer, {
    reread: async (target) => {
      forget(target);
      const [repo, , pr] = await prOf(target);
      return { head: pr.headRefOid, base: pr.baseRefName, why: takenByMerge(pr, target, (await labelsFor(repo)).needsHuman) ? await kind.open(target) : null, unknown: pr.mergeStateStatus === 'UNKNOWN' };
    },
    merge: async (step) => {
      const [repo, n, pr] = await prOf(step.target);
      // A merge call may only turn auto-merge on or queue the pull request, and may fail after the host acted: merged is what the host
      // says after it, either way.
      let failed = '';
      try { await host('repository', 'mergePullRequest', repo, repo, n, step.head); } catch (e) { failed = `merge failed (${(e as Error).message}); `; }
      try {
        const after = await host<{ state: string; autoMerge: boolean }>('repository', 'pullRequest', repo, repo, n);
        if (after.state === 'MERGED') return null;
        if (after.autoMerge) {
          await host('repository', 'disableAutoMerge', repo, repo, n);
          return `${failed}the host turned auto-merge on in place of a merge; turned off again`;
        }
        return `${failed}not merged: it is ${after.state.toLowerCase()}`;
      } catch (e) {
        // Not read, or auto-merge not turned off: once more, so the stop leaves no merge for later.
        try { await host('repository', 'disableAutoMerge', repo, repo, n); } catch { /* none on, or still not reachable */ }
        return `not confirmed merged (${(e as Error).message}); auto-merge may be on: check ${pr.url}`;
      }
    },
    say: (line) => console.log(line),
    pause: () => new Promise((go) => setTimeout(go, 3000)),
  });
  if (!done) process.exitCode = 1;
}

// merge on and off: writes the merge row of the repository's watch entry and says what merges there now, its cedarloom.json counted. The row
// is written by then, so a failed read is no failure.
async function mergeRow(c: { name: 'merge'; on: boolean; target: string }) {
  // The entry it makes would have the watcher poll it.
  await refuseUndiscovered(resolved(), c.target);
  write(c);
  try {
    const merges = levelOf((await repoConfigOf(c.target, await cedarloomFile(c.target))).answers.merge);
    console.log(`${c.target} merges by itself: ${MERGES[merges]}${c.on && merges === 'none' ? ', as its cedarloom.json asks for every merge' : ''}`);
  } catch (e) { console.error(`warning: not read what merges by itself in ${c.target}: ${(e as Error).message}`); }
}

// merge keep, also before an update: the installed plugin, still the version before, may read the key merge and print it.
function mergeKeep(scope: 'user' | 'project') {
  allowMismatch();
  let unset = false;
  if (scope === 'user') try { unset = (resolved() as { merge?: boolean }).merge === false; } catch { /* a refused config holds the key */ }
  write({ name: 'merge keep', scope, unset });
}

type Merge = { name: 'merge'; on: boolean; target: string } | { name: 'merge keep'; scope: 'user' | 'project' } | { name: 'merge steps' };
export default command({
  help: { order: 230, text: `  merge on | off <owner/repo>      let the watcher merge there by itself, as far as the level of autonomy goes, or up to medium
                                   risk where that is none; or let it merge nothing
  merge keep [--scope project]     take the refused key merge out of the user config, or of the cedarloom.json here, and set the
                                   merge rows that leave what merges as it was
  merge                            in a terminal: merge the pull requests of todo's merge steps you confirm, no other
                                   with the needs-human label, the watcher's own code last; each read again first, the first failure stops it` },
  parse(args): Merge {
    const [on, repo] = args;
    if (on === undefined) return { name: 'merge steps' };
    if (on === 'keep') {
      if (args.length !== 1 && (args.length !== 3 || repo !== '--scope' || args[2] !== 'project')) throw new Usage('merge keep [--scope project]');
      return { name: 'merge keep', scope: args.length === 1 ? 'user' : 'project' };
    }
    if (on !== 'on' && on !== 'off') throw new Usage('merge | merge on | off <owner/repo> | merge keep [--scope project]');
    exactly(args, 2, 'merge');
    return { name: 'merge', on: on === 'on', target: repoArg(repo) };
  },
  run: (c) => (c.name === 'merge' ? mergeRow(c) : c.name === 'merge keep' ? mergeKeep(c.scope) : mergeSteps()),
  action: (c) => (c.name === 'merge' ? { command: `merge ${c.on ? 'on' : 'off'}`, target: c.target } : c.name === 'merge keep' ? { command: c.name, target: `${c.scope} config` } : undefined),
});
