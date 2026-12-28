// cedarloom stop: stops the watcher and its workers. Its usage line is status's.
import { exactly } from '../arguments.mts';
import { command } from '../command.mts';
import { allowBrokenConfig, allowMismatch, preferListedInstall, watcher } from '../plugin.mts';

function stop() {
  const s = watcher<{ watcher: string; service?: string; workers: { stopped?: boolean }[]; notStopped: { job: string; repo: string; pr?: number; message: string }[]; kept: { job: string; repo: string; pr?: number }[]; kaizen?: string }>('stop');
  console.log(`watcher: ${s.watcher}; workers stopped: ${s.workers.filter((w) => w.stopped).length}`);
  if (s.service) console.log(`service ${s.service}`);
  if (s.kaizen) console.log(s.kaizen);
  for (const n of s.notStopped) console.log(`not stopped: ${n.repo}${n.pr === undefined ? '' : `#${n.pr}`} worker ${n.job}: ${n.message}`);
  for (const k of s.kept) console.log(`kept, taken: ${k.repo}${k.pr === undefined ? '' : `#${k.pr}`} worker ${k.job}`);
}

export default command({
  parse(args) { exactly(args, 0, 'stop'); return { name: 'stop' }; },
  run() { allowMismatch(); allowBrokenConfig(); preferListedInstall(); stop(); },
});
