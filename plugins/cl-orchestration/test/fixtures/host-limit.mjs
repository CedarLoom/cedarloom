// The host-limit precheck's command line, on a machine with memory, cores and disk to spare, no cswap and no agent session, and an Orca with no worker job, so host.json's maxWorkers, the unfinished runs and the lock decide. Exit 0 fits, 1 not, 2 bad arguments.
import { isMain } from '../../skills/coordinate/policy.mjs';
import { hostLimit } from '../../skills/coordinate/precheck.mjs';

const GiB = 2 ** 30;
export const roomy = () => ({
  platform: 'darwin',
  ps: () => '1 0 1000 /sbin/launchd\n',
  vmStat: () => `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages free: ${64 * 65536}.\nPages inactive: 0.\nPages purgeable: 0.\nSwapins: 0.\nSwapouts: 0.\n`,
  sysctl: () => '1\n16\n',
  procVmstat: () => '',
  cswap: () => null,
  total: 128 * GiB,
  free: 0,
  load: 0,
  parallelism: 16,
  diskFree: 500 * GiB,
});

// An Orca run(cwd, cmd, args) with one orchestration run whose worker rows are workers, and the terminals terminal list shows, by handle.
export const orcaWith = (workers = [], terminals = workers.map((w) => w.terminal)) => (cwd, cmd, args) => {
  const answers = {
    'orchestration run-list --json --limit 100': { runs: [{ id: 'run-0b2' }], nextCursor: null },
    'orchestration worker-list --run run-0b2 --json --limit 100': { workers, nextCursor: null },
    'terminal list --json --limit 1000': { terminals: terminals.map((handle) => ({ handle })), truncated: false },
  };
  const answer = answers[args.join(' ')];
  if (!answer) throw new Error(`not faked: orca ${args.join(' ')}`);
  return JSON.stringify({ id: 'call-0a1', ok: true, result: answer });
};

if (isMain(import.meta.url)) {
  const { out, err, code } = hostLimit(process.argv.slice(2), Date.now, roomy, orcaWith());
  for (const line of err) console.error(line);
  for (const line of out) console.log(line);
  process.exit(code);
}
