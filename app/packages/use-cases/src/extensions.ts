import {
  type ExtensionActionPath,
  type ExtensionActionRun,
  type ExtensionRunState,
  type ExtensionApprove,
  ExtensionCatalog,
  ExtensionId,
  type ExtensionInstallApproved,
  type ExtensionInstallUrl,
  ExtensionList,
  ActiveSkills,
  type Inventory,
  inventoryOf,
  RuleLayers,
  type ExtensionPath,
  type ExtensionSettingPath,
  type ExtensionSettingSet,
  ExtensionViewData,
  type ExtensionViewPath,
  VIEW_DATA,
  type Refusal,
  VALUE_MAX,
  valueRefusal,
} from '@cedarloom/core';
import { z } from 'zod';
import { type Exec } from './command-runner.ts';
import type { ExtensionRuns } from './extension-run.ts';
import type { Opened } from './opened.ts';
import { printed, whole } from './command-output.ts';
import { configCompare } from './settings.ts';

/** Each installed extension with its approval and views, from `cedarloom ext list --json`. */
export const extensionList = (exec: Exec): Promise<Opened<ExtensionList>> =>
  whole(exec, 'cedarloom', ['ext', 'list', '--json'], ExtensionList);

/**
 * What CedarLoom adds to the agents on this machine, from `cedarloom capabilities --json`, `config compare`, `config show
 * --json` and `ext list --json`; the first refusal when one of them fails.
 */
export const inventory = async (exec: Exec): Promise<Opened<Inventory>> => {
  const [skills, compare, rules, extensions] = await Promise.all([
    whole(exec, 'cedarloom', ['capabilities', '--json'], ActiveSkills),
    configCompare(exec),
    whole(exec, 'cedarloom', ['config', 'show', '--json'], RuleLayers),
    extensionList(exec),
  ]);
  if (!skills.ok) return skills;
  if (!compare.ok) return compare;
  if (!rules.ok) return rules;
  if (!extensions.ok) return extensions;
  return { ok: true, value: inventoryOf(skills.value, compare.value, rules.value, extensions.value) };
};

/** Each extension in the catalog, from `cedarloom ext list --catalog --json`. */
export const extensionCatalog = (exec: Exec): Promise<Opened<ExtensionCatalog>> =>
  whole(exec, 'cedarloom', ['ext', 'list', '--catalog', '--json'], ExtensionCatalog);

// The entry `entry` picks from the extension `id` names, where it is approved at its pinned commit; refused with `unknown`
// where the extension or the entry is not in the list, and as unapproved before anything of it runs.
const approvedEntry = <T>(
  list: ExtensionList,
  id: string,
  entry: (extension: ExtensionList[number]) => T | undefined,
  unknown: Refusal,
): Opened<T> => {
  const extension = list.find((one) => one.id === id);
  const found = extension === undefined ? undefined : entry(extension);
  if (extension === undefined || found === undefined) return { ok: false, refusal: unknown };
  return extension.approved
    ? { ok: true, value: found }
    : { ok: false, refusal: { code: 'extension.unapproved', params: { id } } };
};

// The command a view of the list runs and its kind, refused for a kind the app does not draw and for a command an action
// shares its name with, which `ext run` could take for the action and run unconfirmed.
const declaredView = (
  list: ExtensionList,
  { id, view }: ExtensionViewPath,
): Opened<{ kind: string; command: string }> => {
  const unknown: Refusal = { code: 'extension.unknown', params: { id, view } };
  const named = ({ views, actions }: ExtensionList[number]) => {
    const found = views.find(({ name }) => name === view);
    return found && { ...found, action: actions.some(({ name }) => name === found.command) };
  };
  const declared = approvedEntry(list, id, named, unknown);
  if (!declared.ok) return declared;
  const { kind, command, action } = declared.value;
  if (action) return { ok: false, refusal: { code: 'extension.ambiguous', params: { id, view, command } } };
  return Object.hasOwn(VIEW_DATA, kind)
    ? { ok: true, value: { kind, command } }
    : { ok: false, refusal: { code: 'extension.kind', params: { id, view, kind } } };
};

/**
 * A view of an extension: the output of the command it names, from `cedarloom ext run`, checked against the view's kind.
 * Only an approved extension's command runs; a refused view and data its kind refuses each show only their refusal.
 */
