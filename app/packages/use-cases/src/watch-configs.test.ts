import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { watchConfigs } from './watcher-events.ts';

// Written as cedarloom writes a config, through a rename.
const write = (file: string, text: string): void => {
  writeFileSync(`${file}.new`, text);
  renameSync(`${file}.new`, file);
};

// Long enough for several looks at each file.
const looked = () => new Promise((done) => setTimeout(done, 200));

it('events settings changed: tells of the user config and of a clone it names, also of one that went', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-configs-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const clone = join(folder, 'clone');
  mkdirSync(clone);
  // Neither file is there yet, nor the folder of the user config.
  const userConfig = join(folder, 'config', 'cedarloom.json');
  let clones: string[] = [];
  const changed = vi.fn<() => void>();
  onTestFinished(
    watchConfigs(
      { userConfig, clones: async () => clones },
      changed,
      (error) => {
        throw error;
      },
      20,
    ),
  );
  await looked();
  expect(changed).not.toHaveBeenCalled();

  clones = [clone];
  mkdirSync(join(folder, 'config'));
  write(userConfig, '{}');
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());
  await looked();
  changed.mockClear();
  write(join(clone, 'cedarloom.json'), '{}');
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());

  changed.mockClear();
  rmSync(userConfig);
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());
});

it('events settings changed: watches the clones of the newest list, also when an older one is read later', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'cedarloom-configs-'));
  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  const userConfig = join(folder, 'cedarloom.json');
  const clone = join(folder, 'clone');
  mkdirSync(clone);
  const answers: ((clones: string[]) => void)[] = [];
  const changed = vi.fn<() => void>();
  onTestFinished(
    watchConfigs(
      { userConfig, clones: () => new Promise((resolve) => answers.push(resolve)) },
      changed,
      (error) => {
        throw error;
      },
      20,
    ),
  );
  await looked();
  write(userConfig, '{}');
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1]?.([clone]);
  await looked();
  answers[0]?.([]);
  await looked();
  changed.mockClear();
  write(join(clone, 'cedarloom.json'), '{}');
  await vi.waitFor(() => expect(changed).toHaveBeenCalled());
});
