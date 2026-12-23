// The reference-prune proposals of kaizen.mts --propose: one per reference file (skills/<skill>/references/<file>.md) of the cedarloom
// and the cedarloom-skills plugin that no session read in the last 30 days, by the usage scan.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPOSITORY } from '@cedarloom/hosts/host';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { externalSkillRoots, listDirs, skillsVersion } from '@cedarloom/shared/skills';
import type { ProposalInput } from '@cedarloom/watcher/proposals';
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

// The proposals per repository in scope. Throws where the scan does not show every read of the window, as a read it misses would
// propose a file in use.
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
  const read = new Set(calls.filter((c) => c.kind === 'reference' && c.count > c.errors).map((c) => c.name));
  return plugins.map(([repo, root]) => [repo, referencesIn(root!).filter((name) => !read.has(name) && !READ_BY_CODE.has(name)).map((name) => {
    const [skill = '', file = ''] = name.split('/');
    // A skill counts by its folder name and, loaded by a plugin, as <plugin>:<skill>.
    const loads = calls.filter((c) => c.kind === 'skill' && c.name.split(':').at(-1) === skill).reduce((n, c) => n + c.count, 0);
    const path = `skills/${skill}/references/${file}`;
    return {
      key: `reference-prune ${name}`,
      title: `Remove the reference file ${path}: unread for ${UNREAD_DAYS} days`,
      why: `No session read it in the last ${UNREAD_DAYS} days.`,
      impact: 'Its removal saves its upkeep and one place that can drift.',
      evidence: `0 reads and ${loads} loads of the skill ${skill} since ${since}, in this machine's transcripts.`,
      removal: true,
      body: `No session on this machine read ${path} since ${since}, while the skill ${skill} was loaded ${loads} times. Before you remove it, check when it was added, whether a script reads it and whether the skill needs it only in a rare case. Remove it with every link to it, or dismiss this proposal to keep it.\n`,
    };
  })]);
}
