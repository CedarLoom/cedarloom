import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { readConfigFile } from './config-file.ts';

// A folder for one test, removed when it ends.
const folder = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cedarloom-config-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const refused = (path: string, reason: string) => ({
  ok: false,
  refusal: { code: 'setting.file', params: { path, reason } },
});
const posix = process.platform === 'win32' ? it.skip : it;

describe('config file', () => {
  it('reads the JSON object of a cedarloom.json, and a missing one as none', async () => {
    const path = join(folder(), 'cedarloom.json');
    expect(await readConfigFile(path, { link: false })).toEqual({ ok: true, value: null });
    writeFileSync(path, '{ "merge": true }');
    expect(await readConfigFile(path, { link: false })).toEqual({ ok: true, value: { merge: true } });
  });

  it('refuses a path that is not absolute or names another file', async () => {
    const other = join(folder(), 'settings.json');
    writeFileSync(other, '{}');
    expect(await readConfigFile(other, { link: true })).toEqual(refused(other, 'name'));
    expect(await readConfigFile('cedarloom.json', { link: true })).toEqual(refused('cedarloom.json', 'name'));
  });

  it('refuses a folder and more than 1,000,000 bytes', async () => {
    const path = join(folder(), 'cedarloom.json');
    mkdirSync(path);
    expect(await readConfigFile(path, { link: true })).toEqual(refused(path, 'kind'));
    rmSync(path, { recursive: true });
    writeFileSync(path, `{"rules":{"extra":"${'x'.repeat(1_000_000)}"}}`);
    expect(await readConfigFile(path, { link: true })).toEqual(refused(path, 'size'));
  });

  it.each(['["merge"]', '{ "merge": ', '{ "__proto__": { "merge": true } }'])(
    'refuses %s, which is no JSON object of settings',
    async (text) => {
      const path = join(folder(), 'cedarloom.json');
      writeFileSync(path, text);
      expect(await readConfigFile(path, { link: true })).toEqual(refused(path, 'json'));
    },
  );

  posix('refuses a FIFO without waiting for a writer', async () => {
    const path = join(folder(), 'cedarloom.json');
    execFileSync('mkfifo', [path]);
    expect(await readConfigFile(path, { link: true })).toEqual(refused(path, 'kind'));
  });

  posix('follows a link only where it may', async () => {
    const dir = folder();
    const target = join(dir, 'elsewhere.json');
    writeFileSync(target, '{ "merge": true }');
    const path = join(dir, 'cedarloom.json');
    symlinkSync(target, path);
    expect(await readConfigFile(path, { link: true })).toEqual({ ok: true, value: { merge: true } });
    expect(await readConfigFile(path, { link: false })).toEqual(refused(path, 'link'));
  });
});
