// The test files one rule names for the merge's weakened-test check (packages/watcher/src/merge/hold.mts) and the gate's red test run
// (skills/workflow/scripts/gate.mts --red-tests): a JS or TS file named *.test.* or *.spec.*, or under a test, tests or __tests__ folder.
// It finds the extension first and reads back from it once, so its time grows with the path's length alone.
export const TEST_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$(?<=(?:\.(?:test|spec)\.(?:[^/]*\.)?|(?:^|\/)(?:tests?|__tests__)\/.*\.)(?:[cm]?[jt]s|[jt]sx))/;
