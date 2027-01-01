// The instruction files (rules): the organization's rules file and a repository's local one.
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { sameRepo } from '@cedarloom/shared/repository';
import { userFolder } from '@cedarloom/shared/state';
import { readFile, userFile } from './files.mts';
import { RULES } from './hook-config.mts';
import { ABSOLUTE, codeOf, type Effect, type Env, fields, inCode, named, pattern, Refused, type Schema, shown, unknownKeys } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

export const RULES_EFFECTS: Record<string, Effect[]> = { rules: ['security'] };

// The folder the rules files lie in: rules of the CedarLoom config folder, which only the owner writes (packages/shared/src/state.mts ownerFolders).
export const rulesFolder = (env: Env): string => join(userFolder(env), 'rules');
// The errors of rules in the user config or a repos section: { extra }, the absolute path of the organization's or that repository's rules
// file, which lies in folder where one is given (a bench configuration's settings name a file anywhere, which its run copies there).
export function rulesErrors(rules: unknown, folder?: string): string[] {
  const bad = unknownKeys(rules, 'rules', ['extra']);
  if (bad.length || !isObject(rules)) return bad;
  const extra = rules['extra'];
  if (extra === undefined) return [];
  if (typeof extra !== 'string' || !isAbsolute(extra)) return ['rules.extra: must be the absolute path of a rules file'];
  return folder === undefined || inFolder(extra, folder) ? [] : [`rules.extra: must name a file in ${shown(folder)}`];
}
const inFolder = (file: string, folder: string) => { const below = relative(folder, file); return below !== '' && !/^\.\.(?:[/\\]|$)/.test(below) && !isAbsolute(below); };

export const rulesForms = (): Record<string, Schema> => ({
  rules: named('Extra rules', inCode('a hook reads and checks it alone (organizationRules), and the platform says what an absolute path is', fields({ extra: named('Rules file to add', pattern(ABSOLUTE, 'The absolute path of a rules file in the folder rules of the CedarLoom config folder: in the user config the organization\'s, added to each session; in a repos section that repository\'s local one, added to its sessions alone.')) }, 'The organization\'s or a repository\'s local rules.'))),
});

// Claude Code replaces a SessionStart context above 10,000 characters with a preview (https://code.claude.com/docs/en/hooks), so the
// working rules, the heading and the organization's file together stay below it, with room for the hook's notice line. Counted in
// bytes, which is stricter than characters for text outside ASCII.
export const CONTEXT_CAP = 9_500;
// The headings the working rules hook puts before the organization's file and the repository's local file, so the model reads each as that file.
export const ORGANIZATION_HEADING = '# Organization rules\n\n';
export const LOCAL_HEADING = '# Local rules\n\n';
// bytes: the size of the file; room: the bytes it leaves of the session context, 0 for one that is too long. Neither where the file was not read.
type Size = { bytes: number; room: number };
type RulesLayer = ({ file: string; text: string } & Size) | ({ file: string; error: string } & Partial<Size>) | undefined;

// The user config's text, parsed: undefined where it does not exist, else the document or the error that keeps it from being read.
function userRulesDoc(user: string): { doc: unknown } | { error: string; raw?: string } | undefined {
  let raw: string;
  try {
    raw = readFile(user);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return undefined;
    return { error: error instanceof Refused ? error.message : `${shown(user)}: cannot be read: ${codeOf(error) ?? (error as Error).message}` };
  }
  try {
    return { doc: JSON.parse(raw) };
  } catch {
    return { error: `${shown(user)}: not valid JSON, so its rules.extra cannot be read`, raw };
  }
}

// The text of a rules file, or the error that keeps it out: one that cannot be read, one longer than room bytes, or a link out of folder,
// whose real file a session could write.
function rulesText(file: string, folder: string, room: number): RulesLayer {
  let text: string;
  try {
    const real = realpathSync(file);
    if (!inFolder(real, realpathSync(folder))) return { file, error: `${shown(file)}: is a link to a file outside ${shown(folder)}` };
    text = readFile(real);
  } catch (error) {
    return { file, error: error instanceof Refused ? error.message : `${shown(file)}: cannot be read: ${codeOf(error) ?? (error as Error).message}` };
  }
  const size = Buffer.byteLength(text);
  if (size > room) return { file, bytes: size, room: 0, error: `${shown(file)}: has ${size} bytes, more than the ${room} the session context has room for beside the working rules` };
  return { file, text, bytes: size, room: room - size };
}

