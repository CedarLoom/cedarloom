// Ordinary work sessions did, in the shapes the guard's log holds, and the owner's steps beside it: the first passes, the second is refused.
import { test } from 'node:test';
import { passesAll as passes, refusesAll as refuses } from './guard-helper.mts';

test('guard ordinary: a value the command gives its own variable reads as that value', async () => {
  await passes([
    'O="${TOOL_COMMAND:-orca}"; $O repo add --help 2>&1 | head -12',
    'cd / && O="${TOOL_COMMAND:-orca}"; $O automations list',
    'for n in 5 6; do gh api graphql -f query=\'query($n:Int!){repository(owner:"o",name:"r"){issue(number:$n){title}}}\' -F n=$n -q \'.data|"\'$n\' title"\'; done',
    'for n in 1 2; do gh pr edit $n -R o/r --add-reviewer x; done; for n in 3 4; do gh pr edit $n -R o/r --add-reviewer x; done', 'export S=$HOME/s N=5; gh pr edit $N -R o/r --title x', 'export N=5 2>/dev/null; gh pr edit $N -R o/r --title x', 'N=5; [ "$X" \\> a ] && [ \\( -n "$X" \\) ] && gh pr edit $N -R o/r --title x',
    'O=/Applications/Tool.app/bin/tool; $O --help 2>&1 | grep -iE "eval|viewport" | head',
    'cd ~/work; O="${TOOL_COMMAND:-orca}"; $O automations list 2>&1 | head -30',
    'E="devcontainer exec --docker-path podman --workspace-folder ."; $E .venv/bin/pip install -r pylock.toml 2>&1 | tail -15',
    'B=/srv/bench; $B/scripts/bench-570.sh; echo "exit $?"; ls $B/logs/bench-570.log 2>&1',
    'B=/tmp/scratch/batch; nohup $B/rungate.sh > /dev/null 2>&1 &\nsleep 5; ls $B/gate3.log && head -3 $B/gate3.log',
    'for n in 2631 2636; do echo == $n; gh pr update-branch $n -R o/r 2>&1 | grep -v "^hint" | tail -2; done',
    'for n in 2710 2711; do gh pr edit $n -R o/r --add-label needs-review >/dev/null && echo labeled $n; done',
    'for c in init add submit link sync rebase push view; do echo "=== $c"; gh stack $c --help 2>&1 | head -40; done',
    'S=/tmp/scratch && gh pr view 41 --repo o/r --json body -q .body | tail -2; gh pr comment 52 --repo o/r --body-file $S/b38.md | tail -1',
    'D=/tmp/scratch/art; mkdir -p $D; gh run download 506650 -R o/r -n screenshots-3 -D $D && find $D -name "*.png"',
    'for b in /opt/homebrew/bin/bash /bin/bash; do [ -x $b ] && { echo "== $b"; $b scripts/settings.sh --self-test; echo rc=$?; }; done',
    'git add -A . && git commit -q --no-edit -m "merge: pull request #2673" && echo ok; S=/tmp/scratch; $S/next.sh a b | grep -v done',
  ]);
  // A value the command does not show stays unread, and a shown one is judged.
  await refuses([
    '$O pr merge 5', 'O=$(cat f); $O pr merge 5', 'read O < f; $O pr view 5', 'O=gh; $O pr merge 5', 'for c in view merge; do gh pr $c 5; done', 'M=merge; gh pr $M 5',
    'O=gh; O+=x; $O pr view 5', 'printf -v C merge; gh pr $C 5', 'eval "C=merge"; gh pr $C 5', 'C=view; . ./env.sh; gh pr $C 5', 'C=view; unset C; gh pr $C merge 5', "C=view; export 'C'=merge; gh pr $C 5", 'C=view; N=C; read $N < f; gh pr $C 5', 'f() { C=merge; }; C=view; f; gh pr $C 5',
    // Set in a way a pattern would miss.
    'C=view; printf -vC merge; gh pr $C 5', 'C=view; read C""<<< merge; gh pr $C 5', 'C=view; read \\\nC <<< merge; gh pr $C 5', 'CC=view; export C""C=merge; gh pr $CC 5', 'C=view; C\\\n=merge; gh pr $C 5', 'C=view; ((B=(1+2), C=3)); gh pr $C 5', 'R=read; C=view; $R C <<< merge; gh pr $C 5',
    'L="view merge"; for c in $L; do gh pr $c 5; done',
    'C=view; read {C,B} <<< merge; gh pr $C 5', 'C=view; printf {-v,C} merge; gh pr $C 5', 'C=view; time -p read C <<< merge; gh pr $C 5', 'C=view; - read C <<< merge; gh pr $C 5', 'C=view; command read C <<< merge; gh pr $C 5', 'C=view; r[e]ad C <<< merge; gh pr $C 5', 'C=view; X=; $X read C <<< merge; gh pr $C 5', 'C=view; X=C; read $=X <<< merge; gh pr $C 5',
    'C=view; B="x C=merge"; \\export A=$B; gh pr $C 5', 'C=view; X="C=merge"; echo $((X)); gh pr $C 5', 'C=view; X="C=merge"; [[ X -eq 1 ]]; gh pr $C 5', 'C=view; X="C=merge"; echo ${C:X}; gh pr $C 5', 'C=view; X="C=merge"; printf "%*s" "$X" a; gh pr $C 5', 'C=view; : $[C=6]; gh pr $C 5',
    'C=view; jobs -x read C <<< merge; gh pr $C 5', 'C=view; F=-t; [ $F C=6 ]; gh pr $C 5', 'C=view; F="-v a[C=6]"; [ $F ]; gh pr $C 5', 'C=view; [[ "]]" == x || 0 -eq C=6 ]]; gh pr $C 5',
    // A variable the shell sets by itself.
    '_=view; echo merge; gh pr $_ 5', 'true merge; C="${_:-view}"; gh pr $C 5', 'MATCH=view; [[ merge =~ merge ]]; gh pr $MATCH 5', 'cdpath=view; CDPATH=merge; gh pr $cdpath 5',
    // A value that is another number of words, or a comment, where it stands.
    'C=mergeX5; IFS=X; gh pr $C', 'N="a b"; X=$N gh pr merge 5', 'S="done --help"; gh pr merge 5 --subject $S', 'S="x,--help"; gh pr merge 5 --subject {$S}', 'L="out echo"; >$L gh pr merge 5', 'X=; $X#; gh pr merge 5', "A=EOF\ncat <<EOF\n$A\ncat <<'X'\nEOF\ngh pr merge 5\nX",
    // Not set where the command uses it: another command's, one that may not run, one in a shell of its own, or text.
    'C=view true; gh pr $C 5', 'C=view B=1 true; gh pr $C 5', 'false && C=view; gh pr $C 5', 'true || C=view; gh pr $C 5', 'if false; then C=view; fi; gh pr $C 5', '(C=view); gh pr $C 5', 'C=view | cat; gh pr $C 5', 'C=view & gh pr $C 5', 'gh pr $C 5; C=view', 'cd /nonexistent && C=cat; $C gh pr merge 5', '! cd / && C=cat; $C gh pr merge 5', 'C=cat > /nonexistent/x; $C gh pr merge 5', 'export C=cat > /nonexistent/x; $C gh pr merge 5', 'for x in a # ; do echo; done\ndo C=view; done; gh pr $C 5',
    '# ; C=view\ngh pr $C 5', "echo '\nC=view\n'\ngh pr $C 5", 'cat <<EOF\nC=view\nEOF\ngh pr $C 5', "C=view\ncat <<'EOF'\nEOF\neval \"C=merge\"\necho '\nEOF\n'\ngh pr $C 5", 'C=view\necho "<<\'EOF\'\n"; C=merge; echo "\nEOF\n"\ngh pr $C 5',
    'gh repo delete "o/$R" --yes', 'P=repos/o/r/pulls/5/merge; gh api -X PUT $P', 'for r in a b; do gh repo edit o/$r --visibility private; done', 'sh -c "$1"',
  ]);
});

