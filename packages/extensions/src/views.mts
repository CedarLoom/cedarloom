// Scheduled refreshes of extension views. Each poll the watcher runs the command of every approved extension's view that sets
// `refresh` (minutes) once its last run is that old, the longest waiting first, and keeps what it printed in the state folder
// (extension-views/<id>/<view>.json). `ext view` prints a kept output while it is younger than twice the interval and of the
// approval (commit and settings) that is current, else runs the command at once. Every run holds the store lock, so no update,
// setting change or removal of the extension happens while its code runs or its output is kept.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { withLockAsync } from '@cedarloom/shared/lock';
import { stateFolder } from '@cedarloom/shared/state';
import { escaped } from '@cedarloom/shared/child';
import { ID, NAME } from '@cedarloom/contracts/names';

import { runExtensionCommand } from './run.mts';
import { approvalOf, madeStoreDir, MAX_JSON_FILE_BYTES, readRegularJsonFile, recordsIn, storeLock } from './verify.mts';
import { writeFileAtomic } from '@cedarloom/shared/atomic-write';
import { isObject } from '@cedarloom/shared/is-object';

const MINUTE = 60_000;
// A kept output holds the command's data with its time and approval. The data is the JSON a run printed, at most 1 MiB, written
// anew: that grows it up to 4.4 times, as `1e20,` prints as 100000000000000000000, so any data a run accepts fits.
const MAX_KEPT_BYTES = 5 * MAX_JSON_FILE_BYTES;
// How long `ext view` waits for a change of the store, or another view's run, to finish.
const VIEW_LOCK_WAIT_MS = 45_000;

// A view's run: when it ran, and the data it printed or why it failed; kept with the approval it ran under.
type Run = { at: string } & ({ data: unknown } | { error: string });
type Kept = Run & { approval: string };
type View = { name: string; command: string; refresh?: number };

const storeOf = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'extensions');
const keptFolder = (env: NodeJS.ProcessEnv, id: string) => join(stateFolder(env), 'extension-views', id);
const keptFile = (env: NodeJS.ProcessEnv, id: string, view: string) => join(keptFolder(env, id), `${view}.json`);
const own = (o: unknown, key: string): unknown => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Whether name is an action of extension id's manifest.
export function hasAction(env: NodeJS.ProcessEnv, id: string, name: string): boolean {
  const actions = own(own(own(recordsIn(env), id), 'manifest'), 'actions');
  return Array.isArray(actions) && actions.some((a) => own(a, 'name') === name);
}

// The views of extension id's manifest whose names can name a file.
function viewsOf(env: NodeJS.ProcessEnv, id: string): View[] {
  const views = own(own(own(recordsIn(env), id), 'manifest'), 'views');
  return Array.isArray(views) ? views.filter((v): v is View => typeof own(v, 'name') === 'string' && NAME.test(own(v, 'name') as string) && typeof own(v, 'command') === 'string') : [];
}

function readKept(file: string): Kept | null {
  try {
    const kept = readRegularJsonFile(file, file, MAX_KEPT_BYTES);
    return typeof own(kept, 'at') === 'string' && typeof own(kept, 'approval') === 'string' ? kept as Kept : null;
  } catch { return null; }
}

// Whether kept output is younger than limit milliseconds: never output from the future, as after the clock went back.
const fresh = (kept: Kept, now: number, limit: number) => {
  const age = now - Date.parse(kept.at);
  return age >= 0 && age < limit;
};

// Keeps run, which ran under approval while the store lock was held; output too large to keep, such as a long error, is kept as
// an error, so the view still waits its interval.
function keep(file: string, approval: string, run: Run): void {
  let text = `${JSON.stringify({ ...run, approval })}\n`;
  if (Buffer.byteLength(text) > MAX_KEPT_BYTES) text = `${JSON.stringify({ at: run.at, error: 'output too large to keep', approval })}\n`;
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  writeFileAtomic(file, text);
}

// Runs view's command holding the store lock, and keeps its output where the view sets `refresh` and the extension is approved;
// the command refuses an extension that is not. A failed keep goes to warn; only a lock that cannot be taken throws.
async function runView(env: NodeJS.ProcessEnv, realStore: string, id: string, view: View, now: number, wait: number, warn: (line: string) => void): Promise<Run> {
  return withLockAsync(storeLock(realStore), () => runHeld(env, realStore, id, view, now, warn), wait);
}
// runView for a caller that holds the store lock.
async function runHeld(env: NodeJS.ProcessEnv, realStore: string, id: string, view: View, now: number, warn: (line: string) => void): Promise<Run> {
  const approval = approvalOf(id, env);
  const at = new Date(now).toISOString();
  let run: Run;
  try {
    run = { at, data: await runExtensionCommand(realStore, id, view.command, { env }) };
  } catch (e) {
    run = { at, error: reason(e) };
  }
  if (view.refresh !== undefined && approval !== null) {
    try { keep(keptFile(env, id, view.name), approval, run); } catch (e) { warn(`extension ${id} view ${view.name}: its output not kept: ${reason(e)}`); }
  }
  return run;
}

