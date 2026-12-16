#!/usr/bin/env node
// Prints the canonical risk-class rules from @cedarloom/skills for the workflow skill.
// Usage: node risk-classes.mts [--help]
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { help } from '../../../core/help.mts';
import { loadRiskClasses, skillsVersion } from '../../../core/skills.mts';

const USAGE = `Usage: node risk-classes.mts
  Prints the canonical risk-class rules from @cedarloom/skills (spec/references/risk-classes.md).`;

function isMain(url: string): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url));
  } catch {
    return false;
  }
}

if (isMain(import.meta.url) && !help(import.meta.url, process.argv.slice(2), USAGE)) {
  const loaded = loadRiskClasses();
  if (!loaded) {
    const pin = skillsVersion();
    process.stderr.write(`risk-classes.mts: could not locate ${pin.package}@${pin.version} (spec/references/risk-classes.md); install ${pin.package}@${pin.version} or ${pin.bundle}@${pin.marketplace}.\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(loaded.text.endsWith('\n') ? loaded.text : `${loaded.text}\n`);
  }
}
