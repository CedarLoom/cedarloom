// cedarloom triggers: the flow triggers of the config here.
import { existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { scan, Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { type ConfigScope, SCOPES } from '../config-edit.mts';
import { repoHere, write } from '../config-write.mts';
import { forward } from '../forward.mts';
import { host, pluginScript, userFile } from '../plugin.mts';
import { run } from '../process.mts';
import { isObject, printable, readJson } from '../values.mts';

// triggers events: the plugin's event catalog for the folder here, with the repository's labels for the label fields. labels is null
// with no repository, an issues provider that keeps no label list (null from labelNames) or a failed read, whose error labelsError names.
async function triggerEvents(json: boolean) {
  const out = run(process.execPath, [pluginScript('packages/watcher/src/triggers-cli.mts'), 'events', '--json']);
  if (out.status !== 0) throw new Error(out.stderr.trimEnd() || `the watcher's triggers events failed with exit status ${out.status}`);
  const doc = JSON.parse(out.stdout) as { repo: string | null; events: { name: string; category: string; description: string; supported: boolean; unsupportedReason: string | null }[] };
  let labels: string[] | null = null, labelsError: string | null = null;
  if (doc.repo) try { labels = await host<string[] | null>('issues', 'labelNames', doc.repo, doc.repo); } catch (e) { labelsError = (e as Error).message; }
  if (json) return console.log(JSON.stringify({ ...doc, labels, labelsError }));
  for (const e of doc.events) console.log(`${e.name} (${e.category}): ${e.description}${e.supported ? '' : ` [${e.unsupportedReason ?? 'unsupported'}]`}`);
  console.log(printable(labelsError ? `labels: not read, ${labelsError}` : `labels: ${labels !== null ? labels.join(', ') || 'none' : doc.repo ? 'the issues provider keeps no label list' : 'no repository here'}`));
}

// The entries over the user config's trigger name that the loader would refuse once its definition goes: each owner's and
// repository's section in the user config, and the project config of the folder here; with login, only the sections of that
// owner's repositories, whose definition an owner section may hold. Other clones' project configs cannot be seen from here.
function triggerOverrides(name: string, login?: string): string[] {
  const sets = (doc: unknown) => {
    const triggers = isObject(doc) && isObject(doc['flow']) ? doc['flow']['triggers'] : undefined;
    return isObject(triggers) && Object.hasOwn(triggers, name);
  };
  const user = readJson(userFile());
  const found = (login === undefined ? ['owners', 'repos'] as const : ['repos'] as const).flatMap((section) => {
    const entries = isObject(user) && isObject(user[section]) ? user[section] : {};
    const ofOwner = ([key]: [string, unknown]) => login === undefined || key.toLowerCase().startsWith(`${login.toLowerCase()}/`);
    return Object.entries(entries).filter((entry) => ofOwner(entry) && sets(entry[1])).map(([key]) => `${section}.${key}.flow.triggers.${name} in ${userFile()}`);
  });
  // Only a regular file: a FIFO there would hang the read.
  const project = join(process.cwd(), 'cedarloom.json');
  if (existsSync(project) && lstatSync(project).isFile() && sets(readJson(project))) found.push(`flow.triggers.${name} in ${project}`);
  return found;
}

const TRIGGERS_USAGE = 'triggers list|events [--json], triggers preview <file|-> [--json], triggers enable|disable|remove <name> [--scope user|owner|local|project] [--json] or triggers run|test <name> [--json]';
// A trigger name, as the plugin's packages/flow/src/journal.mts checks it: 2 to 64 lowercase letters, digits and -, from a letter to a letter or digit.
const TRIGGER_NAME = /^[a-z][a-z0-9-]{0,62}[a-z0-9]$/;
function triggersArgs(args: string[]): Triggers {
  const [sub = '', ...rest] = args;
  const s = scan(rest, { json: {}, scope: { value: 'plain' } }, TRIGGERS_USAGE, { max: 1, dash: sub === 'preview' });
  const [nameArg] = s.positionals, json = s.has('json'), given = s.one('scope');
  if (given !== undefined && !SCOPES.includes(given as ConfigScope)) throw new Usage(TRIGGERS_USAGE);
  const scope = given as ConfigScope | undefined;
  if ((sub === 'list' || sub === 'events') && nameArg === undefined && scope === undefined) return { name: 'triggers', sub, json };
  if ((sub === 'test' || sub === 'run' || sub === 'preview') && nameArg !== undefined && scope === undefined) return { name: 'triggers', sub, nameArg, json };
  if ((sub === 'enable' || sub === 'disable') && nameArg !== undefined) {
    return { name: 'triggers toggle', enable: sub === 'enable', trigger: nameArg, scope: scope ?? 'user', json };
  }
  if (sub === 'remove' && nameArg !== undefined && TRIGGER_NAME.test(nameArg)) return { name: 'triggers remove', trigger: nameArg, scope: scope ?? 'user', json };
  throw new Usage(TRIGGERS_USAGE);
}

type Triggers =
  | { name: 'triggers'; sub: 'list' | 'events' | 'preview' | 'test' | 'run'; nameArg?: string; json: boolean }
  | { name: 'triggers toggle'; enable: boolean; trigger: string; scope: ConfigScope; json: boolean }
  | { name: 'triggers remove'; trigger: string; scope: ConfigScope; json: boolean };
const cli = () => pluginScript('packages/watcher/src/triggers-cli.mts');
// The trigger as the script shows it; without one, its exit status is this command's.
function shownTrigger(trigger: string): { enabled?: boolean } | undefined {
  const out = run(process.execPath, [cli(), 'show', trigger, '--json']);
  if (out.status === 0) return JSON.parse(out.stdout) as { enabled?: boolean };
  if (out.stderr) console.error(out.stderr.trimEnd());
  process.exitCode = out.status;
  return undefined;
}
function toggle(c: Extract<Triggers, { name: 'triggers toggle' }>) {
  if (!shownTrigger(c.trigger)) return;
  write({ name: 'config set', scope: c.scope, key: ['flow', 'triggers', c.trigger, 'enabled'], value: c.enable }, undefined, c.json);
  const after = shownTrigger(c.trigger);
  if (!after) return;
  const effective = Boolean(after.enabled);
  if (c.json) console.log(JSON.stringify({ name: c.trigger, scope: c.scope, enabled: c.enable, effective }));
  else console.log(`${c.trigger}: set enabled=${String(c.enable)} in ${c.scope} (effective: ${effective ? 'enabled' : 'disabled'})`);
}
function remove(c: Extract<Triggers, { name: 'triggers remove' }>) {
  const owner = c.scope === 'owner' ? repoHere()?.split('/')[0] : undefined;
  const overrides = c.scope === 'user' ? triggerOverrides(c.trigger) : owner !== undefined ? triggerOverrides(c.trigger, owner) : [];
  if (overrides.length) throw new Error(`not written: ${overrides.join(' and ')} still change trigger ${c.trigger}; remove them first (--scope owner, local or project)`);
  write({ name: 'config set', scope: c.scope, key: ['flow', 'triggers', c.trigger], value: null, present: true }, undefined, c.json);
  if (c.json) console.log(JSON.stringify({ name: c.trigger, scope: c.scope, removed: true }));
  else console.log(`${c.trigger}: removed from the ${c.scope} config`);
}
export default command({
  help: { order: 540, text: `  triggers list [--json]           list merged flow triggers with layer, enabled state, event support and cursor
  triggers events [--json]         list the events a trigger can fire on, whether the providers here report each, and the labels here
  triggers preview <file|-> [--json]
                                   dry-run a draft trigger (a file, or stdin for -): what it would match here now, with no write
  triggers enable|disable <name> [--scope user|owner|local|project] [--json]
                                   switch a flow trigger on or off in the chosen config layer (the most specific of user, owner and local wins; project only switches off)
  triggers remove <name> [--scope user|owner|local|project] [--json]
                                   delete a flow trigger's entry from the chosen config layer (user by default), keeping a backup
  triggers test <name> [--json]    dry-run a flow trigger against current state with no side effects
  triggers run <name> [--json]     fire a flow trigger now, checking supportedEvents, readyHold and locks` },
  helps: true,
  parse: triggersArgs,
  run(c) {
    if (c.name === 'triggers toggle') return toggle(c);
    if (c.name === 'triggers remove') return remove(c);
    if (c.sub === 'events') return triggerEvents(c.json);
    forward(cli(), [c.sub, ...(c.nameArg === undefined ? [] : [c.nameArg]), ...(c.json ? ['--json'] : [])]);
  },
  action(c) {
    if (c.name === 'triggers') return undefined;
    return { command: c.name === 'triggers remove' ? c.name : `triggers ${c.enable ? 'enable' : 'disable'}`, target: `${c.scope} ${c.trigger}` };
  },
});
