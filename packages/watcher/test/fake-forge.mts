// A forge's REST API for its provider, in a process of its own, as the provider waits for each answer: it gives each path of answers, with
// its query or without, its value, any other file none and any other read an empty list, takes every write, and appends each request to the file log. A path that
// holds a line of the file limited gets a rate limit of 10 minutes. It ends with the test's process.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import type { Socket } from 'node:net';

const SERVER = `const { appendFileSync, readFileSync } = require('node:fs');
const { answers, log, limited } = JSON.parse(process.argv[1]);
const server = require('node:http').createServer(async (req, res) => {
  for await (const _ of req);
  const path = req.url.split('?')[0], read = req.method === 'GET';
  appendFileSync(log, req.method + ' ' + path + '\\n');
  const missing = read && !(path in answers) && /\\/(contents|repository\\/files)\\//.test(path);
  const held = readFileSync(limited, 'utf8').split('\\n').some((part) => part && path.includes(part));
  res.writeHead(held ? 429 : missing ? 404 : 200, { 'content-type': 'application/json', ...(held ? { 'retry-after': '600' } : {}) });
  res.end(JSON.stringify(held ? { message: 'too many requests' } : read ? answers[req.url] ?? answers[path] ?? [] : {}));
});
process.stdin.resume().on('end', () => process.exit());
server.listen(0, '127.0.0.1', () => console.log(server.address().port));`;

// Starts one; its address, and stop.
export async function fakeForge(state: { answers: Record<string, unknown>; log: string; limited: string }): Promise<{ host: string; stop: () => void }> {
  const child = spawn(process.execPath, ['-e', SERVER, JSON.stringify(state)], { stdio: ['pipe', 'pipe', 'inherit'] });
  const [port] = await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('the fake forge ended before it listened'); })]) as [Buffer];
  // A test that fails before stop still ends.
  child.unref();
  (child.stdout as unknown as Socket).unref();
  (child.stdin as unknown as Socket).unref();
  return { host: `http://127.0.0.1:${String(port).trim()}`, stop: () => { child.kill(); } };
}
