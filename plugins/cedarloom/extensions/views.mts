// Scheduled refreshes of extension views. Each poll the watcher runs the command of every approved extension's view that sets
// `refresh` (minutes) once its last run is that old, and keeps what it printed in the state folder (extension-views/<id>/<view>.json).
// `ext view` prints a kept output while it is younger than twice the interval and of the approval (commit and settings) that is
// current, else runs the command at once.
import { randomUUID } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateFolder } from '../core/state.mts';
import { escaped } from '../watcher/policy.mjs';
import { isObject } from './manifest.mts';
import { runExtensionCommand } from './run.mts';
import { approvalOf, readRegularJsonFile, verifyStoreDir } from './verify.mts';

const MINUTE = 60_000;

// A view's output as the last run kept it: when it ran, the approval it ran under, and the data, or why it failed.
type Kept = { at: string; approval: string } & ({ data: unknown } | { error: string });
type View = { name: string; command: string; refresh?: number };

const storeOf = (env: NodeJS.ProcessEnv) => join(stateFolder(env), 'extensions');
const keptFile = (env: NodeJS.ProcessEnv, id: string, view: string) => join(stateFolder(env), 'extension-views', id, `${view}.json`);
const own = (o: unknown, key: string): unknown => (isObject(o) && Object.hasOwn(o, key) ? o[key] : undefined);

// The views of extension id's stored manifest; none where the store or its records cannot be read.
function viewsOf(env: NodeJS.ProcessEnv, id: string): View[] {
  const store = storeOf(env);
  if (!verifyStoreDir(store)) return [];
  const views = own(own(own(readRegularJsonFile(join(store, 'extensions.json'), 'extensions.json'), id), 'manifest'), 'views');
  return Array.isArray(views) ? views.filter((v): v is View => typeof own(v, 'name') === 'string' && typeof own(v, 'command') === 'string') : [];
}

function readKept(file: string): Kept | null {
  try {
    const kept = readRegularJsonFile(file, file);
    return typeof own(kept, 'at') === 'string' && typeof own(kept, 'approval') === 'string' ? kept as Kept : null;
  } catch { return null; }
}

function keep(file: string, kept: Kept): void {
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(kept)}\n`, { flag: 'wx', mode: 0o600 });
    renameSync(tmp, file);
  } finally { rmSync(tmp, { force: true }); }
}

const ageOf = (kept: Kept, now: number) => now - Date.parse(kept.at);

// Runs the command of each approved extension's view with `refresh` whose last run, under the current approval, is at least that
// old, and keeps its output, or why it failed so a failing view waits its interval too. Each failure goes to log.
export async function refreshViews(env: NodeJS.ProcessEnv, now: number, log: (line: string) => void): Promise<void> {
  const store = storeOf(env);
  if (!verifyStoreDir(store)) return;
  const records = readRegularJsonFile(join(store, 'extensions.json'), 'extensions.json');
  for (const id of isObject(records) ? Object.keys(records).sort() : []) {
    const approval = approvalOf(id, env);
    if (approval === null) continue;
    for (const view of viewsOf(env, id).filter((v) => typeof v.refresh === 'number')) {
      const file = keptFile(env, id, view.name);
      const last = readKept(file);
      if (last !== null && last.approval === approval && ageOf(last, now) < view.refresh! * MINUTE) continue;
      const at = new Date(now).toISOString();
      try {
        keep(file, { at, approval, data: await runExtensionCommand(store, id, view.command, { env }) });
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        keep(file, { at, approval, error });
        log(`extension ${escaped(id)} view ${escaped(view.name)} not refreshed: ${error}`);
      }
    }
  }
}

// What view `view` of extension id shows: the output its last refresh kept, while younger than twice its interval and of the
// current approval, else its command's output now, which a view with `refresh` keeps.
export async function viewData(env: NodeJS.ProcessEnv, id: string, view: string, now: number): Promise<unknown> {
  const declared = viewsOf(env, id).find((v) => v.name === view);
  if (declared === undefined) throw new Error(`${escaped(id)} has no view ${escaped(view)}`);
  const file = keptFile(env, id, view);
  const approval = approvalOf(id, env);
  if (declared.refresh !== undefined && approval !== null) {
    const kept = readKept(file);
    if (kept !== null && 'data' in kept && kept.approval === approval && ageOf(kept, now) < 2 * declared.refresh * MINUTE) return kept.data;
  }
  const data = await runExtensionCommand(storeOf(env), id, declared.command, { env });
  if (declared.refresh !== undefined && approval !== null) keep(file, { at: new Date(now).toISOString(), approval, data });
  return data;
}
