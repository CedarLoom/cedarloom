import {
  type ConfigScope,
  TriggerDisabled,
  TriggerEnabled,
  TriggerList,
  type TriggerPutBody,
  TriggerRunResult,
  TriggerTestResult,
} from '@cedarloom/core';
import { configSet, whole } from './cedarloom.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './store.ts';

const MAX_REASON = 500;

const classify = <T>(name: string, done: Opened<T>): Opened<T> => {
  if (done.ok || done.refusal.code !== 'command.failed' || done.refusal.params['exitCode'] !== 1) return done;
  const raw = typeof done.refusal.params['message'] === 'string' ? done.refusal.params['message'] : '';
  const flat = raw
    .trim()
    .split(/\s*\n\s*/)
    .join(' ');
  const reason = flat.length > MAX_REASON ? `${flat.slice(0, MAX_REASON)}…` : flat;
  if (flat === `trigger ${name}: not found`)
    return { ok: false, refusal: { code: 'trigger.unknown', params: { name } } };
  return { ok: false, refusal: { code: 'trigger.refused', params: { name, reason } } };
};

/** Lists merged declarative flow triggers via `cedarloom triggers list --json`. */
export const triggersList = (exec: Exec): Promise<Opened<TriggerList>> =>
  whole(exec, 'cedarloom', ['triggers', 'list', '--json'], TriggerList);

/** Enables a trigger in `scope` via `cedarloom triggers enable <name> --scope <scope> --json`. */
export const triggerEnable = async (exec: Exec, name: string, scope: ConfigScope): Promise<Opened<TriggerEnabled>> => {
  if (scope === 'project') {
    return {
      ok: false,
      refusal: {
        code: 'config.scope',
        params: { key: `flow.triggers.${name}.enabled`, scope, reason: 'schema', layer: null },
      },
    };
  }
  return classify(
    name,
    await whole(exec, 'cedarloom', ['triggers', 'enable', name, '--scope', scope, '--json'], TriggerEnabled),
  );
};

/** Disables a trigger in `scope` via `cedarloom triggers disable <name> --scope <scope> --json`. */
export const triggerDisable = async (exec: Exec, name: string, scope: ConfigScope): Promise<Opened<TriggerDisabled>> =>
  classify(
    name,
    await whole(exec, 'cedarloom', ['triggers', 'disable', name, '--scope', scope, '--json'], TriggerDisabled),
  );

/** Runs a side-effect-free dry-run check via `cedarloom triggers test <name> --json`. */
export const triggerTest = async (exec: Exec, name: string): Promise<Opened<TriggerTestResult>> =>
  classify(name, await whole(exec, 'cedarloom', ['triggers', 'test', name, '--json'], TriggerTestResult));

/** Fires a trigger immediately via `cedarloom triggers run <name> --json`. */
export const triggerRun = async (exec: Exec, name: string): Promise<Opened<TriggerRunResult>> =>
  classify(name, await whole(exec, 'cedarloom', ['triggers', 'run', name, '--json'], TriggerRunResult));

// Writes each supplied field of a project-scope narrowing override individually so an omitted `enabled: false` stays intact.
const putProjectFields = async (
  exec: Exec,
  name: string,
  entries: readonly [string, unknown][],
): Promise<Opened<null>> => {
  const [first, ...rest] = entries;
  if (first === undefined) return { ok: true, value: null };
  const [field, value] = first;
  const set = await configSet(exec, 'project', `flow.triggers.${name}.${field}`, JSON.stringify(value));
  return set.ok ? putProjectFields(exec, name, rest) : { ok: false, refusal: set.refusal };
};

/** Writes a trigger definition or narrowing override via `cedarloom config set` and returns the refreshed list. */
export const triggerPut = async (exec: Exec, name: string, body: TriggerPutBody): Promise<Opened<TriggerList>> => {
  const { scope, ...spec } = body;
  if (scope === 'project') {
    const entries = Object.entries(spec).filter(([, value]) => value !== undefined);
    if (entries.length === 0) {
      return {
        ok: false,
        refusal: {
          code: 'config.refused',
          params: { key: `flow.triggers.${name}`, reason: 'at least one narrowing field is required in project scope' },
        },
      };
    }
    const set = await putProjectFields(exec, name, entries);
    return set.ok ? triggersList(exec) : { ok: false, refusal: set.refusal };
  }
  const set = await configSet(exec, scope, `flow.triggers.${name}`, JSON.stringify(spec));
  return set.ok ? triggersList(exec) : { ok: false, refusal: set.refusal };
};
