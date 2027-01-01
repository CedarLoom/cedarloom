// The host's answers the watcher keeps in pulls.json, for the commands that only show: a call the watcher made within its last two polls is
// answered from there. A command that decides or changes something never calls takeStored, so its calls reach the host.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { answerKey, type HostAnswer } from '@cedarloom/contracts/tracker';
import { type Capability, changedAt, type Operation } from './host.mts';
import { hostEach, stateFolder } from './plugin.mts';
import { LOCAL_TTL, PULLS_TTL } from './polled-pulls.mts';
import { HOUR } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// host: every call goes to the host; stored: a kept answer first; local: a kept answer only, up to LOCAL_TTL old.
let from: 'host' | 'stored' | 'local' = 'host';
export const takeStored = (local = false) => { from = local ? 'local' : 'stored'; };
export const storedOnly = () => from === 'local';

// How old an answer may be where not two polls: the watcher reads it less often than each poll.
const AGES: Record<string, number> = { 'repository projectFacts': HOUR / 4, 'page blocked': HOUR / 4, 'page release': HOUR + PULLS_TTL };
// The answers by repository in lower case, '' for those of none. A file or an entry of another shape holds none.
let kept: Map<string, Record<string, unknown>> | undefined;
function answersOf(repo: string | null): Record<string, unknown> {
  if (!kept) {
    let doc: unknown;
    try { doc = JSON.parse(readFileSync(join(stateFolder(), 'pulls.json'), 'utf8')); } catch { /* none kept */ }
    const repos = isObject(doc) && isObject(doc['repos']) ? doc['repos'] : {};
    kept = new Map(Object.entries(repos).flatMap(([name, e]) => (isObject(e) && isObject(e['answers']) ? [[name.toLowerCase(), e['answers']] as const] : [])));
    if (isObject(doc) && isObject(doc['own'])) kept.set('', doc['own']);
  }
  return kept.get((repo ?? '').toLowerCase()) ?? {};
}
// When each repository's data was read, the oldest read of those this command took: by its name in lower case.
const readTimes = new Map<string, { repo: string; at: string }>();
export function readAt(repo: string, at = new Date().toISOString()) {
  const last = readTimes.get(repo.toLowerCase());
  if (!last || at < last.at) readTimes.set(repo.toLowerCase(), { repo: last?.repo ?? repo, at });
}
export const reads = () => [...readTimes.values()].sort((a, b) => a.repo.localeCompare(b.repo));

// The kept answer to a call, undefined where the host must be asked. page: what the watcher itself derived from a call.
export function storedAnswer(capability: Capability | 'page', operation: string, repo: string | null, args: unknown[]): { value: unknown } | undefined {
  if (from === 'host') return undefined;
  const found = answersOf(repo)[answerKey(capability, operation, args)] as Partial<HostAnswer> | undefined;
  if (!isObject(found) || typeof found['at'] !== 'string' || !('value' in found)) return undefined;
  const age = Date.now() - Date.parse(found['at']);
  if (!(age >= 0 && age < (from === 'local' ? LOCAL_TTL : AGES[`${capability} ${operation}`] ?? PULLS_TTL))) return undefined;
  if (repo && from === 'stored' && found['at'] <= changedAt(repo)) return undefined;
  if (repo) readAt(repo, found['at']);
  return { value: found['value'] };
}
// hostEach, with each call the watcher answered taken from there; undefined for one it did not where only local files are read.
export async function storedEach<T>(capability: Capability, operation: Operation, list: { repo: string | null; args: unknown[] }[]): Promise<(T | Error | undefined)[]> {
  const answers = list.map(({ repo, args }) => storedAnswer(capability, operation, repo, args));
  const missing = list.filter((_, i) => !answers[i]);
  const asked = missing.length && from !== 'local' ? await hostEach<T>(capability, operation, missing) : [];
  missing.forEach(({ repo }, i) => { if (repo && asked[i] !== undefined && !(asked[i] instanceof Error)) readAt(repo); });
  let next = 0;
  return answers.map((a) => (a ? a.value as T : asked[next++]));
}
// The login of the repository host, '' where only local files are read and they hold none.
export async function storedLogin(): Promise<string> {
  const [login] = await storedEach<string>('repository', 'login', [{ repo: null, args: [] }]);
  if (login instanceof Error) throw login;
  return login ?? '';
}
