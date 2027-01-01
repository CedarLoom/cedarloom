// The user config's own text, for what the loader's result does not tell.
import { userFile } from './plugin.mts';
import { type Doc, readJson } from './values.mts';
import { isObject } from '@cedarloom/shared/is-object';

// The parsed user config; empty while there is none or it is no JSON object.
export const userDoc = (): Doc => { const doc = readJson(userFile()); return isObject(doc) ? doc : {}; };
