// Whether the guard hook of this plugin copy starts and decides (providers/agent/guard-probe.mts, which tries it).
import { fileURLToPath } from 'node:url';
import { guardProblem as problemAt } from '../../providers/agent/guard-probe.mts';

const OWN = fileURLToPath(new URL('../../', import.meta.url));
export const guardProblem = () => problemAt(OWN);
