// node_modules/@cedarloom/shared/src/plugin-folder.mjs
import { fileURLToPath } from "node:url";
var ownUrl = import.meta.url.slice(0, import.meta.url.lastIndexOf("/hooks/") + 1) + "node_modules/@cedarloom/shared/src/plugin-folder.mjs";
var PLUGIN = fileURLToPath(new URL(ownUrl.includes("/node_modules/@cedarloom/shared/") ? "../../../../" : "../../../plugins/cedarloom/", ownUrl));

export {
  PLUGIN
};