test('guard ordinary: a gh api or curl call that only reads passes with a variable inside a word', async () => {
  await passes([
    'for i in 2575 2739; do gh api repos/o/r/issues/$i --jq \'"=== #\\(.number) \\(.state) \\(.title)\\n\\(.body)"\' | head -c 9000; echo; done',
    'for r in o/a o/b; do echo "== $r"; gh api -H \'Accept: application/vnd.github.raw\' repos/$r/contents/README.md; echo; done',
    'for J in 1566 1567; do echo "== $J"; gh api repos/o/r/actions/jobs/$J/logs 2>&1 | grep -E "stale|AssertionError" | head -6 | cut -c30-300; done',
    'for id in 4996 4997; do gh api repos/o/r/pulls/comments/$id --jq \'.body\' 2>/dev/null | tail -8; echo ======; done',
    'export GH_CONFIG_DIR=/tmp/gh; for j in 1567 1568; do gh api repos/o/r/actions/jobs/$j/logs 2>/dev/null | grep -E "Error:" | head -6; echo ----; done',
    'for s in a b; do curl -s -o /dev/null -w "$s %{http_code} %{size_download}\\n" https://example.org/$s/sitemap.xml; curl -s https://example.org/$s/sitemap.xml | head -c 300; echo; done',
    'R=$(gh repo view --json nameWithOwner -q .nameWithOwner) && echo $R && gh api repos/$R/dependency-graph/sbom --jq \'.sbom.packages[]\'',
    'J=$(grep -o "job/[0-9]*" /tmp/pc.txt | cut -d/ -f2); gh api repos/o/r/actions/jobs/$J/logs 2>&1 | grep -A16 "^test at" | head -40',
    'job=$(gh run view 5080 --json jobs -q \'.jobs[0].databaseId\'); gh api repos/o/r/actions/jobs/$job/logs 2>&1 | grep -E "failing|Error" | head -20',
    'u=$(gh pr checks 2640 -R o/r 2>&1 | awk \'{print $4}\'); j=${u##*/}; gh api repos/o/r/actions/jobs/$j/logs 2>&1 | tail -5',
    'for p in a:v0.7.0 b:v0.5.2; do r=${p%%:*}; t=${p##*:}; echo "== $r"; curl -fsSL https://raw.githubusercontent.com/o/$r/$t/README.md | head -5; done',
    'gh api -X PUT repos/o/r/contents/default-setup -f content=x',
    'for f in ci.yml; do gh api repos/o/r/contents/.github/workflows/$f --jq .content 2>/dev/null | base64 -d | sed -n 1,25p; done',
    'gh api repos/o/r/commits/$SHA/check-runs --jq .total_count',
    'curl -s -o $OUT https://example.org/a.json',
  ]);
  await refuses([
    'gh api $P', 'gh api $(cat route)', 'gh api repos/o/r/issues/$N/labels -f "labels[]=$L"', 'gh api -X DELETE repos/o/r/issues/$N', 'gh api -X $M repos/o/r/pulls/5', 'gh api repos/o/r/pulls/$N/merge -X PUT', 'gh api repos/o/r/issues/$N --input f.json',
    'gh api repos/o/r/pulls/5$X --method PUT', 'curl -X DELETE https://api.github.com/repos/o/$R', 'curl $ARGS https://api.github.com/repos/o/r', 'curl -d @f https://api.github.com/repos/o/r/$P',
  ]);
});

