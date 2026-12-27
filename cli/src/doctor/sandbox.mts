// The runtime of a container sandbox, while sandboxRuntime names one, the sandbox of the Antigravity worker, while its token is set, and the lack of one where the watcher approves under the owner's login.
import { approvingRepos } from '../approving-app.mts';
import { type Check, type CheckModule, line } from '../doctor.mts';

export default {
  order: 100,
  async run({ resolved }) {
    const r = await resolved();
    if (!r) return [];
    const open: Check[] = (r.sandbox ?? 'none') === 'none' && approvingRepos(r).length ? [{ id: 'sandbox:approval', status: 'warn', text: 'sandbox: none, so a worker has your login and can approve its own work: set sandbox to srt, podman or docker, as workers.tokens.github.app.approve needs' }] : [];
    const runtime = r.sandboxRuntime ? [line('sandbox:runtime', true, `sandbox: ${r.sandbox} workers under the runtime ${r.sandboxRuntime} (sandboxRuntime) (experimental)`)] : [];
    if (!r.workers?.antigravityToken) return [...open, ...runtime];
    return [...open, ...runtime, line('sandbox:antigravity', true, `sandbox: Antigravity worker in ${r.sandbox === 'podman' || r.sandbox === 'docker' ? r.sandbox : 'a container'} (workers.antigravityToken) (experimental, untested live)`)];
  },
} satisfies CheckModule;
