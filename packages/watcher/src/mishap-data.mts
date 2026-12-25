// What the weekly analysis reads of this machine (docs/monitor.md#weekly-analysis): the mishap log's causes, which the watcher reads again
// to file the drafts (runs.mts filedAnalysis), and as a script, the step collect of builtin/analyze, the whole data as its output.
// Usage: node mishap-data.mts <owner/repo>
// Exit 0 printed, 2 usage error, 3 no cause left to analyze, 1 a failed read.
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO_NAME } from '@cedarloom/contracts/names';
import { analysisData, type Cause, skipped } from './analyze.mts';
import { exec, HEALTH, KAIZEN, logAt, message, trackerOf } from './common.mts';

// The open issues of repo, for skipped(): shortcut: the newest 1000.
export const openIssues = (repo: string) => trackerOf(repo).list(repo, { state: 'open', limit: 1000 });
// The list of the mishap log's one writer, the kaizen skill's script.
const SKILL_RUN = fileURLToPath(new URL('../../shared/src/skill-run.mts', import.meta.url));
const mishapList = (...args: string[]) => exec(process.execPath, [SKILL_RUN, 'kaizen', 'mishap.mts', 'list', ...args]);
export const mishapCauses = () => (JSON.parse(mishapList('--json')) as { schema_version: number; causes: Cause[] });
// The mishap folder, by the first line of the plain list.
function mishapFolder(): string {
  const dir = /^folder: (.+)$/m.exec(mishapList())?.[1];
  if (dir === undefined) throw new Error('the mishap list names no folder');
  return dir;
}
// The data (analysisData): the mishap list --json and the cause files in the mishap folder, without the causes skipped() skips by repo's
// open issues, kaizen.mts of the last 7 days, without and with --rows, and the health checks; null when no cause is left.
function dataOf(repo: string): string | null {
  const doc = mishapCauses();
  const skip = skipped(doc.causes, openIssues(repo));
  const causes = doc.causes.filter((c) => !skip.has(c.slug));
  if (!causes.length) return null;
  const dir = mishapFolder();
  const files = causes.map((c) => ({ slug: c.slug, text: readFileSync(join(dir, `${c.slug}.md`), 'utf8') }));
  return analysisData({ list: JSON.stringify({ ...doc, causes }, null, 2), files, measures: exec(process.execPath, [KAIZEN]).trim(), rows: exec(process.execPath, [KAIZEN, '--rows']).trim(), health: exec(process.execPath, [HEALTH, '--json']).trim() });
}

const isMain = () => { try { return realpathSync(process.argv[1] ?? '') === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };
if (isMain()) {
  // Its stdout is its answer alone.
  logAt('info', (line) => console.error(line));
  const [repo = '', ...rest] = process.argv.slice(2);
  if (!REPO_NAME.test(repo) || rest.length) {
    console.error('usage: node mishap-data.mts <owner/repo>');
    process.exitCode = 2;
  } else try {
    const data = dataOf(repo);
    if (data === null) {
      console.error('no cause of the mishap log is left to analyze');
      process.exitCode = 3;
    } else console.log(data);
  } catch (e) {
    console.error(message(e));
    process.exitCode = 1;
  }
}