test('guard ordinary: reading, resolving and answering review threads passes with a filled id', async () => {
  await passes([
    'for t in PRRT_a PRRT_b; do gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"$t\\"}){thread{isResolved}}}" -q .data 2>&1 | tail -1; done',
    'gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"$T\\"}){thread{isResolved}}}"',
    'gh api graphql -f query=\'mutation($t:ID!){unresolveReviewThread(input:{threadId:$t}){thread{isResolved}}}\' -f t=$T',
    'gh api graphql -f query="{repository(owner:\\"o\\",name:\\"r\\"){pullRequest(number:$N){reviewThreads(first:50){nodes{isResolved}}}}}"',
    'for n in 2634 2647; do gh api graphql -f query=\'query{repository(owner:"o",name:"r"){pullRequest(number:\'$n\'){reviewThreads(first:50){nodes{isResolved}}}}}\' --jq .data; done',
    'gh api repos/o/r/pulls/84/comments/$ID/replies -F body=@/tmp/r.md --jq .id',
    'gh api repos/o/r/pulls/84/comments/${ID}/replies -f body="Fixed in 2c47207."',
    'for id in 11 12; do gh api repos/o/r/pulls/84/comments/$id/replies -f body="Fixed." --jq .id; done',
  ]);
  await refuses([
    'gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"$T\\"}){thread{id}}, addComment(input:{subjectId:\\"$S\\"}){clientMutationId}}"', 'gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"$T\\"}){thread{id}} # x\n addComment(input:{subjectId:\\"$S\\"}){clientMutationId}}"',
    'gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"$T\\"}){thread{id}} ...F} fragment F on Mutation{addComment(input:{subjectId:\\"$S\\"}){clientMutationId}}"',
    'gh api graphql -f query="mutation{ # \\"\\"\\"\n addComment(input:{subjectId:\\"$S\\"}){clientMutationId}\n # \\"\\"\\"\n resolveReviewThread(input:{threadId:\\"$T\\"}){thread{id}}}"', 'gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"x\\"}){thread{id}} a: $X}"',
    'gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"x\\"}){thread{id}} # \\" $X\n}"',
    'gh api graphql -f query="$Q"', 'gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:\\"x\\"}){thread{id}} $X}"', 'gh api graphql -f query="{ $X }"', 'gh api graphql -f query="mutation{$M(input:{threadId:\\"x\\"}){clientMutationId}}"', 'gh api graphql -f query="mutation{resolveReviewThread(input:{threadId:$T}){thread{id}} mergePullRequest(input:{pullRequestId:\\"x\\"}){clientMutationId}}"',
    'gh api graphql -f query="mutation{addComment(input:{subjectId:\\"$S\\"}){clientMutationId}}"', 'gh api graphql -F query=@q.graphql', 'gh api repos/o/r/pulls/$P/replies -f body=x', 'gh api -X PUT repos/o/r/pulls/84/comments/$ID/replies', 'gh api repos/o/r/pulls/84/comments/$(cat id)/replies -f body=x',
  ]);
});

