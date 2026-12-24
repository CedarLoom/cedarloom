// What a poll leaves for the cedarloom command: pulls.json, notes.json and heartbeat.json.
import { notifyUrl, send } from '@cedarloom/providers/notify/registry';
import { type Config, HEARTBEAT, log, type Memory, message, notes, NOTES, type PolledEntry, type PolledRepo, PULLS, readJson, writeJson } from '../common.mts';
import type { HostAnswer, HostAnswers } from '../stored.mts';
import type { Pr } from './pull-request.mts';

// With notify.heartbeat in the user config, one GET to that URL after a finished poll, to `<url>/fail` while a machine incident is
// open, so a service such as healthchecks.io reports a watcher that went quiet (https://healthchecks.io/docs/signaling_failures/).
// heartbeat.json keeps the last ping's time and whether it was sent, which `cedarloom doctor` shows; why one failed is in the log only,
// so no text of the response reaches the file.
export async function heartbeat(userFile: string | undefined, failing: boolean) {
  const url = notifyUrl(userFile, 'heartbeat', 'heartbeat', log);
  if (!url) return;
  const why = await send(failing ? `${url.replace(/\/+$/, '')}/fail` : url, {}, 'heartbeat', log);
  try { writeJson(HEARTBEAT, { at: new Date().toISOString(), sent: why === null }); } catch (e) { log(`heartbeat.json not written: ${message(e)}`, 'warn'); }
}

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
// pulls.json as the last poll wrote it; one that cannot be read, or lacks a part, starts over.
export function readPulls() {
  let doc: unknown = null;
  try { doc = readJson<unknown>(PULLS, null); } catch { /* starts over */ }
  const part = <T,>(name: string) => (isObject(doc) && isObject(doc[name]) ? doc[name] : {}) as Record<string, T>;
  const repos = part<PolledEntry>('repos'), pulls = part<Pr>('pulls');
  const entry = new Map(Object.entries(repos).map(([repo, e]) => [repo.toLowerCase(), e]));
  return {
    repos, pulls, own: part<HostAnswer>('own'),
    answersOf: (repo: string): HostAnswers => entry.get(repo.toLowerCase())?.answers ?? {},
    pullsOf: (repo: string) => new Map(Object.entries(pulls).flatMap(([k, pr]) => (k.slice(0, k.lastIndexOf('#')).toLowerCase() === repo.toLowerCase() ? [[pr.number, pr] as const] : []))),
  };
}
// pulls.json: per watched repository its poll time, config and answers for the pages, per discovered watch.owners login its poll time, per
// open pull request (owner/repo#n) its listed fields, its checks and updatedAt, and the answers no repository's entry holds (own). A watched
// repository whose poll failed this cycle keeps its previous entry with its old poll time so it ages out after two polls; an unwatched
// repository is dropped. An answer not read this poll stays with its old time.
export function writePulls(cfg: Config, repos: [string, string | undefined][], polled: Map<string, PolledRepo>, discovered: Memory['discovered'], answers = new Map<string, HostAnswers>(), own?: HostAnswers) {
  const watched = new Set(repos.map(([repo]) => repo.toLowerCase()));
  const prev = readPulls(), { repos: prevRepos, pulls: prevPulls } = prev;
  const nextRepos: Record<string, PolledEntry> = {};
  const nextPulls: Record<string, Pr> = {};
  for (const [repo, entry] of Object.entries(prevRepos)) {
    const lower = repo.toLowerCase();
    if (!watched.has(lower) || polled.has(lower)) continue;
    nextRepos[repo] = entry;
  }
  for (const [k, pr] of Object.entries(prevPulls)) {
    const split = k.lastIndexOf('#');
    const lower = split > 0 ? k.slice(0, split).toLowerCase() : '';
    if (!watched.has(lower) || polled.has(lower)) continue;
    nextPulls[k] = pr;
  }
  for (const entry of polled.values()) {
    const { repo, prs, ...meta } = entry;
    nextRepos[repo] = { ...meta, answers: answers.get(repo.toLowerCase()) ?? prev.answersOf(repo) };
    for (const pr of prs) nextPulls[`${repo}#${pr.number}`] = pr;
  }
  const recorded = new Set(Object.keys(nextRepos).map((r) => r.toLowerCase()));
  const now = new Date().toISOString();
  const owners: Record<string, string> = {};
  for (const owner of Object.keys(cfg.watch.owners)) {
    const lower = owner.toLowerCase();
    if (cfg.watch.owners[owner]?.workMode !== 'off' && discovered.has(lower) && repos.every(([r]) => r.split('/')[0]?.toLowerCase() !== lower || recorded.has(r.toLowerCase()))) owners[owner] = now;
  }
  try { writeJson(PULLS, { owners, own: own ?? prev.own, repos: nextRepos, pulls: nextPulls }); } catch (e) { log(`pulls.json not written: ${message(e)}`, 'error'); }
}

// notes.json at a watcher's start, empty, and after each of its polls.
export const writeNotes = () => { try { writeJson(NOTES, [...notes.values()]); } catch (e) { log(`notes.json not written: ${message(e)}`, 'error'); } };
