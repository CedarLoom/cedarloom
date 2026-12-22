import { fileURLToPath } from "node:url";
import { folder } from "./colab.mjs";
const COLAB_SERVER = fileURLToPath(new URL("colab.mjs", import.meta.url));
export {
  COLAB_SERVER,
  folder as colabFolder
};
