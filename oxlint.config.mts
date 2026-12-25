// The lint of the packages, the extensions, the plugin's sources, the CLI and the repository scripts (docs/development.md#checks). The layer rules come
// from LAYERS, the one place that holds the order of the packages (docs/architecture.md).
import { defineConfig, type DummyRuleMap } from 'oxlint';

// The packages from the bottom up: a package imports only from its own layer and the layers below it. The plugin's hooks and skills
// lie above them all.
const LAYERS = [
  ['shared'], ['hosts'], ['contracts'], ['config'],
  ['providers', 'tracker-gitlab', 'tracker-gitea', 'tracker-azure', 'tracker-jira', 'tracker-linear', 'session-orca'],
  ['guard'], ['extensions'], ['flow'], ['watcher'], ['monitor'], ['bench'],
];
const ORDER = `A package imports only from packages below it: ${LAYERS.map((layer) => (layer.length > 1 ? 'providers with the tracker and session packages' : layer[0])).join(', ')}`;
// The modules of providers the watcher may import: the registries, and each kind's command, which for the trackers is issue.mts.
const DOOR = ['@cedarloom/providers/**', '!@cedarloom/providers/registry', '!@cedarloom/providers/*/registry', '!@cedarloom/providers/*/run', '!@cedarloom/providers/tracker/issue', '@cedarloom/tracker-*/**', '@cedarloom/session-orca/**'];
const DOOR_WHY = 'The watcher reaches a provider kind only through its registry and its command';

type Pattern = { group: string[]; message: string };
const restrict = (...patterns: Pattern[]): DummyRuleMap => ({ 'no-restricted-imports': ['error', { patterns: patterns.map(({ group, message }) => ({ group, message: `${message} (docs/architecture.md).` })) }] });
// A relative path with src/ in it names another package's file, and one with plugins/ the plugin's.
const BY_NAME = { group: ['**/src/**'], message: "Import another package's module as @cedarloom/<package>/<module>" };
const NO_PLUGIN = { group: ['**/plugins/**'], message: 'Only the plugin imports its own files' };
const layerOverrides = LAYERS.map((layer, i) => {
  // The config loader tries an own guard rule's examples as the guard reads a call; that module imports nothing that loads the config.
  const above = [...LAYERS.slice(i + 1).flat().map((name) => `@cedarloom/${name}/**`), ...(layer.includes('config') ? ['!@cedarloom/guard/own-rules'] : [])];
  return {
    files: layer.map((name) => `packages/${name}/src/**`),
    rules: restrict(BY_NAME, NO_PLUGIN, ...(above.length ? [{ group: above, message: ORDER }] : []), ...(layer.includes('watcher') ? [{ group: DOOR, message: DOOR_WHY }] : [])),
  };
});

const EXTENSION_LIMITS: DummyRuleMap = {
  complexity: ['error', { max: 10 }],
  'max-depth': ['error', { max: 3 }],
  'max-lines-per-function': ['error', { max: 50, skipBlankLines: true, skipComments: true }],
  'max-params': ['error', { max: 4 }],
  'no-nested-ternary': 'error',
  'typescript/no-non-null-assertion': 'error',
};

export default defineConfig({
  "plugins": ["typescript", "unicorn", "oxc", "import", "node"],
  "categories": { "correctness": "error", "suspicious": "error", "perf": "error" },
  "options": { "typeAware": true, "denyWarnings": true, "reportUnusedDisableDirectives": "error" },
  "ignorePatterns": ["plugins/*/test/**", "**/*.js"],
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
    { files: ['plugins/**'], rules: restrict(BY_NAME) },
    // test() returns a promise that node:test awaits itself.
    { files: ['packages/*/test/**', 'extensions/*/test/**', 'cli/test/**'], rules: { 'typescript/no-floating-promises': ['error', { allowForKnownSafeCalls: [{ from: 'package', name: 'test', package: 'node:test' }] }] } },
    // An extension is a program of its own, as one from another repository is: it imports nothing of CedarLoom.
    // It keeps the size limits the older sources are exempt from.
    { files: ['extensions/**'], rules: { ...EXTENSION_LIMITS, ...restrict({ group: ['@cedarloom/**', '**/packages/**', '**/plugins/**'], message: 'An extension uses the extension contract alone' }) } },
    { files: ['cli/src/**'], rules: restrict(BY_NAME, NO_PLUGIN) },
  ],
});