export const extensionView = async (exec: Exec, path: ExtensionViewPath): Promise<Opened<ExtensionViewData>> => {
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const declared = declaredView(list.value, path);
  if (!declared.ok) return declared;
  const { kind, command } = declared.value;
  const ran = await whole(exec, 'cedarloom', ['ext', 'run', path.id, command, '--json'], z.json());
  if (!ran.ok) return ran;
  const drawn = ExtensionViewData.safeParse({ kind, data: ran.value });
  if (drawn.success) return { ok: true, value: drawn.data };
  const field = ['$', ...(drawn.error.issues[0]?.path.slice(1).map(String) ?? [])].join('.');
  return { ok: false, refusal: { code: 'extension.data', params: { ...path, kind, field } } };
};

// Whether the owner consented to a run: confirmed in its body, or, for a call without an input, granted for the approved commit
// (`ext list` says which); an input and a run the page follows ask each time. With `remember`, the confirmed action is granted
// first (`ext grant`, which refuses an action with an input or a timeout), at the commit the list showed.
const consented = async (
  exec: Exec,
  { id, action }: ExtensionActionPath,
  { confirm, remember, input }: ExtensionActionRun,
  { granted, timeout, commit }: { granted?: boolean | undefined; timeout?: number | undefined; commit: string },
): Promise<Opened<null>> => {
  if (confirm !== true)
    return remember !== true && timeout === undefined && input === undefined && granted === true
      ? { ok: true, value: null }
      : { ok: false, refusal: { code: 'extension.action-unconfirmed', params: { id, action } } };
  if (remember !== true) return { ok: true, value: null };
  const done = await printed(exec, 'cedarloom', ['ext', 'grant', id, action, '--commit', commit]);
  return done.ok ? { ok: true, value: null } : done;
};

// The `ext run` arguments of an action of an approved extension the owner consented to run (`consented`), with the commit the
// list showed (`ext run` refuses the extension at another), `--confirm` where the body confirmed (a granted run passes none: `ext run`
// checks the grant itself) and its row key and input as JSON arguments; refused where the
// action is unknown, its extension unapproved, or it runs the other way (`long`: as a run).
const confirmedAction = async (
  exec: Exec,
  { id, action }: ExtensionActionPath,
  body: ExtensionActionRun,
  long: boolean,
): Promise<Opened<string[]>> => {
  const { row, input } = body;
  if (JSON.stringify([row ?? null, input ?? null]).length > VALUE_MAX)
    return { ok: false, refusal: { code: 'extension.action-size', params: { id, action, max: VALUE_MAX } } };
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const unknown: Refusal = { code: 'extension.action-unknown', params: { id, action } };
  const declared = approvedEntry(
    list.value,
    id,
    ({ actions, commit }) => {
      const found = actions.find(({ name }) => name === action);
      return found && commit !== undefined ? { ...found, commit } : undefined;
    },
    unknown,
  );
  if (!declared.ok) return declared;
  if ((declared.value.timeout !== undefined) !== long)
    return {
      ok: false,
      refusal: { code: long ? 'extension.action-short' : 'extension.action-long', params: { id, action } },
    };
  const consent = await consented(exec, { id, action }, body, declared.value);
  return consent.ok
    ? {
        ok: true,
        value: [
          id,
          action,
          '--commit',
          declared.value.commit,
          ...(body.confirm === true ? ['--confirm'] : []),
          ...rowAndInput(row, input),
        ],
      }
    : consent;
};

// The row key and the input of an action as `ext run` takes them, each a JSON argument.
const rowAndInput = (row: ExtensionActionRun['row'], input: ExtensionActionRun['input']): string[] => [
  ...(row === undefined ? [] : ['--row', JSON.stringify(row)]),
  ...(input === undefined ? [] : ['--input', JSON.stringify(input)]),
];

/**
 * Runs an action of an approved extension with `cedarloom ext run`, which the owner confirmed in the app or granted, with
 * the row key and the input the confirmation carries as JSON arguments, and answers with the JSON it printed, as text. A long-running
 * action is refused: it runs as a run (`extensionRunStart`).
 */
export const extensionAction = async (
  exec: Exec,
  path: ExtensionActionPath,
  body: ExtensionActionRun,
): Promise<Opened<string>> => {
  const args = await confirmedAction(exec, path, body, false);
  if (!args.ok) return args;
  const ran = await whole(exec, 'cedarloom', ['ext', 'run', ...args.value, '--json'], z.json());
  return ran.ok ? { ok: true, value: JSON.stringify(ran.value, null, 2) } : ran;
};

