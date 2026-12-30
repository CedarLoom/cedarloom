import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { execIn } from './command-runner.ts';
import { sharedFile } from './shared-file.ts';

const dir = mkdtempSync(join(tmpdir(), 'shared-file-'));
beforeAll(() => vi.stubEnv('GIT_CONFIG_GLOBAL', join(dir, 'none')).stubEnv('GIT_CONFIG_NOSYSTEM', '1'));
afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it('tells what of cedarloom.json is committed and what the main branch holds, not what the working tree does', async () => {
  const exec = execIn(dir);
  const git = (...args: string[]) => exec('git', args);
  const commit = async (merge: boolean) => {
    writeFileSync(join(dir, 'cedarloom.json'), JSON.stringify({ merge }));
    await git('add', 'cedarloom.json');
    await git('-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '-q', '-m', 'x');
  };
  await git('init', '-q', '-b', 'main');
  expect(await sharedFile(exec)).toEqual({ ok: true, value: { committed: null, merged: null } });
  await git('-c', 'user.name=a', '-c', 'user.email=a@example.com', 'commit', '-q', '--allow-empty', '-m', 'x');
  expect(await sharedFile(exec)).toEqual({ ok: true, value: { committed: {}, merged: null } });
  await commit(true);
  await git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  await git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  await commit(false);
  writeFileSync(join(dir, 'cedarloom.json'), JSON.stringify({ merge: true, other: 1 }));
  expect(await sharedFile(exec)).toEqual({ ok: true, value: { committed: { merge: false }, merged: { merge: true } } });
});
