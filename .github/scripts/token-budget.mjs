// Runs and re-exports @cedarloom/skills's audit/scripts/token-budget.mts (staged by skills-audit.mjs).
// Usage: node .github/scripts/token-budget.mjs <measure|protect|cut|baseline|check> [options]
import { isMain } from './main.mjs';
import { budget } from './skills-audit.mjs';

export const { check, loadConfig } = budget;
const { run } = budget;

if (isMain(import.meta.url)) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?'));
    process.exitCode = 2;
  }
}
