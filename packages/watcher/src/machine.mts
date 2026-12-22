// The machine checks of each poll and the machine incident they open (docs/watcher/scheduled.md#machine-checks).

// The share of the Podman VM's disk at which its check fails, in percent.
const DISK_LIMIT = 80;
export const ANSWERS = 'Podman answers';

// One check's result: ok, the measured value and the command to look further. Its value names no hostname and no path.
type Reading = { check: string; ok: boolean; value: string; command: string };
// An open machine incident: its first failed reading, and whether it ran `podman machine start` yet.
export type Incident = { reading: Reading; started: boolean };
// Runs the engine, podman or docker, with args and returns its stdout; it throws on a failed exit or a time-out, as execFileSync does.
type Engine = (args: string[]) => string;

// The value of a failed engine call, without its output: that may name a path.
const failure = (e: unknown) => {
  const { status, signal } = e as { status?: number | null; signal?: string | null };
  return typeof status === 'number' ? `exit ${status}` : signal ? 'no answer in time' : 'did not run';
};

// The readings of this poll, for a user config that names Podman as its engine: `podman info`, then, on a running Podman machine,
// the share of its disk in use. Outside Linux, where Podman runs in a VM, a failed machine list fails Podman answers.
export function readings(podman: Engine, linux: boolean): Reading[] {
  const answers: Reading = { check: ANSWERS, ok: true, value: 'answers', command: 'podman info' };
  let machines: string[][] = [];
  try { machines = podman(['machine', 'list', '--format', '{{.Name}}\t{{.Running}}']).split('\n').filter(Boolean).map((line) => line.split('\t')); } catch (e) {
    // On Linux, a failed machine list means no machine provider: Podman runs natively.
    if (!linux) return [{ ...answers, ok: false, value: `machine list: ${failure(e)}`, command: 'podman machine list' }];
  }
  try { podman(['info', '--format', '{{.Host.Arch}}']); } catch (e) { return [{ ...answers, ok: false, value: failure(e) }]; }
  // The default machine's name ends in `*`.
  const running = machines.find(([, on]) => on === 'true')?.[0]?.replace(/\*$/, '');
  if (!running) return [answers];
  const disk: Reading = { check: 'Podman VM disk', ok: true, value: '', command: 'podman machine list, then podman machine ssh <running machine> df -h /' };
  try {
    const used = /(\d+)%/.exec(podman(['machine', 'ssh', running, 'df --output=pcent /']))?.[1];
    if (used === undefined) return [answers, { ...disk, ok: false, value: 'not read' }];
    return [answers, { ...disk, ok: Number(used) < DISK_LIMIT, value: `${used} % used, limit ${DISK_LIMIT} %` }];
  } catch (e) { return [answers, { ...disk, ok: false, value: `not read, ${failure(e)}` }]; }
}

// The reading of this poll for a user config that names Docker as its engine: `docker info`.
export function dockerReadings(docker: Engine): Reading[] {
  const answers: Reading = { check: 'Docker answers', ok: true, value: 'answers', command: 'docker info' };
  try { docker(['info', '--format', '{{.Architecture}}']); } catch (e) { return [{ ...answers, ok: false, value: failure(e) }]; }
  return [answers];
}

// The next incident and the notification this poll sends: one at an incident's start, one at its recovery. An incident ends on a poll
// on which no check fails, also one that no longer reads its failed check, as once the Podman machine is stopped.
export function step(open: Incident | null, now: Reading[]): { incident: Incident | null; notification: string | null } {
  const failed = now.find((r) => !r.ok);
  if (failed) return open ? { incident: open, notification: null } : { incident: { reading: failed, started: false }, notification: `Machine incident: ${failed.check} failed (${failed.value}). Look further: ${failed.command}` };
  if (!open) return { incident: null, notification: null };
  const { check, command } = open.reading;
  const value = now.find((r) => r.check === check)?.value;
  return { incident: null, notification: `Machine incident over: ${check} ${value === undefined ? 'is no longer read, and no check fails' : `passes (${value})`}. Look further: ${command}` };
}
