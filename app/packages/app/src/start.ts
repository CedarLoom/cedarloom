import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import {
  type Code,
  compatRefusal,
  type CompiledMessage,
  type Finding,
  inSession,
  issueUrl,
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
  answerStore,
  cliCompatibility,
  type ConfigRead,
  type Exec,
  type ExecBytes,
  sharingReads,
  type Spawn,
  type Start,
} from '@cedarloom/use-cases';
import type { MessagePlaceholders } from './messages/catalog.ts';
import ownGerman from './messages/de.json' with { type: 'json' };
import own from './messages/en.json' with { type: 'json' };
import { type Metrics, metricsFile } from './metrics.ts';
import { type Redirect, sweepRedirects, writeRedirect } from './redirect.ts';
import { type RestartPlan, restartPlan, type StartedAs } from './restart.ts';
import { buildServer } from './server.ts';
import { type Handover, portOf, Session, type SessionSource, TOKEN_MS } from './session.ts';
import type { Machine } from './route-context.ts';

/** What cedarloom-app takes from its process; tests pass their own. */
export interface AppIo extends SessionSource {
  argv: readonly string[];
  env: Readonly<Record<string, string | undefined>>;
  /** The state folder, which holds the redirect page's folder. */
  stateDir: string;
  /** The built UI's folder. */
  uiDir: string;
  /** The wall clock, which dates the redirect pages. */
  clock: { now: () => Date };
  /** The package's version, which --version prints. */
  version: string;
  /** Opens a file in its default program, the redirect page in the browser, and says whether that worked. */
  open: (path: string) => Promise<boolean>;
  /** Runs the cedarloom and git commands in a folder. */
  exec: (cwd: string) => Exec;
  /** Runs a cedarloom command that prints bytes in a folder. */
  execBytes: (cwd: string) => ExecBytes;
  /** Starts a cedarloom command the page follows while it runs, in a folder. */
  spawn: (cwd: string) => Spawn;
  /** Starts a cedarloom command on its own in a folder, past this app's exit. */
  startIn: (cwd: string) => Start;
  /** The user's home folder, where the cedarloom and git commands run but in a watched clone. */
  home: string;
  /** The folder the app was started in. */
  cwd: string;
  /** The watcher's state folder. */
  watcher: string;
  /** The user config, which may not exist. */
  userConfig: string;
  /** Reads a cedarloom.json that cedarloom config show names. */
  config: ConfigRead;
  platform: NodeJS.Platform;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** All of stdin, which holds the handover under --resume. */
  input: () => Promise<string>;
  /** How this app was started, read when it restarts. */
  startedAs: () => StartedAs;
  /** Runs a program to its end and gives its stdout; null when it does not start or exits with another code than 0. */
  probe: (command: string, args: readonly string[]) => Promise<string | null>;
  /** Starts the app that follows with `input` on its stdin, and returns how to stop it; this process ends when it ends. */
  respawn: (command: string, args: readonly string[], input: string) => () => void;
}

interface Options {
  port: number;
  open: boolean;
  help: boolean;
  resume: boolean;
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
  if (name !== 'no-open' && name !== 'json' && name !== 'help' && name !== 'resume')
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
  if (refusal === undefined && flag.name === 'resume') options.resume = true;
  return refusal;
};