/**
 * Starts a long-running action of an approved extension, which the owner confirmed in the app, as a run of `runs` the page
 * follows; an action without a timeout is refused, as it runs as one call (`extensionAction`).
 */
export const extensionRunStart = async (
  exec: Exec,
  runs: ExtensionRuns,
  path: ExtensionActionPath,
  body: ExtensionActionRun,
): Promise<Opened<ExtensionRunState>> => {
  const args = await confirmedAction(exec, path, body, true);
  return args.ok ? runs.start(args.value) : args;
};

/**
 * Stores a setting an extension declares with `cedarloom ext set`, which checks it against the setting's schema, and answers
 * with the extensions after it. No extension code runs.
 */
export const extensionSettingSet = async (
  exec: Exec,
  { id, setting }: ExtensionSettingPath,
  { value }: ExtensionSettingSet,
): Promise<Opened<ExtensionList>> => {
  const tooLong = valueRefusal({ path: [id, setting], value });
  if (tooLong !== null) return { ok: false, refusal: tooLong };
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const declared = list.value.find((one) => one.id === id)?.settings.some(({ name }) => name === setting);
  if (declared !== true) return { ok: false, refusal: { code: 'extension.setting-unknown', params: { id, setting } } };
  const set = await printed(exec, 'cedarloom', ['ext', 'set', id, setting, JSON.stringify(value)]);
  return set.ok ? extensionList(exec) : set;
};

/**
 * Installs a catalog extension through `cedarloom ext add <id>` and approves it with `cedarloom ext approve <id> --yes`
 * after confirming the installed commit matches the catalog, returning the updated extension list.
 */
export const extensionInstallApproved = async (
  exec: Exec,
  { id }: ExtensionInstallApproved,
): Promise<Opened<ExtensionList>> => {
  const catalog = await extensionCatalog(exec);
  if (!catalog.ok) return catalog;
  if (!catalog.value.some((entry) => entry.id === id)) {
    return { ok: false, refusal: { code: 'extension.catalog-unknown', params: { id } } };
  }
  const current = await extensionList(exec);
  if (!current.ok) return current;
  if (current.value.some((one) => one.id === id)) {
    return { ok: false, refusal: { code: 'extension.installed', params: { id } } };
  }
  const added = await printed(exec, 'cedarloom', ['ext', 'add', id]);
  if (!added.ok) return added;
  const afterAdd = await extensionList(exec);
  if (!afterAdd.ok) return afterAdd;
  const installed = afterAdd.value.find((one) => one.id === id);
  if (installed?.catalog !== 'match') {
    return { ok: false, refusal: { code: 'extension.confirm-id', params: { id } } };
  }
  const approved = await printed(exec, 'cedarloom', ['ext', 'approve', id, '--yes']);
  return approved.ok ? extensionList(exec) : approved;
};

const addedIdFromOutput = (stdout: string): string | null => {
  const token = stdout.trim().split(/\s+/, 1)[0];
  if (token === undefined) return null;
  const parsed = ExtensionId.safeParse(token);
  return parsed.success ? parsed.data : null;
};

// Identifies ONLY the single extension created by this `ext add <url>` call, leaving any unrelated concurrent addition alone.
const ownCreatedEntry = (
  created: ExtensionList,
  addedStdout: string,
  url: string,
): ExtensionList[number] | undefined => {
  const fromUrl = created.filter((one) => one.source === url);
  if (fromUrl.length === 1) return fromUrl[0];
  const printedId = addedIdFromOutput(addedStdout);
  if (printedId !== null) {
    const byId = created.find((one) => one.id === printedId && (one.source === undefined || one.source === url));
    if (byId !== undefined) return byId;
  }
  return created.length === 1 && created[0]?.source === undefined ? created[0] : undefined;
};

/**
 * Installs an extension from a git URL through `cedarloom ext add <url>`, verifies its declared id matches the typed id
 * (removing only that mismatched addition without touching unrelated installs), and approves it with `--confirm <id>`.
 */
