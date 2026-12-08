// Usage: node host-models.mts <codex | antigravity> <program file>
// Prints the model names a host lists as one JSON array, and exits 1 when the list cannot be read or is empty. Antigravity: `agy models`, one
// "<slug>\t<name>" line each. Codex: the app server's model/list, hidden models included, page by page; the server answers only
// while its stdin stays open, so this runs as its own process for config.mts, which reads it synchronously.
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

// Below config.mts's 15 seconds, so this process ends its child itself before config.mts kills it.
const TIMEOUT = 12_000;

const [host, file] = process.argv.slice(2);

function agy(file: string) {
  const out = execFileSync(file, ['models'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: TIMEOUT, killSignal: 'SIGKILL', windowsHide: true });
  return out.split('\n').flatMap((line) => /^(\S+)\t/.exec(line)?.[1] ?? []);
}

function codex(file: string): Promise<string[]> {
  const child = spawn(file, ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const names: string[] = [];
  let id = 1;
  return new Promise<string[]>((done, fail) => {
    child.on('error', fail);
    child.stdin.on('error', fail);
    setTimeout(() => fail(new Error('codex app-server did not list the models in time')), TIMEOUT).unref();
    child.on('exit', () => fail(new Error('codex app-server ended before it listed the models')));
    createInterface({ input: child.stdout }).on('line', (line) => {
      let message: { id?: number; result?: { data?: { model?: unknown }[]; nextCursor?: unknown }; error?: unknown };
      try { message = JSON.parse(line); } catch { return; }
      if (message.id !== id) return;
      if (message.error !== undefined || !message.result) return fail(new Error(`codex app-server: ${JSON.stringify(message.error)}`));
      if (id > 1) {
        for (const m of message.result.data ?? []) if (typeof m.model === 'string') names.push(m.model);
        if (typeof message.result.nextCursor !== 'string' || !message.result.nextCursor) return done(names);
      } else send({ jsonrpc: '2.0', method: 'initialized' });
      const cursor = id > 1 ? { cursor: message.result.nextCursor } : {};
      send({ jsonrpc: '2.0', id: ++id, method: 'model/list', params: { includeHidden: true, ...cursor } });
    });
    send({ jsonrpc: '2.0', id, method: 'initialize', params: { clientInfo: { name: 'cedarloom', version: '0' } } });
  }).finally(() => child.kill('SIGKILL'));
}

if (!file || !(host === 'codex' || host === 'antigravity')) {
  console.error('usage: node host-models.mts <codex | antigravity> <program file>');
  process.exit(1);
}
try {
  const names = host === 'codex' ? await codex(file) : agy(file);
  if (!names.length) throw new Error(`${host}: listed no model`);
  console.log(JSON.stringify(names));
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
