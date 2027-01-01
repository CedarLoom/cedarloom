// Usage: node ext.mts add <git url> [--id <id>] [--commit <sha>] [--json] | list [--json] | approve <id> [--commit <sha>] [--confirm <id> | --dry-run] | update <id> [--commit <sha>] | set <id> <key> <value> | grant <id> <action> [--commit <sha>] | revoke <id> <action> | run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | run <id> <check> --point <point> (JSON on stdin) | view <id> <view> [--json] | remove <id>
// User-scope extension store ($XDG_STATE_HOME/cedarloom/extensions/): fetches one pinned commit with hooks, submodules and filters
// off, checks cedarloom-extension.json from git's object database, records it as not approved, lists the extensions, those that ship
// with CedarLoom (built-in.mts) included, approves an extension after showing its source, commit, contributions and files (facts.mts), updates
// an extension (an approved one stays in use until the new version is approved), stores schema-checked settings, grants or revokes running an action from the app
// without asking (grants.json), runs an approved extension command or action with a scrubbed
// environment, timeout, output cap and schema check, or a check at a flow point (packages/flow/src/point-step.mts), prints a view's data (views.mts),
// or removes one. Only ext run and ext view execute extension code.
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { gitProgram } from '@cedarloom/shared/git';
import { POINTS, type PointName } from '@cedarloom/config/flow';
import { help } from '@cedarloom/shared/help';
import { withLock } from '@cedarloom/shared/lock';
import { escaped, printableJson } from '@cedarloom/shared/child';
import { Failure, report } from '@cedarloom/shared/failure';
import { contributions } from '@cedarloom/contracts/manifest';
import { isBuiltIn } from '@cedarloom/contracts/built-in';
import { ID, NAME, parseUrl, type Scheme } from '@cedarloom/contracts/names';
import { hasNonFiniteNumber, hasSecretSchema, schemaErrors, validateSchema } from '@cedarloom/contracts/schema';
import { approveExtension, grantAction, revokeAction } from './approve.mts';
import { switchHint, withBuiltIns } from './built-in.mts';
import { commitArg, commitOption, parseFlags, type Runtime } from './command-line.mts';
import { fetchAndValidate } from './fetch.mts';
import { escapeLines, runExtensionCommand } from './run.mts';
import { CliError, dropGrants, type ExtensionRecord, fail, folderOf, isApproved, LOCK_WAIT_MS, nextFolder, orFail, outsideOnly, own, readMap, readRecords, recordOf, storeDir, storeWith, swapFolder, usage, writeMap, writeRecords } from './store.mts';
import { storeLock, verifyApprovedFolder, verifyStoreDir } from './verify.mts';
import { forgetViews, hasAction, hasKeptViews, viewData } from './views.mts';
import { isObject } from '@cedarloom/shared/is-object';
const USAGE = 'usage: cedarloom ext add <git url> [--id <id>] [--commit <sha>] [--json] | list [--json] | approve <id> [--commit <sha>] [--confirm <id> | --dry-run] | update <id> [--commit <sha>] | set <id> <key> <value> | grant <id> <action> [--commit <sha>] | revoke <id> <action> | run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | run <id> <check> --point <point> (JSON on stdin) | view <id> <view> [--json] | remove <id>';
const VIEW_USAGE = 'ext view <id> <view> [--json]';