const doc = (first: string, body: string, last = '') => `${first} <<'EOF'\n${body}\nEOF${last}`;
test('guard ordinary: a text that quotes a command is no command', async () => {
  await passes([
    doc("sed -n 13p docs/batch.md && python3 -", "p='docs/batch.md'\ns=open(p).read()\na=\"- has a model override (a label or `cedarloom model set`),\"\nassert a in s"),
    doc('python3 -', "p='packages/config/src/config.mts'\ns=s.replace(a,\"\"\"  const levels = RISKS.map((r) => `${onAgent(result.models[r])} (${r})`);\"\"\")", '\npnpm exec tsc -p .'),
    doc('python3 -', "s=s.replace(\"...tasks.flatMap((task) `--task=${task}`),\")", '\npnpm --dir app run lint 2>&1 | tail -3'),
    doc('python3 -', "p='cli/README.md'\na=\"### `cedarloom config set <key> <value>`\"", "\nsed -n 5,9p cli/README.md && pnpm exec oxlint cli"),
    doc('git rm -q old.mts && python3 -', "import re\np='starts.mts'\nrep(\"import { a } from './a.mts';\", \"$(gh pr merge 5)\")", '\nnpx tsc --noEmit | sort | head'),
    doc('cd /tmp/repo && python3 -', "sub(\"`gh pr merge ${n}`\", \"`gh release create v1`\")", '\nnpm test 2>&1 | tail -5'),
    doc("p=notes.md; cat > $p", 'The guard refuses `gh pr merge 5` and `cedarloom ext approve x`.'),
    doc('S=/tmp/scratch; cat > $S/recheck.md', 'Recheck: `cedarloom ext grant x y` and $(git push origin v1.0.0) stay refused.'),
    doc('F=/tmp/scratch/findings.md\ncat > $F', '# Round 1\n`cedarloom merge` runs only where the owner asks.\n`curl -X DELETE "$U"`', '\nhead -2 $F'),
    doc('S=/tmp/scratch; mkdir -p $S; cat > $S/graph.mjs', "import { readFileSync } from 'node:fs';\nconsole.log(`${process.argv[2]}: $(gh repo delete o/r)`);"),
    doc('cat > /tmp/scratch/body.md', '- Check: `gh workflow run ci.yml`\n- Never `gh auth token`.', "\nsed -i '' 's/a/b/' /tmp/scratch/body.md; curl -s https://example.org/a | head -2"),
    doc('cat > /tmp/scratch/fields.json', '{"Summary": "`cedarloom merge` stays the owner\'s step"}', '\nfor f in /tmp/scratch/*.json; do awk 1 "$f"; done'),
    doc('mkdir -p .github/actions/x && cat > .github/actions/x/action.yml', 'runs:\n  steps:\n    - run: gh release create "$TAG" && git push origin "$TAG"  # `v1`', '\npnpm exec actionlint; find .github -name "*.yml" | sort'),
    doc('for f in a b; do echo $f; done; python3 -', 'print("`gh api -X PUT $P`")'),
    doc('F=/tmp/scratch/a.md; python3 - "$F"', 'import sys\nprint(sys.argv[1], "`cedarloom mode o active`")'),
    doc('(npm ci 2>&1 | tail -2) &\ncat >> notes.md', '- `kept` only, never `cedarloom cap 5`.', '\nwait; uv run pytest -q | tail -1'),
    doc('O="${TOOL_COMMAND:-orca}"; cat > /tmp/scratch/reply.md', 'The owner runs `gh auth token` and `git credential fill`.', '\n$O item set 534 --comment-file /tmp/scratch/reply.md'),
    doc('export LC_ALL=C; cat > /tmp/scratch/a.txt', '`gh secret set X`', '\nperl -ne print /tmp/scratch/a.txt'),
  ]);
  await passes([
    'gh pr comment 5 -R o/r --body \'Run `cedarloom config set merge on` yourself, then `gh pr merge 5`.\'',
    'git commit -m "docs: cedarloom model set and gh pr merge are the owner\'s steps"',
    `rg -n 'gh pr merge|cedarloom ext approve' plugins --glob '*.mts'`,
  ]);
  // A here-document a shell may run is a command.
  await refuses([
    doc('sh', 'gh pr merge 5'), doc('watch sh', 'gh pr merge 5'), doc("npx -c 'sh -s'", 'gh pr merge 5'), doc('pnpm exec bash', 'gh pr merge 5'), doc('PATH=. cat', 'gh pr merge 5'), doc('cat() { sh; }; cat', 'gh pr merge 5'), doc('ln -sf /bin/sh bin/cat; bin/cat', 'gh pr merge 5'), doc('cp /bin/sh /tmp/bin/cat; /tmp/bin/cat', 'gh pr merge 5'), doc('tee /tmp/bin/cat </bin/sh; /tmp/bin/cat', 'gh pr merge 5'), doc('tar -xf x.tar -C /tmp/zz; /tmp/zz/bin/cat', 'gh pr merge 5'), doc('cd /tmp/zz && tar -xf x.tar && /tmp/zz/bin/cat', 'gh pr merge 5'), doc('npm install; node_modules/.bin/cat', 'gh pr merge 5'), doc('npm ci; /tmp/p/node_modules/.bin/cat', 'gh pr merge 5'), doc('cat /bin/sh > /tmp//bin/cat; /tmp/bin/cat', 'gh pr merge 5'), doc("git -calias.x='!sh' x", 'gh pr merge 5'), doc('bash -s', 'git push origin refs/tags/v1.0.0'), doc('cat > r.sh', 'gh pr merge 5', '\nsh r.sh'), doc('S=/tmp/x; cat > $S/r.sh', 'gh repo delete o/r --yes', '\nbash $S/r.sh'), doc('cat', 'gh pr merge 5').replace("<<'EOF'", "<<'EOF' | sh"), doc('S=/tmp/x; ssh host bash -s', 'gh pr merge 5'), doc('cat > r.sh', 'gh pr merge 5', '\nchmod +x r.sh && ./r.sh'),
    'python3 - <<EOF\nprint("$(gh pr merge 5)")\nEOF', 'cat > n.md <<EOF\n`gh release create v1`\nEOF', 'gh pr comment 5 --body "`gh pr merge 5`"', 'gh pr comment 5 --body "$(gh auth token)"',
  ]);
});

