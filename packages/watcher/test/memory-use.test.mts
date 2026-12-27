import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kilobytes, parseSwapUsage, parseTop } from '../src/memory-use.mts';

const GiB = 2 ** 30;

test('memory: the swap in use and the largest process come from macOS\' sysctl and top, and Linux\' kB fields', () => {
  assert.equal(parseSwapUsage('total = 80896.00M  used = 79872.50M  free = 1023.50M  (encrypted)\n'), 79872.5 * 2 ** 20);
  assert.throws(() => parseSwapUsage('vm.swapusage: unknown oid'));
  const top = 'Processes: 700 total\nPhysMem: 35G used\n\nPID    MEM   COMMAND   \n0      99G   kernel_task\n412    96G+  Some Service Hel\n15309  3537M python3.13\n';
  assert.deepEqual(parseTop(top), { pid: 412, name: 'Some Service Hel', bytes: 96 * GiB });
  assert.throws(() => parseTop('Processes: 700 total\n'));
  const fields = kilobytes('Name:\tnode\nVmRSS:\t    2048 kB\nVmSwap:\t    1024 kB\nThreads:\t7\n');
  assert.deepEqual([fields.get('VmRSS'), fields.get('VmSwap'), fields.get('Threads')], [2 ** 21, 2 ** 20, undefined]);
});
