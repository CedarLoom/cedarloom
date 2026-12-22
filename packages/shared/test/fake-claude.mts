// The start of a stand-in for claude written in sh. claude plugin list prints listed, a word of the shell; with a worker's options before
// it, as a start checks that CedarLoom loads, it prints $FAKE_CHECKED, else CedarLoom loaded, installed and from a --plugin-dir.
export const pluginList = (listed = "'[]'") => `case "$*" in
"plugin list "*) echo ${listed}; exit 0 ;;
*" plugin list "*) if [ -n "$FAKE_CHECKED" ]; then echo "$FAKE_CHECKED"; else echo '[{"id":"cedarloom@cedarloom","enabled":true},{"id":"cedarloom@inline","enabled":true}]'; fi; exit 0 ;;
esac`;
// The same for agy, with the plugin on.
export const AGY_LISTS = `if [ "$*" = 'plugin list --json' ]; then echo '[{"name":"cedarloom","enabled":true}]'; exit 0; fi`;
// What Claude Code lists for id while its dependency is off.
export const unmet = (id: string) => JSON.stringify([{ id, enabled: true, errors: ['Dependency "cedarloom-skills@cedarloom-skills" is disabled'] }]);
