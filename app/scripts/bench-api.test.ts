import { describe, expect, it } from 'vitest';
import { bench, type Io, optionsOf } from './bench-api.ts';

const URL_PRINTED = 'http://127.0.0.1:4100/#t=token';

// A server that answers every route with `{}` in 5 ms, /api/doctor in 300 ms and the repositories of one owner.
const fake = (): { io: Io; lines: string[]; asked: string[] } => {
  let clock = 0;
  const lines: string[] = [];
  const asked: string[] = [];
  const fetcher = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname === '/api/session') {
      expect(init?.body).toBe('{"token":"token"}');
      return new Response('{"csrf":"c"}', { headers: { 'set-cookie': 'cedarloom_session_4100=cookie; HttpOnly' } });
    }
    expect(new Headers(init?.headers).get('cookie')).toBe('cedarloom_session_4100=cookie');
    asked.push(`${url.pathname}${url.search}`);
    clock += url.pathname === '/api/doctor' ? 300 : 5;
    return new Response(url.pathname === '/api/watcher/repos' ? '{"repos":["acme/a","acme/b"]}' : '{}');
  };
  const io: Io = { fetch: fetcher, now: () => clock, print: (line) => lines.push(line) };
  return { io, lines, asked };
};

describe('bench', () => {
  it('prints one row per route with its status, bytes and the milliseconds of each round', async () => {
    const { io, lines, asked } = fake();
    expect(await bench(URL_PRINTED, optionsOf([]), io)).toBe(0);
    expect(lines).toHaveLength(15);
    expect(lines[0]).toBe('/api/overview         200  2 B  5 5 ms');
    expect(lines[8]).toBe('/api/doctor           200  2 B  300 300 ms');
    expect(lines[14]).toBe('/api/needs-owner      200  2 B  5 5 ms');
    expect(asked).toContain('/api/cost?since=7d&by=day');
    expect(asked).toContain('/api/needs-owner?owner=acme');
  });

  it('exits 1 for a route whose last round runs over its budget', async () => {
    const { io, lines } = fake();
    expect(await bench(URL_PRINTED, optionsOf(['--rounds', '1', '--budget', '/api/doctor=200']), io)).toBe(1);
    expect(lines[8]).toBe('/api/doctor           200  2 B  300 ms  over 200 ms');
  });

  it('refuses a budget for a path that is no route', () => {
    expect(() => optionsOf(['--budget', '/api/nothing=200'])).toThrow();
  });
});
