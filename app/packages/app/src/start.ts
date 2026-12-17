import { parseArgs } from 'node:util';
import {
  type Code,
  compatRefusal,
  type CompiledMessage,
  type Finding,
  type Language,
  localeLanguage,
  messageText,
  type Params,
  printable,
  printableJson,
  printableStack,
  type Refusal,
} from '@cedarloom/core';
import coreGerman from '@cedarloom/core/messages/de.json' with { type: 'json' };
import core from '@cedarloom/core/messages/en.json' with { type: 'json' };
import {
  cliCompatibility,
  type ConfigRead,
  type Exec,
  projectRoot,
  resolvedStoreDir,
  type StoreClock,
} from '@cedarloom/use-cases';
import type { MessagePlaceholders } from './messages/catalog.ts';
import ownGerman from './messages/de.json' with { type: 'json' };
import own from './messages/en.json' with { type: 'json' };
import { type Redirect, sweepRedirects, writeRedirect } from './redirect.ts';
import type { Project } from './api.ts';
import { buildServer } from './server.ts';
import { portOf, Session, type SessionSource, TOKEN_MS } from './session.ts';
import type { Machine } from './watcher-api.ts';

/** What cedarloom-app takes from its process; tests pass their own. */
export interface AppIo extends SessionSource {
  argv: readonly string[];
  /** Read only when serving, so --version and --help answer in a removed working folder. */
  readonly cwd: string;
  env: Readonly<Record<string, string | undefined>>;
  /** The state folder of a project root, or of the working folder outside one, which holds the redirect page's folder. */
  stateDir: (root: string) => string;
  /** The store folder of a project root. */
  storeDir: (root: string) => string;
  /** The built UI's folder. */
  uiDir: string;
  clock: StoreClock;
  /** The running Node.js version and the package's engines.node range. */
  node: string;
  required: string;
  /** The package's version, which --version prints. */
  version: string;
  /** Opens a file in its default program: the redirect page in the browser. */
  open: (path: string) => void;
  /** Runs the cedarloom and gh commands in a folder. */
  exec: (cwd: string) => Exec;
  /** The path of CedarLoom's bench runs, and a file's text. */
  bench: string;
  /** The watcher's state folder. */
  watcher: string;
  read: (path: string) => Promise<string>;
  /** Reads a cedarloom.json that cedarloom config show names. */
  config: ConfigRead;
  platform: NodeJS.Platform;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

interface Options {
  port: number;
  open: boolean;
  help: boolean;
}

/** A listening server, whose close resolves to the exit code, or the exit code of a start that stopped. */
export type Started = { close: () => Promise<number> } | { exitCode: number };

const BIN = 'cedarloom-app';
const catalogs: Record<Language, Readonly<Record<string, CompiledMessage>>> = {
  en: { ...core.messages, ...own.messages },
  de: { ...coreGerman.messages, ...ownGerman.messages },
};
const text = (env: AppIo['env'], id: Code | keyof MessagePlaceholders, params: Params): string =>
  `${messageText(catalogs[localeLanguage(env)], id, params)}\n`;
const refused = (code: Code, params: Params): { refusal: Refusal } => ({ refusal: { code, params } });
// stringify leaves DEL, C1, format and separator characters raw, only inside strings, where \u escapes parse equal.
const documentLine = (result: unknown, refusals: Refusal[], findings: Finding[] = []): string =>
  `${printableJson(JSON.stringify({ result, findings, refusals }))}\n`;

interface Flag {
  name: string;
  rawName: string;
  value: string | undefined;
  inlineValue: boolean | undefined;
}

// A following flag is no value: --port --json is refused, while --port=-1 carries one.
const valueOf = ({ value, inlineValue }: Flag): string | undefined =>
  value === undefined || (inlineValue !== true && value.startsWith('-')) ? undefined : value;

const portValue = (flag: Flag): number | { refusal: Refusal } => {
  const value = valueOf(flag);
  if (value === undefined) return refused('cli.missing-argument', { argument: '<n>', command: `${BIN} --port` });
  const port = /^\d{1,5}$/.test(value) ? Number(value) : Number.NaN;
  // Browsers leave port 80 out of Host and Origin, so the guard would refuse every request.
  return port <= 65_535 && port !== 80 ? port : refused('cli.bad-value', { flag: '--port', value });
};

// A flag this command does not take, or a value on a switch: --no-open=false is refused rather than read as on.
const switchRefusal = ({ name, rawName, value }: Flag): { refusal: Refusal } | undefined => {
  if (name !== 'no-open' && name !== 'json' && name !== 'help')
    return refused('cli.unknown-flag', { flag: rawName, command: BIN });
  return value === undefined ? undefined : refused('cli.bad-value', { flag: rawName, value });
};

// Sets the option a flag names, or returns the usage refusal of the flag.
const applied = (options: Options, flag: Flag): { refusal: Refusal } | undefined => {
  if (flag.name === 'port') {
    const port = portValue(flag);
    if (typeof port !== 'number') return port;
    options.port = port;
    return undefined;
  }
  const refusal = switchRefusal(flag);
  if (refusal === undefined && flag.name === 'no-open') options.open = false;
  if (refusal === undefined && flag.name === 'help') options.help = true;
  return refusal;
};

/** The options of a command line, or the usage refusal of its first wrong word; --json is read before. */
const parse = (argv: readonly string[]): Options | { refusal: Refusal } => {
  const options: Options = { port: 0, open: true, help: false };
  const { tokens } = parseArgs({
    args: [...argv],
    strict: false,
    allowPositionals: true,
    tokens: true,
    options: { port: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  for (const token of tokens) {
    // The command takes no argument; an empty word is shown as the shell writes it.
    if (token.kind === 'positional')
      return refused('cli.surplus-argument', { argument: token.value || "''", command: BIN });
    const refusal = token.kind === 'option' ? applied(options, token) : undefined;
    if (refusal !== undefined) return refusal;
  }
  return options;
};

const message = (error: unknown): string => `${printable(error instanceof Error ? error.message : String(error))}\n`;

/**
 * Opens the redirect page, then removes the pages of earlier starts whose token has expired; the URL is printed already,
 * so a failing page, opener or removal is reported and serving goes on.
 */
export const openPage = (
  io: Pick<AppIo, 'stateDir' | 'open' | 'platform' | 'stderr' | 'clock' | 'env'>,
  root: string,
  url: string,
  json: boolean,
): Redirect | undefined => {
  let redirect: Redirect | undefined;
  try {
    const stateDir = io.stateDir(root);
    redirect = writeRedirect(stateDir, url);
    io.open(redirect.path);
    // Snap-packaged browsers, a Windows browser under WSL and a Chromebook's Linux container cannot read the page.
    if (io.platform === 'linux' && !json) io.stderr(text(io.env, 'server.open-hint', {}));
    // A page is written after its token starts, so one older than the token's life by the wall clock holds a dead token,
    // unless the machine slept: the token's monotonic clock can stop then.
    for (const error of sweepRedirects(stateDir, io.clock.now().getTime() - TOKEN_MS, redirect))
      io.stderr(message(error));
  } catch (error) {
    io.stderr(message(error));
  }
  return redirect;
};

// The refusal of a bind the system failed, as with EADDRINUSE or EACCES; other errors are bugs and propagate.
const bindRefusal = (error: unknown, port: number): Refusal | undefined => {
  if (!(error instanceof Error && 'syscall' in error && error.syscall === 'listen' && 'code' in error))
    return undefined;
  if (error.code === 'EADDRINUSE') return { code: 'server.port-in-use', params: { port } };
  return typeof error.code === 'string'
    ? { code: 'server.listen-failed', params: { port, error: error.code } }
    : undefined;
};

/** The exit code of a closing server: a failure prints its stack escaped on stderr, then cli.internal as text; with --json no second document after the start document. */
export const closed = (io: Pick<AppIo, 'argv' | 'stderr' | 'env'>, closing: Promise<void>): Promise<number> =>
  closing.then(
    () => 0,
    (error: unknown) => {
      io.stderr(`${printableStack(error)}\n`);
      if (!io.argv.includes('--json')) io.stderr(text(io.env, 'cli.internal', {}));
      return 5;
    },
  );

// What the watcher and bench routes act on: the commands run in the project folder, and CedarLoom's files.
const machineOf = (io: AppIo, cwd: string, projectHere: boolean): Machine => ({
  exec: io.exec(cwd),
  bench: io.bench,
  watcher: io.watcher,
  read: io.read,
  config: io.config,
  projectHere,
  now: io.now,
  version: io.version,
});

// A refusal as the --json document on stdout, else as text on stderr.
const report = (io: Pick<AppIo, 'stdout' | 'stderr' | 'env'>, json: boolean, refusal: Refusal): void => {
  if (json) io.stdout(documentLine(null, [refusal]));
  else io.stderr(text(io.env, refusal.code, refusal.params));
};

/** The exit code of a start that threw: its stack escaped on stderr, then cli.internal as the document or as text. */
export const crashed = (io: Pick<AppIo, 'argv' | 'stdout' | 'stderr' | 'env'>, error: unknown): number => {
  io.stderr(`${printableStack(error)}\n`);
  report(io, io.argv.includes('--json'), { code: 'cli.internal', params: {} });
  return 5;
};

type Stop = (refusal: Refusal, exitCode: number) => Started;

// The version, the usage or the usage refusal a command line asks for, or the options to serve with.
const request = (io: AppIo, json: boolean, stop: Stop): Options | Started => {
  if (io.argv.length === 1 && (io.argv[0] === '--version' || io.argv[0] === '-V')) {
    io.stdout(`${io.version}\n`);
    return { exitCode: 0 };
  }
  const options = parse(io.argv);
  if ('refusal' in options) return stop(options.refusal, 2);
  // The document carries no text, so it cannot carry the usage.
  if (options.help && json) return stop({ code: 'cli.flag-conflict', params: { flags: '--help, --json' } }, 2);
  if (!options.help) return options;
  io.stdout(text(io.env, 'help.cedarloom-app', {}));
  return { exitCode: 0 };
};

/**
 * The project of cwd and the folder of its store, null outside a Git working tree, with the folder whose state folder
 * holds the redirect page: the project root, else cwd; or the refusal.
 */
const located = (io: AppIo, cwd: string): { tree: Project['tree']; home: string } | Refusal => {
  const root = projectRoot(cwd);
  if (typeof root !== 'string') return root.code === 'project.not-found' ? { tree: null, home: cwd } : root;
  const storeDir = resolvedStoreDir(root, io.storeDir);
  return typeof storeDir === 'string' ? { tree: { root, storeDir }, home: root } : storeDir;
};

// Prints the started server's URL, plus any CLI compatibility mismatch as a --json finding or on stderr; closes `app` if the check throws.
const announce = async (
  io: Pick<AppIo, 'stdout' | 'stderr' | 'env' | 'version'>,
  exec: Exec,
  server: { port: number; url: string; json: boolean; close: () => Promise<void> },
): Promise<void> => {
  let mismatch: Refusal | null;
  try {
    mismatch = compatRefusal(await cliCompatibility(exec, io.version));
  } catch (error) {
    await server.close();
    throw error;
  }
  const findings: Finding[] = mismatch === null ? [] : [{ ...mismatch, severity: 'warning' }];
  io.stdout(server.json ? documentLine({ url: server.url, port: server.port }, [], findings) : `${server.url}\n`);
  if (mismatch !== null && !server.json) io.stderr(text(io.env, mismatch.code, mismatch.params));
};

/**
 * Starts the server on 127.0.0.1, for the project in cwd when cwd is in one, and prints its URL with the one-time token
 * in the fragment.
 */
export const start = async (io: AppIo): Promise<Started> => {
  const json = io.argv.includes('--json');
  const stop: Stop = (refusal, exitCode) => {
    report(io, json, refusal);
    return { exitCode };
  };
  const options = request(io, json, stop);
  if (!('port' in options)) return options;
  let cwd: string;
  try {
    cwd = io.cwd;
  } catch {
    // A removed working folder cannot be read, and the shell's PWD may name another folder, so the refusal names ".".
    return stop({ code: 'project.not-found', params: { cwd: '.' } }, 3);
  }
  const place = located(io, cwd);
  if ('code' in place) return stop(place, 3);
  const { tree, home } = place;
  let redirect: Redirect | undefined;
  // A page left behind holds a token that is spent or ends with the server, so a failed removal is only reported.
  const removePage = (): void => {
    try {
      redirect?.remove();
    } catch (error) {
      io.stderr(message(error));
    }
  };
  const session = new Session(io, removePage);
  const project = { tree, storeDir: io.storeDir, clock: io.clock, node: io.node, required: io.required, cwd };
  const machine = machineOf(io, cwd, tree?.root === cwd);
  const app = await buildServer({ session, log: io.stderr, project, machine, ui: io.uiDir });
  try {
    await app.listen({ host: '127.0.0.1', port: options.port });
  } catch (error) {
    await app.close();
    const refusal = bindRefusal(error, options.port);
    if (refusal === undefined) throw error;
    return stop(refusal, 3);
  }
  const port = portOf(app.server);
  const url = `http://127.0.0.1:${port}/#t=${session.token}`;
  await announce(io, machine.exec, { port, url, json, close: () => app.close() });
  if (options.open) redirect = openPage(io, home, url, json);
  return {
    close: () => {
      removePage();
      return closed(io, app.close());
    },
  };
};
