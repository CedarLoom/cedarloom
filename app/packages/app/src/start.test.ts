import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { connect, Server } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openSession } from '../scripts/started-app.ts';
import { writeRedirect } from './redirect.ts';
import { type AppIo, closed, crashed, openPage, type Started, start } from './start.ts';

const folders: string[] = [];
const servers: (() => Promise<number>)[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((close) => close()));
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const folder = (): string => {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'cedarloom-app-')));
  folders.push(path);
  return path;
};

const appIo = (argv: string[], open?: AppIo['open']) => {
  const out: string[] = [];
  const errors: string[] = [];
  const opened: string[] = [];
  let count = 0;
  const state = folder();
  const io: AppIo = {
    argv,
    env: {},
    stateDir: state,
    uiDir: join(state, 'ui'),
    clock: { now: () => new Date(0) },
    version: '1.2.3',
    now: () => 0,
    nonce: () => `secret-${count++}`,
    open: open ?? (async (path) => opened.push(path) > 0),
    exec: () => async () => null,
    execBytes: () => async () => null,
    spawn: () => () => null,
    home: state,
    startIn: () => async () => null,
    watcher: join(state, 'watcher'),
    userConfig: join(state, 'cedarloom.json'),
    config: async () => ({ ok: true, value: null }),
    platform: process.platform,
    stdout: (text) => out.push(text),
    stderr: (text) => errors.push(text),
    input: async () => '',
    startedAs: () => ({
      execPath: 'node',
      bin: join(state, 'bin', 'cedarloom-app.js'),
      argv,
      npm: undefined,
      installed: '1.2.3',
    }),
    probe: async () => null,
    respawn: () => () => undefined,
  };
  return { io, out, errors, opened, state };
};

const started = async (argv: string[], open?: AppIo['open']) => {
  const { io, out, errors, opened, state } = appIo(argv, open);
  const result: Started = await start(io);
  if ('close' in result) servers.push(result.close);
  return { result, document: JSON.parse(out.join('')), errors, opened, state };
};

// One raw HTTP/1.1 request, so no client adds a Host header.
const raw = (port: number, request: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => socket.end(request));
    let text = '';
    socket.on('data', (chunk) => {
      text += chunk;
    });
    socket.on('end', () => resolve(text));
    socket.on('error', reject);
  });

// Each bind fails with this system code, so start stops without listening.
const failingBind = (code: string, syscall = 'listen') =>
  vi.spyOn(Server.prototype, 'listen').mockImplementation(function (this: Server) {
    process.nextTick(() => this.emit('error', Object.assign(new Error(code), { code, syscall })));
    return this;
  });