export type ExtOptions = {
  stdin?: NodeJS.ReadableStream;
  stdout?: (s: string) => void;
  stderr?: (s: string) => void;
  isTTY?: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

function parseAddArgs(args: string[]): { url: string; scheme: Scheme; commit?: string; expectedId?: string; json: boolean } {
  const { values, positionals } = parseFlags(args, { id: { type: 'string' }, commit: { type: 'string' }, json: { type: 'boolean' } }, USAGE);
  const [rawTarget] = positionals, json = values.json === true;
  if (rawTarget === undefined || positionals.length > 1) usage(USAGE);
  if (values.id !== undefined && !ID.test(values.id)) usage(`ext add: invalid extension id: ${escaped(values.id)}`);
  const commit = commitOption(values.commit, 'ext add');
  outsideOnly(values.id ?? rawTarget);
  const parsed = parseUrl(rawTarget);
  if (!parsed) usage(`ext add: invalid git URL: ${escaped(rawTarget)}`);
  return { ...parsed, json, ...(commit === undefined ? {} : { commit }), ...(values.id === undefined ? {} : { expectedId: values.id }) };
}

function addExtension(args: string[], rt: Runtime): void {
  const { url, scheme, commit: given, expectedId, json } = parseAddArgs(args);
  const git = gitProgram();
  if (!git) fail('git is in no absolute folder of PATH');
  const store = storeDir(rt.env);
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const fetched = fetchAndValidate(store, git, rt.env, url, scheme, given, expectedId);
  try {
    outsideOnly(fetched.id);
    withLock(storeLock(store), () => {
      const records = readRecords(store);
      const held = own(records, fetched.id);
      // An update keeps the settings but reads the stored source alone; a folder without a record takes none.
      const next = held === undefined ? `ext remove ${fetched.id} first` : `ext update ${fetched.id} brings its newest version and keeps its settings; to install it from another source, first run ext remove ${fetched.id}, which deletes them`;
      if (held !== undefined || folderOf(store, fetched.id)) throw new Failure(`${fetched.id} is in the store already; ${next}`, { code: 'extension.installed', params: { id: fetched.id } });
      const dest = join(store, fetched.id);
      renameSync(fetched.staging, dest);
      const record: ExtensionRecord = { source: url, commit: fetched.commit, approved: false, added: new Date().toISOString(), manifest: fetched.manifest };
      try {
        writeRecords(store, { ...records, [fetched.id]: record });
      } catch (e) {
        rmSync(dest, { recursive: true, force: true });
        throw e;
      }
    }, LOCK_WAIT_MS);

    if (json) rt.stdout(`${printableJson({ id: fetched.id, version: fetched.version, commit: fetched.commit, source: url, approved: false })}\n`);
    else rt.stdout(`${escaped(fetched.id)} ${escaped(fetched.version)} at ${fetched.commit} from ${escaped(url)}: added, not approved; nothing of it runs until it is approved\n`);
  } finally {
    rmSync(fetched.staging, { recursive: true, force: true });
  }
}

function parseUpdateArgs(args: string[]): { id: string; commit?: string } {
  const form = 'ext update <id> [--commit <sha>]';
  const { values, positionals } = parseFlags(args, { commit: { type: 'string' } }, form);
  const [id] = positionals;
  if (positionals.length > 1) usage(form);
  const commit = commitOption(values.commit, 'ext update');
  if (id === undefined || !ID.test(id)) usage(`ext update: invalid extension id: ${escaped(id ?? '')}`);
  return commit === undefined ? { id } : { id, commit };
}

function updateExtension(args: string[], rt: Runtime): void {
  const { id, commit: given } = parseUpdateArgs(args);
  outsideOnly(id);
  const store = storeDir(rt.env);
  const initialRecords = readRecords(store);
  if (!Object.hasOwn(initialRecords, id)) fail(`${id} is not in the store`);
  const record = initialRecords[id];
  if (!isObject(record)) fail(`extensions.json: invalid record for ${id}`);
  const sourceVal = own(record, 'source');
  const parsed = typeof sourceVal === 'string' ? parseUrl(sourceVal) : null;
  if (!parsed) fail(`extensions.json: invalid source URL for ${id}`);

  const git = gitProgram();
  if (!git) fail('git is in no absolute folder of PATH');
  const fetched = fetchAndValidate(store, git, rt.env, parsed.url, parsed.scheme, given, id);
  try {
    const done = withLock(storeLock(store), (): 'same' | 'restored' | 'waits' | 'replaced' => {
      const records = readRecords(store);
      const cur = Object.hasOwn(records, id) ? records[id] : undefined;
      if (!isObject(cur) || own(cur, 'source') !== parsed.url) {
        fail(`${id} changed while updating; run ext update ${id} again`);
      }
      const { next: _, ...rest } = cur;
      const present = folderOf(store, id) !== undefined, next = join(store, nextFolder(id));
      const { commit, manifest } = fetched;
      rmSync(next, { recursive: true, force: true });
      if (commit === rest.commit && JSON.stringify(manifest) === JSON.stringify(rest.manifest)) {
        const kept = { ...records, [id]: rest };
        if (holds(store, id, commit, manifest, git)) {
          writeRecords(store, kept);
          return 'same';
        }
        // The approval is of the commit, which the fetched copy holds again.
        swapFolder(store, id, fetched.staging, kept);
        return 'restored';
      }
      if (present && isApproved(rest)) {
        renameSync(fetched.staging, next);
        writeRecords(store, { ...records, [id]: { ...rest, next: { commit, manifest } } });
        return 'waits';
      }
      // Grants hold for the commit they were given at; they go first, so an update that fails after leaves none to clean up.
      dropGrants(store, id);
      const added = typeof rest.added === 'string' ? rest.added : new Date().toISOString();
      swapFolder(store, id, fetched.staging, { ...records, [id]: { source: parsed.url, commit, approved: false, added, updated: new Date().toISOString(), manifest } });
      return 'replaced';
    }, LOCK_WAIT_MS);

    if (done === 'same') rt.stdout(`${escaped(id)} is already at ${fetched.commit}.\n`);
    else if (done === 'restored') rt.stdout(`${escaped(id)}: its folder did not hold ${fetched.commit} and was fetched again.\n`);
    else if (done === 'waits') rt.stdout(`${escaped(id)} ${escaped(fetched.version)} at ${fetched.commit} waits for approval: ${escaped(String(own(record, 'commit')))} stays in use until you run cedarloom ext approve ${id}\n`);
    else rt.stdout(`${escaped(id)} ${escaped(fetched.version)} updated to ${fetched.commit}: not approved; run cedarloom ext approve ${id} before use\n`);
  } finally {
    rmSync(fetched.staging, { recursive: true, force: true });
  }
}

// Whether extension id's folder holds commit unchanged.
function holds(store: string, id: string, commit: string, manifest: Record<string, unknown>, git: string): boolean {
  try {
    const realStore = verifyStoreDir(store) ?? store;
    verifyApprovedFolder(realStore, realStore, readdirSync(realStore), id, commit, manifest, git);
    return true;
  } catch { return false; }
}

function listExtensions(args: string[], rt: Runtime): void {
  const form = 'ext list [--json]';
  const { values, positionals } = parseFlags(args, { json: { type: 'boolean' } }, form);
  if (positionals.length) usage(form);

  const store = storeDir(rt.env);
  let realStore: string | null = null;
  try {
    realStore = verifyStoreDir(store);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  const stored = realStore ? readRecords(realStore) : {};
  const records = orFail(() => withBuiltIns(stored, rt.env));
  const allSettings = realStore ? readMap(realStore, 'settings.json') : {};
  // A grants.json that cannot be read hides no extension: none counts as granted, so the app asks each time, and the error is said.
  let allGrants: Record<string, Record<string, unknown>> = {};
  try {
    if (realStore) allGrants = readMap(realStore, 'grants.json');
  } catch (e) {
    if (!(e instanceof CliError)) throw e;
    rt.stderr(`${e.message}: no action counts as granted until the file is fixed or removed\n`);
  }
  const rows = Object.keys(records)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((id) => {
      const rec = isObject(records[id]) ? (records[id] as Record<string, unknown>) : {};
      const manifestVal = own(rec, 'manifest');
      const manifest = isObject(manifestVal) ? manifestVal : {};
      const versionVal = own(manifest, 'version');
      const sourceVal = own(rec, 'source');
      const commitVal = own(rec, 'commit');
      const nextVal = own(rec, 'next');
      const nextManifest = isObject(nextVal) ? own(nextVal, 'manifest') : undefined;
      const source = typeof sourceVal === 'string' ? sourceVal : '';
      const commit = typeof commitVal === 'string' ? commitVal : '';
      const approved = isApproved(rec);
      const extSettings = Object.hasOwn(allSettings, id) ? allSettings[id]! : {};
      const extGrants = Object.hasOwn(allGrants, id) ? allGrants[id]! : {};
      const rawViews = own(manifest, 'views');
      const views = Array.isArray(rawViews)
        ? rawViews.filter(isObject).map((v) => {
            const slot = own(v, 'slot');
            return {
              name: typeof own(v, 'name') === 'string' ? own(v, 'name') as string : '',
              kind: typeof own(v, 'kind') === 'string' ? own(v, 'kind') as string : '',
              command: typeof own(v, 'command') === 'string' ? own(v, 'command') as string : '',
              ...(typeof slot === 'string' ? { slot } : {}),
            };
          })
        : [];
      const rawActions = own(manifest, 'actions');
      const actions = Array.isArray(rawActions)
        ? rawActions.filter(isObject).map((a) => {
            const view = own(a, 'view');
            const slot = own(a, 'slot');
            const rawWhen = own(a, 'when');
            const whenEntries = isObject(rawWhen)
              ? Object.entries(rawWhen).filter(([k]) => !k.startsWith('//'))
              : [];
            const when = whenEntries.length ? Object.fromEntries(whenEntries) : undefined;
            const input = own(a, 'input');
            const row = own(a, 'row');
            const role = own(a, 'role');
            const timeout = own(a, 'timeout');
            const reply = own(a, 'reply');
            const name = typeof own(a, 'name') === 'string' ? own(a, 'name') as string : '';
            return {
              name,
              description: typeof own(a, 'description') === 'string' ? own(a, 'description') as string : '',
              ...(typeof view === 'string' ? { view } : {}),
              ...(typeof slot === 'string' ? { slot } : {}),
              ...(when !== undefined ? { when } : {}),
              ...(typeof row === 'string' ? { row } : {}),
              ...(typeof role === 'string' ? { role } : {}),
              ...(isObject(input) ? { input } : {}),
              ...(typeof timeout === 'number' ? { timeout } : {}),
              ...(isObject(reply) ? { reply } : {}),
              // Only a grant of the approved commit counts: an update or a changed manifest asks again.
              granted: approved && name !== '' && Object.hasOwn(extGrants, name) && extGrants[name] === commit,
            };
          })
        : [];
      const rawSettings = own(manifest, 'settings');
      const settings = Array.isArray(rawSettings)
        ? rawSettings.filter(isObject).map((s) => {
            const name = typeof own(s, 'name') === 'string' ? own(s, 'name') as string : '';
            const schema = own(s, 'schema');
            const slot = own(s, 'slot');
            return {
              name,
              description: typeof own(s, 'description') === 'string' ? own(s, 'description') as string : '',
              schema: isObject(schema) ? schema : {},
              ...(typeof slot === 'string' ? { slot } : {}),
              ...(name && Object.hasOwn(extSettings, name) ? { value: extSettings[name] } : {}),
            };
          })
        : [];
      const rawThemes = own(manifest, 'themes');
      const themes = Array.isArray(rawThemes)
        ? rawThemes.filter(isObject).map((t) => {
            const colors = own(t, 'colors');
            return {
              name: String(own(t, 'name')),
              title: String(own(t, 'title')),
              scheme: String(own(t, 'scheme')),
              colors: isObject(colors) ? Object.fromEntries(Object.entries(colors).filter(([token]) => !token.startsWith('//'))) : {},
            };
          })
        : [];
      return {
        id,
        version: typeof versionVal === 'string' ? versionVal : '',
        source,
        commit,
        approved,
        ...(isBuiltIn(id) ? { builtIn: true } : {}),
        // The version that waits for its approval, while the one above stays in use.
        ...(isObject(nextVal) ? { update: { version: isObject(nextManifest) ? String(own(nextManifest, 'version')) : '', commit: String(own(nextVal, 'commit')) } } : {}),
        // An install of the id from outside, which the built-in extension takes the place of, with its settings.
        ...(isBuiltIn(id) && Object.hasOwn(stored, id) ? { replaces: String(own(stored[id] as Record<string, unknown>, 'source')) } : {}),
        contributions: contributions(manifest),
        // The names of the accounts providers among them, which accounts.<agent> takes as <id>/<name>.
        accounts: accountsProviders(manifest),
        views,
        actions,
        settings,
        themes,
      };
    });
  if (values.json) {
    rt.stdout(`${printableJson(rows, 2)}\n`);
    return;
  }
  for (const row of rows) {
    rt.stdout(`${escaped(row.id)} ${escaped(row.version)} ${escaped(row.commit)} ${'builtIn' in row ? `built in, ${row.approved ? 'on' : 'off'}` : row.approved ? 'approved' : 'not approved'} ${escaped(row.source)}\n`);
    if (row.update) rt.stdout(`  ${escaped(row.update.version)} at ${escaped(row.update.commit)} waits for approval: cedarloom ext approve ${row.id}\n`);
    if ('replaces' in row) rt.stdout(`  takes the place of the copy installed from ${escaped(row.replaces ?? '')}; delete that copy with cedarloom ext remove ${row.id}\n`);
    const parts = Object.entries(row.contributions).map(([point, names]) => `${point}: ${names.map((n) => escaped(n)).join(', ')}`);
    if (parts.length) rt.stdout(`  ${parts.join('; ')}\n`);
    const granted = row.actions.filter((a) => a.granted).map((a) => escaped(a.name));
    if (granted.length) rt.stdout(`  runs without asking in the app: ${granted.join(', ')}\n`);
  }
}

const accountsProviders = (manifest: Record<string, unknown>) => {
  const providers = own(manifest, 'providers');
  return (Array.isArray(providers) ? providers : []).filter((p) => isObject(p) && own(p, 'capability') === 'accounts').map((p) => String(own(p, 'name')));
};

function removeExtension(args: string[], rt: Runtime): void {
  if (args.length !== 1) usage('ext remove <id>');
  const id = args[0]!;
  if (!ID.test(id)) usage(`ext remove: invalid extension id: ${escaped(id)}`);
  const store = storeDir(rt.env);
  let realStore: string | null;
  try {
    realStore = verifyStoreDir(store);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  const missing = isBuiltIn(id) ? `${id} ships with CedarLoom and has no installed copy; turn it off with ${switchHint(id, false)}` : `${id} is not in the store`;
  if (!realStore) fail(missing);
  withLock(storeLock(realStore), () => {
    const records = readRecords(realStore);
    const hasRecord = Object.hasOwn(records, id);
    const folder = folderOf(realStore, id);
    // The built-in extension uses the settings and grants of its id: only the copy it takes the place of goes.
    if (isBuiltIn(id)) {
      if (!hasRecord && !folder) fail(missing);
      delete records[id];
      writeRecords(realStore, records);
      rmSync(join(realStore, nextFolder(id)), { recursive: true, force: true });
      if (folder) rmSync(join(realStore, folder), { recursive: true, force: true });
      return;
    }
    // A removal that failed while it deleted the kept view output leaves only that output, which this one deletes.
    if (!hasRecord && !folder && !hasKeptViews(rt.env, id)) fail(missing);
    // Validate settings.json BEFORE mutating extensions.json so a corrupt or symlinked settings file leaves state intact.
    const allSettings = readMap(realStore, 'settings.json');
    const hasSettings = Object.hasOwn(allSettings, id);
    const allGrants = readMap(realStore, 'grants.json');
    const hasGrants = Object.hasOwn(allGrants, id);
    if (hasRecord) {
      delete records[id];
      writeRecords(realStore, records);
    }
    if (hasSettings) {
      delete allSettings[id];
      writeMap(realStore, 'settings.json', allSettings);
    }
    if (hasGrants) {
      delete allGrants[id];
      writeMap(realStore, 'grants.json', allGrants);
    }
    for (const name of [folder, nextFolder(id)]) if (name) rmSync(join(realStore, name), { recursive: true, force: true });
    forgetViews(rt.env, id);
  }, LOCK_WAIT_MS);
  rt.stdout(isBuiltIn(id) ? `Removed the installed copy of ${id}; the built-in one keeps its settings.\n` : `Removed ${id}.\n`);
}

function setExtensionSetting(args: string[], rt: Runtime): void {
  if (args.length !== 3) usage('ext set <id> <key> <value>');
  const [id, key, rawValue] = args as [string, string, string];
  if (!ID.test(id)) usage(`ext set: invalid extension id: ${escaped(id)}`);
  if (!NAME.test(key)) usage(`ext set: invalid setting key: ${escaped(key)}`);
  let parsedValue: unknown;
  try {
    parsedValue = JSON.parse(rawValue);
  } catch (e) {
    fail(`ext set: value must be valid JSON: ${escaped((e as Error).message)}`);
  }
  if (hasNonFiniteNumber(parsedValue)) {
    fail('ext set: value must not contain non-finite numbers');
  }

  const realStore = storeWith(id, rt.env);
  let removed = false;
  withLock(storeLock(realStore), () => {
    const rec = recordOf(id, rt.env);
    const manifest = isObject(rec) ? own(rec, 'manifest') : undefined;
    if (!isObject(manifest)) fail(`extensions.json: invalid manifest for ${id}`);

    const rawSettings = own(manifest, 'settings');
    const entry = Array.isArray(rawSettings)
      ? rawSettings.find((s) => isObject(s) && own(s, 'name') === key)
      : undefined;
    if (!isObject(entry)) fail(`${id} has no setting ${escaped(key)}`);
    const schema = own(entry, 'schema');
    if (!isObject(schema)) fail(`${id} setting ${key} has an invalid schema`);
    if (hasSecretSchema(schema)) fail(`${id} setting ${key} is marked secret: tokens stay out of extensions`);
    const sErrors = schemaErrors(schema);
    if (sErrors.length) fail(`${id} setting ${key} schema is invalid:\n${sErrors.map((e) => `  ${e}`).join('\n')}`);
    const vErrors = validateSchema(schema, parsedValue);
    // null takes the stored value out, unless the schema takes it as a value.
    removed = parsedValue === null && vErrors.length > 0;
    if (vErrors.length && !removed) fail(`${id} setting ${key} failed schema:\n${vErrors.map((e) => `  ${e}`).join('\n')}`);

    const allSettings = readMap(realStore, 'settings.json');
    const current = Object.hasOwn(allSettings, id) ? { ...allSettings[id] } : {};
    if (removed && !Object.hasOwn(current, key)) return;
    if (removed) delete current[key];
    else current[key] = parsedValue;
    allSettings[id] = current;
    if (Object.keys(current).length === 0) delete allSettings[id];
    writeMap(realStore, 'settings.json', allSettings);
  }, LOCK_WAIT_MS);
  rt.stdout(removed ? `Unset ${id}.${key}.\n` : `Set ${id}.${key}.\n`);
}

const RUN_USAGE = 'ext run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | run <id> <check> --point <point> (JSON on stdin)';

async function parseRunArgs(args: string[], stdin: NodeJS.ReadableStream): Promise<{ id: string; command: string; hasInput: boolean; input?: unknown; confirmed: boolean; row?: string | number; point?: string; commit?: string }> {
  const { values, positionals } = parseFlags(args, { json: { type: 'boolean' }, commit: { type: 'string' }, row: { type: 'string' }, input: { type: 'string' }, point: { type: 'string' }, confirm: { type: 'boolean' } }, RUN_USAGE);
  const [id, command] = positionals;
  if (positionals.length !== 2 || id === undefined || command === undefined) usage(RUN_USAGE);
  const commit = values.commit === undefined ? undefined : commitArg(values.commit, RUN_USAGE), point = values.point, rawRow = values.row;
  const confirmed = values.confirm === true;
  let rawInput = values.input;
  if (!ID.test(id)) usage(`ext run: invalid extension id: ${escaped(id)}`);
  if (!NAME.test(command)) usage(`ext run: invalid command name: ${escaped(command)}`);
  if (point !== undefined) {
    if (rawInput !== undefined || rawRow !== undefined || confirmed) usage(RUN_USAGE);
    rawInput = await text(stdin);
  }
  let input: unknown;
  if (rawInput !== undefined) {
    const source = point === undefined ? '--input' : 'stdin';
    try {
      input = JSON.parse(rawInput);
    } catch (e) {
      fail(`ext run: ${source} must be valid JSON: ${escaped((e as Error).message)}`);
    }
    if (hasNonFiniteNumber(input)) {
      fail(`ext run: ${source} must not contain non-finite numbers`);
    }
  }
  return { id, command, hasInput: rawInput !== undefined, input, confirmed, ...(rawRow === undefined ? {} : { row: parseRow(rawRow) }), ...(point === undefined ? {} : { point }), ...(commit === undefined ? {} : { commit }) };
}

// A row key: the JSON text of one table cell that keys a row, a string or a finite number.
function parseRow(raw: string): string | number {
  let row: unknown;
  try {
    row = JSON.parse(raw);
  } catch (e) {
    fail(`ext run: --row must be valid JSON: ${escaped((e as Error).message)}`);
  }
  if (typeof row === 'string' || (typeof row === 'number' && Number.isFinite(row))) return row;
  fail('ext run: --row must be a JSON string or finite number');
}

async function runExtension(args: string[], rt: Runtime): Promise<void> {
  const { id, command, hasInput, input, confirmed, row, point, commit } = await parseRunArgs(args, rt.stdin);
  let result: unknown;
  // A long-running action prints each line as it comes, its output last; one that declares reply reads stdin from its start.
  let lines = false;
  let replies: ReturnType<typeof createInterface> | undefined;
  try {
    result = await runExtensionCommand(storeDir(rt.env), id, command, {
      env: rt.env,
      confirmed,
      ...(hasInput ? { hasInput: true, input } : {}),
      ...(row === undefined ? {} : { row }),
      ...(commit === undefined ? {} : { commit }),
      ...(point === undefined ? {} : { point }),
      // A check gets its point's timeout (packages/config/src/flow.mts POINTS); point-step.mts waits longer, so this one kills the check's group.
      ...(rt.timeoutMs !== undefined ? { timeoutMs: rt.timeoutMs } : point !== undefined && Object.hasOwn(POINTS, point) ? { timeoutMs: POINTS[point as PointName].timeout * 1000 } : {}),
      ...(rt.maxOutputBytes !== undefined ? { maxOutputBytes: rt.maxOutputBytes } : {}),
      replies: () => (replies ??= createInterface({ input: rt.stdin, crlfDelay: Infinity })),
      onEvent: (event) => { lines = true; rt.stdout(`${printableJson(event)}\n`); },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    fail(escapeLines(msg));
  } finally {
    replies?.close();
    if (point === undefined && hasAction(rt.env, id, command)) forgetViews(rt.env, id);
  }
  if (!lines) rt.stdout(`${printableJson(result, 2)}\n`);
}

// view <id> <view> [--json]: prints the view's data as ext run prints its command's output (views.mts).
async function showView(args: string[], rt: Runtime): Promise<void> {
  const { positionals: [id, view, ...more] } = parseFlags(args, { json: { type: 'boolean' } }, VIEW_USAGE);
  if (id === undefined || view === undefined || more.length) usage(VIEW_USAGE);
  if (!ID.test(id)) usage(`ext view: invalid extension id: ${escaped(id)}`);
  if (!NAME.test(view)) usage(`ext view: invalid view name: ${escaped(view)}`);
  let shown: unknown;
  try {
    shown = await viewData(rt.env, id, view, Date.now(), (line) => rt.stderr(`${line}\n`));
  } catch (e) {
    fail(escapeLines(e instanceof Error ? e.message : String(e)));
  }
  rt.stdout(`${printableJson(shown, 2)}\n`);
}

export async function runExt(argv: string[], opts: ExtOptions = {}): Promise<number> {
  const rt: Runtime = {
    stdin: opts.stdin ?? process.stdin,
    stdout: opts.stdout ?? ((s) => { process.stdout.write(s); }),
    stderr: opts.stderr ?? ((s) => { process.stderr.write(s); }),
    isTTY: opts.isTTY ?? Boolean(process.stdin.isTTY && process.stdout.isTTY),
    env: opts.env ?? process.env,
    ...(opts.timeoutMs !== undefined ? { timeoutMs: opts.timeoutMs } : {}),
    ...(opts.maxOutputBytes !== undefined ? { maxOutputBytes: opts.maxOutputBytes } : {}),
  };
  try {
    const [sub, ...rest] = argv;
    if (sub === 'add') addExtension(rest, rt);
    else if (sub === 'list') listExtensions(rest, rt);
    else if (sub === 'approve') await approveExtension(rest, rt);
    else if (sub === 'update') updateExtension(rest, rt);
    else if (sub === 'set') setExtensionSetting(rest, rt);
    else if (sub === 'grant') grantAction(rest, rt);
    else if (sub === 'revoke') revokeAction(rest, rt);
    else if (sub === 'run') await runExtension(rest, rt);
    else if (sub === 'view') await showView(rest, rt);
    else if (sub === 'remove') removeExtension(rest, rt);
    else usage(USAGE);
    return 0;
  } catch (error: unknown) {
    report(error, error instanceof CliError && error.code === 2);
    if (error instanceof CliError) {
      rt.stderr(`${error.message}\n`);
      return error.code;
    }
    rt.stderr(`${escaped(error instanceof Error ? error.message : String(error))}\n`);
    return 1;
  }
}

if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  // A caller that stops ext run stops the extension's process group too: exit runs run.mts's kill of each live group.
  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]] as const) process.on(signal, () => process.exit(code));
  process.exitCode = await runExt(process.argv.slice(2));
}
