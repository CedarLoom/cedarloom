// Whether the guard hook of this plugin copy starts and decides (packages/hosts/src/agent/guard-probe.mts, which tries it).
import { fileURLToPath } from 'node:url';
import { guardProblem as problemAt } from '@cedarloom/hosts/agent/guard-probe';

const OWN = fileURLToPath(new URL('../../', import.meta.url));
export const guardProblem = () => problemAt(OWN);
