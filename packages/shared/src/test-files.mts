// The test files one rule names for the merge's weakened-test check (packages/watcher/src/watch.mts) and the gate's red test run
// (skills/workflow/scripts/gate.mts --red-tests): a JS or TS file named *.test.* or *.spec.*, or under a test, tests or __tests__ folder.
export const TEST_FILE = /(?:\.(?:test|spec)\.(?:[^/]*\.)?|(?:^|\/)(?:tests?|__tests__)\/.*\.)(?:[cm]?[jt]s|[jt]sx)$/;