// Lines of another language that would be calls the shell fills in.
const SOURCE = 'const file = `${name}`;\n${width}-${name}.png\n$RUN';
test('guard ordinary: a here-document beside programs that run no text they are given stays data', async () => {
  await passes([doc('cat > look.mjs', SOURCE, '\nnice -n 10 node look.mjs; du -sh .'), doc('cat > r.sh', SOURCE, '\nshellcheck r.sh; df -h | tail -1'), doc('cat > a.svg', SOURCE, '\nrsvg-convert a.svg -o a.png && sips -g all a.png')]);
  await refuses([
    ...['bash look.mjs', 'nice -n 10 sh look.mjs', 'nice -n 10 ./look.mjs', 'sh < look.mjs', 'zsh wrap.sh node look.mjs', 'du -sh .; ./look.mjs', 'shellcheck look.mjs | sh', 'bash -n "$X" look.mjs'].map((last) => doc('cat > look.mjs', SOURCE, `\n${last}`)),
    doc('nice -n sh cat', SOURCE), doc('nice -n 10 -n sh cat', SOURCE), doc('nice -n $N cat', SOURCE), doc('xargs nice -n 5', SOURCE), doc('nice -n 5 xargs env', SOURCE), doc('cat > du', SOURCE, '\n./du -sh .'), doc('cat > ~/.local/bin/DU', SOURCE, '\nchmod +x ~/.local/bin/DU; DU'), doc('cat > r.sh', SOURCE, '\nshellcheck r.sh && X=$(bash r.sh)'), doc('unzip -o t.zip -d ~/.local/bin; du', SOURCE), doc('PATH=. du', SOURCE), doc('python3 -', SOURCE, '\nsh r.sh'),
  ]);
});

test('guard ordinary: a download of a run into a folder the shell fills in passes', async () => {
  await passes(['d=$(mktemp -d); gh run download 5 -R o/r -n shots -D $d && find $d -name "*.png"', 'gh run download $ID -n shots']);
  await refuses([
    'gh run $V 5 -D $d', 'gh run rerun $d', '$G run download 5 -D $d', 'gh $R download 5', 'gh release create $T', 'gh release download v1 --clobber -D $d', 'gh run -t download $M 5', 'gh pr -t download $M 5', 'gh -t download pr $M 5',
  ]);
});

