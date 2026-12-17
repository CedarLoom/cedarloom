// The run journals in the watcher's state folder (core/journal.mts, docs/decisions/0013-flow-templates-and-run-journal.md), for
// `cedarloom run`.
// Usage: node watcher/run-show.mts show <runId> [--json]
// show prints one run: with --json {"state": <its reduced RunState>, "events": [<its journal events>], "recoveredTail": <whether a torn
// last line was left out>}, else a summary. Exit 0 ok, 1 no such run, a journal with no complete event or one it cannot read, 2 bad input.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { help } from '../core/help.mts';
import { readJournal, reduceRun, validateRunId, type RunState } from '../core/journal.mts';
import { escaped, printableJson } from './policy.mjs';

const USAGE = 'usage: node watcher/run-show.mts show <runId> [--json]';

class BadInput extends Error {}

const ref = (s: RunState) => [s.repo, s.issue === null ? null : `issue #${s.issue}`, s.pr === null ? null : `pr #${s.pr}`, s.branch].filter((x) => x !== null).join(', ');

// A run's summary, a line per part.
function summary(s: RunState): string[] {
  const minutes = (ms: number | null) => (ms === null ? '' : ` (${Math.round(ms / 60_000)} min)`);
  return [
    `run ${s.runId}: ${s.status}${s.outcome === null ? '' : `, ${s.outcome}`}${s.reason === null ? '' : `: ${s.reason}`}`,
    `template ${s.template ?? 'none'}, risk ${s.risk ?? 'unknown'}${ref(s) ? `, ${ref(s)}` : ''}`,
    `started ${s.startedAt ?? 'never'}${s.endedAt === null ? '' : `, ended ${s.endedAt}`}`,
    `steps: ${s.steps.map((t) => `${t.step} ${t.status}${minutes(t.durationMs ?? null)}`).join(', ') || 'none'}`,
    `claim: ${s.claim.active ? `held by ${s.claim.holder}, generation ${s.claim.generation}` : 'none'}`,
    `verdicts: ${s.verdicts.map((v) => `${v.reviewer} ${v.verdict}`).join(', ') || 'none'}`,
    `gates: ${Object.values(s.gates).map((g) => `${g.kind} ${g.status} at ${g.headSha}`).join(', ') || 'none'}`,
    `artifacts: ${s.artifacts.length}`,
  ];
}

function runCli(argv: string[], out: (line: string) => void): number {
  const [sub, id, ...rest] = argv;
  const json = rest.length === 1 && rest[0] === '--json';
  if (sub !== 'show' || id === undefined || (rest.length && !json)) throw new BadInput(USAGE);
  try { validateRunId(id); } catch (e) { throw new BadInput((e as Error).message); }
  const { events, recoveredTail } = readJournal(id);
  if (!events.length) throw new Error(recoveredTail ? `run ${id}: no complete events, only a torn line` : `run ${id}: not found`);
  const state = reduceRun(id, events);
  if (json) out(printableJson({ state, events, recoveredTail }));
  else for (const line of summary(state)) out(escaped(line));
  return 0;
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  try {
    process.exitCode = runCli(process.argv.slice(2), console.log);
  } catch (e) {
    console.error(escaped((e as Error).message.split('\n')[0] ?? ''));
    process.exitCode = e instanceof BadInput ? 2 : 1;
  }
}
