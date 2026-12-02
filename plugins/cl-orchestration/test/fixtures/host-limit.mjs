// The host-limit precheck's command line, on a machine with memory, cores and disk to spare, no cswap and no agent session, so host.json's maxWorkers, the count and the lock decide. Exit 0 fits, 1 not, 2 bad arguments.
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

if (isMain(import.meta.url)) {
  const { out, err, code } = hostLimit(process.argv.slice(2), Date.now, roomy);
  for (const line of err) console.error(line);
  for (const line of out) console.log(line);
  process.exit(code);
}