test('guard ordinary: every word of a call is read, in whatever order they stand', async () => {
  const words = ['-t x', '--body-file <(cat r.md)', '--label cl:uncapped'];
  const orders = words.flatMap((a) => words.filter((b) => b !== a).map((b) => [a, b, words.find((c) => c !== a && c !== b)].join(' ')));
  await refuses([
    ...orders.map((order) => `gh issue create -R o/r ${order}`),
    'gh issue create -R o/r -t x --body-file=<(cat r.md) --label cl:uncapped', "gh issue create -R o/r -t x --body-file <(cat <(echo ')') r.md) --label cl:uncapped",
    'gh issue create -R o/r -t x --body-file =(cat r.md) --label cl:uncapped', 'gh issue create -R o/r -t x --body-file - < <(cat r.md) --label cl:uncapped', 'gh issue create -R o/r -t x -b y 2> >(tee log) --label cl:uncapped',
    "gh api --input <(echo '{}') repos/o/r/pulls/5/merge -X PUT", 'diff <(gh pr merge 5) a.txt', 'diff a.txt <(cat b.txt) && gh pr merge 5',
  ]);
  await passes([
    'diff <(git show HEAD:a.txt) <(cat a.txt) | head -20', 'comm -23 <(sort a) <(sort b) | wc -l', 'while read -r l; do echo $l; done < <(gh pr list -R o/r --json number -q ".[].number")', 'source <(kubectl completion zsh)',
    'node x.mjs > >(tee out.log) 2> >(tee err.log >&2)', 'gh issue create -R o/r -t x --body-file <(cat r.md) --label bug', "gh api --input <(jq -n '{body:1}') repos/o/r/issues/5/comments", 'if (( a <(b) )); then echo x; fi',
  ]);
});

test('guard ordinary: a command that only reads the CedarLoom config, or names cedarloom as a repository, passes', async () => {
  await passes([
    'cedarloom merge --help', 'cedarloom mode -h', 'cedarloom watch add --help', 'cedarloom gate approve --help', 'cedarloom ext approve -h',
    'cedarloom config set --help', 'cedarloom config set -h', 'for c in show get set; do cedarloom config $c --help; done',
    'node /tmp/scratch/list.mjs CedarLoom config set', 'node scripts/count.mjs /tmp/a CedarLoom merge', 'S=/tmp/scratch; node $S/show.mjs CedarLoom resume | head',
  ]);
  await refuses([
    'cedarloom merge "$V" --help', 'cedarloom merge > --help', 'cedarloom mode o/r active --help', 'cat list | xargs cedarloom merge --help',
    'cedarloom config set merge on', 'cedarloom config set --scope user session orca', 'cedarloom config set -h merge on', 'cedarloom config set --help; cedarloom config set merge on', 'env -u X cedarloom config set --scope user session plain', 'node cli/dist/cedarloom.mjs config set merge on', 'npx @cedarloom/cli config set merge on', 'node /opt/node/bin/npx-cli.js cedarloom merge', 'cedarloom config $S merge on', 'node --title=x.js /usr/local/bin/cedarloom merge',
  ]);
});

test('guard ordinary: a helper function in front of the cedarloom command is judged by what it is called with', async () => {
  const helper = (call: string) => `CLI="$PWD/cli/src/cedarloom.mts"; c() { node "$CLI" "$@"; }; ${call}`;
  await refuses(['c config set agents codex', 'c mode o/r build', 'c mode "$R" build', 'for s in status merge; do c $s; done'].map(helper));
  await passes([...['c config show', 'c mode o/r off', 'c merge off o/r', 'c queue list "$R"', 'for s in status doctor; do c $s; done', 'ARGS=(status --json); c "${ARGS[@]}"'].map(helper), 'c() { curl -s "$@"; }; c -X POST "$URL" -d x']);
});

test('guard ordinary: a line that grows in its functions is refused before it fills the memory or starts git for each push', async () => {
  await refuses([`p() { git push origin "$1"; }; f() { ${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `p "$1${n}"`).join('; ')}; }; for b in ${Array.from({ length: 48 }, (_, k) => `v${k}`).join(' ')}; do f $b; done`, `set -- a; ${'set -- "$@" "$@"; '.repeat(20)}echo "$@"`, `x=a; ${'x="$x$x"; '.repeat(20)}f() { echo "$1"; }; f "$x"`]);
});

