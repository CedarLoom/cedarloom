// Times each GET route of the UI's views against a cedarloom-app started in the current folder, on this machine's data.
import { parseArgs } from 'node:util';
import { openSession, startApp } from '../packages/app/scripts/started-app.ts';

interface Route {
  path: string;
  /** The query the view sends; null when the view asks nothing, from the bodies of this round's earlier routes. */
  query?: (earlier: ReadonlyMap<string, unknown>) => Record<string, string | string[]> | null;
}

// The owners Shortcuts asks needs-owner pull requests for, as it does, from the repositories it loaded before.
const ownersOf = (earlier: ReadonlyMap<string, unknown>): { owner: string[] } | null => {
  const answer = earlier.get('/api/watcher/repos');
  if (answer === null) return null;
  const repos = typeof answer === 'object' && 'repos' in answer ? answer.repos : null;
  if (!Array.isArray(repos)) throw new Error('bench-api: /api/watcher/repos did not answer its repositories');
  const owners = [...new Set(repos.map((repo) => String(repo).split('/')[0] ?? ''))].slice(0, 10);
  return owners.length === 0 ? null : { owner: owners };
};

/** Each GET route the views request on opening, in the order of the navigation, with the views' default queries. */
const ROUTES: readonly Route[] = [
  { path: '/api/overview' },
  { path: '/api/queue' },
  { path: '/api/todo' },
  { path: '/api/history', query: () => ({ since: '7d' }) },
  { path: '/api/tasks' },
  { path: '/api/cost', query: () => ({ since: '7d', by: 'day' }) },
  { path: '/api/metrics', query: () => ({ since: '7d' }) },
  { path: '/api/bench' },
  { path: '/api/doctor' },
  { path: '/api/setup' },
  { path: '/api/config' },
  { path: '/api/agents' },
  { path: '/api/watcher' },
  { path: '/api/watcher/repos' },
  { path: '/api/needs-owner', query: ownersOf },
];

export interface Options {
  rounds: number;
  budgets: ReadonlyMap<string, number>;
}

/** The options of a command line; throws on a wrong one. */
export function optionsOf(args: string[]): Options {
  const { values } = parseArgs({
    args,
    options: { rounds: { type: 'string', default: '2' }, budget: { type: 'string', multiple: true, default: [] } },
  });
  const rounds = Number(values.rounds);
  if (!Number.isInteger(rounds) || rounds < 1)
    throw new Error(`--rounds takes a positive integer, not ${values.rounds}`);
  const budgets = new Map<string, number>();
  for (const budget of values.budget) {
    const [path = '', ms = '', ...rest] = budget.split('=');
    const limit = Number(ms);
    if (!ROUTES.some((route) => route.path === path) || rest.length > 0 || !Number.isFinite(limit) || limit <= 0)
      throw new Error(`--budget takes <path>=<ms> with a route's path and a positive number, not ${budget}`);
    budgets.set(path, limit);
  }
  return { rounds, budgets };
}

interface Measure {
  status: number;
  ms: number;
  bytes: number;
  body: unknown;
}

export interface Io {
  fetch: typeof fetch;
  now: () => number;
  print: (line: string) => void;
}

// One request, timed until its body has arrived.
async function measure(target: URL, cookie: string, io: Io): Promise<Measure> {
  const start = io.now();
  const response = await io.fetch(target, { headers: { cookie } });
  const bytes = new Uint8Array(await response.arrayBuffer());
  const ms = io.now() - start;
  const body: unknown = response.ok ? JSON.parse(new TextDecoder().decode(bytes)) : null;
  return { status: response.status, ms, bytes: bytes.length, body };
}

// One request at a time, so each is timed alone.
const inTurn = <T, R>(items: readonly T[], each: (item: T) => Promise<R>): Promise<R[]> =>
  items.reduce<Promise<R[]>>(async (done, item) => [...(await done), await each(item)], Promise.resolve([]));

// Every route once, in order; a route the view would not request stays null.
function round(origin: URL, cookie: string, io: Io): Promise<(Measure | null)[]> {
  const earlier = new Map<string, unknown>();
  return inTurn(ROUTES, async ({ path, query }) => {
    const params = query === undefined ? {} : query(earlier);
    if (params === null) return null;
    const target = new URL(path, origin);
    for (const [name, value] of Object.entries(params))
      for (const one of [value].flat()) target.searchParams.append(name, one);
    const measured = await measure(target, cookie, io);
    earlier.set(path, measured.body);
    return measured;
  });
}

// A route's row: the status and body bytes of its last round, the milliseconds of each, and its budget when run over.
function row(path: string, measures: readonly (Measure | null)[], over: number | null): string {
  const last = measures.at(-1);
  const ms = measures.map((measured) => (measured === null ? '-' : String(Math.round(measured.ms)))).join(' ');
  const answer = last == null ? 'skipped' : `${last.status}  ${last.bytes} B`;
  return `${path.padEnd(20)}  ${answer}  ${ms} ms${over === null ? '' : `  over ${over} ms`}`;
}

/** Opens a session at the printed URL, prints a row per route and returns 1 when a last round runs over its budget. */
export async function bench(url: string, options: Options, io: Io): Promise<number> {
  const printed = new URL(url);
  const { cookie } = await openSession(url, io.fetch);
  const rounds = await inTurn(Array.from({ length: options.rounds }), () => round(printed, cookie, io));
  let code = 0;
  for (const [index, { path }] of ROUTES.entries()) {
    const measures = rounds.map((measured) => measured[index] ?? null);
    const last = measures.at(-1);
    const budget = options.budgets.get(path);
    const over = last != null && budget !== undefined && last.ms > budget ? budget : null;
    if (over !== null) code = 1;
    io.print(row(path, measures, over));
  }
  return code;
}

if (import.meta.main) {
  let options: Options;
  try {
    options = optionsOf(process.argv.slice(2));
  } catch (error) {
    console.error(
      `${error instanceof Error ? error.message : String(error)}\nUsage: node scripts/bench-api.ts [--rounds <n>] [--budget <path>=<ms>]...`,
    );
    process.exit(2);
  }
  const { server, url } = await startApp(process.cwd(), process.env);
  try {
    const io = { fetch, now: () => performance.now(), print: (line: string) => console.log(line) };
    process.exitCode = await bench(url, options, io);
  } finally {
    server.kill();
  }
}
