import { z } from 'zod';
import { FlowChainShow, FlowShow } from '../flows.ts';

export const readers = [z.union([FlowShow, FlowChainShow])];
