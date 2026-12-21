import { constants } from 'node:fs';
import { type FileHandle, open } from 'node:fs/promises';
import { basename, isAbsolute } from 'node:path';
import { type Refusal, SettingValues } from '@cedarloom/core';
import type { Opened } from './opened.ts';

// cedarloom's loader reads no config file larger than this.
const MAX_BYTES = 1_000_000;

/** How a config file is opened: `link` false refuses a link, as cedarloom does for a repository's own file. */
export interface ConfigFileRead {
  link: boolean;
}

const refused = (path: string, reason: string): { ok: false; refusal: Refusal } => ({
  ok: false,
  refusal: { code: 'setting.file', params: { path, reason } },
});

// Opened read only, never waiting on a FIFO and, unless `link`, never through a link.
const flagsOf = (link: boolean): number =>
  constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (link ? 0 : (constants.O_NOFOLLOW ?? 0));

// The file's handle; null where it does not exist, 'link' where it is a link it may not follow; a loop of links it follows
// throws.
const opened = async (path: string, link: boolean): Promise<FileHandle | null | 'link'> => {
  try {
    return await open(path, flagsOf(link));
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    if (code === 'ENOENT') return null;
    if (code === 'ELOOP' && !link) return 'link';
    throw error;
  }
};

// The settings of a config file's text, or 'json' where it holds no JSON object.
const settingsOf = (text: string): SettingValues | 'json' => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return 'json';
  }
  const parsed = SettingValues.safeParse(json);
  return parsed.success ? parsed.data : 'json';
};

// An open file's settings, reading at most one byte past the cap, or why it holds none: no regular file, too large, no JSON.
const settingsIn = async (handle: FileHandle): Promise<SettingValues | 'kind' | 'size' | 'json'> => {
  if (!(await handle.stat()).isFile()) return 'kind';
  const buffer = Buffer.alloc(MAX_BYTES + 1);
  const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
  return bytesRead > MAX_BYTES ? 'size' : settingsOf(buffer.toString('utf8', 0, bytesRead));
};

/**
 * The settings of a cedarloom.json that `cedarloom config show` names, read only: an absolute path to a regular file of at
 * most 1,000,000 bytes holding one JSON object; null when the file does not exist. It never blocks on a FIFO.
 */
export const readConfigFile = async (path: string, { link }: ConfigFileRead): Promise<Opened<SettingValues | null>> => {
  if (!isAbsolute(path) || basename(path) !== 'cedarloom.json') return refused(path, 'name');
  const handle = await opened(path, link);
  if (handle === null) return { ok: true, value: null };
  if (handle === 'link') return refused(path, 'link');
  try {
    const settings = await settingsIn(handle);
    return typeof settings === 'string' ? refused(path, settings) : { ok: true, value: settings };
  } finally {
    await handle.close();
  }
};
