// The command text of a shell call, behind the shell's options. The commands are judged, never run.
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decideHook } from './guard-helper.mts';

// Resolved, as a refusal names the path behind links and a Mac's temporary folder is behind one.
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'guard-shell-text-')));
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

test('guard shell text: a quoted here-document that cat writes to a Markdown file is data beside a program the guard does not know, unless that program may get the file', async () => {
  const [owner, code] = ['The owner runs:\ncedarloom merge on', 'Never run `gh pr "$VERB" 5`:\ngh pr "$VERB" 5'];
  const doc = (text: string, first = 'cat > notes.md', end = '') => `${first} <<'EOF'${end}\n${text}\nEOF\n`;
  for (const [text, refused] of [[owner, /\[cedarloom-owner-settings\]$/], [code, /\[shell-unread\]$/]] as const) {
    for (const command of [doc(text), `${doc(text)}make lint`, `make lint && ${doc(text, 'cat > docs/notes.md')}`, `${doc(text)}cedarloom backlog add --body-file notes.md`, `${doc(text)}make lint; git add notes.md && git commit -F notes.md`]) assert.equal(await guard(command), null, command);
    for (const command of [
      doc(text, 'cat', ' | sh'), doc(text, 'bash'), doc(text, 'fish'), doc(text, 'cat', ' | fish'), doc(text, 'cat > notes.md', ' | fish'),
      ...['bash notes.md', 'fish notes.md', 'fish NOTES.MD', 'fish < notes.md', 'cat notes.md | fish', 'cat *.md | fish', 'make lint | (fish)', 'cp notes.md run; fish run', 'for f in *.md; do fish "$f"; done', 'fish *.md', '. ./notes.md', 'xargs make < notes.md', 'make lint; bash notes.md'].map((last) => doc(text) + last),
      `${doc(text, 'cat > run')}make lint`,
    ]) assert.match(await guard(command) ?? '', refused, command);
  }
});

test('guard shell text: a read of a guard file beside an edit elsewhere passes, a write to one is refused with its path', async () => {
  const config = join(folder, 'cedarloom', 'cedarloom.json'), edit = "sed -i '' 's/a(b)/c/' app/x.test.ts";
  for (const command of [`${edit} && cat ${config}`, `cat ${config} | head -5; ${edit}`, `grep -n guard ${config} 2>/dev/null || ${edit}`, `cd app && ${edit}\nsed -n 1,20p ${config}`, `cat ${config}; cat a.txt > b.txt`]) assert.equal(await guard(command), null, command);
  for (const command of [
    `sed -i '' 's/a/b/' ${config}`, `cat ${config}; sed -i '' 's/a/b/' ${config}`, `${edit}; cat a.txt > ${config}`, `${edit}; cat ${config} | tee ${config}`, `cat ${config}; cd ${folder}/cedarloom && sed -i '' 's/a/b/' cedarloom.json`, `${edit}; ls ${config} | xargs rm`,
    `cat ${config}; rm ${folder}/cedarloom/*`, `F=${config}; cat $F; rm $F`, `cat ${config}; rm "$(head -1 list)"`, `printf -v PATH /tmp/x; cat ${config}; ${edit}`, `alias cat=rm; cat ${config}; ${edit}`,
  ]) {
    const refused = await guard(command) ?? '';
    assert.match(refused, /\[guard-files\]$/, command);
    assert.ok(refused.includes(`The path that matched is \`${config}`), refused);
  }
});
