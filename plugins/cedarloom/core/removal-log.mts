// The watcher log line of a removal, or a body edit that may drop Done when items, that a session made without the owner's consent because
// actions.removals passes it (docs/plugins/github.md#removals-need-your-consent). The guard cannot tell a body edit that drops items from one that keeps them.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { escaped } from '../watcher/policy.mts';
import { stamp } from '../watcher/log.mts';
import { redact } from './redact.mts';
import { stateFolder } from './state.mts';

// Appends "<repo>#<issue>: removal or body edit passed by actions.removals: <command>" to watcher.log, whether or not the watcher runs. A failed write throws:
// the guard then refuses the command, so no removal passes unrecorded.
export function logRemoval(repo: string, issue: string, command: string, env: NodeJS.ProcessEnv = process.env) {
  const dir = join(stateFolder(env), 'watcher');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(join(dir, 'watcher.log'), `${stamp('warn', escaped(`${repo}#${issue}: removal or body edit passed by actions.removals: ${redact(command).slice(0, 500)}`))}\n`, { mode: 0o600 });
}
