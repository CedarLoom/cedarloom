// The reference-prune proposals of kaizen.mts --propose: one per reference file (skills/<skill>/references/<file>.md) of the cedarloom
// and the cedarloom-skills plugin without a read in the last 30 days, by the usage scan and by the ended events of the watcher's
// jobs (tasks.jsonl), whose transcripts a sandbox takes with it.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPOSITORY } from '@cedarloom/hosts/host';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { externalSkillRoots, listDirs, skillsVersion } from '@cedarloom/shared/skills';
import type { ProposalInput } from '@cedarloom/watcher/proposals';
import { read as readTasks, tasksFile } from '@cedarloom/watcher/tasks';
import type { CallRow, Usage } from './scan/usage.mts';

const SCAN = fileURLToPath(new URL('scan.mts', import.meta.url));
const DAY = 86_400_000;
const UNREAD_DAYS = 30;
// Each agent's transcripts must hold a session of the first days of the window: one that deletes its old ones hides the reads in them.
const REACH_DAYS = 3;
// The files a script reads itself (packages/shared/src/skills.mts, plugins/cedarloom/hooks/ask/ask-core.mts), which no transcript shows.
const READ_BY_CODE = new Set(['spec/risk-classes.md', 'away/queue.md']);

type Scan = { since: string; skipped_folders: string[]; usage: Usage[]; calls: CallRow[] };
function scan(): Scan {
  const r = spawnSync(process.execPath, [SCAN, '--since', `${UNREAD_DAYS}d`, '--json'], { encoding: 'utf8', maxBuffer: 1 << 30, timeout: 600_000, killSignal: 'SIGKILL', windowsHide: true });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr.trim().split('\n')[0] || `the usage scan ended with ${r.signal ?? `exit ${r.status}`}`);
  return JSON.parse(r.stdout) as Scan;
}

// The reference files below root, each as <skill>/<file>.md, as the scan names a read of one.
const referencesIn = (root: string) => listDirs(join(root, 'skills')).flatMap((skill) => {
  const dir = join(root, 'skills', skill, 'references');
  return listDirs(join(root, 'skills', skill)).includes('references') ? readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => `${skill}/${f}`) : [];
});

// The watcher's jobs that ended since.
function tasksOf(since: string) {
  try { return readTasks(tasksFile()).filter((e) => e.event === 'ended').filter((e) => e.at >= since); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    return [];
  }
}

// The proposals per repository in scope. Throws where the transcripts do not cover the window, as a read they miss would propose a file
// in use. A job whose reads were not recorded throws nothing, as one is common: each proposal names their number.
export function unreadReferences(inScope: (repo: string) => boolean): [repo: string, items: ProposalInput[]][] {
  const pin = skillsVersion();
  const skills = externalSkillRoots().find((root) => listDirs(join(root, 'skills')).length);
  const plugins = ([[REPOSITORY, PLUGIN], [pin.repo, skills]] as const).filter(([repo, root]) => root !== undefined && inScope(repo));
  if (!plugins.length) return [];
  const { since, skipped_folders, usage, calls } = scan();
  if (skipped_folders.length) throw new Error(`session profile folders not read: ${[...new Set(skipped_folders)].join(', ')}`);
  const reach = new Date(Date.parse(since) + REACH_DAYS * DAY).toISOString().slice(0, 10);
  const agents = new Set(usage.map((row) => row.agent));
  for (const row of usage) if (row.day <= reach) agents.delete(row.agent);
  if (!usage.length || agents.size) throw new Error(`no transcript of ${[...agents].join(', ') || 'any agent'} from ${since.slice(0, 10)} to ${reach}, so a read in the last ${UNREAD_DAYS} days may be missing`);
  const ended = tasksOf(since);
  // A failed call counts too: a command that read the file can fail after it.
  const read = new Set([...calls.filter((c) => c.kind === 'reference').map((c) => c.name), ...ended.flatMap((e) => e.references ?? [])]);
  const unrecorded = ended.filter((e) => e.references === undefined).length;
  return plugins.map(([repo, root]) => [repo, referencesIn(root!).filter((name) => !read.has(name) && !READ_BY_CODE.has(name)).map((name) => {
    const [skill = '', file = ''] = name.split('/');
    // A skill counts by its folder name and, loaded by a plugin, as <plugin>:<skill>.
    const loads = calls.filter((c) => c.kind === 'skill' && c.name.split(':').at(-1) === skill).reduce((n, c) => n + c.count, 0);
    const path = `skills/${skill}/references/${file}`;
    return {
      key: `reference-prune ${name}`,
      title: `Remove the reference file ${path}: no read in ${UNREAD_DAYS} days`,
      why: `This machine's sessions show no read of it in the last ${UNREAD_DAYS} days.`,
      impact: 'Its removal saves its upkeep and one place that can drift.',
      evidence: `0 reads and ${loads} loads of the skill ${skill} since ${since}, in this machine's transcripts and job records; ${unrecorded} jobs left no record of their reads.`,
      removal: true,
      body: `The sessions on this machine show no read of ${path} since ${since}, while the skill ${skill} was loaded ${loads} times; ${unrecorded} jobs of the watcher left no record of their reads. Before you remove it, check when it was added, whether a script reads it and whether the skill needs it only in a rare case. Remove it with every link to it. To keep it, dismiss this proposal: as wontfix for good, or, where the file is newer than ${UNREAD_DAYS} days, as wrong, after which the next run that finds no read proposes it again.\n`,
    };
  })]);
}
