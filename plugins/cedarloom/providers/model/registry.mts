// The model providers' registry for the watcher: the Colab model server's script, which the watcher runs, and its session name and
// state folder, which its routing reads.
import { fileURLToPath } from 'node:url';

export { folder as colabFolder, SESSION as COLAB_SESSION } from './colab.mts';
export const COLAB_SERVER = fileURLToPath(new URL('colab.mts', import.meta.url));
