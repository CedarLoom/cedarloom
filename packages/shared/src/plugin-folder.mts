// The plugin's folder, ending in a separator: hooks, skills, instructions, release.json. In a built plugin the packages lie in its
// node_modules; in a checkout they lie in packages/, beside plugins/.
import { fileURLToPath } from 'node:url';

export const PLUGIN = fileURLToPath(new URL(import.meta.url.includes('/node_modules/@cedarloom/shared/') ? '../../../../' : '../../../plugins/cedarloom/', import.meta.url));