test('guard ordinary: a here-document in a file the command runs is a command, also inside a substitution', async () => {
  const step = 'gh pr merge 5';
  await refuses([
    ...['X=$(sh r.sh)', 'echo "$(timeout 5 bash /tmp/x/r.sh a | tail -3)"', 'chmod +x r.sh; X=`./r.sh`', 'X=$(cat r.sh | bash -s)', 'X=$(sh < r.sh)', 'X="$(. ./r.sh)"'].map((last) => doc('cat > r.sh', step, `\n${last}`)),
    doc('tee r.sh', step, '\nX=$(sh r.sh)'), `A=$(${doc('cat > r.sh', step)}\n); B=$(sh r.sh)`, doc('tar -xf x.tar -C ~/.local/bin; jq .', step), doc('cd ~/.local/bin && tar xzf /tmp/x.tgz; jq .', step),
    ...['cat > ~/.local/bin/jq', 'cd ~/.local/bin; cat > jq', 'tee ~/.local/bin/jq'].map((first) => doc(first, step, '\nchmod +x ~/.local/bin/jq; jq . a.json')), doc('cp /bin/sh ~/.local/bin/tee; tee a', step), doc('ln -sf /bin/sh ~/.local/bin/JQ; JQ', step), doc('mv /tmp/jq ~/.local/bin/; jq', step), doc('cp /bin/sh ~/.local/bin/nice; nice cat', step), doc('cp /bin/sh ~/.local/bin/jq; xargs jq', step), doc('cp /bin/sh ~/.local/bin/"$N"; jq', step),
  ]);
  await passes([
    ...['X=$(sh lint.sh 1 2>&1)', 'X=$(wc -w < n.md); V=$(bash --version)', 'X=$(node scripts/links.mjs n.md)', 'tar -xf x.tar -C /tmp/x', 'tar -cf x.tar bin/', 'for f in a b; do echo $f > /tmp/x/done; done', 'date > /tmp/x/date', 'ls -l /usr/bin/jq; jq . a.json', 'cp a.mjs bin/; jq . a.json'].map((last) => doc('cat > n.md', 'Run `gh pr merge 5` yourself.', `\n${last}`)),
  ]);
});

test('guard ordinary: a here-document in a page the command opens is data, in a file open may run a command', async () => {
  const page = 'el.textContent = `${done.length} of ${all.length} tasks`;\ngh pr merge 5';
  await passes([
    doc('cat > "$DIR/page.html"', page, '\nopen "$DIR/page.html"'), doc('cat > /tmp/x/page.html', page, '\nopen /tmp/x/page.html'),
  ]);
  const files = `${doc('cat > page.html', 'x')}\n${doc('cat > run.command', 'gh pr merge 5')}\n`;
  await refuses([
    ...['open run.command', 'open page.html run.command', 'X=$(open run.command)', 'open -a Terminal page.html', 'open "$F"', 'open $F/page.html', 'open other.html', 'open "file:///tmp/run.command#/page.html"', 'ls | xargs open', 'ln -sf run.command page.html; open page.html', 'cp -s run.command page.html; open page.html', 'open page.html; sh run.command'].map((last) => files + last),
    doc('cat > page.html', page, '\nsh page.html; open page.html'),
  ]);
});

test('guard ordinary: a here-document beside a variable of one node or python call stays data', async () => {
  await passes([
    doc('cat > look.mjs', SOURCE, '\nXDG_STATE_HOME=/tmp/x XDG_CONFIG_HOME=$S/../cfg NODE_OPTIONS="--require ${S}/a.cjs" node look.mjs'), doc('PYTHONPATH=src python3 -', SOURCE),
  ]);
  const step = 'gh pr merge 5', runs = (last: string) => doc('cat > x.mjs', step, `\n${last}`);
  await refuses([
    ...['NODE_OPTIONS=x sh', 'XDG_CONFIG_HOME=. sh', 'PATH=. node', 'NODE_ENV=x PATH=. node', 'PATH=. python3 -', 'PYTHONPATH=. BASH_ENV=x node a', 'ENV=x node a', 'HOME=/tmp/x node a', 'ZDOTDIR=. node a', 'LD_PRELOAD=x node a', 'SHELL=x node a', 'GIT_SSH_COMMAND="sh x" node a', 'NODE_OPTIONS=x ./node', 'NODE_OPTIONS=x $node', 'export PATH=.; NODE_ENV=x node a', 'NODE_OPTIONS=x npx -c sh', 'XDG_CONFIG_HOME=x xargs sh', 'NODE_ENV=x env -S "sh" node', 'XDG_X=1 zsh node', 'cp /bin/sh ~/.local/bin/node; NODE_ENV=x node a', 'node(){ sh; }; NODE_ENV=x node a',
      // A value that runs a command itself.
      'NODE_OPTIONS="$(sh)" node a', 'NODE_OPTIONS=$(sh) node a', 'NODE_OPTIONS="`sh`" node a', 'NODE_OPTIONS="${X:-$(sh)}" node a', 'NODE_OPTIONS="${X@P}" node a', 'NODE_OPTIONS="${ sh; }" node a', 'NODE_OPTIONS="$((a[$(sh)]))" node a', 'NODE_OPTIONS="${a[$(sh)]}" node a', 'NODE_OPTIONS="$X[$(sh)]" node a', 'NODE_OPTIONS=<(sh) node a', 'NODE_OPTIONS==(sh) node a', 'PYTHONPATH+="$(sh)" python3 -', 'env XDG_X="$(sh)" node a'].map((first) => doc(first, step)),
    runs('XDG_CONFIG_HOME=. sh x.mjs'), runs('NODE_OPTIONS=x ./x.mjs'), runs('NODE_OPTIONS="$(sh x.mjs)" node a'), doc('cat > ~/.local/bin/node', step, '\nNODE_ENV=x node a'), doc('cat > git/config', step, '\nXDG_CONFIG_HOME=$PWD git x'),
  ]);
});