/** The options of a command line, or the usage refusal of its first wrong word; --json is read before. */
const parse = (argv: readonly string[]): Options | { refusal: Refusal } => {
  const options: Options = { port: 0, open: true, help: false, resume: false };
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
  url: string,
  json: boolean,
): Redirect | undefined => {
  let redirect: Redirect | undefined;
  try {
    const { stateDir } = io;
    redirect = writeRedirect(stateDir, url);
    void io.open(redirect.path);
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

// Where to report a crash of the app at `version`.
const crashParams = (version: string): Refusal['params'] => ({
  url: issueUrl({ app: version, cli: 'unknown', os: process.platform }),
});

/** The exit code of a closing server: a failure prints its stack escaped on stderr, then cli.internal as text; with --json no second document after the start document. */
export const closed = (
  io: Pick<AppIo, 'argv' | 'stderr' | 'env' | 'version'>,
  closing: Promise<void>,
): Promise<number> =>
  closing.then(
    () => 0,
    (error: unknown) => {
      io.stderr(`${printableStack(error)}\n`);
      if (!io.argv.includes('--json')) io.stderr(text(io.env, 'cli.internal', crashParams(io.version)));
      return 5;
    },
  );

// What the watcher and bench routes act on: the commands run in the home folder, or in a watched clone, and CedarLoom's files.
const machineOf = (io: AppIo, restart: Machine['restart']): Machine => {
  const execIn = sharingReads(io.exec);
  return {
    exec: execIn(io.home),
    execIn,
    started: io.cwd,
    execBytes: io.execBytes(io.home),
    spawn: io.spawn(io.home),
    startIn: io.startIn,
    watcher: io.watcher,
    userConfig: io.userConfig,
    config: io.config,
    open: io.open,
    now: io.now,
    answered: new EventEmitter<{ read: []; held: []; installed: [] }>().setMaxListeners(0),
    stored: answerStore({
      folder: join(io.stateDir, 'app-answers'),
      env: io.env,
      home: io.home,
      clock: io.clock,
      fail: (error) => io.stderr(`${printableStack(error)}\n`),
    }),
    version: io.version,
    restart,
  };
};

// Two values the app before made with nonce(): 32 bytes, base64url.
const NONCE = /^[A-Za-z0-9_-]{43}$/;
const HandedOver = z.strictObject({ token: z.string().regex(NONCE), proof: z.string().regex(NONCE) });

/** The handover a restarted app reads from stdin, or null when stdin holds none. */
const handedOver = async (io: Pick<AppIo, 'input'>): Promise<Handover | null> => {
  const input = await io.input();
  let value: unknown;
  try {
    value = JSON.parse(input);
  } catch {
    return null;
  }
  const parsed = HandedOver.safeParse(value);
  return parsed.success ? parsed.data : null;
};

// A refusal as the --json document on stdout, else as text on stderr.
const report = (io: Pick<AppIo, 'stdout' | 'stderr' | 'env'>, json: boolean, refusal: Refusal): void => {
  if (json) io.stdout(documentLine(null, [refusal]));
  else io.stderr(text(io.env, refusal.code, refusal.params));
};

/** The exit code of a start that threw: its stack escaped on stderr, then cli.internal as the document or as text. */
export const crashed = (io: Pick<AppIo, 'argv' | 'stdout' | 'stderr' | 'env' | 'version'>, error: unknown): number => {
  io.stderr(`${printableStack(error)}\n`);
  report(io, io.argv.includes('--json'), { code: 'cli.internal', params: crashParams(io.version) });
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

/** The restart of the running app at another version: the Machine's restart, and the server it closes once it listens. The
 *  app that follows must print the version first, so a version npm cannot fetch or start leaves this app running. Then
 *  the port is free once the server closes; the app that follows takes it, and this process ends with it. */
const restarter = (io: AppIo, removePage: () => void) => {
  const server = { port: 0, close: async (): Promise<void> => undefined };
  let stopNext: (() => void) | undefined;
  const handOver = async (plan: Extract<RestartPlan, { kind: 'restart' }>, handover: Handover): Promise<void> => {
    removePage();
    await closed(io, server.close());
    stopNext = io.respawn(plan.command, plan.args, JSON.stringify(handover));
  };
  const restart: Machine['restart'] = async (version) => {
    const started = io.startedAs();
    const plan = restartPlan(started, version, server.port);
    if (plan === null) return null;
    const manual = { answer: { kind: 'manual', version, from: started.bin, step: plan.step } } as const;
    if (plan.kind === 'manual' || (await io.probe(plan.command, plan.probe))?.trim() !== version) return manual;
    const handover = { token: io.nonce(), proof: io.nonce() };
    return {
      answer: { kind: 'restarting', version, step: plan.step, ...handover },
      handOver: () => void handOver(plan, handover),
    };
  };
  return {
    restart,
    listening: (port: number, close: () => Promise<void>): void => {
      server.port = port;
      server.close = close;
    },
    /** How to stop the app that followed, once one did. */
    next: () => stopNext,
  };
};

// Where the app records how it performs: the state folder, which `cedarloom health` reads; a failed write goes to stderr.
const measured = (io: Pick<AppIo, 'stateDir' | 'clock' | 'stderr'>): Metrics =>
  metricsFile(
    join(io.stateDir, 'app-metrics.jsonl'),
    () => io.clock.now(),
    (error) => io.stderr(`${printableStack(error)}\n`),
  );

/** Starts the server on 127.0.0.1, wherever it starts, and prints its URL with the one-time token in the fragment. */
export const start = async (io: AppIo): Promise<Started> => {
  const json = io.argv.includes('--json');
  const stop: Stop = (refusal, exitCode) => {
    report(io, json, refusal);
    return { exitCode };
  };
  const options = request(io, json, stop);
  if (!('port' in options)) return options;
  let redirect: Redirect | undefined;
  // A page left behind holds a token that is spent or ends with the server, so a failed removal is only reported.
  const removePage = (): void => {
    try {
      redirect?.remove();
    } catch (error) {
      io.stderr(message(error));
    }
  };
  // An app that restarts itself hands the token and proof to the one that follows, so the page signs in there by itself.
  const handover = options.resume ? await handedOver(io) : null;
  if (options.resume && handover === null)
    return stop({ code: 'cli.bad-value', params: { flag: '--resume', value: 'stdin' } }, 2);
  const session = new Session(io, removePage, handover);
  const restarts = restarter(io, removePage);
  const machine = machineOf(io, restarts.restart);
  // What CedarLoom leaves to its owner stays theirs: an app that an agent's session starts only reads.
  const readOnly = inSession(io.env);
  const app = await buildServer({ session, log: io.stderr, machine, ui: io.uiDir, metrics: measured(io), readOnly });
  try {
    await app.listen({ host: '127.0.0.1', port: options.port });
  } catch (error) {
    await app.close();
    const refusal = bindRefusal(error, options.port);
    if (refusal === undefined) throw error;
    return stop(refusal, 3);
  }
  const port = portOf(app.server);
  restarts.listening(port, () => app.close());
  // The page of a restarted app holds its token already: the printed URL carries none.
  const url = options.resume ? `http://127.0.0.1:${port}/` : `http://127.0.0.1:${port}/#t=${session.token}`;
  await announce(io, machine.exec, { port, url, json, close: () => app.close() });
  if (options.open) redirect = openPage(io, url, json);
  return {
    close: () => {
      const stopNext = restarts.next();
      if (stopNext === undefined) {
        removePage();
        return closed(io, app.close());
      }
      // After a restart this process ends when the app that followed ends, with its exit code.
      stopNext();
      return new Promise<number>(() => undefined);
    },
  };
};
