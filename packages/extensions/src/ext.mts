// Usage: node ext.mts add <git url | catalog id> [--id <id>] [--commit <sha>] [--json] | list [--json] [--catalog] | approve <id> [--commit <sha>] [--yes | --confirm <id>] | update <id> [--commit <sha>] | set <id> <key> <value> | grant <id> <action> [--commit <sha>] | revoke <id> <action> | run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | run <id> <check> --point <point> (JSON on stdin) | view <id> <view> [--json] | remove <id>
// User-scope extension store ($XDG_STATE_HOME/cedarloom/extensions/): fetches one pinned commit with hooks, submodules and filters
// off, checks cedarloom-extension.json from git's object database, records it as not approved, lists installed or catalog
// extensions, approves an extension after showing its source, commit, catalog status and contributions, updates an extension
// (clearing approval and grants when changed), stores schema-checked settings, grants or revokes running an action from the app
// without asking (grants.json), runs an approved extension command or action with a scrubbed
// environment, timeout, output cap and schema check, or a check at a flow point (packages/flow/src/point-step.mts), prints a view's data (views.mts),
// or removes one. Only ext run and ext view execute extension code.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { text } from 'node:stream/consumers';
import { fileURLToPath } from 'node:url';
import { gitProgram } from '@cedarloom/shared/git';
import { POINTS, type PointName } from '@cedarloom/config/flow';
import { help } from '@cedarloom/shared/help';
import { withLock } from '@cedarloom/shared/lock';
import { escaped } from '@cedarloom/shared/child';
import { Failure, report } from '@cedarloom/shared/failure';
import { contributions, FULL_SHA } from '@cedarloom/contracts/manifest';
import { ID, NAME, parseUrl, type Scheme } from '@cedarloom/contracts/names';
import { hasNonFiniteNumber, hasSecretSchema, isObject, schemaErrors, validateSchema } from '@cedarloom/contracts/schema';
import { approveExtension, grantAction, revokeAction } from './approve.mts';
import { catalogStatus, DEFAULT_CATALOG } from './catalog.mts';
import { commitArg, commitOption, loadCatalogOrFail, parseFlags, type Runtime } from './command-line.mts';
import { fetchAndValidate } from './fetch.mts';
import { escapeLines, runExtensionCommand, safeJson } from './run.mts';
import { CliError, type ExtensionRecord, fail, LOCK_WAIT_MS, own, readMap, readRecords, recordsPath, storeDir, usage, writeMap, writeRecords } from './store.mts';
import { readRegularJsonFile, storeLock, verifyStoreDir } from './verify.mts';
import { forgetViews, hasKeptViews, viewData } from './views.mts';
const USAGE = 'usage: cedarloom ext add <git url | catalog id> [--id <id>] [--commit <sha>] [--json] | list [--json] [--catalog] | approve <id> [--commit <sha>] [--yes | --confirm <id>] | update <id> [--commit <sha>] | set <id> <key> <value> | grant <id> <action> [--commit <sha>] | revoke <id> <action> | run <id> <command> [--commit <sha>] [--row <json>] [--input <json>] [--confirm] [--json] | run <id> <check> --point <point> (JSON on stdin) | view <id> <view> [--json] | remove <id>';
const VIEW_USAGE = 'ext view <id> <view> [--json]';

export type ExtOptions = {
  catalogFile?: string;
  stdin?: NodeJS.ReadableStream;
  stdout?: (s: string) => void;
  stderr?: (s: string) => void;
  isTTY?: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  maxOutputBytes?: number;
};

function parseAddArgs(args: string[], catalogFile: string): { url: string; scheme: Scheme; commit?: string; expectedId?: string; json: boolean } {
  const { values, positionals } = parseFlags(args, { id: { type: 'string' }, commit: { type: 'string' }, json: { type: 'boolean' } }, USAGE);
  const [rawTarget] = positionals, json = values.json === true;
  if (rawTarget === undefined || positionals.length > 1) usage(USAGE);
  if (values.id !== undefined && !ID.test(values.id)) usage(`ext add: invalid extension id: ${escaped(values.id)}`);
  const commit = commitOption(values.commit, 'ext add');
  if (ID.test(rawTarget)) {
    const catalog = loadCatalogOrFail(catalogFile);
    const entry = catalog.find((e) => e.id === rawTarget);
    if (!entry) usage(`ext add: invalid git URL or unknown catalog id: ${escaped(rawTarget)}`);
    if (values.id !== undefined && values.id !== entry.id) usage(`ext add: --id ${values.id} is not the catalog id ${entry.id}`);
    const parsed = parseUrl(entry.repository);
    if (!parsed) fail(`extension catalog: invalid repository URL for ${entry.id}`);
    return { ...parsed, commit: commit ?? entry.commit, expectedId: entry.id, json };
  }
  const parsed = parseUrl(rawTarget);
  if (!parsed) usage(`ext add: invalid git URL: ${escaped(rawTarget)}`);
  return { ...parsed, json, ...(commit === undefined ? {} : { commit }), ...(values.id === undefined ? {} : { expectedId: values.id }) };
}

