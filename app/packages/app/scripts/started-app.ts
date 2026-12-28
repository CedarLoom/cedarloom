import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

interface Started {
  server: ChildProcessByStdio<null, Readable, null>;
  url: string;
  port: number;
}

/** cedarloom-app started with `--no-open --json --port 0` in `cwd`, with the URL and port of its first line. */
export async function startApp(cwd: string, env: NodeJS.ProcessEnv): Promise<Started> {
  const bin = fileURLToPath(new URL('../bin/cedarloom-app.js', import.meta.url));
  const server = spawn(process.execPath, [bin, '--no-open', '--json', '--port', '0'], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    // A server that exits before its first line fails the run instead of leaving it waiting.
    const [line] = await Promise.race([
      once(createInterface({ input: server.stdout }), 'line'),
      once(server, 'exit').then(([code]) => Promise.reject(new Error(`cedarloom-app exited with ${code}`))),
    ]);
    const started = z.object({ result: z.object({ url: z.string(), port: z.number() }) }).safeParse(JSON.parse(line));
    if (!started.success) throw new Error(`cedarloom-app did not start: ${line}`);
    return { server, ...started.data.result };
  } catch (error) {
    server.kill();
    throw error;
  }
}

/** The session cookie, CSRF value and key for the one-time token of a printed URL. */
export async function openSession(
  url: string,
  fetcher: typeof fetch,
): Promise<{ cookie: string; csrf: string; key: string }> {
  const printed = new URL(url);
  const exchange = await fetcher(new URL('/api/session', printed), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: printed.hash.slice('#t='.length) }),
  });
  const [cookie] = exchange.headers.getSetCookie();
  if (!exchange.ok || cookie === undefined) throw new Error(`token exchange answered ${exchange.status}`);
  const { csrf, key } = z.object({ csrf: z.string(), key: z.string() }).parse(await exchange.json());
  return { cookie: cookie.split(';')[0] ?? '', csrf, key };
}
