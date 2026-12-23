// The model candidates the config loader skips, in its own words.
import { type CheckModule } from '../doctor.mts';
import { printable } from '../values.mts';

export default { order: 75, run: async ({ resolved }) => ((await resolved())?.skipped ?? []).map((text) => ({ id: 'skipped-candidates', status: 'advice', text: printable(text) })) } satisfies CheckModule;
