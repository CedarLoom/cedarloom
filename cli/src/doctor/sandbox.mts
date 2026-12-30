// Whether the sandbox can start (its own check, which starts no container), the agents it cannot run and the secret files a start
// would refuse, none read; the runtime of a container sandbox, while sandboxRuntime names one, the sandbox of the Antigravity worker, while its token is set, and the lack of one where the watcher approves under the owner's login.
import { closeSync } from 'node:fs';
import { experimentalRuntime } from '@cedarloom/contracts/sandbox';
import { type Agent, HOSTS } from '@cedarloom/hosts/registry';
import { runsAgent, sandbox } from '@cedarloom/providers/sandbox/registry';
import { openSecret, writableFolders } from '@cedarloom/providers/session/secret-file';
import { approvingRepos } from '../approving-app.mts';
import { type Check, type CheckModule, line } from '../doctor.mts';
import type { Resolved } from '../plugin.mts';

// The { file } sources under workers by their setting's name; a { command } source is left alone, as it fetches a secret.
function secretFiles(value: unknown, key: string): [string, string][] {
  if (typeof value !== 'object' || value === null) return [];
  if ('file' in value && typeof value.file === 'string') return [[key, value.file]];
  return Object.entries(value).flatMap(([name, v]) => (name === 'command' ? [] : secretFiles(v, `${key}.${name}`)));
}

function sandboxChecks(r: Resolved): Check[] {
  const name = r.sandbox ?? 'none';
  if (name === 'none') return [];
  const box = sandbox(name), checked = box.check(writableFolders([], r), r.sandboxRuntime);
  const refused = r.agents.filter((a) => !runsAgent(box, HOSTS[a as Agent]));
  return [
    line('sandbox:program', !('refused' in checked), `sandbox: ${'refused' in checked ? checked.refused : `${name} passes the start check`}`),
    ...(refused.length ? [{ id: 'sandbox:agents', status: 'warn', text: `sandbox: ${name} cannot run ${refused.join(', ')}, which agents lists: remove it there or set another sandbox` } as const] : []),
    // No sandboxed worker gets a model key, which the check of the model routes reads.
    ...secretFiles({ ...r.workers, models: undefined }, 'workers').flatMap(([key, path]) => {
      try { closeSync(openSecret(path)); return []; } catch (e) { return [line(`sandbox:secret:${key}`, false, `sandbox: ${key}: ${(e as Error).message}`)]; }
    }),
  ];
}

export default {
  order: 100,
  async run({ resolved }) {
    const r = await resolved();
    if (!r) return [];
    const open: Check[] = (r.sandbox ?? 'none') === 'none' && approvingRepos(r).length ? [{ id: 'sandbox:approval', status: 'warn', text: 'sandbox: none, so a worker has your login and can approve its own work: set sandbox to srt, podman or docker, as workers.tokens.github.app.approve needs' }] : [];
    open.push(...sandboxChecks(r));
    const runtime = r.sandboxRuntime ? [line('sandbox:runtime', true, `sandbox: ${r.sandbox} workers under the runtime ${r.sandboxRuntime} (sandboxRuntime)${experimentalRuntime(r.sandbox ?? 'none', r.sandboxRuntime) ? ' (experimental)' : ''}`)] : [];
    if (!r.workers?.antigravityToken) return [...open, ...runtime];
    return [...open, ...runtime, line('sandbox:antigravity', true, `sandbox: Antigravity worker in ${r.sandbox === 'podman' || r.sandbox === 'docker' ? r.sandbox : 'a container'} (workers.antigravityToken) (experimental, untested live)`)];
  },
} satisfies CheckModule;