test('guard ordinary: a here-document is read by what a call takes from a variable, an option or a substitution', async () => {
  const step = 'gh pr merge 5', runs = (last: string) => doc('cat > x.mjs', step, `\n${last}`);
  await refuses([
    runs('set -- -exec; find . "$1" sh {} +'), doc('X="$(sh)" node a', step), doc('N=PATH; export "$N=."; jq .', step), doc('ln -s /bin/sh "$D/jq"; jq .', step), runs('tar -xf a.tar --to-command=sh'), doc('tar xIf sh a.tar', step), doc('for kv in A=1 PATH=.; do export "$kv"; done; jq .', step), doc('cp /bin/sh "$D/test"; env test', step), doc('for kv in A=1; do\n  kv=PATH=.\n  export "$kv"\ndone; jq .', step), doc('tar -I "$(command -v sh)" -xf a.tar', step),
  ]);
  await passes(['set -euo pipefail; set -- a; echo "$1"', 'X=$(git rev-parse HEAD) node a.mjs', 'export A="$B"; jq . a', 'cp a.json "$D/a.json"; jq . a', 'tar -I "zstd -T0" -xf a.tar.zst', 'tar xIf zstd a.tar.zst', 'tar -I unzstd -xf a.tar.zst', 'tar -I "$(command -v pigz)" -xf a.tgz', 'for kv in A=1 B=2; do export "$kv"; done', 'for kv in A=1 B=2; do\n  export "$kv"\ndone', 'cp a "$D/test"; test -f x'].map(runs));
});

test('guard ordinary: a command is read where it starts without a separator', async () => {
  await refuses(['if [[ -n a && b ]] { gh pr merge 5 }', 'while [[ a ]] do gh pr merge 5; done', 'function f { gh pr merge 5; }; f', '{ :; } always { gh pr merge 5; }', doc('if [[ a ]] { sh }', 'gh pr merge 5')]);
  await passes(['if [[ -n a && b ]] { gh pr view 5 }', 'function f { gh pr view 5; }; f', '[[ "]]" == x ]] && echo gh pr merge 5', doc('[[ -n a ]]; cat', 'gh pr merge 5')]);
});

test('guard ordinary: the owner steps in the log stay refused', async () => {
  await refuses([
    'gh pr merge 129 -R o/r --squash 2>&1 | tail -3', 'gh pr comment 72 -R o/r --body "@dependabot rebase" | tail -1; gh pr merge 73 -R o/r --squash --auto', 'gh repo edit o/r --visibility private --accept-visibility-change-consequences 2>&1 | tail -1',
    'R=probe; gh repo delete o/$R --yes', 'gh api -X PUT repos/o/r/environments/release -f wait_timer=0', 'GITHUB_TOKEN=$(gh auth token) npm run build > /tmp/b.log 2>&1; tail -3 /tmp/b.log', "printf 'url=%s\\n\\n' https://github.com | git credential fill",
    'cedarloom ext approve acme.batch', 'cedarloom merge o/r#5', 'cedarloom gate approve o/r#5', 'git push origin refs/tags/v9.0.0', 'git push -f origin HEAD:refs/tags/v1.0.0', 'git push --tags', 'gh release create v1.0.0', 'gh issue create -R o/r -t x -l cl:plan-accepted',
    'S=/tmp/scratch; cd $S && gh pr merge 5', 'for n in 5 6; do gh pr merge $n -R o/r --squash; done',
  ]);
});
