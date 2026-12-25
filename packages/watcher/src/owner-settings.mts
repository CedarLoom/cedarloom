// The owner's settings as the watcher last saw them (docs/plugins/github.md#guard): each owner setting of the user config
// (packages/config/src/settings-guard.mts OWNER_SETTINGS), overrides.json and host.json, in owner-settings.json in the watcher's state folder. The guard refuses a session's
// change of them that it reads; this notes any change, its own included, so one through a route the guard cannot read reaches the owner.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownerPath } from '@cedarloom/config/config';
import { hostFile } from '@cedarloom/config/host';
import { ownerFiles } from '@cedarloom/shared/state';
import { DIR, log, readJson, writeJson } from './common.mts';

const SEEN = join(DIR, 'owner-settings.json');

// A file's text, or null without it.
const textOf = (file: string) => { try { return readFileSync(file, 'utf8'); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; } };
// Each owner setting of a config document, by its dotted path, as JSON text.
function settingsOf(doc: unknown, path: string[] = []): Record<string, string> {
  if (path.length && ownerPath(path)) return { [path.join('.')]: JSON.stringify(doc) };
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return {};
  return Object.assign({}, ...Object.entries(doc).map(([k, v]) => settingsOf(v, [...path, k])));
}

// The settings now: the user config's owner settings, and overrides.json and host.json whole. A file that does not parse counts by its text.
function ownerSettingsNow(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const [config = '', overrides = ''] = ownerFiles(env);
  const text = textOf(config);
  let parsed: Record<string, string>;
  try { parsed = text === null ? {} : settingsOf(JSON.parse(text)); } catch { parsed = { [config]: text ?? '' }; }
  const kept = textOf(overrides), host = textOf(hostFile(env));
  return { ...parsed, ...(kept === null ? {} : { 'overrides.json': kept }), ...(host === null ? {} : { 'host.json': host }) };
}

// Logs one warning per change since the last poll, naming the settings that changed, and keeps the settings now. The first poll keeps
// them and says nothing. Returns the changed names.
export function noteOwnerSettings(env: NodeJS.ProcessEnv = process.env, seen = SEEN): string[] {
  const now = ownerSettingsNow(env);
  const before = readJson<Record<string, string> | null>(seen, null);
  writeJson(seen, now);
  if (before === null) return [];
  const changed = [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => before[k] !== now[k]).sort();
  if (changed.length) log(`owner settings changed: ${changed.join(', ')}. If you did not change them, a session did: check them with cedarloom config show and cedarloom model, and set them back`, 'warn');
  return changed;
}
