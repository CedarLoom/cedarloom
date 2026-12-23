import { ConfigShow } from '../agents.ts';
import { ConfigNever } from '../choices.ts';
import { ConfigFeatures, ConfigThresholds } from '../config.ts';
import { ConfigFiles } from '../settings.ts';

export const readers = [ConfigShow, ConfigFeatures, ConfigFiles, ConfigThresholds, ConfigNever];
