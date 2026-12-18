// Scheduled refreshes of extension views. Each poll the watcher runs the command of every approved extension's view that sets
// `refresh` (minutes) once its last run is that old, and keeps what it printed in the state folder (extension-views/<id>/<view>.json).
// `ext view` prints a kept output while it is younger than twice the interval and of the approval (commit and settings) that is
// current, else runs the command at once.
import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateFolder } from '../core/state.mts';
import { escaped } from '../watcher/policy.mjs';
import { ID, isObject, NAME } from './manifest.mts';
import { runExtensionCommand } from './run.mts';
import { approvalOf, readRegularJsonFile, verifyStoreDir } from './verify.mts';

const MINUTE = 60_000;

// A view's run: when it ran, and the data it printed or why it failed; kept with the approval it ran under.
type Run = { at: string } & ({ data: unknown } | { error: string });
type Kept = Run & { approval: string };
type View = { name: string; command: string; refresh?: number };

const storeOf = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'extensions');
const keptFile = (env: NodeJS.ProcessEnv, id: string, view: string) => join(stateFolder(env), 'extension-views', id, `${view}.json`);
const own = (o: unknown, key: string): unknown => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

// The views of extension id's stored manifest whose names can name a file; none where the store or its records cannot be read.
function viewsOf(env: NodeJS.ProcessEnv, id: string): View[] {
  const store = storeOf(env);
  if (!verifyStoreDir(store)) return [];
  const views = own(own(own(readRegularJsonFile(join(store, 'extensions.json'), 'extensions.json'), id), 'manifest'), 'views');
  return Array.isArray(views) ? views.filter((v): v is View => typeof own(v, 'name') === 'string' && NAME.test(own(v, 'name') as string) && typeof own(v, 'command') === 'string') : [];
}

function readKept(file: string): Kept | null {
  try {
    const kept = readRegularJsonFile(file, file);
    return typeof own(kept, 'at') === 'string' && typeof own(kept, 'approval') === 'string' ? kept as Kept : null;
  } catch { return null; }
}

// Whether kept output is younger than limit milliseconds: never output from the future, as after the clock went back.
const fresh = (kept: Kept, now: number, limit: number) => {
  const age = now - Date.parse(kept.at);
  return age >= 0 && age < limit;
};

// Keeps run, unless the approval changed while it ran: then it may come from another commit or other settings than approval names.
function keep(env: NodeJS.ProcessEnv, id: string, file: string, approval: string, run: Run): void {
  if (approvalOf(id, env) !== approval) return;
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify({ ...run, approval })}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally { rmSync(tmp, { force: true }); }
}

// Runs the command of each approved extension's view with `refresh` whose last run, under the current approval, is at least that
// old, and keeps its output, or why it failed so a failing view waits its interval too. It starts no view once the clock passes
// until, so a slow extension holds the poll up only so long; the views left run at the next poll. Each failure goes to log.
export async function refreshViews(env: NodeJS.ProcessEnv, now: number, log: (line: string) => void, until: number): Promise<void> {
  const store = storeOf(env);
  if (!verifyStoreDir(store)) return;
  const records = readRegularJsonFile(join(store, 'extensions.json'), 'extensions.json');
  for (const id of isObject(records) ? Object.keys(records).filter((key) => ID.test(key)).sort() : []) {
    const approval = approvalOf(id, env);
    if (approval === null) continue;
    for (const view of viewsOf(env, id).filter((v) => typeof v.refresh === 'number')) {
      const file = keptFile(env, id, view.name);
      const last = readKept(file);
      if (last !== null && last.approval === approval && fresh(last, now, view.refresh! * MINUTE)) continue;
      if (Date.now() >= until) return;
      const at = new Date(now).toISOString();
      let run: Run;
      try {
        run = { at, data: await runExtensionCommand(store, id, view.command, { env }) };
      } catch (e) {
        run = { at, error: reason(e) };
        log(`extension ${id} view ${view.name} not refreshed: ${run.error}`);
      }
      try { keep(env, id, file, approval, run); } catch (e) { log(`extension ${id} view ${view.name}: its output not kept: ${reason(e)}`); }
    }
  }
}

// What view `view` of extension id shows: the output its last refresh kept, while younger than twice its interval and of the
// current approval, else its command's output now, which a view with `refresh` keeps; a failed keep goes to warn.
export async function viewData(env: NodeJS.ProcessEnv, id: string, view: string, now: number, warn: (line: string) => void): Promise<unknown> {
  const declared = viewsOf(env, id).find((v) => v.name === view);
  if (declared === undefined) throw new Error(`${escaped(id)} has no view ${escaped(view)}`);
  const file = keptFile(env, id, view);
  const approval = approvalOf(id, env);
  if (declared.refresh !== undefined && approval !== null) {
    const kept = readKept(file);
    if (kept !== null && 'data' in kept && kept.approval === approval && fresh(kept, now, 2 * declared.refresh * MINUTE)) return kept.data;
  }
  const data = await runExtensionCommand(storeOf(env), id, declared.command, { env });
  if (declared.refresh !== undefined && approval !== null) {
    try { keep(env, id, file, approval, { at: new Date(now).toISOString(), data }); } catch (e) { warn(`warning: extension ${id} view ${view}: its output not kept: ${escaped(reason(e))}`); }
  }
  return data;
}

// Deletes the outputs kept of extension id's views, as removing the extension does.
export const forgetViews = (env: NodeJS.ProcessEnv, id: string) => rmSync(join(stateFolder(env), 'extension-views', id), { recursive: true, force: true });
