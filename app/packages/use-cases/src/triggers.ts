import {
  type ConfigScope,
  TRIGGER_KEYS,
  TriggerDisabled,
  TriggerEnabled,
  TriggerEvents,
  TriggerList,
  TriggerPreview,
  type TriggerPreviewBody,
  type TriggerPutBody,
  TriggerRemoved,
  TriggerRunResult,
  TriggerTestResult,
} from '@cedarloom/core';
import { type ConfigRead, configSet, isEntry, scopeSettings } from './settings.ts';
import { whole } from './command-output.ts';
import type { Exec } from './command-runner.ts';
import type { Opened } from './opened.ts';

const MAX_REASON = 500;

// A failed command's exit status as a refusal with its reason: exits lists the statuses that carry one, 1 by default.
const classify = <T>(name: string, done: Opened<T>, exits: readonly unknown[] = [1]): Opened<T> => {
  if (done.ok || done.refusal.code !== 'command.failed' || !exits.includes(done.refusal.params['exitCode']))
    return done;
  const raw = typeof done.refusal.params['message'] === 'string' ? done.refusal.params['message'] : '';
  const flat = raw
    .trim()
    .split(/\s*\n\s*/)
    .join(' ');
  const reason = flat.length > MAX_REASON ? `${flat.slice(0, MAX_REASON)}…` : flat;
  return { ok: false, refusal: { code: 'trigger.refused', params: { name, reason } } };
};

/** Lists merged declarative flow triggers via `cedarloom triggers list --json`. */
export const triggersList = (exec: Exec): Promise<Opened<TriggerList>> =>
  whole(exec, 'cedarloom', ['triggers', 'list', '--json'], TriggerList);

/** The trigger event catalog via `cedarloom triggers events --json`, with the repository's labels. */
export const triggersEvents = (exec: Exec): Promise<Opened<TriggerEvents>> =>
  whole(exec, 'cedarloom', ['triggers', 'events', '--json'], TriggerEvents);

/** A draft trigger's matches in the clone, as a dry run that writes nothing, via `cedarloom triggers preview - --json` with the draft on
 * stdin; a draft the CLI refuses (exit 2) or a read that fails (exit 1) answers `trigger.refused` with its reason. */
export const triggersPreview = async (exec: Exec, draft: TriggerPreviewBody): Promise<Opened<TriggerPreview>> => {
  const args = ['triggers', 'preview', '-', '--json'];
  const input = `${JSON.stringify(draft)}\n`;
  return classify(
    'preview',
    await whole((command, a) => exec(command, a, a === args ? input : undefined), 'cedarloom', args, TriggerPreview),
    [1, 2],
  );
};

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

/** Deletes a trigger's entry from `scope` via `cedarloom triggers remove <name> --scope <scope> --json`. */
export const triggerRemove = async (exec: Exec, name: string, scope: ConfigScope): Promise<Opened<TriggerRemoved>> =>
  classify(
    name,
    await whole(exec, 'cedarloom', ['triggers', 'remove', name, '--scope', scope, '--json'], TriggerRemoved),
  );

/** Runs a side-effect-free dry-run check via `cedarloom triggers test <name> --json`. */
export const triggerTest = async (exec: Exec, name: string): Promise<Opened<TriggerTestResult>> =>
  classify(name, await whole(exec, 'cedarloom', ['triggers', 'test', name, '--json'], TriggerTestResult));

/** Fires a trigger immediately via `cedarloom triggers run <name> --json`. */
export const triggerRun = async (exec: Exec, name: string): Promise<Opened<TriggerRunResult>> =>
  classify(name, await whole(exec, 'cedarloom', ['triggers', 'run', name, '--json'], TriggerRunResult));

// What the config of `scope` sets on trigger `name`, none where it does not name it.
const triggerEntry = async (
  exec: Exec,
  config: ConfigRead,
  name: string,
  scope: ConfigScope,
): Promise<Opened<Record<string, unknown>>> => {
  const read = await scopeSettings(exec, config);
  if (!read.ok) return read;
  const { flow } = read.value.scopes[scope];
  const triggers = isEntry(flow) ? flow['triggers'] : undefined;
  const entry = isEntry(triggers) && Object.hasOwn(triggers, name) ? triggers[name] : undefined;
  return { ok: true, value: isEntry(entry) ? entry : {} };
};

/**
 * Writes a trigger definition or override via `cedarloom config set` and returns the refreshed list. The entry's keys the app does
 * not know stay, and a project override keeps each field it leaves out; an override left with no key goes from the scope.
 */
export const triggerPut = async (
  exec: Exec,
  config: ConfigRead,
  name: string,
  body: TriggerPutBody,
): Promise<Opened<TriggerList>> => {
  const { scope, ...raw } = body;
  const defined = Object.entries(raw).filter(([, value]) => value !== undefined);
  const before = await triggerEntry(exec, config, name, scope);
  if (!before.ok) return before;
  const kept = Object.entries(before.value).filter(([key]) => scope === 'project' || !TRIGGER_KEYS.has(key));
  const entry = Object.fromEntries([...kept, ...defined]);
  const value = Object.keys(entry).length === 0 ? null : entry;
  const set = await configSet(exec, scope, `flow.triggers.${name}`, JSON.stringify(value));
  return set.ok ? triggersList(exec) : { ok: false, refusal: set.refusal };
};
