import { z } from 'zod';
import { Measures } from '../measures.ts';

export const readers = [z.array(Measures)];
