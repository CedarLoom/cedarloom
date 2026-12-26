import {
  stateFolder
} from "./QO4JCZIC.mjs";

// node_modules/@cedarloom/shared/src/compile-cache.mjs
import { chmodSync, mkdirSync } from "node:fs";
import { enableCompileCache } from "node:module";
import { join } from "node:path";
if (!process.env["CEDARLOOM_SANDBOX"]) {
  try {
    const folder = join(stateFolder(), "compile-cache");
    mkdirSync(folder, { recursive: true, mode: 448 });
    chmodSync(folder, 448);
    enableCompileCache(folder);
  } catch {
  }
}
