// cedarloom report: the most used tools, skills and subagents with their time and cost, or with --by what each plugin, model or account took.
import { type SpawnSyncOptions } from 'node:child_process';
import { scan, Usage } from '../arguments.mts';
import { ccusage } from '../ccusage.mts';
import { command } from '../command.mts';
import { pluginScript } from '../plugin.mts';
import { run } from '../process.mts';

// Above report.mts's own two calls of 10 minutes each and its GitHub reads of at most 2 minutes, so a stalled scan ends with its message there.
// The output goes straight to this process's own: the report's data runs to megabytes, past any buffer.
const REPORT_LIMITS: SpawnSyncOptions = { timeout: 1_440_000, killSignal: 'SIGKILL', stdio: ['ignore', 'inherit', 'pipe'] };
// The usage table of scan.mts, or with --json the data report.mts prints, with its warnings; a refusal or timeout exits 1.
function usageReport(c: Report) {
  const args = [`--since=${c.since}`, `--ccusage=${ccusage()}`, ...(c.by === undefined ? [] : [`--by=${c.by}`]), ...(c.agent === undefined ? [] : [`--agent=${c.agent}`]), ...(c.project === undefined ? [] : [`--project=${c.project}`]), ...(c.hashProjects ? ['--hash-projects'] : [])];
  const script = c.json ? 'report.mts' : 'scan.mts';
  const out = run(process.execPath, [pluginScript(`packages/monitor/src/${script}`), ...args], REPORT_LIMITS);
  if (out.status !== 0) throw new Error(out.stderr || `${script} failed`);
  if (out.stderr) console.error(out.stderr);
}

// The report's arguments; scan.mts checks the values.
function report(args: string[]): Report {
  const usage = 'report [24h | 7d | 30d | all] [--since <period or date>] [--agent <agent>] [--project <name>] [--by <group>] [--hash-projects] [--json]';
  const s = scan(args, { since: { value: 'text', multiple: true }, agent: { value: 'text', multiple: true }, project: { value: 'text', multiple: true }, by: { value: 'text' }, 'hash-projects': { multiple: true }, json: {} }, usage, { max: 1 });
  const [period] = s.positionals, agent = s.one('agent'), project = s.one('project'), by = s.one('by');
  // A period leads the arguments: report --json 7d is not one.
  if (period !== undefined && (args[0] !== period || !['24h', '7d', '30d', 'all'].includes(period))) throw new Usage(`report: not an argument here: ${period}`);
  return { name: 'report', since: s.one('since') ?? period ?? '7d', hashProjects: s.has('hash-projects'), json: s.has('json'), ...(agent === undefined ? {} : { agent }), ...(project === undefined ? {} : { project }), ...(by === undefined ? {} : { by }) };
}

type Report = { name: 'report'; since: string; agent?: string; project?: string; by?: string; hashProjects: boolean; json: boolean };
export default command({
  help: { order: 350, text: `  report [24h | 7d | 30d | all] [--since <period or date>] [--agent <agent>] [--project <name>] [--by <group>] [--hash-projects] [--json]
                                   the most used tools, skills and subagents of your sessions with their time and cost; --by the tokens, time and cost per
                                   plugin, skill, subagent, mcp, model, account or inventory; --json the usage scan, mishaps, tasks and held starts` },
  parse: report,
  run: usageReport,
});
