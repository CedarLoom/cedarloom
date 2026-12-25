// Runs and re-exports the scripts of the audit skill (token-budget.mts, lint.mts). Run as a script, it lints the repository:
// node .github/scripts/skills-audit.mjs [<folder>] [--json]
import * as lint from '../../plugins/cedarloom-skills/skills/audit/scripts/lint.mts';
import { isMain } from './main.mjs';

export * as budget from '../../plugins/cedarloom-skills/skills/audit/scripts/token-budget.mts';
export { lint };

if (isMain(import.meta.url)) {
  try {
    process.exitCode = lint.run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = 2;
  }
}
