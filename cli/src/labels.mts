// The CedarLoom labels a repository lacks, and their creation, by the plugin's setup script.
import { host, pluginScript } from './plugin.mts';
import { run } from './process.mts';
import { atHost } from './repositories.mts';

const script = () => pluginScript('skills/setup/scripts/labels.mts');

// Each missing label as the script prints it: its name, a tab and its description.
export async function missingLabels(repo: string): Promise<string[]> {
  const names = JSON.stringify(await atHost(host<string[] | null>('issues', 'labelNames', repo, repo)));
  const missing = run(process.execPath, [script(), 'missing', repo], { input: names });
  if (missing.status !== 0) throw new Error(missing.stderr || 'the setup labels script failed');
  return missing.stdout.split('\n').filter(Boolean);
}

export const labelName = (line: string) => line.split('\t')[0] ?? '';

export function createLabels(repo: string, lines: string[]) {
  if (!lines.length) return;
  const created = run(process.execPath, [script(), 'create', repo, ...lines.map(labelName)]);
  process.stdout.write(created.stdout);
  if (created.status !== 0) {
    console.error(created.stderr || 'the setup labels script failed');
    process.exitCode = 1;
  }
}
