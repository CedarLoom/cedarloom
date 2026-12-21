// The lint of the plugin's sources, the CLI and the repository scripts (docs/development.md#checks). The layer rules come from LAYERS,
// the one place that holds the plugin's layer order (docs/architecture.md).
import { defineConfig, type DummyRuleMap } from 'oxlint';

// The plugin's folders from the bottom up: a folder imports only from its own layer and the layers below it.
const LAYERS = [['shared'], ['core'], ['providers'], ['hooks', 'extensions'], ['watcher'], ['monitor', 'bench', 'skills']];
const and = (names: string[]) => new Intl.ListFormat('en-GB', { type: 'conjunction' }).format(names);
const ORDER = `A plugin folder imports only from folders below it: ${LAYERS.slice(0, -1).map(and).join(', ')}, then ${and(LAYERS.at(-1)!)}`;
// The provider files a layer above providers may import where it may not import them all: core only a provider kind's contract.mts,
// the watcher its contract.mts, registry.mts and run.mts.
const DOORS = {
  core: { only: ['contract'], why: "Core imports only a provider kind's contract.mts" },
  watcher: { only: ['contract', 'registry', 'run'], why: 'The watcher reaches a provider kind only through its contract.mts, registry.mts and run.mts' },
};
// Baseline: these files import from a folder above their own today. Each change that moves such an import removes its file here.
const BASELINE = ['core/config.mts', 'core/grade.mts', 'core/point-step.mts', 'core/registry.mts', 'extensions/run.mts', 'hooks/guard/github.mts', 'providers/agent/codex.mts', 'providers/session/run.mts', 'providers/tracker/issue.mts', 'shared/account-usage.mts', 'shared/metrics.mts', 'shared/model-pick.mts'];
// Baseline: these watcher files import from monitor, bench or skills today; the provider rule holds for them.
const WATCHER_BASELINE = ['analyze', 'flow-runner', 'issues', 'plan', 'ready', 'runs', 'starts'];

const restrict = (group: string[], message: string): DummyRuleMap => ({ 'no-restricted-imports': ['error', { patterns: [{ group, message: `${message} (docs/architecture.md).` }] }] });
const doorGroup = (only: string[]) => ['**/providers/**', ...only.map((name) => `!**/providers/*/${name}.mts`)];
const layerOverrides = LAYERS.slice(0, -1).map((layer, i) => {
  const door = layer.map((folder) => DOORS[folder as keyof typeof DOORS]).find(Boolean);
  // A negated pattern holds only after the pattern it narrows, so a door's providers pattern is not repeated.
  const above = LAYERS.slice(i + 1).flat().filter((name) => !(door && name === 'providers')).map((name) => `**/${name}/**`);
  return { files: layer.map((folder) => `plugins/cedarloom/${folder}/**`), rules: restrict([...(door ? doorGroup(door.only) : []), ...above], door ? `${ORDER}. ${door.why}` : ORDER) };
});

export default defineConfig({
  "plugins": ["typescript", "unicorn", "oxc", "import", "node"],
  "categories": { "correctness": "error", "suspicious": "error", "perf": "error" },
  "options": { "typeAware": true, "denyWarnings": true, "reportUnusedDisableDirectives": "error" },
  "ignorePatterns": ["plugins/**/*.mjs", "**/*.js"],
  "rules": {
    // Off: many existing functions take more than ten paths; splitting them is a refactor.
    "complexity": ["off", { "max": 10 }],
    // Off: many existing functions nest deeper than three blocks; flattening them is a refactor.
    "max-depth": ["off", { "max": 3 }],
    // Off: the watcher, config, scan and provider entry points run past 50 lines; splitting them is a refactor.
    "max-lines-per-function": ["off", { "max": 50, "skipBlankLines": true, "skipComments": true }],
    // Off: helpers in the watcher and providers take five or more parameters; an options object changes every caller.
    "max-params": ["off", { "max": 4 }],
    // Off: the sources pick values with chained ternaries throughout; rewriting them is a refactor.
    "no-nested-ternary": "off",
    "no-else-return": "error",
    "no-lonely-if": "error",
    "no-unneeded-ternary": "error",
    "no-useless-return": "error",
    "no-useless-catch": "error",
    "prefer-const": "error",
    "import/no-cycle": "error",
    "unicorn/prefer-node-protocol": "error",
    "typescript/no-unnecessary-type-assertion": "error",
    "typescript/no-unnecessary-boolean-literal-compare": "error",
    // Off: readJob and orca type parsed JSON, and writeJob its record, by a type argument; an assertion at each caller is no safer.
    "typescript/no-unnecessary-type-parameters": "off",
    // Off: each assertion needs a guard in its place, which changes what the script does on bad input.
    "typescript/no-non-null-assertion": "off",
    "typescript/no-explicit-any": "error",
    "typescript/ban-ts-comment": "error",
    "typescript/no-floating-promises": "error",
    "typescript/triple-slash-reference": ["error", { "types": "never", "lib": "never", "path": "never" }],
    // Off: the sources narrow parsed JSON and caught errors by assertion; type guards in their place are a refactor.
    "typescript/no-unsafe-type-assertion": "off",
    // Off: inner scopes reuse outer names such as args and alerts; renaming them is a refactor.
    "no-shadow": "off",
    // Off: helpers sit beside their only caller on purpose, though they capture nothing.
    "unicorn/consistent-function-scoping": "off",
    // Off: String() wraps caught error text that is already typed a string.
    "typescript/no-unnecessary-type-conversion": "off",
    // Off: the sources test membership in short arrays with includes; Sets in their place are a change of their own.
    "unicorn/prefer-set-has": "off",
    // Off: the sources sort in place; toSorted in their place is a change of its own.
    "unicorn/no-array-sort": "off",
    // Off: the providers and scripts print String() of values typed unknown, a child process's stdout or stderr among them; typing each is a refactor.
    "typescript/no-base-to-string": "off",
    // Off: adding a cause changes the errors the scripts throw.
    "preserve-caught-error": "off",
    // Off: the sources copy small rows by spread in map.
    "oxc/no-map-spread": "off",
    // Off: the scan, the OpenCode hook and the watcher read records and run calls one after another on purpose.
    "no-await-in-loop": "off",
    // Off: tsc's noImplicitReturns already checks returns, and exhaustive switches and process.exit trip this rule.
    "typescript/consistent-return": "off",
    // Off: the watcher strips terminal control characters from log lines on purpose.
    "no-control-regex": "off",
    // Off: the guard's wrapper loop advances its index; the rule misreads the constant name it compares.
    "no-unmodified-loop-condition": "off",
    // Off: the scan calls the saved process.emitWarning with .call(process).
    "typescript/unbound-method": "off",
    // Off: for-of loops in the setup agents script and the watcher iterate a spread copy.
    "unicorn/no-useless-spread": "off",
    // Off: the watcher reads the last of a filtered list by at(-1).
    "unicorn/prefer-array-find": "off",
    // Off: the watcher matches a suffix by regular expression.
    "unicorn/prefer-string-starts-ends-with": "off"
  },
  overrides: [
    ...layerOverrides,
    { files: BASELINE.map((file) => `plugins/cedarloom/${file}`), rules: { 'no-restricted-imports': 'off' } },
    { files: WATCHER_BASELINE.map((file) => `plugins/cedarloom/watcher/${file}.mts`), rules: restrict(doorGroup(DOORS.watcher.only), DOORS.watcher.why) },
  ],
});
