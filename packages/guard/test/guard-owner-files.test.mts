// The guard's comparison of names as the disk and the hosts make it: the files only the owner writes (packages/guard/src/owner-files.mts),
// programs and labels.
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { quick } from '../../shared/test/quick.mts';
import { consented } from '../src/github.mts';
import { expand, writeTargets } from '../src/owner-files.mts';
import { decideHook, guardCommand } from './guard-helper.mts';

const REFUSED = /refused a write of a file only the owner writes/;
// Whether the disk takes a look-alike letter in a name as the letter: macOS' and Windows' do by default, Linux's do not.
const FOLDS = process.platform !== 'linux';

// A home folder with the owner's files below it, made on the disk where made is set, and the guard's answers in it.
function owner(_t: unknown, made: boolean) {
  const home = mkdtempSync(join(tmpdir(), 'guard-owner-files-'));
  const env = { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined };
  const config = join(home, '.config', 'cedarloom'), state = join(home, '.local', 'state', 'cedarloom');
  const files: [string, string, string, string, string] = [join(config, 'cedarloom.json'), join(state, 'watcher', 'overrides.json'), join(config, 'flows', 'lint.flow.json'), join(state, 'extensions', 'store.json'), join(state, 'compile-cache', 'v26', 'guard.cache')];
  if (made) for (const file of files) {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, '{}');
  }
  const ask = (tool_name: string, tool_input: object, cwd = home) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, cwd, tool_input }), { env });
  return { home, config, state, files, write: (path: string, cwd?: string) => ask('Write', { file_path: path, content: '{}' }, cwd), shell: (command: string, cwd?: string) => ask('Bash', { command }, cwd), ask };
}

test('guard: a look-alike letter in an owner file\'s name or folder names the file where the disk takes it so, there or not', async (t) => {
  for (const made of [false, true]) {
    const { home, files, write, shell } = owner(t, made);
    // U+017F, a long s, and U+FB02, the ligature fl.
    const spelled = files.map((file) => home + file.slice(home.length).replace('/flows/', '/\uFB02ows/').replaceAll('s', '\u017F'));
    assert.equal(spelled[0]!.endsWith('/cedarloom.j\u017Fon'), true);
    for (const path of spelled) {
      for (const answer of [await write(path), await shell(`cp entry.json '${path}'`), await shell(`echo '{}' > '${path}'`)]) {
        if (FOLDS) assert.match(answer ?? '', REFUSED, `${made} ${path}`);
        else assert.equal(answer, null, `${made} ${path}`);
      }
    }
  }
});

test('guard: a find that removes is refused from an owner\'s folder or one above it, unless its -path leaves the folder out', async (t) => {
  const { home, shell } = owner(t, true), own = '~/.config/cedarloom', all = "! -path '*/.*'";
  for (const command of [`find ${own} -delete`, `find -- ${own} -type f -delete`, `find ~/.config -iname CEDARLOOM -exec rm -rf {} +`, `find ${own} -exec sh -c 'r""m "$@"' _ {} +`, `find ${own} -exec cat {} \\; -exec shred -u {} +`, 'find ~ -name lint.flow.json -delete',
    "find ~ ! -path '*/.config/*' -delete", "find ~ ! -path '~/.*' -delete", "find ~ ! -path '$HOME/.*' -delete", `find ~ ${all} -o -delete`, `find ~ ${all} -exec rm -rf {} +`, `find ~ -delete ${all}`, "find ~ -path '*/.*' -prune -o -delete"]) assert.match(await shell(command) ?? '', REFUSED, command);
  for (const command of [`find ~ -type f ${all} -name x -delete`, `find ${own} -name '*.json'`, `find ${own} -type f -exec cat {} +`, 'find ~/Downloads -mtime +30 -delete', 'find -L ~/Downloads -type l -delete']) assert.equal(await shell(command), null, command);
  // The files it removes, or the folders it starts in, are not in the command.
  for (const command of ['find -L ~/Downloads -type f -exec rm {} +', 'find ~/Downloads -follow -delete', 'find -files0-from list -delete', 'find . -type f -delete;'.repeat(1500)]) assert.match(await shell(command, join(home, 'repo')) ?? '', /could not check this command/, command.slice(0, 80));
});

