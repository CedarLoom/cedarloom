// The plain session provider (docs/providers/session.md#the-plain-provider): runs one headless worker per job (`claude -p`, `codex exec` or `agy -p`) in a
// detached git worktree, with no app of its own.
// This file is the command alone: start.mts, status.mts and cleanup.mts beside it hold its subcommands and runner.mts the job's own process,
// on settings.mts, credentials.mts, origin.mts and worktree.mts. The terminal provider (terminal.mts) shares them; worker.mts is what every
// provider shares, with worker-files.mts, process.mts (job records), packages/shared/src/process-group.mts and containers.mts.
// Usage: node plain.mts capabilities --agent <agent> | start --repo <path> --branch <name> [--base <name>] [--merge <commit>] [--worktree <path>] --brief-file <path> --agent <agent> --permission-mode <mode> [--model <model>] [--effort <level>] [--plugins <JSON list>] [--account <id> --accounts-provider <name>] --sandbox none|srt|podman|docker [--worktrees-beside-clone] [--read <folder>]... | regenerate --repo <path> --branch <name> --merge <commit> --spec-file <path> [--worktrees-beside-clone] | status <job> [--dry-run] | stop <job> | pause <job> | resume <job> | cleanup <job> [--dry-run | --salvage <folder>]
// | continue <job> --agent <agent> --permission-mode <mode> [--model <model>] [--effort <level>] [--plugins <JSON list>] [--account <id> --accounts-provider <name>] --sandbox none|srt|podman|docker [--brief-file <path>] [--note-file <path>]
// (run <output file> <cli> <worker> <sandbox> <sandbox job> [<account> <accounts provider>]: the job's own process, which start launches)
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Capabilities } from '@cedarloom/contracts/session';
import { agent } from '@cedarloom/hosts/agent/contract';
import { HOSTS } from '@cedarloom/hosts/registry';
import { cleanup, pause, resume, stop } from './cleanup.mts';
import { known, scrubbed } from './credentials.mts';
import { run } from './runner.mts';
import { cleanupMode } from './salvage.mts';
import { continueJob, regenerate, start } from './start.mts';
import { status } from './status.mts';
import { capabilitiesAgent } from './worker.mts';

function capabilities(argv: string[]): Capabilities {
  const a = capabilitiesAgent(argv), { workerSettings } = HOSTS[a];
  return { permissionMode: true, plugins: workerSettings, worktreesBesideClone: true, terminalCommand: false, needsYou: false, limit: true, link: agent(a).session !== undefined, account: workerSettings, worktree: true, read: true, note: true };
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  // Its stdout is the agent's output file: nothing of its own goes there.
  if (command === 'run') return void run(rest[0] ?? '', rest[1] ?? '', rest[2] ?? '', rest[3] ?? '', rest[4] ?? '', rest[5] ?? '', rest[6] ?? '');
  try {
    const out = command === 'capabilities' ? capabilities(rest)
      : command === 'start' ? start(rest)
      : command === 'regenerate' ? regenerate(rest)
      : command === 'status' ? status(rest[0] ?? '', rest[1] === '--dry-run')
      : command === 'stop' ? stop(rest[0] ?? '')
      : command === 'pause' ? pause(rest[0] ?? '')
      : command === 'resume' ? resume(rest[0] ?? '')
      : command === 'cleanup' ? cleanup(rest[0] ?? '', cleanupMode(rest.slice(1)))
      : command === 'continue' ? continueJob(rest[0] ?? '', rest.slice(1))
      : (() => { throw new Error('usage: plain.mts capabilities|start|regenerate|status|stop|pause|resume|cleanup|continue'); })();
    console.log(JSON.stringify(out));
    if ('removed' in out && !out.removed) process.exitCode = 1;
  } catch (e) {
    // Text from git or the worker could steer the terminal: control characters go.
    console.error(scrubbed(String((e as Error).message), known).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    const { refused, mayRun } = e as { refused?: unknown; mayRun?: unknown };
    process.exitCode = refused ? 3 : mayRun ? 4 : 2;
  }
}

// Only the command line runs main, never an import.
const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) main();