// When this process last started each view's refresh (`<id>/<view>`), whether or not its output could be kept.
const started = new Map<string, number>();

// Runs the command of each approved extension's view with `refresh` whose last run, under the current approval, is at least that
// old, and keeps its output, or why it failed so a failing view waits its interval too. The view whose last start, kept or in
// this process, is oldest goes first, one never run before all, so the views a poll leaves run first at the next even where no
// output can be kept. The extensions run beside each other, the views of one after each other, so one that hangs holds up its own alone.
// It starts no view once the clock passes until, or while a change of the store holds its lock. Each failure goes to log.
export async function refreshViews(env: NodeJS.ProcessEnv, now: number, log: (line: string) => void, until: number): Promise<void> {
  const due: { id: string; view: View; last: number }[] = [];
  for (const id of Object.keys(recordsIn(env)).filter((key) => ID.test(key)).sort()) {
    const approval = approvalOf(id, env);
    if (approval === null) continue;
    for (const view of viewsOf(env, id).filter((v) => typeof v.refresh === 'number')) {
      const kept = readKept(keptFile(env, id, view.name));
      const current = kept !== null && kept.approval === approval;
      if (current && fresh(kept, now, view.refresh! * MINUTE)) continue;
      due.push({ id, view, last: Math.max(current ? Date.parse(kept.at) : -Infinity, started.get(`${id}/${view.name}`) ?? -Infinity) });
    }
  }
  if (!due.length) return;
  const realStore = madeStoreDir(storeOf(env));
  const byExtension = Map.groupBy(due.sort((a, b) => a.last - b.last), ({ id }) => id);
  try {
    await withLockAsync(storeLock(realStore), () => Promise.all([...byExtension.values()].map(async (views) => {
      for (const { id, view } of views) {
        if (Date.now() >= until) return;
        const run = await runHeld(env, realStore, id, view, now, log);
        started.set(`${id}/${view.name}`, now);
        if ('error' in run) log(`extension ${id} view ${view.name} not refreshed: ${run.error}`);
      }
    })));
  } catch (e) {
    // A change of the store holds its lock: the views wait for the next poll.
    log(`extension views not refreshed: ${reason(e)}`);
  }
}

// What view `view` of extension id shows: the output its last refresh kept, while younger than twice its interval and of the
// current approval, else its command's output now, which a view with `refresh` keeps; a failed keep goes to warn. A view without
// `refresh` keeps nothing, so it takes no lock and the views of a page run beside each other.
export async function viewData(env: NodeJS.ProcessEnv, id: string, view: string, now: number, warn: (line: string) => void): Promise<unknown> {
  const declared = viewsOf(env, id).find((v) => v.name === view);
  if (declared === undefined) throw new Error(`${escaped(id)} has no view ${escaped(view)}`);
  if (declared.refresh === undefined) return runExtensionCommand(storeOf(env), id, declared.command, { env });
  const approval = approvalOf(id, env);
  if (approval !== null) {
    const kept = readKept(keptFile(env, id, view));
    if (kept !== null && 'data' in kept && kept.approval === approval && fresh(kept, now, 2 * declared.refresh * MINUTE)) return kept.data;
  }
  const run = await runView(env, madeStoreDir(storeOf(env)), id, declared, now, VIEW_LOCK_WAIT_MS, (line) => warn(`warning: ${escaped(line)}`));
  if ('error' in run) throw new Error(run.error);
  return run.data;
}

// Whether outputs of extension id's views are kept.
export const hasKeptViews = (env: NodeJS.ProcessEnv, id: string) => existsSync(keptFolder(env, id));

// Deletes the outputs kept of extension id's views, as removing the extension does, and a run of its action, which may change what they show.
// shortcut: a refresh under way as an action ends may keep what it read before it, until the next one; take the store lock once that misleads.
export const forgetViews = (env: NodeJS.ProcessEnv, id: string) => rmSync(keptFolder(env, id), { recursive: true, force: true });
