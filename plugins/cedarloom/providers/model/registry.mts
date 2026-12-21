// The model providers' registry for the watcher: the Colab model server's script, which the watcher runs, and its state folder, which
// its routing reads.
import { fileURLToPath } from 'node:url';

export { folder as colabFolder } from './colab.mts';
export const COLAB_SERVER = fileURLToPath(new URL('colab.mts', import.meta.url));
