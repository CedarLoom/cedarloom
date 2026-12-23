// The command text of a shell call, behind the shell's options. The commands are judged, never run.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decideHook } from './guard-helper.mts';

const folder = mkdtempSync(join(tmpdir(), 'guard-shell-text-'));
const guard = (command: string) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: folder, tool_input: { command } }), { env: { XDG_CONFIG_HOME: folder, XDG_STATE_HOME: folder } });

// What stands before the text: option forms that bash, dash, ksh or zsh takes.
const CALLS = [
  'sh -c', 'bash -lc', 'bash -euo pipefail -c', 'bash -c -e', 'bash -c -x --', 'bash -c --', 'bash -c -', 'bash -c +e', 'bash +c', 'bash -ce', 'bash -co pipefail', 'bash -c -o pipefail', 'bash -o "$MODE" -c', 'bash -O extglob -c', 'bash -c +O extglob',
  'bash --norc -c', 'bash --rcfile x -c', 'bash -rcfile x -c', 'bash -e -rcfile', 'dash -oc errexit', 'dash -oo errexit nounset -c', 'zsh -oerrexit -c', 'zsh -c -oerrexit', 'zsh -c --no-errexit', 'zsh --emulate sh -c', 'zsh -c3', 'zsh -c-', 'zsh -c +-', 'zsh -c +-errexit', 'zsh -c +-emulate sh', 'ksh -o -c', 'ksh -T 1 -c', 'ksh -cT1', 'ksh',
];

test('guard shell text: the text of a shell call is judged behind every form of the shell\'s options', async () => {
  for (const call of CALLS) {
    assert.match(await guard(`${call} 'gh pr merge 5' x`) ?? '', /refused a merge/, call);
    assert.equal(await guard(`${call} 'gh pr view 5' x`), null, call);
  }
  // A script's own arguments are judged as before.
  assert.match(await guard("bash run.sh -c 'gh pr merge 5'") ?? '', /refused a merge/);
});

test('guard shell text: a call is refused as unread where the shell fills in a word that may be an option before the text', async () => {
  const unread = /refused a call whose program, command, options or request the shell supplies in a form the guard cannot read/;
  for (const command of ["bash $OPTS -c 'ls'", 'bash "$X" -c \'ls\'', "bash -c $X 'ls'", 'bash -c "$X" \'ls\'', 'bash -c "-$X" \'ls\'', "bash -o $X -c 'ls'", 'sh -c "$(cat x)" x', 'ksh -c -o "$X" errexit \'ls\'', 'bash "$X" +c \'ls\'', 'bash -norc --rcfile x "$X" -c \'ls\'', 'bash "$X=y" -c \'ls\'', 'bash "$X" -covi=1 \'ls\'', 'bash "$X" "bash $Y -c ls"']) assert.match(await guard(command) ?? '', unread, command);
  for (const command of ['bash "$SCRIPT"', 'bash $SCRIPT', 'bash "$DIR/run.sh" -c x "$Y"', 'bash -x "$SCRIPT" a b', 'bash -c "ls $DIR"', 'sh -c \'ls "$1"\' _ "$X"', 'bash -s -- "$X"', 'bash "$SCRIPT" "$ARG" "release $TAG" "a && $B"', 'bash "$SCRIPT" "$H:$P, $B $C $D $E $F $G"', 'bash "$SCRIPT" -cache=x -force=1 a', '"$PSQL" -p "$PORT" -c \'select 1\'', "ls | xargs -I{} sh -c 'ls \"$1\"' _ {}"]) assert.equal(await guard(command), null, command);
  // The word may be the option itself.
  for (const command of ['bash "$X" \'gh pr merge 5\'', 'bash "$X" "gh pr merge $PR"', 'ksh -o "$X" errexit \'gh pr merge 5\'', 'bash "$X" "$A $B \'gh pr merge 5\'"', '"$X" -p "$Y" -c \'gh pr merge 5\'']) assert.match(await guard(command) ?? '', /refused a merge/, command);
});
