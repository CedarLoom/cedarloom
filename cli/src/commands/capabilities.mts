// cedarloom capabilities: the installed plugin's features and the version of the JSON contract.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Usage } from '../arguments.mts';
import { command } from '../command.mts';
import { loaderPath, PACKAGE_FOLDER } from '../plugin.mts';
import { run } from '../process.mts';

export default command({
  help: { order: 260, text: `  capabilities --json              verify an installed CedarLoom plugin and print its version, JSON contract version, active features, providers, active skills and GitHub host as JSON, with zero network or model calls` },
  helps: true,
  parse(args) {
    if (args.length !== 1 || args[0] !== '--json') throw new Usage('capabilities --json');
    return { name: 'capabilities' };
  },
  run() {
    const out = run(process.execPath, [loaderPath(), process.cwd(), '--capabilities'], { stdio: ['ignore', 'pipe', 'inherit'], timeout: 15_000, killSignal: 'SIGKILL', windowsHide: true });
    // The loader's own stderr is inherited; run() fills it only when the loader did not run or was stopped at the timeout.
    if (out.stderr) console.error(out.stderr);
    process.exitCode = out.status;
    if (out.status !== 0) return void process.stdout.write(out.stdout);
    // The contract version of the --json documents this command prints, which readers check (cli/README.md).
    const contract: unknown = JSON.parse(readFileSync(join(PACKAGE_FOLDER, 'contract', 'contract.json'), 'utf8'));
    console.log(JSON.stringify({ ...(JSON.parse(out.stdout) as object), contract }, null, 2));
  },
});