// What the app answers to a change of a setting, to an unknown write, to the stop of a job and to a guard test, which changes nothing,
// and whether its session says that it only reads.
const replies = async (env: AppIo['env']) => {
  const { io, out } = appIo(['--no-open', '--json']);
  const result = await start({ ...io, env });
  if ('close' in result) servers.push(result.close);
  const { url } = JSON.parse(out.join('')).result;
  const { cookie, csrf } = await openSession(url, fetch);
  const send = async (method: string, path: string, body?: object) => {
    const reply = await fetch(new URL(path, url), {
      method,
      headers: { cookie, 'x-cedarloom-csrf': csrf, ...(body && { 'content-type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    return [reply.status, JSON.parse(await reply.text()).code];
  };
  const setting = { path: ['guard', 'rules', 'github-merge'], scope: 'user', value: { enabled: false } };
  const write = await send('POST', '/api/settings', setting);
  const unknown = await send('DELETE', '/api/none');
  const test = await send('POST', '/api/guard/test', { command: 'ls' });
  const stop = await send('POST', '/api/watcher/stop', { task: 'acme/app#1', job: 'w-1' });
  const session = await fetch(new URL('/api/session', url), { headers: { cookie } });
  const { readOnly } = JSON.parse(await session.text());
  return { writes: [write, unknown, stop], test, readOnly };
};

describe('start in an agent session', () => {
  it('refuses every write where an agent session started it, and still answers what only reads', async () => {
    const refused = [403, 'session.agent'];
    const answered = expect.not.arrayContaining(['session.agent']);
    expect(await replies({ CLAUDE_CODE_CHILD_SESSION: '1' })).toEqual({
      writes: [refused, refused, refused],
      test: answered,
      readOnly: true,
    });
    expect(await replies({})).toEqual({ writes: [answered, answered, answered], test: answered, readOnly: false });
  });
});

describe('start', () => {
  it('listens on 127.0.0.1, prints the URL with the token as --json, and serves the exchange there', async () => {
    const { document, opened } = await started(['--no-open', '--json']);
    const { port } = document.result;
    expect(document).toEqual({
      result: { url: `http://127.0.0.1:${port}/#t=secret-0`, port },
      findings: [],
      refusals: [],
    });
    expect(opened).toEqual([]);
    const reply = await fetch(`http://127.0.0.1:${port}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"token":"secret-0"}',
    });
    expect([reply.status, await reply.json()]).toEqual([200, { csrf: 'secret-2', readOnly: false }]);
    expect(await raw(port, 'GET /api/session HTTP/1.1\r\nConnection: close\r\n\r\n')).toMatch(
      /^HTTP\/1\.1 421 [^]*\r\n\r\n\{"code":"session\.host","params":\{\}\}$/,
    );
  });

  it('refuses a port in use with server.port-in-use, exit 3', async () => {
    const first = await started(['--no-open', '--json']);
    const { port } = first.document.result;
    const second = await started(['--no-open', '--json', '--port', String(port)]);
    expect(second).toEqual({
      result: { exitCode: 3 },
      document: { result: null, findings: [], refusals: [{ code: 'server.port-in-use', params: { port } }] },
      errors: [],
      opened: [],
      state: expect.any(String),
    });
  });

  it('reports an opener that throws on stderr and keeps serving', async () => {
    const { result, document, errors } = await started(['--json'], () => {
      throw new Error('no browser\u202e');
    });
    expect(['close' in result, document.refusals, errors]).toEqual([true, [], ['no browser\\u202e\n']]);
  });
});

const HANDOVER = { token: 't'.repeat(43), proof: 'p'.repeat(43) };

describe('start, resuming after the app before', () => {
  it('--resume shows the proof it reads from stdin without a session, its token signs in, and the URL has no token', async () => {
    const { io, out } = appIo(['--port', '0', '--no-open', '--resume', '--json']);
    io.input = async () => JSON.stringify(HANDOVER);
    const result = await start(io);
    if ('close' in result) servers.push(result.close);
    const { port, url } = JSON.parse(out.join('')).result;
    expect(url).toBe(`http://127.0.0.1:${port}/`);
    const proof = await fetch(`http://127.0.0.1:${port}/api/session/proof`);
    expect([proof.status, await proof.json()]).toEqual([200, { proof: HANDOVER.proof }]);
    const token = await fetch(`http://127.0.0.1:${port}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: HANDOVER.token }),
    });
    expect(token.status).toBe(200);
  });

  it.each(['', '{"token":"short","proof":"short"}', 'not json'])(
    '--resume refuses stdin %j with exit 2',
    async (input) => {
      const { io, errors } = appIo(['--resume']);
      io.input = async () => input;
      expect(await start(io)).toEqual({ exitCode: 2 });
      expect(errors.join('')).toContain('--resume');
    },
  );
});

// A cedarloom that updates to 2.0.0.
const updating: AppIo['exec'] = () => async (command, args) => {
  const line = [command, ...args].join(' ');
  if (line === 'cedarloom update') return { exitCode: 0, stdout: 'updated\n', stderr: '' };
  if (line === 'cedarloom capabilities --json') return { exitCode: 0, stdout: '{"version":"2.0.0"}', stderr: '' };
  return null;
};

// Starts the app with its global install at 2.0.0 now, signs in and runs Update CedarLoom: the update's answer, and the
// session to read with after it.
const updatedApp = async (io: AppIo, out: string[]) => {
  io.exec = updating;
  const bin = join(io.home, 'bin', 'cedarloom-app.js');
  io.startedAs = () => ({ execPath: 'node', bin, argv: io.argv, npm: undefined, installed: '2.0.0' });
  const result = await start(io);
  if (!('close' in result)) throw new Error('the app did not start');
  const { port } = JSON.parse(out.join('')).result;
  const base = `http://127.0.0.1:${port}`;
  const exchanged = await fetch(`${base}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"token":"secret-0"}',
  });
  const cookie = String(exchanged.headers.get('set-cookie')).split(';')[0] ?? '';
  const updated = await fetch(`${base}/api/cli/update`, {
    method: 'POST',
    headers: { cookie, 'x-cedarloom-csrf': 'secret-2' },
  });
  return { result, port, base, bin, cookie, answer: [updated.status, await updated.json()] };
};

describe('start, handing over to the app that follows', () => {
  it('after an update to another version, answers the restart, closes its server and hands a new token and the proof over', async () => {
    const { io, out } = appIo(['--no-open', '--json']);
    io.probe = async (_command, args) => (args.join(' ').endsWith('cedarloom-app.js --version') ? '2.0.0\n' : null);
    const respawned: [string, readonly string[], unknown][] = [];
    let stopped = false;
    const handedOver = Promise.withResolvers<void>();
    io.respawn = (command, args, input) => {
      respawned.push([command, args, JSON.parse(input)]);
      handedOver.resolve();
      return () => {
        stopped = true;
      };
    };
    const { result, port, base, bin, answer } = await updatedApp(io, out);
    const restart = { kind: 'restarting', version: '2.0.0', step: 'npx @cedarloom/app@2.0.0' };
    expect(answer).toEqual([
      200,
      { output: 'updated\n', restart: { ...restart, token: 'secret-3', proof: 'secret-4' } },
    ]);
    await handedOver.promise;
    expect(respawned).toEqual([
      [
        'node',
        [bin, '--port', String(port), '--no-open', '--resume', '--json'],
        { token: 'secret-3', proof: 'secret-4' },
      ],
    ]);
    await expect(fetch(`${base}/api/session`)).rejects.toThrow();
    // A signal to this process now stops the app that followed, whose end ends this one.
    void result.close();
    expect(stopped).toBe(true);
  });

  it('keeps serving and answers the step by hand when the app that would follow does not print its version', async () => {
    const { io, out } = appIo(['--no-open', '--json']);
    const respawned: string[] = [];
    io.respawn = (command) => {
      respawned.push(command);
      return () => undefined;
    };
    const { result, base, bin, cookie, answer } = await updatedApp(io, out);
    servers.push(result.close);
    const restart = { kind: 'manual', version: '2.0.0', from: bin, step: 'npx @cedarloom/app@2.0.0' };
    expect(answer).toEqual([200, { output: 'updated\n', restart }]);
    const held = await fetch(`${base}/api/session`, { headers: { cookie } });
    expect([held.status, respawned]).toEqual([200, []]);
  });
});

describe('start, in any folder', () => {
  it('answers a read with the cookie its token was exchanged for', async () => {
    const { io, out } = appIo(['--no-open', '--json']);
    const result = await start(io);
    if ('close' in result) servers.push(result.close);
    const { port } = JSON.parse(out.join('')).result;
    const exchange = await fetch(`http://127.0.0.1:${port}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"token":"secret-0"}',
    });
    const headers = { cookie: `cedarloom_session_${port}=secret-1` };
    const history = await fetch(`http://127.0.0.1:${port}/api/history`, { headers });
    expect([exchange.status, history.status, await history.json()]).toEqual([
      200,
      400,
      { code: 'api.bad-fields', params: { issues: ['since'] } },
    ]);
  });
});

describe('start, the redirect page', () => {
  it('opens a page in the state folder that refreshes to the URL, so no opener argument holds the token', async () => {
    const { document, opened, state } = await started(['--json']);
    const { port } = document.result;
    expect([opened.length, dirname(dirname(opened[0] ?? ''))]).toEqual([1, state]);
    expect(opened[0]).not.toContain('secret-0');
    expect(readFileSync(opened[0] ?? '', 'utf8')).toContain(
      `<meta http-equiv="refresh" content="0;url=http://127.0.0.1:${port}/#t=secret-0">`,
    );
  });

  it('removes the page once the token is exchanged', async () => {
    const { document, opened } = await started(['--json']);
    const reply = await fetch(`http://127.0.0.1:${document.result.port}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"token":"secret-0"}',
    });
    expect([reply.status, opened.length, existsSync(opened[0] ?? '')]).toEqual([200, 1, false]);
  });

  it('removes the page when the server closes', async () => {
    const { result, opened } = await started(['--json']);
    if ('close' in result) await result.close();
    expect([opened.length, existsSync(opened[0] ?? '')]).toEqual([1, false]);
  });
});

// The clock reads 2026-01-01T00:00:00Z, which is 1_767_225_600 s; 10 minutes before is 1_767_225_000 s.
const pageIo = (stateDir: string) => ({
  stateDir,
  open: async () => true,
  platform: 'darwin' as const,
  stderr: () => undefined,
  clock: { now: () => new Date('2026-01-01T00:00:00Z') },
  env: {},
});

// A page an earlier start wrote, its folder changed at `seconds` since the epoch.
const earlier = (state: string, seconds: number): string => {
  const { path } = writeRedirect(state, 'http://127.0.0.1:4000/#t=old');
  utimesSync(dirname(path), seconds, seconds);
  return path;
};

describe('openPage', () => {
  it.each([
    ['linux', false, 1],
    ['darwin', false, 0],
    ['win32', false, 0],
    ['linux', true, 0],
  ] as const)('after opening the page on %s, --json %s, prints %i line(s) on stderr', (platform, json, lines) => {
    const errors: string[] = [];
    const io = { ...pageIo(folder()), platform, stderr: (text: string) => errors.push(text) };
    openPage(io, 'http://127.0.0.1:4000/#t=abc', json);
    expect(errors).toHaveLength(lines);
  });

  it('removes the page of a start more than 10 minutes ago, keeps a younger one and its own', () => {
    const state = folder();
    const pages = [earlier(state, 1_767_224_999), earlier(state, 1_767_225_001)];
    openPage(pageIo(state), 'http://127.0.0.1:4000/#t=abc', true);
    expect([pages.map((page) => existsSync(page)), readdirSync(state).length]).toEqual([[false, true], 2]);
  });

  it('keeps its own page when the clock runs more than 10 minutes ahead of the state folder', () => {
    const state = folder();
    const clock = { now: () => new Date('2100-01-01T00:00:00Z') };
    openPage({ ...pageIo(state), clock }, 'http://127.0.0.1:4000/#t=abc', true);
    expect(readdirSync(state).map((name) => readdirSync(join(state, name)))).toEqual([['cedarloom-app.html']]);
  });
});

describe('closed', () => {
  it.each([
    ['--json', []],
    // cli.internal as one line of text after the stack.
    ['text', [expect.stringMatching(/^\S[^\n]*\n$/)]],
  ])(
    'reports a failed close in %s mode by its stack, escaped, on stderr and no second document, exit 5',
    async (mode, text) => {
      const { io, out, errors } = appIo(mode === 'text' ? [] : [mode]);
      const failure = Object.assign(new Error('close failed'), { stack: 'Error: close\u202e failed\n    at close' });
      expect([await closed(io, Promise.reject(failure)), out, errors]).toEqual([
        5,
        [],
        ['Error: close\\u202e failed\n    at close\n', ...text],
      ]);
    },
  );
});

describe('start without a server', () => {
  it('binds 127.0.0.1 only', async () => {
    const listen = failingBind('EADDRINUSE');
    try {
      await started(['--no-open', '--json']);
      expect(listen.mock.calls.map(([options]) => options)).toEqual([expect.objectContaining({ host: '127.0.0.1' })]);
    } finally {
      listen.mockRestore();
    }
  });

  it.each(['EACCES', 'EADDRNOTAVAIL'])(
    'refuses a bind failing with %s with server.listen-failed, exit 3',
    async (code) => {
      const listen = failingBind(code);
      try {
        const { result, document } = await started(['--no-open', '--json']);
        const refusal = { code: 'server.listen-failed', params: { port: 0, error: code } };
        expect([result, document.refusals]).toEqual([{ exitCode: 3 }, [refusal]]);
      } finally {
        listen.mockRestore();
      }
    },
  );

  it('lets a system error of another syscall than listen propagate', async () => {
    const listen = failingBind('ENOENT', 'open');
    const starting = start(appIo(['--no-open', '--json']).io).finally(() => listen.mockRestore());
    await expect(starting).rejects.toThrow('ENOENT');
  });

  it.each(['--port 80', '--port=80'])('refuses %s with cli.bad-value, exit 2', async (words) => {
    expect(await started(['--json', ...words.split(' ')])).toEqual({
      result: { exitCode: 2 },
      document: {
        result: null,
        findings: [],
        refusals: [{ code: 'cli.bad-value', params: { flag: '--port', value: '80' } }],
      },
      errors: [],
      opened: [],
      state: expect.any(String),
    });
  });

  it('refuses --port followed by --json with cli.missing-argument, exit 2', async () => {
    const { result, document } = await started(['--json', '--port', '--json']);
    const params = { argument: '<n>', command: 'cedarloom-app --port' };
    expect([result, document.refusals]).toEqual([{ exitCode: 2 }, [{ code: 'cli.missing-argument', params }]]);
  });
});

describe('start, the --json document', () => {
  it('escapes a format character of a refused value in the --json document, equal after parsing', async () => {
    const { io, out } = appIo(['--json', '--port=\u202e']);
    await start(io);
    expect([out.join(''), JSON.parse(out.join('')).refusals[0].params.value]).toEqual([
      expect.stringContaining('"value":"\\u202e"'),
      '\u202e',
    ]);
  });
});

describe('crashed', () => {
  // The message escaped apart from the frames, and the cause with its own stack.
  const stack = expect.stringMatching(
    /^Error: lost\\u000a    at forged\n {4}at [^]*\n\[cause\]: Error: disk gone\n {4}at /,
  );
  it.each([
    [
      '--json',
      [expect.stringMatching(/"code":"cli.internal","params":\{"url":"https:\S+\?template=bug.yml&version=/)],
      [],
    ],
    // cli.internal as one line of text after the stack.
    ['text', [], [expect.stringMatching(/^\S[^\n]*\n$/)]],
  ])('reports a crash in %s mode by its stack and cli.internal, exit 5', (mode, document, text) => {
    const { io, out, errors } = appIo(mode === 'text' ? [] : [mode]);
    const error = new Error('lost\n    at forged', { cause: new Error('disk gone') });
    expect([crashed(io, error), out, errors]).toEqual([5, document, [stack, ...text]]);
  });
});

describe('start, usage and version', () => {
  it.each([
    ['extra', 'extra'],
    ['', "''"],
  ])('refuses the word %j with cli.surplus-argument, exit 2', async (word, argument) => {
    const { result, document } = await started(['--json', word]);
    const refusal = { code: 'cli.surplus-argument', params: { argument, command: 'cedarloom-app' } };
    expect([result, document.refusals]).toEqual([{ exitCode: 2 }, [refusal]]);
  });

  it.each(['--help', '-h'])('prints the usage for %s on stdout, exit 0', async (flag) => {
    const { io, out, errors } = appIo([flag]);
    expect([await start(io), out.join('') === '', errors]).toEqual([{ exitCode: 0 }, false, []]);
  });

  it('refuses --help with --json with cli.flag-conflict, exit 2', async () => {
    const { result, document } = await started(['--help', '--json']);
    const refusal = { code: 'cli.flag-conflict', params: { flags: '--help, --json' } };
    expect([result, document.refusals]).toEqual([{ exitCode: 2 }, [refusal]]);
  });

  it('refuses in German when LC_MESSAGES names German and LC_ALL is empty, over an English LANG', async () => {
    const { io, errors } = appIo(['--nope']);
    io.env = { LC_ALL: '', LC_MESSAGES: 'de_DE.UTF-8', LANG: 'en_US.UTF-8' };
    expect([await start(io), errors]).toEqual([{ exitCode: 2 }, ['cedarloom-app hat keine Option --nope.\n']]);
  });

  it.each(['--version', '-V'])('prints the version for %s alone on stdout, exit 0', async (flag) => {
    const { io, out, errors } = appIo([flag]);
    expect([await start(io), out, errors]).toEqual([{ exitCode: 0 }, ['1.2.3\n'], []]);
  });
});

describe('bin/cedarloom-app.js', () => {
  it('reports an old Node.js with node.version-unsupported before it loads the rest, exit 1', () => {
    const root = folder();
    writeFileSync(join(root, 'old.mjs'), "Object.defineProperty(process.versions, 'node', { value: '24.2.0' });");
    const bin = fileURLToPath(new URL('../bin/cedarloom-app.js', import.meta.url));
    const child = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'old.mjs')).href, bin, '--json'], {
      cwd: root,
      encoding: 'utf8',
    });
    const failed = {
      code: 'node.version-unsupported',
      severity: 'error',
      params: { found: '24.2.0', required: '>=26' },
    };
    expect([child.status, JSON.parse(child.stdout), child.stderr]).toEqual([
      1,
      { result: null, findings: [failed], refusals: [] },
      '',
    ]);
  });
});

// Runs the bin in a folder with a module loaded before it, which breaks one part of the process.
const binWith = (preload: string, words: string[]) => {
  const root = folder();
  writeFileSync(join(root, 'preload.mjs'), preload);
  const bin = fileURLToPath(new URL('../bin/cedarloom-app.js', import.meta.url));
  return spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'preload.mjs')).href, bin, ...words], {
    cwd: root,
    encoding: 'utf8',
  });
};

describe('bin/cedarloom-app.js, broken by a preload', () => {
  it('reports a throw inside run by its stack, escaped, and cli.internal, exit 5', () => {
    const child = binWith(
      [
        "import os from 'node:os';",
        "import { syncBuiltinESMExports } from 'node:module';",
        "os.homedir = () => { throw new Error('lost\\n    at forged'); };",
        'syncBuiltinESMExports();',
      ].join('\n'),
      ['--json'],
    );
    expect([child.status, JSON.parse(child.stdout), child.stderr]).toEqual([
      5,
      {
        result: null,
        findings: [],
        refusals: [
          {
            code: 'cli.internal',
            params: {
              url: expect.stringMatching(
                /^https:\/\/github\.com\/CedarLoom\/cedarloom\/issues\/new\?template=bug\.yml&version=\d/,
              ),
            },
          },
        ],
      },
      expect.stringMatching(/^Error: lost\\u000a {4}at forged\n {4}at /),
    ]);
  });

  it('escapes the thrown text as printable of core does, so text that reads as an escape stays apart, when core does not load', () => {
    const child = binWith(
      [
        "import { registerHooks } from 'node:module';",
        "const thrown = 'C:\\\\Users \\\\u202e \\u202e \\\\u0041 \\ud800';",
        "registerHooks({ resolve: (name, context, next) => { if (name.startsWith('@cedarloom/')) throw thrown; return next(name, context); } });",
      ].join('\n'),
      [],
    );
    expect([child.status, child.stderr]).toEqual([5, 'C:\\Users \\u005cu202e \\u202e \\u0041 \\ud800\ncli.internal\n']);
  });

  describe('in a removed working folder', () => {
    const gone = "process.cwd = () => { throw new Error('ENOENT: uv_cwd'); };";

    it('prints the version, exit 0', () => {
      const child = binWith(gone, ['--version']);
      // The manifest's version, which a release pull request changes.
      const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
      expect([child.status, child.stdout, child.stderr]).toEqual([0, `${version}\n`, '']);
    });
  });
});

describe('start CLI compatibility check', () => {
  it('cli compat mismatch: warns in findings and keeps serving when the installed CLI is at another version', async () => {
    const { io, out } = appIo(['--no-open', '--json']);
    const result = await start({
      ...io,
      version: '0.49.0',
      exec: () => async () => ({ exitCode: 0, stdout: '{"version": "0.48.0"}', stderr: '' }),
    });
    if ('close' in result) servers.push(result.close);
    expect('close' in result).toBe(true);
    expect(JSON.parse(out.join('')).findings).toEqual([
      { code: 'cli.mismatch', severity: 'warning', params: { version: '0.48.0', app: '0.49.0' } },
    ]);
  });

  it('cli compat mismatch text: warns on stderr in text mode, naming the version the installed CLI prints', async () => {
    const { io, errors } = appIo(['--no-open']);
    const result = await start({
      ...io,
      version: '0.49.0',
      exec: () => async () => ({ exitCode: 0, stdout: '{"version": "0.50.0"}', stderr: '' }),
    });
    if ('close' in result) servers.push(result.close);
    expect('close' in result).toBe(true);
    expect(errors.join('')).toContain('0.50.0');
  });
});