function addExtension(args: string[], rt: Runtime): void {
  const { url, scheme, commit: given, expectedId, json } = parseAddArgs(args, rt.catalogFile);
  const git = gitProgram();
  if (!git) fail('git is in no absolute folder of PATH');
  const store = storeDir(rt.env);
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const fetched = fetchAndValidate(store, git, url, scheme, given, expectedId);
  try {
    withLock(storeLock(store), () => {
      const records = readRecords(store);
      const existsInStore = readdirSync(store).some((e) => e.toLowerCase() === fetched.id);
      if (Object.hasOwn(records, fetched.id) || existsInStore) throw new Failure(`${fetched.id} is in the store already; ext remove ${fetched.id} first`, { code: 'extension.installed', params: { id: fetched.id } });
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

    if (json) rt.stdout(`${safeJson({ id: fetched.id, version: fetched.version, commit: fetched.commit, source: url, approved: false })}\n`);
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
  const fetched = fetchAndValidate(store, git, parsed.url, parsed.scheme, given, id);
  try {
    const changed = withLock(storeLock(store), () => {
      const records = readRecords(store);
      const cur = Object.hasOwn(records, id) ? records[id] : undefined;
      if (!isObject(cur) || own(cur, 'source') !== parsed.url) {
        fail(`${id} changed while updating; run ext update ${id} again`);
      }
      const existing = readdirSync(store).find((e) => e.toLowerCase() === id);
      if (
        fetched.commit === own(cur, 'commit')
        && existing !== undefined
        && JSON.stringify(fetched.manifest) === JSON.stringify(own(cur, 'manifest'))
      ) {
        return false;
      }

      // Grants hold for the commit they were given at; they go first, so an update that fails after leaves none to clean up.
      const grants = readMap(store, 'grants.json');
      if (Object.hasOwn(grants, id)) {
        delete grants[id];
        writeMap(store, 'grants.json', grants);
      }
      const dest = join(store, id);
      const backup = join(store, `.old-${randomUUID()}`);
      let backedUp = false;
      let swapped = false;
      if (existing) {
        try {
          renameSync(join(store, existing), backup);
          backedUp = true;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
      }
      const updatedRecord: ExtensionRecord = {
        source: parsed.url,
        commit: fetched.commit,
        approved: false,
        added: typeof own(cur, 'added') === 'string' ? (own(cur, 'added') as string) : new Date().toISOString(),
        updated: new Date().toISOString(),
        manifest: fetched.manifest,
      };
      try {
        renameSync(fetched.staging, dest);
        swapped = true;
        writeRecords(store, { ...records, [id]: updatedRecord });
      } catch (e) {
        if (swapped) rmSync(dest, { recursive: true, force: true });
        if (backedUp) renameSync(backup, dest);
        throw e;
      }
      if (backedUp) rmSync(backup, { recursive: true, force: true });
      return true;
    }, LOCK_WAIT_MS);

    if (!changed) {
      rt.stdout(`${escaped(id)} is already at ${fetched.commit}.\n`);
    } else {
      rt.stdout(`${escaped(id)} ${escaped(fetched.version)} updated to ${fetched.commit}: not approved; run cedarloom ext approve ${id} before use\n`);
    }
  } finally {
    rmSync(fetched.staging, { recursive: true, force: true });
  }
}

function listExtensions(args: string[], rt: Runtime): void {
  const form = 'ext list [--json] [--catalog]';
  const { values, positionals } = parseFlags(args, { json: { type: 'boolean' }, catalog: { type: 'boolean' } }, form);
  if (positionals.length) usage(form);
  const json = values.json ?? false, showCatalog = values.catalog ?? false;
  const catalog = loadCatalogOrFail(rt.catalogFile);
  if (showCatalog) {
    if (json) {
      rt.stdout(`${JSON.stringify(catalog, null, 2)}\n`);
      return;
    }
    if (!catalog.length) {
      rt.stdout('No catalog extensions.\n');
      return;
    }
    for (const entry of catalog) {
      rt.stdout(`${escaped(entry.id)} ${entry.commit} ${escaped(entry.repository)}\n`);
      if (entry.description !== undefined) rt.stdout(`  ${escaped(entry.description)}\n`);
    }
    return;
  }

  const store = storeDir(rt.env);
  let realStore: string | null = null;
  try {
    realStore = verifyStoreDir(store);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  const records = realStore ? readRecords(realStore) : {};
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
      const approvedVal = own(rec, 'approved');
      const approvedCommitVal = own(rec, 'approvedCommit');
      const source = typeof sourceVal === 'string' ? sourceVal : '';
      const commit = typeof commitVal === 'string' ? commitVal : '';
      const approved = approvedVal === true && typeof approvedCommitVal === 'string' && FULL_SHA.test(approvedCommitVal) && approvedCommitVal === commit;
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
      return {
        id,
        version: typeof versionVal === 'string' ? versionVal : '',
        source,
        commit,
        approved,
        catalog: catalogStatus(catalog, id, source, commit),
        contributions: contributions(manifest),
        views,
        actions,
        settings,
      };
    });
  if (json) {
    rt.stdout(`${safeJson(rows, 2)}\n`);
    return;
  }
  if (!rows.length) {
    rt.stdout('No extensions.\n');
    return;
  }
  for (const row of rows) {
    rt.stdout(`${escaped(row.id)} ${escaped(row.version)} ${escaped(row.commit)} ${row.approved ? 'approved' : 'not approved'} ${row.catalog} ${escaped(row.source)}\n`);
    const parts = Object.entries(row.contributions).map(([point, names]) => `${point}: ${names.map((n) => escaped(n)).join(', ')}`);
    if (parts.length) rt.stdout(`  ${parts.join('; ')}\n`);
    const granted = row.actions.filter((a) => a.granted).map((a) => escaped(a.name));
    if (granted.length) rt.stdout(`  runs without asking in the app: ${granted.join(', ')}\n`);
  }
}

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
  if (!realStore) fail(`${id} is not in the store`);
  withLock(storeLock(realStore), () => {
    const records = readRecords(realStore);
    const hasRecord = Object.hasOwn(records, id);
    const folder = readdirSync(realStore).find((e) => e.toLowerCase() === id);
    // A removal that failed while it deleted the kept view output leaves only that output, which this one deletes.
    if (!hasRecord && !folder && !hasKeptViews(rt.env, id)) fail(`${id} is not in the store`);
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
    if (folder) rmSync(join(realStore, folder), { recursive: true, force: true });
    forgetViews(rt.env, id);
  }, LOCK_WAIT_MS);
  rt.stdout(`Removed ${id}.\n`);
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

  const store = storeDir(rt.env);
  let realStore: string | null;
  try {
    realStore = verifyStoreDir(store);
  } catch (e) {
    fail(e instanceof Error ? e.message : escaped(String(e)));
  }
  if (!realStore) fail(`${id} is not in the store`);

  withLock(storeLock(realStore), () => {
    let parsedRecords: unknown;
    try {
      parsedRecords = readRegularJsonFile(recordsPath(realStore), 'extensions.json');
    } catch (e) {
      fail(e instanceof Error ? e.message : escaped(String(e)));
    }
    if (parsedRecords === undefined || !isObject(parsedRecords) || !Object.hasOwn(parsedRecords, id)) {
      fail(`${id} is not in the store`);
    }
    const rec = parsedRecords[id];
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
    if (vErrors.length) fail(`${id} setting ${key} failed schema:\n${vErrors.map((e) => `  ${e}`).join('\n')}`);

    const allSettings = readMap(realStore, 'settings.json');
    const current = Object.hasOwn(allSettings, id) ? { ...allSettings[id] } : {};
    current[key] = parsedValue;
    allSettings[id] = current;
    writeMap(realStore, 'settings.json', allSettings);
  }, LOCK_WAIT_MS);
  rt.stdout(`Set ${id}.${key}.\n`);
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
      onEvent: (event) => { lines = true; rt.stdout(`${safeJson(event)}\n`); },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    fail(escapeLines(msg));
  } finally {
    replies?.close();
  }
  if (!lines) rt.stdout(`${safeJson(result, 2)}\n`);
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
  rt.stdout(`${safeJson(shown, 2)}\n`);
}

export async function runExt(argv: string[], opts: ExtOptions = {}): Promise<number> {
  const rt: Runtime = {
    catalogFile: opts.catalogFile ?? DEFAULT_CATALOG,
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

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain() && !help(import.meta.url, process.argv.slice(2))) {
  // A caller that stops ext run stops the extension's process group too: exit runs run.mts's kill of each live group.
  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]] as const) process.on(signal, () => process.exit(code));
  process.exitCode = await runExt(process.argv.slice(2));
}
