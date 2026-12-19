// The watcher log line of a removal a session made without the owner's consent because ownerAsk is bypass (docs/watcher/config.md#owner-asks).
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { escaped } from '../watcher/policy.mjs';
import { stamp } from '../watcher/log.mts';
import { stateFolder } from './state.mts';

// Appends "<repo>#<issue>: removal at ownerAsk bypass: <command>" to watcher.log, whether or not the watcher runs. A failed write throws:
// the guard then refuses the command, so no removal passes unrecorded.
export function logRemoval(repo: string, issue: string, command: string, env: NodeJS.ProcessEnv = process.env) {
  const dir = join(stateFolder(env), 'watcher');
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'watcher.log'), `${stamp('warn', escaped(`${repo}#${issue}: removal at ownerAsk bypass: ${command}`))}\n`);
}
