#!/usr/bin/env node
// Prints the canonical risk-class rules of the cedarloom-skills plugin (spec/references/risk-classes.md) for the workflow skill.
// Usage: node risk-classes.mts [--help]
import { help } from '@cedarloom/shared/help';
import { loadRiskClasses } from '@cedarloom/shared/skills';

if (import.meta.main && !help(import.meta.url, process.argv.slice(2))) {
  const loaded = loadRiskClasses();
  if (!loaded) {
    process.stderr.write('risk-classes.mts: no spec/references/risk-classes.md: install the cedarloom-skills plugin, or set CEDARLOOM_SKILLS_DIR\n');
    process.exitCode = 1;
  } else {
    process.stdout.write(loaded.text.endsWith('\n') ? loaded.text : `${loaded.text}\n`);
  }
}
