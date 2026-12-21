#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { help } from "../../../core/help.mjs";
import { loadRiskClasses, skillsVersion } from "../../../core/skills.mjs";
function isMain(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}
if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2))) {
  const loaded = loadRiskClasses();
  if (!loaded) {
    const pin = skillsVersion();
    process.stderr.write(`risk-classes.mjs: could not locate ${pin.package}@${pin.version} (spec/references/risk-classes.md); install ${pin.package}@${pin.version} or ${pin.bundle}@${pin.marketplace}.
`);
    process.exitCode = 1;
  } else {
    process.stdout.write(loaded.text.endsWith("\n") ? loaded.text : `${loaded.text}
`);
  }
}