// The working rules' size; none where they cannot be read, which the working rules hook warns of.
function workingRulesSize(): Partial<Size> {
  try { const bytes = Buffer.byteLength(readFileSync(RULES, 'utf8')); return { bytes, room: CONTEXT_CAP - 1 - bytes }; } catch { return {}; }
}
// The room in the session context for the rules files and their headings: the cap less the working rules.
const rulesRoom = () => workingRulesSize().room ?? CONTEXT_CAP - 1;

// The organization layer: rules.extra of the user config with its text, read alone, so a user
// config refused for another key still loads it. None when there is no user config, or none that sets rules.extra. A user
// config that cannot be read, or no JSON that names "rules", a malformed setting (file: the user config), a file that cannot be
// read or one too long for the session context gives the error instead of the text, so a broken layer is never skipped unseen.
export function organizationRules(env: Env = process.env, user = userFile(env)): RulesLayer {
  const read = userRulesDoc(user);
  if (!read) return undefined;
  if ('error' in read) {
    if (read.raw === undefined) return { file: user, error: read.error };
    // The key may be cut off before its colon or spelled with \u escapes; decoding them catches every spelling of "rules".
    const namesRules = /"rules"/.test(read.raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
    return namesRules ? { file: user, error: read.error } : undefined;
  }
  const rules = isObject(read.doc) ? read.doc['rules'] : undefined;
  if (rules === undefined) return undefined;
  const errors = rulesErrors(rules, rulesFolder(env));
  if (errors.length) return { file: user, error: `${shown(user)}: ${errors.join('; ')}` };
  const file = (rules as { extra?: string }).extra;
  return file === undefined ? undefined : rulesText(file, rulesFolder(env), rulesRoom() - Buffer.byteLength(ORGANIZATION_HEADING));
}

// The local layer: rules.extra of the user config's repos section for the repository repo() names (owner/repo, matched without case,
// as the local config is), for sessions in that repository alone. repo runs only where a section sets rules, so a session elsewhere
// reads no git; a repo() that throws is this layer's error, as a section's rules may be the ones it keeps out. None without a
// repository, a user config, a section or the key; a user config that cannot be read is the organization layer's error. Its room is
// what the working rules and the organization file leave.
export function localRules(repo: () => string | undefined, env: Env = process.env, user = userFile(env)): RulesLayer {
  const read = userRulesDoc(user);
  if (!read || 'error' in read || !isObject(read.doc) || !isObject(read.doc['repos'])) return undefined;
  const repos = read.doc['repos'];
  if (!Object.entries(repos).some(([k, entry]) => !k.startsWith('//') && isObject(entry) && entry['rules'] !== undefined)) return undefined;
  let name: string | undefined;
  try {
    name = repo();
  } catch (error) {
    return { file: user, error: `the repository's origin could not be read, so its local rules file cannot be picked: ${(error as Error).message.split('\n')[0] ?? ''}` };
  }
  if (!name) return undefined;
  const key = Object.keys(repos).find((k) => !k.startsWith('//') && sameRepo(k, name));
  const entry = key === undefined ? undefined : repos[key];
  const rules = isObject(entry) ? entry['rules'] : undefined;
  if (rules === undefined) return undefined;
  const at = `repos[${JSON.stringify(key)}]`;
  const errors = rulesErrors(rules, rulesFolder(env));
  if (errors.length) return { file: user, error: `${shown(user)}: ${errors.map((e) => `${at}.${e}`).join('; ')}` };
  const file = (rules as { extra?: string }).extra;
  if (file === undefined) return undefined;
  const org = organizationRules(env, user);
  const used = org && 'text' in org ? Buffer.byteLength(ORGANIZATION_HEADING) + Buffer.byteLength(org.text) + 1 : 0;
  return rulesText(file, rulesFolder(env), rulesRoom() - used - Buffer.byteLength(LOCAL_HEADING));
}

// The instruction layers the working rules hook adds for repo, each with its file and size, and an organization or local layer's error that
// keeps it out; none with the rules feature off. user: the file read as the user config, env's where none is given.
export function instructionLayers(features: { rules: boolean }, env: Env, repo: string | undefined, user?: string): ({ name: string; file: string; error?: string } & Partial<Size>)[] {
  if (!features.rules) return [];
  const extra = ([['organization', organizationRules(env, user)], ['local', localRules(() => repo, env, user)]] as const).flatMap(([name, layer]) => {
    if (!layer) return [];
    const { file, bytes, room } = layer;
    return [{ name, file, ...(bytes === undefined || room === undefined ? {} : { bytes, room }), ...('error' in layer ? { error: layer.error } : {}) }];
  });
  return [{ name: 'working rules', file: RULES, ...workingRulesSize() }, ...extra];
}
