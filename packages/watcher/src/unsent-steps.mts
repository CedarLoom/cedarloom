// The notices notices.json holds (common.mts queues them): those not sent yet, and the owner steps that are settled.
import type { Notice } from '@cedarloom/contracts/notify';
import { labelsOf, log, mappedOf, type Memory, message, note, NOTICES, readJson, repositoryOf, sameLabel, trackerOf, writeJson } from './common.mts';

// notices.json: each notice's time and, until it is sent, its text, so a stop before then loses none.
export type Noticed = Record<string, string | { at: string; notice: Notice }>;
// The owner steps this process sent: one whose mark could not be written is not sent again at each poll.
const sentSteps = new Set<string>();
// The owner steps of notices.json not sent yet, also those a watcher before this one left, by their id.
export function unsentSteps(): [string, Notice][] {
  try {
    return Object.entries(readJson<Noticed>(NOTICES, {})).flatMap(([id, step]): [string, Notice][] => (typeof step === 'string' || sentSteps.has(id) ? [] : [[id, step.notice]]));
  } catch (e) { log(`notices.json not read, no owner step noticed: ${message(e)}`, 'error'); return []; }
}
// Marks owner step id sent: notices.json keeps its time alone.
export function stepSent(id: string) {
  sentSteps.add(id);
  try {
    const all = readJson<Noticed>(NOTICES, {}), step = all[id];
    if (step !== undefined && typeof step !== 'string') writeJson(NOTICES, { ...all, [id]: step.at });
  } catch (e) { log(`notices.json not written, ${id} noticed again after a restart: ${message(e)}`, 'error'); }
}
// The id of an owner step on an issue or pull request: its kind and owner/repo#number. A gate's and a failed run's name no number.
const SETTLES = /^(needs-human|owner merge|red default branch|step failed) (\S+)#(\d+)$/;
// The most of each list read here; a full one may lack some, so it settles nothing.
const PULLS = 200, ISSUES = 100;
// Forgets each sent owner step that is settled, so the next of its kind is told again: its issue or pull request is open with the
// needs-human label no more, or, for a failed step, its pull request is open no more. One list of each per repository with such a step.
// Only repos, those the watcher watches, and their outside trackers are asked; the sent steps of any other are forgotten without a call,
// but for those of an owner in unlisted (common.mts unlistedOwners), which stay.
export function settleSteps(poll: Pick<Memory, 'seen'>, repos: string[], unlisted: Set<string>) {
  let all: Noticed;
  try { all = readJson<Noticed>(NOTICES, {}); } catch (e) { log(`notices.json not read, no owner step settled: ${message(e)}`, 'error'); return; }
  const watched = new Set(repos.map((repo) => repo.toLowerCase()));
  const byRepo = new Map<string, { id: string; step: string; n: number }[]>();
  for (const [id, value] of Object.entries(all)) {
    const [, step, repo, n] = SETTLES.exec(id) ?? [];
    if (typeof value === 'string' && step && repo) byRepo.set(repo, [...(byRepo.get(repo) ?? []), { id, step, n: Number(n) }]);
  }
  const settled: string[] = [];
  for (const [repo, steps] of byRepo) try {
    const homes = [repo, mappedOf(repo)?.repo ?? repo].map((r) => r.toLowerCase());
    if (!homes.some((r) => watched.has(r))) {
      if (homes.some((r) => unlisted.has(r.split('/')[0] ?? ''))) continue;
      poll.seen.delete(`${repo} owner steps`);
      settled.push(...steps.map((s) => s.id));
      continue;
    }
    const name = labelsOf(repo).needsHuman;
    // An outside tracker has no pull requests of its own.
    const pulls = mappedOf(repo) ? [] : repositoryOf(repo).pullRequests(repo, { state: 'open', limit: PULLS });
    const issues = trackerOf(repo).list(repo, { state: 'open', label: name, limit: ISSUES });
    poll.seen.delete(`${repo} owner steps`);
    if (pulls.length >= PULLS || issues.length >= ISSUES) continue;
    const held = new Set([...issues, ...pulls.filter((p) => p.labels.some((l) => sameLabel(l.name, name)))].map((i) => i.number));
    const open = new Set(pulls.map((p) => p.number));
    settled.push(...steps.filter((s) => !(s.step === 'step failed' ? open : held).has(s.n)).map((s) => s.id));
  } catch (e) { note(poll, `${repo} owner steps`, `not read, so none is settled: ${message(e)}`, 'warn'); }
  if (!settled.length) return;
  for (const id of settled) sentSteps.delete(id);
  try { writeJson(NOTICES, Object.fromEntries(Object.entries(readJson<Noticed>(NOTICES, {})).filter(([id]) => !settled.includes(id)))); } catch (e) { log(`notices.json not written, settled owner steps stay: ${message(e)}`, 'error'); }
}