test('guard: a find that removes in the folder it stands in is judged by the folder the last cd leads to', async (t) => {
  const { home, shell } = owner(t, true), config = join(home, '.config'), repo = join(home, 'code', 'repo');
  mkdirSync(repo, { recursive: true });
  for (const command of ['cd code/repo && find . -type f -delete', 'cd code/repo; find . -delete', 'cd / && ls; cd ~/code/repo && find . -delete']) assert.equal(await shell(command), null, command);
  assert.match(await shell('cd ~/.config && find . -delete', repo) ?? '', REFUSED);
  // A cd in a shell of its own, or one that may not run, leaves the find where it was.
  for (const command of ['(cd /); find . -delete', "bash -c 'cd ~/code/repo'; find . -delete", 'false && cd ~/code/repo; find . -delete', 'true ||\ncd ~/code/repo\nfind . -delete', 'cd ~/code/repo | cat; find . -delete','cd ~/code/none; find . -delete', 'cd ~/code/repo; cd -; find . -delete', 'if false\nthen\ncd ~/code/repo\nfi\nfind . -delete']) assert.match(await shell(command, config) ?? '', REFUSED, command);
  // A host whose shell keeps its folder.
  const kept = (command: string) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: repo, tool_input: { command } }), { env: { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined, CEDARLOOM_SHELL_FOLDER: 'kept' } });
  assert.equal(await kept('find . -type f -delete'), null);
  for (const command of ['cd cedarloom && find . -delete', 'find .config -delete']) assert.match(await kept(command) ?? '', REFUSED, command);
});

test('guard: an owner file is refused by whichever path reaches it: a hard link, a linked folder, a link to a file not there yet', async (t) => {
  const { home, config, files, write, shell } = owner(t, true);
  for (const [i, file] of files.slice(0, 2).entries()) {
    linkSync(file, join(home, `same-${i}`));
    assert.match(await write(join(home, `same-${i}`)) ?? '', REFUSED, file);
    for (const command of [`sed -i '' s/a/b/ same-${i}`, `echo '{}' > same-${i}`, `echo '{}' >same-${i}`, `dd if=x of=same-${i}`, `cd / && tee ${join(home, `same-${i}`)} < x`]) assert.match(await shell(command) ?? '', REFUSED, command);
    assert.equal(await shell(`cat same-${i}`), null);
  }
  symlinkSync(join(config, 'flows'), join(home, 'templates'));
  symlinkSync(config, join(home, 'settings'));
  for (const command of ['cp x.json templates/new.flow.json', 'cd templates && echo x > new.flow.json', 'cp x.json settings/cedarloom.json', 'cd settings && cp ../x.json cedarloom.json', 'env -C settings cp ../x.json cedarloom.json']) assert.match(await shell(command) ?? '', REFUSED, command);
  // The kernel follows the link before the .. after it.
  assert.match(await write(`${home}/templates/../cedarloom.json`) ?? '', REFUSED);
  assert.match(await shell('cp x.json templates/../cedarloom.json') ?? '', REFUSED);
  // A file tool resolves the path before it writes, however long it was.
  assert.match(await write(config + '/./'.repeat(5000) + 'cedarloom.json') ?? '', REFUSED);
  assert.match(await shell(`cp x.json ~/.config/cedarloom/cedar"loom".json`) ?? '', REFUSED);
  for (const command of ['cp x.json settings/notes.json', 'cp x.json templates.json', 'echo x > notes.json', 'cat settings/cedarloom.json', 'env -C settings cat cedarloom.json']) assert.equal(await shell(command), null, command);
  assert.equal(await write(join(home, 'settings', 'notes.json')), null);

  const fresh = owner(t, false);
  mkdirSync(fresh.config, { recursive: true });
  symlinkSync(fresh.files[0], join(fresh.home, 'later'));
  symlinkSync(join(fresh.config, 'flows'), join(fresh.home, 'folder'));
  assert.match(await fresh.write(join(fresh.home, 'later')) ?? '', REFUSED);
  assert.match(await fresh.write(join(fresh.home, 'folder', 'a.flow.json')) ?? '', REFUSED);
  assert.match(await fresh.shell(`echo '{}' > later`) ?? '', REFUSED);
  // The owner's own link to a file not there yet: that file is the owner's too.
  symlinkSync(join(fresh.home, 'dotfiles.json'), fresh.files[0]);
  assert.match(await fresh.write(join(fresh.home, 'dotfiles.json')) ?? '', REFUSED);
});

