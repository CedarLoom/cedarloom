// Each host's own setting for short answers (shortAnswers of its file): what the user's settings hold, what a worker starts with and the
// user's steps for it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Agent, HOSTS } from './registry.mts';

// A project's folders with the setting: folder, the checkout itself; main, the main checkout of a linked worktree, whose local file the CLI
// reads too; local false: folder's local file is the worker's own, not the user's.
type Project = { folder: string; main?: string; local?: boolean };

// The host's setting with the user's file of it; null for a host without one. set: the files that set it, a project's before the user's,
// so the first wins; gone: the files whose value names nothing any more, which counts as none; unread: the files that are there and
// cannot be read, never with the parser's message, which quotes the file.
function shortAnswersOf(name: Agent, project: Project | undefined, env: NodeJS.ProcessEnv) {
  const host = HOSTS[name];
  if (host.shortAnswers === null) return null;
  const { key, value, own, gone, project: files } = host.shortAnswers;
  const file = join(host.stateFolder(env), host.shortAnswers.file);
  const found = { key, value, file, old: gone, set: [] as string[], gone: [] as string[], unread: [] as string[] };
  const paths = project === undefined || files === undefined ? [] : [
    ...(project.main === undefined ? [] : [join(project.main, files.local)]),
    ...(project.local === false ? [] : [join(project.folder, files.local)]),
    join(project.folder, files.shared),
  ];
  for (const path of [...paths, file]) {
    try {
      const current = own(readFileSync(path, 'utf8'));
      if (current !== undefined) found[current === gone ? 'gone' : 'set'].push(path);
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') found.unread.push(path); }
  }
  return found;
}

// The setting a worker on the agent starts with in the project; null where the agent has none, the user or the project sets one,
// which wins, or a file of it cannot be read.
export function startShortAnswers(name: Agent, project?: Project) {
  const s = shortAnswersOf(name, project, process.env);
  return s === null || s.set.length || s.unread.length ? null : { key: s.key, value: s.value };
}

// The user's steps for the agent's setting: the one their file lacks, and each file of theirs or the project's whose value is gone.
export function shortAnswerSteps(agent: Agent, project: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const s = shortAnswersOf(agent, { folder: project }, env);
  if (s === null) return [];
  const name = `short answers (${HOSTS[agent].name})`;
  return [
    ...s.unread.map((file) => `${name}: ${file} cannot be read, so check its ${s.key} yourself`),
    ...s.gone.map((file) => `${name}: replace "${s.old}", which no longer exists, with "${s.value}" as ${s.key} in ${file}`),
    ...([...s.set, ...s.gone, ...s.unread].includes(s.file) ? [] : [`${name}: set ${s.key} to "${s.value}" at the top level of ${s.file}`]),
  ];
}

// The values of the user's settings that name nothing any more; a host without such a value is not read. Throws where a file cannot be read.
export const goneStyles = (env: NodeJS.ProcessEnv = process.env): string[] => (Object.keys(HOSTS) as Agent[]).flatMap((a) => {
  const gone = HOSTS[a].shortAnswers?.gone;
  if (gone === undefined) return [];
  const found = shortAnswersOf(a, undefined, env);
  if (found?.unread.length) throw new Error(`${found.file} cannot be read`);
  return found?.gone.length ? [gone] : [];
});
