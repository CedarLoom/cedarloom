import { z } from 'zod';
import { Measures, PeriodMeasures } from '../measures.ts';

export const readers = [PeriodMeasures, z.array(Measures)];
