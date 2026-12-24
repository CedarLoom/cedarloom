// Whether the guard hook of this plugin copy starts and decides (packages/hosts/src/agent/guard-probe.mts, which tries it).
import { join } from 'node:path';
import { PLUGIN } from '@cedarloom/shared/plugin-folder';
import { guardProblem as problemAt } from '@cedarloom/hosts/agent/guard-probe';

export const guardProblem = () => problemAt(join(PLUGIN, 'hooks', 'guard', 'guard.mts'));
