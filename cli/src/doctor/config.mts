// Whether the plugin's loader accepts the config.
import { type CheckModule, line } from '../doctor.mts';
import { userFile } from '../plugin.mts';

export default {
  order: 60,
  async run({ config }) {
    const cfg = await config();
    return cfg ? [line('config', cfg.status === 0, cfg.status === 0 ? `user config ${userFile()}` : `user config: ${cfg.stderr}`)] : [];
  },
} satisfies CheckModule;