export const extensionInstallUrl = async (
  exec: Exec,
  { url, id }: ExtensionInstallUrl,
): Promise<Opened<ExtensionList>> => {
  const before = await extensionList(exec);
  if (!before.ok) return before;
  if (before.value.some((one) => one.id === id)) {
    return { ok: false, refusal: { code: 'extension.installed', params: { id } } };
  }
  const beforeIds = new Set(before.value.map((one) => one.id));
  const added = await printed(exec, 'cedarloom', ['ext', 'add', url]);
  if (!added.ok) return added;
  const after = await extensionList(exec);
  if (!after.ok) return after;
  const created = after.value.filter((one) => !beforeIds.has(one.id));
  const mine = ownCreatedEntry(created, added.value, url);
  if (mine === undefined) {
    const actual = created.map((one) => one.id).join(', ') || 'none';
    return {
      ok: false,
      refusal: { code: 'extension.id-mismatch-kept', params: { expected: id, actual, kept: actual } },
    };
  }
  if (mine.id !== id) {
    const removed = await printed(exec, 'cedarloom', ['ext', 'remove', mine.id]);
    if (!removed.ok) {
      return {
        ok: false,
        refusal: { code: 'extension.id-mismatch-kept', params: { expected: id, actual: mine.id, kept: mine.id } },
      };
    }
    return { ok: false, refusal: { code: 'extension.id-mismatch', params: { expected: id, actual: mine.id } } };
  }
  const approved = await printed(exec, 'cedarloom', ['ext', 'approve', id, '--confirm', id]);
  return approved.ok ? extensionList(exec) : approved;
};

/**
 * Approves an installed extension through `cedarloom ext approve`: verifies the reviewed commit when supplied, accepts
 * `--yes` for catalog matches, and requires `--confirm <id>` for unlisted or different-commit extensions.
 */
export const extensionApprove = async (
  exec: Exec,
  { id }: ExtensionPath,
  { confirm, commit }: ExtensionApprove,
): Promise<Opened<ExtensionList>> => {
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const found = list.value.find((one) => one.id === id);
  if (found === undefined) return { ok: false, refusal: { code: 'extension.not-installed', params: { id } } };
  if (commit !== undefined && found.commit !== commit) {
    return { ok: false, refusal: { code: 'extension.commit-changed', params: { id } } };
  }
  let args: string[];
  if (found.catalog === 'match' && confirm === true) {
    args = ['ext', 'approve', id, '--yes'];
  } else if (confirm === id) {
    args = ['ext', 'approve', id, '--confirm', id];
  } else {
    return { ok: false, refusal: { code: 'extension.confirm-id', params: { id } } };
  }
  const approved = await printed(exec, 'cedarloom', args);
  return approved.ok ? extensionList(exec) : approved;
};

const extensionMutate = async (exec: Exec, id: string, verb: 'update' | 'remove'): Promise<Opened<ExtensionList>> => {
  const list = await extensionList(exec);
  if (!list.ok) return list;
  if (!list.value.some((one) => one.id === id)) {
    return { ok: false, refusal: { code: 'extension.not-installed', params: { id } } };
  }
  const changed = await printed(exec, 'cedarloom', ['ext', verb, id]);
  return changed.ok ? extensionList(exec) : changed;
};

/**
 * Has the app ask before each run of an action again through `cedarloom ext revoke <id> <action>`, and answers with the
 * extension list after it; an action the list does not mark granted is refused first. No extension code runs.
 */
export const extensionRevoke = async (
  exec: Exec,
  { id, action }: ExtensionActionPath,
): Promise<Opened<ExtensionList>> => {
  const list = await extensionList(exec);
  if (!list.ok) return list;
  const granted = list.value.find((one) => one.id === id)?.actions.some((one) => one.name === action && one.granted);
  if (granted !== true) return { ok: false, refusal: { code: 'extension.grant-unknown', params: { id, action } } };
  const revoked = await printed(exec, 'cedarloom', ['ext', 'revoke', id, action]);
  return revoked.ok ? extensionList(exec) : revoked;
};

/** Updates an installed extension through `cedarloom ext update <id>` and answers with the updated extension list. */
export const extensionUpdate = (exec: Exec, { id }: ExtensionPath): Promise<Opened<ExtensionList>> =>
  extensionMutate(exec, id, 'update');

/** Removes an installed extension through `cedarloom ext remove <id>` and answers with the updated extension list. */
export const extensionRemove = (exec: Exec, { id }: ExtensionPath): Promise<Opened<ExtensionList>> =>
  extensionMutate(exec, id, 'remove');
