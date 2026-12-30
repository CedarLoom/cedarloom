import { basename, isAbsolute } from 'node:path';
import { FileRefused, readFile } from '@cedarloom/config/files';
import { type Refusal, SettingValues } from '@cedarloom/core';
import type { Opened } from './opened.ts';
import { errorCode } from './project-files.ts';

/** How a config file is opened: `link` false refuses a link, as cedarloom does for a repository's own file. */
export interface ConfigFileRead {
  link: boolean;
}

const refused = (path: string, reason: string): { ok: false; refusal: Refusal } => ({
  ok: false,
  refusal: { code: 'setting.file', params: { path, reason } },
});

/** The settings of a config file's text, or null where it holds no JSON object. */
export const settingsOf = (text: string): SettingValues | null => {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  return SettingValues.safeParse(json).data ?? null;
};

/**
 * The settings of a cedarloom.json that `cedarloom config show` names, read only by cedarloom's own file reader: an
 * absolute path to a regular file of at most 1,000,000 bytes holding one JSON object; null when the file does not
 * exist. It never blocks on a FIFO.
 */
export const readConfigFile = async (path: string, { link }: ConfigFileRead): Promise<Opened<SettingValues | null>> => {
  if (!isAbsolute(path) || basename(path) !== 'cedarloom.json') return refused(path, 'name');
  let text: string;
  try {
    text = readFile(path, { link });
  } catch (error) {
    if (error instanceof FileRefused) return refused(path, error.reason);
    const code = errorCode(error);
    if (code === 'ENOENT') return { ok: true, value: null };
    if (code === 'EACCES' || code === 'EPERM') return refused(path, 'access');
    throw error;
  }
  const settings = settingsOf(text);
  return settings === null ? refused(path, 'json') : { ok: true, value: settings };
};
