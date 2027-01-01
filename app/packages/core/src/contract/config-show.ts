import { ConfigShow } from '../agents.ts';
import { ConfigFeatures, ConfigThresholds } from '../config.ts';
import { ConfigFiles } from '../settings.ts';

export const readers = [ConfigShow, ConfigFeatures, ConfigFiles, ConfigThresholds];
