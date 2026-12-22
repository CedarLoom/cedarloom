// The sandbox of the Antigravity worker, while its token is set.
import { type CheckModule, line } from '../doctor.mts';

export default {
  order: 100,
  async run({ resolved }) {
    const r = await resolved();
    if (!r?.workers?.antigravityToken) return [];
    return [line('sandbox:antigravity', true, `sandbox: Antigravity worker in ${r.sandbox === 'podman' || r.sandbox === 'docker' ? r.sandbox : 'a container'} (workers.antigravityToken) (experimental, untested live)`)];
  },
} satisfies CheckModule;