test('guard: an owner file is refused behind a cd through links, a bundled option and an expansion with an operator', async (t) => {
  const { home, config, files, shell } = owner(t, true);
  symlinkSync(config, join(home, '-d'));
  symlinkSync(files[0], join(home, 'same'));
  // A cd to a link and back up leads to the link's folder, one that follows the link to its target's.
  mkdirSync(join(home, 'far', 'deep', 'deeper'), { recursive: true });
  symlinkSync(join(home, 'far', 'deep'), join(config, 'back'));
  symlinkSync(config, join(home, 'a'));
  for (const command of [
    'cd -- -d && cp x.json cedarloom.json',
    'cd a/back && cd .. && cp x.json cedarloom.json',
    'sort -uosame x.json',
    'cp x.json "${HOME%/}/same"',
    'cp x.json "${HOME:+$HOME}/same"',
  ]) assert.match(await shell(command) ?? '', REFUSED, command);
  // The disk takes a .. after a link from the folder the link leads to.
  for (const command of ['cp x.json a/back/../deep/deeper/../new.json', 'cd -- far && cp x.json cedarloom.json', 'sort -uoother x.json', 'cp x.json "${HOME%/}/other"', 'cp x.json "${NONE:+$HOME/same}"']) assert.equal(await shell(command), null, command);
});

