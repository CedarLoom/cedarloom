import { fileURLToPath } from "node:url";
import { folder, SESSION } from "./colab.mjs";
const COLAB_SERVER = fileURLToPath(new URL("colab.mjs", import.meta.url));
export {
  COLAB_SERVER,
  SESSION as COLAB_SESSION,
  folder as colabFolder
};
