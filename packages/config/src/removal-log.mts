// The watcher log lines of what a session changes on the tracker without the owner: a removal, or a body edit the guard cannot read, that
// autonomy.actions.removals passes, and each edit of an issue's text on a tracker that keeps the old one (docs/plugins/github.md#removals-need-your-consent).
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { doneLines } from '@cedarloom/shared/issue-text';
import { escaped } from '@cedarloom/shared/child';
import { stamp } from '@cedarloom/shared/log';
import { redact } from '@cedarloom/shared/redact';
import { stateFolder } from '@cedarloom/shared/state';

// Whether or not the watcher runs. A failed write throws: the guard then refuses the command, so nothing passes unrecorded.
function append(level: 'warn' | 'info', line: string, env: NodeJS.ProcessEnv) {
  const dir = join(stateFolder(env), 'watcher');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appendFileSync(join(dir, 'watcher.log'), `${stamp(level, escaped(line))}\n`, { mode: 0o600 });
}
// What stands before the text of a record whose call the guard asked the user about: it is written before the answer, which the guard does not see.
export const WAITS = 'waits for your answer: ';
// Appends "<repo>#<issue>: removal or body edit passed by autonomy.actions.removals: <command>" to watcher.log. asked: with WAITS before the text, here and below.
export function logRemoval(repo: string, issue: string, command: string, env: NodeJS.ProcessEnv = process.env, asked = false) {
  append('warn', `${repo}#${issue}: ${asked ? WAITS : ''}removal or body edit passed by autonomy.actions.removals: ${redact(command).slice(0, 500)}`, env);
}
// Appends "<repo>#<issue>: a session edits its text: <change>", a warning where Done when items go.
export function logBodyEdit(repo: string, issue: string, change: string, env: NodeJS.ProcessEnv = process.env, asked = false) {
  append(change.includes(GONE) ? 'warn' : 'info', `${repo}${/[/?]/.test(repo) ? '#' : '-'}${issue}: ${asked ? WAITS : ''}a session edits its text: ${redact(change).slice(0, 2000)}`, env);
}

// The issue providers whose tracker keeps an edited text's old versions on every plan, readable by whoever reads the issue. GitLab
// does on its paid plans alone, and Azure DevOps and Jira are not in: their edits need autonomy.actions.removals.
export const KEEPS_TEXT = new Set(['github', 'gitea', 'forgejo', 'linear']);
const GONE = 'Done when items gone: ';
// How a text changes from was to now, as the log names it.
export function bodyChange(was: string, now: string): string {
  const kept = new Set(doneLines(now));
  const gone = doneLines(was).filter((line) => !kept.has(line));
  return `${was.length} to ${now.length} characters, ${gone.length ? `${GONE}${gone.map((line) => `"${line}"`).join('; ')}` : 'no Done when item gone'}`;
}