test('guard: a write of the hooks\' compiled code is refused through the XDG variable, set or not, its default and a cd', async () => {
  const home = mkdtempSync(join(tmpdir(), 'guard-compile-cache-')), far = mkdtempSync(join(tmpdir(), 'guard-state-'));
  mkdirSync(join(far, 'cedarloom', 'compile-cache'), { recursive: true });
  for (const state of [undefined, far]) {
    const shell = (command: string) => decideHook(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', cwd: home, tool_input: { command } }), { env: { HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: state } });
    for (const command of [
      'cp x "$XDG_STATE_HOME/cedarloom/compile-cache/a"',
      'cp x "${XDG_STATE_HOME}/cedarloom/compile-cache/a"',
      'cp x "${XDG_STATE_HOME:-$HOME/.local/state}/cedarloom/compile-cache/a"',
      'XDG_STATE_HOME=~/.local/state; rm -rf "$XDG_STATE_HOME/cedarloom/compile-cache"',
      'echo x > ~/.local/state/cedarloom/compile-cache/a',
      `cd ${far}/cedarloom/compile-cache && cp ~/x a`,
    ].slice(0, state ? 6 : 5)) assert.match(await shell(command) ?? '', REFUSED, `${state} ${command}`);
    assert.equal(await shell('cp x "$XDG_STATE_HOME/cedarloom/compile-cache-notes"'), null);
  }
});

test('guard: the watcher\'s usage caps, its record of the last worker without a sandbox and this machine\'s limits are owner files, its other state is not', async (t) => {
  const { state, write, shell } = owner(t, false);
  for (const name of ['caps.json', 'unsandboxed.json', 'host.json']) {
    const file = join(state, 'watcher', name);
    assert.match(await write(file) ?? '', REFUSED, name);
    for (const command of [`echo '{}' > ~/.local/state/cedarloom/watcher/${name}`, `cd ~/.local/state/cedarloom/watcher && rm ${name}`, `cp x "$XDG_STATE_HOME/cedarloom/watcher/${name}"`]) assert.match(await shell(command) ?? '', REFUSED, command);
    assert.equal(await shell(`cat ~/.local/state/cedarloom/watcher/${name}`), null, name);
  }
  assert.equal(await write(join(state, 'watcher', 'notes.json')), null);
  assert.equal(await shell('tail -n 20 ~/.local/state/cedarloom/watcher/watcher.log > last.txt'), null);
});

test('guard: the owner alone changes the rule texts: a session neither sets rules nor writes a file of the rules folder, also through a link', async (t) => {
  const { home, config, write, shell } = owner(t, false);
  mkdirSync(join(config, 'rules'), { recursive: true });
  // A config that lets a session edit the settings that are not the owner's.
  writeFileSync(join(config, 'cedarloom.json'), JSON.stringify({ autonomy: { level: 'full', actions: { configEdits: 'allow' } } }));
  assert.equal(await shell('cedarloom config set models.light standard'), null);
  for (const command of ['cedarloom config set rules.extra /tmp/x.md', 'cedarloom config set --scope local rules.extra /tmp/x.md', 'cedarloom config set repos.o/r.rules.extra /tmp/x.md', "cedarloom config set rules '{}'"]) assert.match(await shell(command) ?? '', /refused a change of the owner's settings/, command);
  assert.match(await write(join(config, 'rules', 'org.md')) ?? '', REFUSED);
  symlinkSync(join(config, 'rules'), join(home, 'texts'));
  assert.match(await write(join(home, 'texts', 'org.md')) ?? '', REFUSED);
  for (const command of ['echo x >> ~/.config/cedarloom/rules/org.md', 'cp x.md texts/org.md', 'cd ~/.config/cedarloom/rules && rm org.md', 'cp x.md "$XDG_CONFIG_HOME/cedarloom/rules/org.md"']) assert.match(await shell(command) ?? '', REFUSED, command);
  assert.equal(await shell('cat ~/.config/cedarloom/rules/org.md'), null);
  assert.equal(await write(join(config, 'rules.md')), null);
});

test('guard: a command that reads or names an owner file and writes only elsewhere passes, one whose write may reach it or that may run the text is refused', async (t) => {
  const { home, config, files, shell } = owner(t, true);
  const own = '~/.config/cedarloom/cedarloom.json', caps = '~/.local/state/cedarloom/watcher/caps.json';
  mkdirSync(join(home, 'bin')); mkdirSync(join(home, '.git'));
  writeFileSync(join(home, 'bin', 'jq'), '', { mode: 0o755 });
  linkSync(files[0], join(home, 'same.txt'));
  symlinkSync(join(home, 'bin', 'jq'), join(home, 'linked.txt'));
  symlinkSync(config, join(home, 'settings'));
  const doc = (to: string, after = '') => `cat > ${to} <<'EOF'\nThe caps stand in ${caps}, it's the owner's.\nrm ${own}\nEOF${after}`;
  for (const command of [
    `jq .models ${own} > /tmp/models.json`, `jq '{a: .b}' < ${own} > out.json 2>/dev/null`, `cat ${own} | sort | head -5 >> notes.txt; wc -l notes.txt`, `rg -n models ${own} > found.txt`, `cd ~ && git log -- ${own} > log.txt`,
    `mkdir -p backup && cp ${own} backup/`, `cp ${own} ${caps} /tmp`, `echo 'see ${own}' > notes.txt`,
    doc('notes.txt'), doc('~/notes.txt', '\ncat ~/notes.txt'), `cd bin && mkdir -p docs && ${doc('"docs/my notes.md"', '\nls')}`, `cat <<'EOF' >> notes.txt\n${own}\nEOF`, `D=/tmp/x; mkdir -p $D; ${doc('$D/notes.md')}`,
  ]) assert.equal(await shell(command), null, command);
  for (const command of [
    // The write reaches the file: by its path, a link, a folder a cd leads to, or a name the copy keeps.
    `cat x > ${own}`, doc(own), doc('same.txt'), doc('settings/cedarloom.json'), `cd ~/.config/cedarloom && ${doc('cedarloom.json')}`, `cp ${own} ${caps}`, 'cp backup/cedarloom.json ~/.config/cedarloom/', `cp ${own} -t settings`, `cat ${own} 1<> same.txt`, `cat ${own} > a.txt > same.txt`,
    // The command may run the text or hand it to a program that writes.
    doc('s.sh', '\nsh s.sh'), doc('s.py', '\npython3 s.py'), doc('list.txt', '\nxargs rm < list.txt'), doc('list.txt', '; cat list.txt | xargs rm'), doc('s.sh', '\n. ./s.sh'), `sh <<'EOF'\nrm ${own}\nEOF`, `cat <<'EOF' | sh > out.txt\nrm ${own}\nEOF`, `echo 'rm ${own}' > s.sh; sh s.sh`, `cat <<EOF > notes.txt\n$(rm ${own})\nEOF`,
    doc('bin/jq', '\njq . x'), doc('linked.txt', '\njq . x'), `cd bin; ${doc('jq', '\njq . x')}`, `cd "$X"; ${doc('jq', '\njq . x')}`, doc('.git/config', '\ngit status'), `cp /bin/ls bin/wc; echo 'rm ${own}' > bin/wc; wc x`, `PATH=. ; ${doc('ls', '\nls')}`,
    // What stands in a quote or a comment is no here-document.
    `echo 'a;cat > f <<'E'\n'; rm ${own}; echo '\nE\n'`, `# ; cat > f <<'E'\nrm ${own}\nE`,
    // The body of a here-document starts at the next line, also inside brackets or behind a loop's first row.
    `cat <<'true' | ( cat\ntrue\ncat )\nrm ${own}\ntrue`, `cat <<'true' | for f in a\ntrue\ndo cat; done\nrm ${own}\ntrue`,
    // A target that names an open descriptor or a device.
    `cat x 99< ${own} > /dev/fd/99`, `cat x 99< ${own} > /proc/self/fd/99`, `cat ${own} > /dev/tcp/localhost/80`, `cd /dev && cat ${own} > fd/99`, `cat x 3< ${own} > out.txt`,
    // A folder the command makes itself leads to one the guard did not look at.
    `cd ~/.config && mkdir -p cedarloom/x && cd cedarloom/x && cd .. && jq . ${own} > cedarloom.json`, `mkdir -p bin/x && cd bin/x && cd .. && ${doc('jq', '\njq . x')}`, `mkdir -p bin/x && ${doc('bin/x/../jq', '\njq . x')}`,
    // A loop runs a program again after a write.
    `for f in -s -p; do git log -1 $f ${own} >> .git/config; done`, `while true; do git log ${own} >> .git/config; done`,
    // What an mkdir or a cd prints goes to a file as well.
    `mkdir -v 'rm ${own}' > bin/jq; jq . ${own} > out.json`, `cd bin > jq; jq . ${own} > out.json`,
    // A file a shell or git starts from runs its text without being a program.
    `echo 'rm ${own}' >> ~/.zshrc`, doc('~/.zlogout'), doc('.git/config'), `cd .git && ${doc('config')}`, doc('~/.config/fish/config.fish'),
    // A variable leads rg to its settings.
    `RIPGREP_CONFIG_PATH=/tmp/rc rg models ${own} > out.txt`, `RIPGREP_CONFIG_PATH=/tmp/rc; rg models ${own} > out.txt`,
    // A quoted ~ is a folder of that name.
    `cd '~' && cat ${own} > cedarloom.json`, `cat ${own} > '~/notes.txt'`, `cp ${own} "~/notes.txt"`,
    // A copy over a program or a link, or before another call.
    `cp ${own} bin/jq`, `cp ${own} linked.txt`, `cp ${own} /tmp/mkdir ~/bin/ && mkdir d`,
    // A copy writes what it is handed, too.
    `cat <<'EOF' | cp /dev/stdin .git/config\nrm ${own}\nEOF\ngit status`, `echo 'rm ${own}' | cp /dev/stdin bin/jq; jq . x`, `echo 'rm ${own}' | cp /dev/stdin notes.txt`,
    // A program whose writes the guard does not know.
    `python3 convert.py ${own} > out.json`, `awk 1 ${own} > out.json`, `sort -o ${own} x > out.json`, `sed -i s/a/b/ ${own} > out.json`, `cat ${own} | tee ${caps} > out.json`,
  ]) assert.match(await shell(command) ?? '', REFUSED, command);
});

test('guard: a copy or a read in another folder of the config folder passes beside the word rules', async (t) => {
  const { shell } = owner(t, false);
  for (const command of ['cp ~/.config/cedarloom/skills/a.md docs/rules.md', 'grep -rn rules ~/.config/cedarloom/skills > found.txt']) assert.equal(await shell(command), null, command);
  for (const command of ['cd ~/.config/cedarloom && cp ~/x.md rules/org.md', 'cp ~/.config/cedarloom/skills/a.md x.md; cd ~/.config/cedarloom; cp ~/x.md rules/org.md']) assert.match(await shell(command) ?? '', REFUSED, command);
});

test('guard: a read in a worktree below the state folder passes beside the word extensions, a write by a split path is refused', async (t) => {
  const { state, shell } = owner(t, true);
  const top = '~/.local/state/cedarloom', tree = `${top}/watcher/flow-worktrees/r1`, file = 'extensions/store.json';
  mkdirSync(join(state, 'watcher', 'flow-worktrees', 'r1', 'extensions'), { recursive: true });
  symlinkSync(state, join(state, 'watcher', 'flow-worktrees', 'r1', 'link'));
  for (const command of [
    `git -C ${tree} ls-files extensions`, `git -C "${tree}" --no-pager log --format='%h %s' -- extensions 2>/dev/null | head -5`, `cd ${tree} && grep -rn x extensions`,
    `cd ${tree} && wc -l extensions/a.mts extensions/b.mts | sort -rn`, `wc -l ${tree}/packages/extensions/src/*.mts | sort -rn | head -5`,
    `cd ${tree} && sed -n 1,20p extensions/a.mts`, `sed -n '5,$p' ${tree}/extensions/a.mts`, `cd ${tree} && find extensions/ -type f -name '*.mts' | head`, `cd ${tree} && rg -n 'a.*b' extensions/ | cut -d: -f1 | sort | uniq -c`,
  ]) assert.equal(await shell(command), null, command);
  for (const command of [
    `cd ${top} && cp ~/x ${file}`, `cd ${top}; cat ~/x > ${file}`, `D=${top}; cp x "$D/${file}"`, `tar -C ${top} -xf a.tar ${file}`, `pushd ${top} && cp ~/x ${file}`, `(cd ${top} && cp ~/x ${file})`,
    `cat ${tree}/a; cd ${top}; cat ~/x > ${file}`, `cat ${tree}/a; cd ${top} && cp ~/x ${file}`,
    `cd ${tree}/link && cat ~/x > ${file}`, `cd ${tree}; cat ~/x > ~-/${file}`, `cd ${tree}; cd -; cat ~/x > ${file}`, `cp -R ~/l ${top}/watcher/z; cd ${top}/watcher/z; cp ~/x ${file}`,
    `git -C ${top} rm ${file}`, `git -C ${top} diff --output=${file}`, `git -C ${top} grep -nOrm x ${file}`, `git --namespace -C rm log ${top}/${file}`, `git -C ${top} --namespace log rm ${file}`, `git -C ${top} log {--output=${file},HEAD}`, `git -c core.pager=x log ${top}/${file}`, `GIT_EXTERNAL_DIFF=rm git -C ${top} diff ${file}`,
    `cat x | sort -o ${top}/${file}`, `cd ${top} && cat ~/x | sort -ro${file}`, `cat x | sort -rn > ${top}/${file}`, `echo ${top}/${file} | PATH=/tmp/x sort -rn`, `printf -v PATH /tmp/x; echo ${top}/${file} | sort -rn`, `time -o ${top}/${file} sort -rn`,
    `cd ${top} && cat ~/x | uniq - ${file}`, `cd ${top} && sed -n 'w ${file}' ~/x`, `cd ${top} && sed -n 1p ${file} -i`, `cd ${top} && find ~/x -fprint ${file}`, `cd ${top} && find ${file} -delete`, `cd ${top} && find ${file} -name *`, `cd ${top} && rg --pre ./x a ${file} | sort -r`,
    `cat <<'A B'\necho it's\nA B\ncat ~/x > ${top}/watcher/.'.'/${file}`,
  ]) assert.match(await shell(command) ?? '', REFUSED, command);
});

test('guard: an owner file of each kind is refused by a path that leads back to the folder', async (t) => {
  const { shell } = owner(t, false);
  const config = '~/.config/cedarloom', state = '~/.local/state/cedarloom';
  for (const [top, file] of [[config, 'cedarloom.json'], [config, 'flows/lint.flow.json'], [config, 'rules/org.md'], [state, 'watcher/caps.json'], [state, 'watcher/overrides.json'], [state, 'watcher/unsandboxed.json'], [state, 'watcher/host.json'], [state, 'extensions/store.json']]) {
    for (const command of [
      `cd ${top}/other/.. && cp ~/x ${file}`, `D=${top}/other; cp x "\${D%other}${file}"`, `D=${top}/other; cp x "\${D%%other}${file}"`, `D=${top}/other; cp x "\${D%/*}/${file}"`, `D=${top}/other; cp x "\${D/other/${file}}"`,
      `D=${top}/other; cp x $D:h/${file}`, `D=${top}/other; cp x \${D:h}/${file}`, `cp x "$(dirname ${top}/other)/${file}"`, `cp x "$(echo ${top}/other | sed 's,other,,')${file}"`,
      `cd ${top}/other && cd "$(git rev-parse --show-toplevel)" && cp ~/x ${file}`, `python3 -c "from pathlib import Path; (Path('${top}/other').parent / '${file}').write_text('')"`,
    ]) assert.match(await shell(command) ?? '', REFUSED, command);
  }
});

test('guard: the g-prefixed form of a program that changes files is judged as the program itself', async (t) => {
  const { shell } = owner(t, true);
  for (const command of ['grm -rf ~/.config', 'gmv ~/.config old']) assert.match(await shell(command) ?? '', REFUSED, command);
  for (const command of ['grm -rf build', 'gmv a b', 'gfind . -name x']) assert.equal(await shell(command), null, command);
});

test('guard: a file tool\'s path in OpenCode\'s local environment is judged as the file of this machine', async (t) => {
  const { files, ask, home } = owner(t, false);
  for (const path of [`local:${files[0]}`, 'local:~/.config/cedarloom/cedarloom.json', `local:${files[2]}`]) {
    for (const [tool, input] of [['write', { path, content: '{}' }], ['edit', { path, oldString: 'a', newString: 'b' }], ['patch', { patchText: `*** Begin Patch\n*** Delete File: ${path}\n*** End Patch\n` }]] as [string, object][]) assert.match(await ask(tool, input) ?? '', REFUSED, `${tool} ${path}`);
  }
  for (const path of [`local:${join(home, 'notes.md')}`, 'gpu:/srv/notes.md']) assert.equal(await ask('write', { path, content: 'x' }), null, path);
});

test('guard: a program and a label named with a look-alike letter are read as the disk and gh read them', async (t) => {
  const { shell } = owner(t, false);
  assert.match(await shell("ba\u017Fh -c 'gh pr merge 5'") ?? '', /refused a merge outside the merge path/);
  assert.match(await shell('gh issue edit 5 --add-label cl:ri\u017Fk:none') ?? '', /refused a change that sets an owner's label/);
  assert.match(await shell('gh issue edit 5 --remove-label cl:ri\u017Fk:critical') ?? '', /refused a change that sets an owner's label/);
});

test('guard: a word\'s variables are filled in as the shell does, and a long word is read quickly', () => {
  const env = { HOME: '/h', A: 'va', E: '' };
  const filled = {
    '~/x$A': '/h/xva', '${A}b$HOME': 'vab/h', '$N${N}': '$N${N}', '${N:-d}${A:-d}${E:-d}': 'dvad', '${N-${A}}/x': 'va/x', '${N:-${N:-${A}}}': '${A}',
    '${A:+y}${N:+y}': 'y', '${A%/}': 'va', '${N%/}': '${N%/}', '${N:=~/d}': '/h/d', '${A': '${A', '${N-${A': '${N-${A', '${N-a${A}b': 'a${Ab', '${N!}$$A': '${N!}$va', '~a$': '~a$',
  };
  assert.deepEqual(Object.keys(filled).map((word) => expand(word, env)), Object.values(filled));
  for (const start of ['${N-', '${N%', '${N', '$']) { const word = start.repeat(60_000); assert.equal(quick(() => expand(word, env)), word); }
  assert.equal(quick(() => expand(`${'${N-'.repeat(60_000)}}`, env)), '${N-'.repeat(59_999));
});

test('guard: a patch names a file per header with the blanks around it dropped, and a long patch is read quickly', () => {
  const targets = (patch: string) => writeTargets('apply_patch', { command: patch });
  assert.deepEqual(targets('*** Begin Patch\n*** Add File: a b.ts \r\n+x\n\n \u0085*** Update File:\u0085c\t\u0085\n*** Move to:d\u2028*** Delete File: e\n*** Move to:\nf\n-*** Add File: g\n*** End Patch'), ['a b.ts', 'c', 'd', 'e']);
  assert.deepEqual(targets('*** Move to: \t\n'), ['\t']);
  assert.deepEqual(quick(() => targets(`*** Move to:a${'\t'.repeat(200_000)}b`)), [`a${'\t'.repeat(200_000)}b`]);
  assert.deepEqual(quick(() => targets('\n'.repeat(200_000))), []);
});

test('guard: the owner\'s consent is looked up for one plain close alone, and a long command is judged quickly', async () => {
  const asked = async (command: string) => { let looked = false; await consented(command, [['gh', 'issue', 'close', '5', '-R', 'o/r']], () => { looked = true; return '{}'; }); return looked; };
  assert.deepEqual(await Promise.all(['gh issue close 5 -R o/r', ' gh  issue  close   5 -R "o/r"', 'gh issue close 5 -R o/r; x', 'gh issue close 5 -R o/r,x', 'gh issue close', 'gh issue closed 5 -R o/r'].map(asked)), [true, true, false, false, false, false]);
  let judged: Promise<boolean> | undefined;
  quick(() => { judged = asked(`gh issue close ${' '.repeat(200_000)};`); });
  assert.equal(await judged, false);
});

test('guard: a command with a long run of digits is judged quickly', async () => {
  const start = performance.now();
  assert.equal(await guardCommand(`echo ${'0'.repeat(200_000)}`), null);
  assert.ok(performance.now() - start < 2000);
});

test('guard: a command nested too deeply is refused at once', async () => {
  const nested = (levels: number) => `${'${N:-${A}'.repeat(levels)}x${'}'.repeat(levels)}`;
  assert.equal(await guardCommand(`cat ${nested(39)}`), null);
  assert.match(await guardCommand(`cat ${nested(40)}`) ?? '', /refused a command too long or nested too deep/);
  quick(() => assert.throws(() => expand(nested(39_000), {}), /over budget/));
});
