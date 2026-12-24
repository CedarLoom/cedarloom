import { z } from 'zod';
import { PullList, PullView } from '../pulls.ts';

export const readers = [z.union([PullView, PullList])];
