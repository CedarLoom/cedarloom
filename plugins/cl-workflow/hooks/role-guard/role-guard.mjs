// PreToolUse hook for Bash, Monitor and PowerShell: a session that does not run as the coordinator (CEDARLOOM_ROLE=coordinator),
// and every subagent, may not merge, release, push tags or to the default branch, change repository settings or security,
// use gh auth, write git config, use git stash or start a session in bare mode, which runs no hooks. The bot roles take narrower
// rules (BOTS), any other value of the role, empty included, runs and writes nothing, and no role, the coordinator included, merges
// with --admin or commits with --no-verify.
// It stops a session that forgets its role, not one that works around it (variables, aliases, scripts, another tool):
// the boundary is a gh token without those rights.
// For Write, Edit, MultiEdit and NotebookEdit too: an answer in the local question queue counts as the owner's, so every session, the
// coordinator's included, may only write there or reach it in a command (a word, a redirection or a cd, read from the session folder)
// after /cl-workflow:away off set the answer flag in that session (ask.mjs: an expansion whose input shows no unattended session);
// no session writes the window files that record that or starts a session with that command.
import { spawnSync } from 'node:child_process';
import { closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { ansiC } from '../ansi-c-quote.mjs';
import { answerFlag, windowFile } from '../ask/window-file.mjs';
import { gitProgram } from '../git-program.mjs';
// The local question queue in any folder, as a folder and the folder inside it.
const QUEUE = ['.cedarloom', 'questions'];
const EDITS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
// The path fields of the edit tools: Write, Edit and MultiEdit carry file_path, NotebookEdit notebook_path.
const EDIT_PATHS = ['file_path', 'notebook_path'];
// A session started with /cl-workflow:away off as its prompt (claude -p expands it, https://code.claude.com/docs/en/headless) or
// handed it by an orchestrator could hold the flag where its hook input shows no unattended session.
const QUESTIONS = /(^|[^\w-])\/(cl-workflow:)?away\s+off(?![\w.-])/i;
// The program names that start a session, for this and for bare mode: claude, and claude-code as npx runs the package. The
// orchestrator plugin's own hook refuses its dispatch command.
const LAUNCHERS = new Set(['claude', 'claude-code']);
// Folders the guard follows in one command: the session folder and one per cd.
const MAX_FOLDERS = 64;
const ROLE = 'CEDARLOOM_ROLE';
// The bots of a repository take the guarded rules and these on top: none merges but through merge.mjs, which runs gh as a child
// process no hook reads. The planner, reviewer, maintain and cleanup bots never push; the project bot pushes only the branch checked out.
const BOTS = new Set(['project-bot', 'planner-bot', 'reviewer-bot', 'maintain-bot', 'cleanup-bot']);
const ROLE_BOTS = new Set(['reviewer-bot', 'maintain-bot', 'cleanup-bot']);
const OWN_BRANCH = new Set(['project-bot']);
// The variables that give gh its token or config folder (https://cli.github.com/manual/gh_help_environment), where a command sets or
// exports one: an assignment (also behind env, export or declare, or a ${name:=value} expansion), a builtin that sets or exports the name
// it takes, or PowerShell's env: drive and SetEnvironmentVariable. A search or a message that only names one passes.
const GH_LOGIN_NAMES = '(GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|GH_CONFIG_DIR|XDG_CONFIG_HOME)';
const GH_LOGIN = new RegExp([
    `\\b${GH_LOGIN_NAMES}(\\+|:)?=(?!=)`,
    `\\b(export|declare|typeset|readonly|local|read|setenv|printf\\s+-v)\\b[^;&|\\n]*\\b${GH_LOGIN_NAMES}\\b`,
    `\\benv:[\\\\/]?${GH_LOGIN_NAMES}\\b`,
    `SetEnvironmentVariable\\W+${GH_LOGIN_NAMES}\\b`,
].join('|'), 'i');
// The reads of the role a guarded session may run: printenv with the name alone as a whole command, $NAME, ${NAME} and PowerShell's
// $env:NAME with no assignment after it. Any other text that names the role may set, export or unset it.
const ROLE_READS = new RegExp(`(^|[;&|(]\\s*)printenv\\s+${ROLE}\\s*(?=$|[;&|)])|\\$\\{${ROLE}\\}|\\$(env:)?${ROLE}(?!\\w)(?!\\s*([-+*/%]|\\?\\?)?=(?!=))`, 'gi');
// A plain name: what a builtin that sets, exports or unsets a variable may take. A name the shell fills in ($n, a brace, a pattern)
// may be the role's.
const NAME = /^[A-Za-z_]\w*$/;
// The builtins that set, export or unset the variables their words name, each with its options whose value is the next word.
const NAME_SETTERS = new Map([
    ...['export', 'declare', 'typeset', 'local', 'readonly', 'unset', 'unsetenv'].map((name) => [name, []]),
    ['read', ['-a', '-d', '-i', '-n', '-N', '-p', '-t', '-u']],
    ['mapfile', ['-d', '-n', '-O', '-s', '-u', '-C', '-c']],
    ['readarray', ['-d', '-n', '-O', '-s', '-u', '-C', '-c']],
]);
// The shells that run the text of -c, which the guard reads as commands only where it is a quoted word with a space or an operator.
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish']);
// Commands that set a variable for every later session of a terminal multiplexer, the macOS launchd or the systemd user manager.
const SESSION_SETTERS = [['tmux', /^(set-e|setenv)/], ['screen', /^setenv$/], ['launchctl', /^(setenv|unsetenv|config)$/], ['systemctl', /^(set|unset|import)-environment$/]];
// Role bots post nothing on GitHub: per gh command the verbs they may run, null for any; gh api only with GET. The reviewer bot's
// review goes only through approve.mjs, which checks the reviewed range, pins the review to the head and runs gh as a child process
// no hook reads; no other role runs it (everyRole). They read no comment text either (commentRead).
const BOT_GH_READS = new Map([['repo', ['clone', 'view', 'list']], ['pr', ['view', 'diff', 'list', 'checks', 'status']], ['issue', ['view', 'list', 'status']], ['run', ['view', 'list', 'watch']], ['search', null]]);
// The planner bot writes goal cards: beside the role bots' reads it creates, edits and comments on issues with only the flags
// listed per verb, so never with a label (approval.mjs apply --card puts every label of a card on), and comments only with a
// plain --body that is no "Approved card" line, the pin approval.mjs apply --card posts. Any other program, and a file write outside its home, asks (plannerAsks).
const PLANNER_ISSUE = ['view', 'list', 'status', 'create', 'edit', 'comment'];
const PLANNER_FLAGS = {
    create: new Set(['-R', '--repo', '-t', '--title', '-b', '--body', '-F', '--body-file']),
    edit: new Set(['-R', '--repo', '-t', '--title', '-b', '--body', '-F', '--body-file']),
    comment: new Set(['-R', '--repo', '-b', '--body']),
};
// The project bot deletes a merged head branch, named <type>/<number>-<slug>, so never a default branch. The cleanup bot deletes one
// only through delete-branch.mjs, which checks the policy, the merge and the head and runs gh as a child process no hook reads.
const BOT_BRANCH_REF = /^\/?repos\/[\w.-]+\/[\w.-]+\/git\/refs\/heads\/[a-z0-9-]+\/\d+-[a-z0-9-]+$/;
const FORCE_OPTIONS = ['force', 'force-with-lease', 'force-if-includes', 'delete', 'prune'];
// Programs that run the program after them, each with its options whose value is the next word.
const WRAPPERS = new Map([
    ['env', ['-u', '--unset', '-C', '--chdir', '-S', '--split-string', '-P']],
    ['sudo', ['-u', '--user', '-g', '--group', '-C', '--close-from', '-D', '--chdir', '-h', '--host', '-p', '--prompt', '-r', '--role', '-t', '--type', '-U', '--other-user', '-T', '--command-timeout']],
    ['doas', ['-u', '-C']],
    // --eof and --max-lines take their optional value only after =.
    ['xargs', ['-I', '-d', '--delimiter', '-E', '-a', '--arg-file', '-L', '-n', '--max-args', '-P', '--max-procs', '-s', '--max-chars', '--process-slot-var', '-J', '-R', '-S']],
    ['time', ['-f', '--format', '-o', '--output']],
    ['timeout', ['-k', '--kill-after', '-s', '--signal']],
    ['gtimeout', ['-k', '--kill-after', '-s', '--signal']],
    ['nice', ['-n', '--adjustment']],
    ['stdbuf', ['-i', '--input', '-o', '--output', '-e', '--error']],
    ['exec', ['-a']],
    ['command', []],
    ['nohup', []],
    ['builtin', []],
    ['eval', []],
    ['noglob', []],
    // PowerShell's dot-source operator runs the command after it in the current scope, as & does in a child scope.
    ['.', []],
    // PowerShell's flow-control keywords that take a pipeline (https://learn.microsoft.com/en-us/powershell/scripting/lang-spec/chapter-08#85-flow-control-statements).
    ...['return', 'throw', 'exit'].map((word) => [word, []]),
    // The reserved words a command can follow (bash, zsh).
    ...['if', 'then', 'elif', 'else', 'do', 'while', 'until', '!', '{'].map((word) => [word, []]),
]);
// A PowerShell assignment takes the output of the command after it: its target ($r, $script:r, [string]$r) and operator
// (=, +=, ??=) as words before the command.
const PS_TARGET = /^(\[[^\]]*\])*\$\S+$/;
const PS_OPERATOR = /^(\?\?|[-+*/%])?=$/;
// The index of the word that runs as the program, -1 for none: every word before it is an env assignment, a wrapper, a wrapper's
// option with its value, a duration (timeout 10), or in PowerShell an assignment's target or operator.
function programIndex(words, powershell) {
    let values = [];
    for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (WRAPPERS.has(program(w)))
            values = WRAPPERS.get(program(w));
        else if (w.startsWith('-'))
            i += values.includes(w) ? 1 : 0;
        else if (powershell && (PS_TARGET.test(w) || PS_OPERATOR.test(w)))
            values = [];
        else if (!/^([A-Za-z_]\w*=|\d+(\.\d+)?[smhd]?$)/.test(w))
            return i;
    }
    return -1;
}
// Word j may run as the command: it stands at or before the program, so the words before it are all ones programIndex skips.
function runs(words, j, powershell) {
    const at = programIndex(words, powershell);
    return at < 0 || at >= j;
}
// gh flags that take the next word as their value, wherever they stand (gh pr -R owner/repo merge).
const GH_VALUE_FLAGS = new Set(['-R', '--repo', '--hostname', '-b', '--body', '-F', '--body-file', '-f', '--field', '--raw-field', '-X', '--method', '-H', '--header', '-q', '--jq', '-t', '--template', '--input', '-p', '--preview', '--cache']);
// Per gh command, the verbs that only read: every other verb is denied.
const GH_READS = new Map([['auth', []], ['release', ['list', 'view', 'download', 'verify', 'verify-asset']], ['secret', ['list']], ['variable', ['list', 'get']]]);
// Per gh command, the verbs that are denied.
const GH_WRITES = new Map([['pr', ['merge']], ['repo', ['edit', 'rename', 'archive', 'unarchive', 'delete', 'deploy-key', 'sync']], ['workflow', ['run', 'enable', 'disable']], ['config', ['set']], ['alias', ['set', 'import', 'delete']], ['ssh-key', ['add', 'delete']], ['gpg-key', ['add', 'delete']]]);
// The long flags of gh api that take a value; -i (--include) is its only short flag without one.
const API_VALUE_FLAGS = new Set(['cache', 'field', 'header', 'hostname', 'input', 'jq', 'method', 'preview', 'raw-field', 'template']);
// REST paths that merge, commit files, release, dispatch a workflow, write refs or change settings and security, when called with a method other than GET.
const API_PATHS = /(^|\/)(repos\/[^/]+\/[^/?]+\/?($|\?)|repos\/[^/]+\/[^/?]+\/(contents|merge-upstream)\b|orgs\/|user(\/|$))|\/(pulls\/[^/]+\/merge|merges|releases|dispatches|git\/(refs|tags)|branches\/[^/]+\/protection|rulesets|hooks|collaborators|invitations|keys|actions\/(permissions|secrets|variables)|environments|pages|dependabot|codespaces|code-scanning|secret-scanning|security-advisories|vulnerability-alerts|automated-security-fixes|private-vulnerability-reporting|transfer|topics|pulls\/[^/]+\/reviews\/[^/]+\/dismissals)\b/;
// The GraphQL mutations a guarded session may run: resolving a review thread (review.md). Any other is refused, so one that merges,
// writes refs, changes settings or access, dismisses a review or deletes an issue needs no entry of its own.
const MUTATIONS = new Set(['resolveReviewThread']);
const GIT_VALUE_OPTS = new Set(['-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix']);
const CONFIG_READ = /^(--get(-all|-regexp|-urlmatch|-color|colorbool)?|-l|--list|get|list)$/;
const CONFIG_WRITE = /^(--(unset|unset-all|add|replace-all|rename-section|remove-section|edit)|-e|set|unset|rename-section|remove-section|edit)$/;
// git config <name> reads one value: its options only pick the file, the type or the output, and the one word left is a dotted name.
const CONFIG_READ_OPTIONS = /^(--(global|system|local|worktree|show-origin|show-scope|null|name-only|includes|no-includes|bool|int|bool-or-int|path|expiry-date|(file|blob|type|default)=.*)|-z)$/;
const CONFIG_VALUE_OPTIONS = new Set(['-f', '--file', '--blob', '--type', '--default']);
function configRead(rest) {
    if (rest.some((w) => CONFIG_READ.test(w)))
        return !rest.some((w) => CONFIG_WRITE.test(w));
    const names = [];
    for (let k = 0; k < rest.length; k++) {
        const w = rest[k];
        if (CONFIG_VALUE_OPTIONS.has(w))
            k++;
        else if (w.startsWith('-')) {
            if (!CONFIG_READ_OPTIONS.test(w))
                return false;
        }
        else
            names.push(w);
    }
    return names.length === 1 && names[0].includes('.');
}
// git takes any unique prefix of a long option (gitcli, "Abbreviating long options"), so a prefix of these is denied too.
const PUSH_OPTIONS = [['tags', 'a tag push'], ['follow-tags', 'a tag push'], ['mirror', 'a mirror push'], ['all', 'a push of every branch'], ['branches', 'a push of every branch']];
// A release tag name such as v1.2.0, cedarloom-v0.1.0 or cedarloom-repo-v0.1.0; branch names with a folder (dependabot/npm/x-1.2.3) are not read as tags.
const VERSION = /(^|[-_@])v?\d+(\.\d+)+/;
// Bare mode runs no hooks (https://code.claude.com/docs/en/headless#start-faster-with-bare-mode).
const BARE = '--bare';
const DEFAULT_BRANCHES = ['main', 'master'];
// Commands that change the folder the following commands run in, in bash and PowerShell.
const CHANGE_DIR = new Set(['cd', 'pushd', 'popd', 'chdir', 'set-location', 'sl', 'push-location', 'pop-location']);
const UNREAD_BRANCH = 'a push without a branch name from a folder the guard cannot read (name it: git push <remote> <branch>)';
const SWITCHED_PUSH = 'a push of the current branch after a branch switch in the same command, which the guard cannot read (name it: git push <remote> <branch>)';
const FILLED_BRANCH = 'a push whose branch the shell fills in from a variable, a command, a brace or a pattern (name it: git push <remote> <branch>)';
const OWN_UNREAD = 'a push from a folder whose checked-out branch the guard cannot read (name the folder as a path: git -C <clone> push <remote> <branch>)';
const GIT_DIR_PUSH = 'a push from the repository GIT_DIR or --git-dir names, which the guard does not read (push from its folder: git -C <dir> push <remote> <branch>)';
const UNREAD_DEFAULT = 'a push to a remote whose default branch the guard cannot read (push to a remote by name whose refs/remotes/<remote>/HEAD is set: git remote set-head <remote> --auto)';
// Inside double quotes bash drops a backslash only before these (https://www.gnu.org/software/bash/manual/html_node/Double-Quotes.html).
const BASH_QUOTED_ESCAPES = '$`"\\';
// The programs that post or store the value of a text option (a body, a title, a commit message) and run none of it, with those
// options: the long ones of both and their own short ones.
const TEXT_OWNERS = new Set(['gh', 'git']);
const TEXT_LONG = ['--body', '--subject', '--title', '--message', '--spec', '--prompt', '--question', '--note', '--task-title'];
const TEXT_SHORT = new Map([['gh', ['-b', '-t']], ['git', ['-m']]]);
// Programs that join their words into a command text a shell reads again.
const JOINERS = new Set(['eval', 'ssh', 'watch']);
// The last word of words, the program at index at, is the value of such an option (--body x or --body=x) of a text owner, and no
// joiner up to the program reads it again as a command text.
function textValue(words, at, owner) {
    const value = words.at(-1);
    if (!TEXT_OWNERS.has(owner ?? '') || words.slice(0, at + 1).some((w) => JOINERS.has(program(w))))
        return false;
    const option = /^--[\w-]+=/.test(value) ? value.slice(0, value.indexOf('=')) : words.length - 2 > at ? words.at(-2) : '';
    return TEXT_LONG.includes(option) || (TEXT_SHORT.get(owner ?? '') ?? []).includes(option);
}
// The commands of a shell text, each a list of words with quotes and escapes resolved, as the shell splits them: a line
// continuation joins its lines, a quoted word stays whole, and the targets of redirections are kept apart from the words. The text
// of a quoted word is read again as commands, so `bash -c "gh pr merge 1"` shows its gh; text that only names such a command is denied as well.
// A text option's value (textValue) that holds no substitution the shell runs ("$(...)", "`...`") is marked text: readings() drops it.
// A command from quoted text, parentheses, backticks, a pipeline or a background job is marked nested: a folder change there
// may not reach the commands after it.
// PowerShell escapes and continues lines with the backtick and keeps the backslash as a plain character
// (https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_special_characters).
// A PowerShell script block ({ } as in ForEach-Object { }, %{ }, try { }, catch [X]{ } and -Process:{ }) holds commands of its own,
// nested; a brace after $, @, / or ^ (${n}, @{ }, stash@{0}, repos/{owner}, HEAD^{commit}) only ends a word. The block ends the
// command it follows: a program takes a script block as -encodedCommand with base64 text, never as its verb, method or branch
// (https://github.com/PowerShell/PowerShell/blob/ba2221aed027041b6620c5fe1c0675567f14452a/src/System.Management.Automation/engine/MinishellParameterBinderController.cs#L177-L192).
// PowerShell also runs the command after an assignment operator, whatever its target ($r =gh, ${r}=gh, [int] $a[0] += gh,
// @{ a = gh }): the words after each = of a command are read as a command of their own as well.
// An ANSI-C quoted string ($'...') holds its decoded value, as the shell of mode reads it (ansi-c-quote.mjs).
// fill: null reads a substitution or parameter expansion as the text typed; otherwise each one stands for that text and the words
// around it run on, as the shell joins its output into the command it opens in ('' for an empty output: git `true` push).
function commands(source, powershell, nested = false, mode = 'bash', fill = null) {
    const out = [];
    const escape = powershell ? '`' : '\\';
    const s = source.replace(powershell ? /`\r?\n/g : /\\\r?\n/g, '');
    let words = [], targets = [], word = '', started = false, quoted = false, quote = null, redirect = false, depth = 0, backticks = false, piped = false;
    // The word holds a substitution inside double quotes, which the shell runs; bare: the shell fills part of it in outside quotes.
    let substituted = false, bare = false, expands = [];
    // Per open brace in PowerShell, whether it opened a script block.
    const blocks = [];
    const endWord = () => {
        if (started) {
            // An argument of a program that only reads (grep "gh release create" f) is marked data: readings() drops it where no
            // text of the line runs as commands.
            const at = redirect ? -1 : programIndex(words, powershell);
            const owner = at >= 0 ? program(words[at]) : undefined;
            const data = !powershell && READERS.has(owner);
            const target = redirect;
            if (redirect) {
                redirect = false;
                targets.push(word);
            }
            else {
                words.push(word);
                expands.push(bare);
            }
            const text = !target && at >= 0 && !substituted && textValue(words, at, owner);
            if (quoted && /[\s;&|()`<>]/.test(word)) {
                const inner = powershell ? commands(word, true, true) : nestedCommands(word);
                out.push(...inner.map((c) => ({ ...c, owner: c.owner ?? owner, ...(data && { data: true }), ...(text && { text: true }) })));
            }
        }
        word = '';
        started = quoted = substituted = bare = false;
    };
    const endCommand = (subshell = false) => {
        endWord();
        const inner = nested || subshell || depth > 0 || backticks;
        if (words.length || targets.length) {
            out.push({ words, expands, targets, nested: inner, piped });
            piped = false;
        }
        if (powershell) {
            // Where no word after the = is one the guard acts on, the reading keeps only the word joined to it, a path the command may reach.
            const last = words.findLastIndex(acted);
            words.forEach((w, i) => {
                for (let at = w.indexOf('='); at >= 0; at = w.indexOf('=', at + 1)) {
                    const head = w.slice(at + 1);
                    // Of a run of = (a ruler in quoted text) only the last one can end an operator.
                    if (head.startsWith('='))
                        continue;
                    const rest = i < last || acted(head);
                    const after = [...(head ? [head] : []), ...(rest ? words.slice(i + 1) : [])];
                    if (after.length)
                        out.push({ words: after, expands: [...(head ? [expands[i]] : []), ...(rest ? expands.slice(i + 1) : [])], targets: [], nested: inner });
                }
            });
        }
        words = [];
        expands = [];
        targets = [];
        redirect = false;
    };
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quote) {
            if (c === quote)
                quote = null;
            else if (quote === '"' && fill !== null && expansion(s, i)) {
                substituted ||= c === '`' || s[i + 1] === '(';
                i = expansionEnd(s, i);
                word += fill;
            }
            else if (c === escape && quote === '"' && i + 1 < s.length && (powershell || BASH_QUOTED_ESCAPES.includes(s[i + 1])))
                word += s[++i];
            else {
                // PowerShell runs a subexpression $(...) in double quotes as bash runs $(...) and a backtick there.
                substituted ||= quote === '"' && ((c === '`' && !powershell) || (c === '$' && s[i + 1] === '('));
                word += c;
            }
        }
        else if (c === '"' || c === "'") {
            quote = c;
            started = quoted = true;
        }
        else if (c === '$' && !powershell && s[i + 1] === "'") {
            const { value, end } = ansiC(s, i + 2, mode);
            word += value;
            i = end;
            started = quoted = true;
        }
        else if (c === '$' && !powershell && s[i + 1] === '"') {
            // bash reads $"..." as a double-quoted string, translated for the locale.
            started = true;
        }
        else if (fill !== null && !powershell && expansion(s, i)) {
            i = expansionEnd(s, i);
            word += fill;
            bare = true;
            if (fill)
                started = true;
        }
        else if (c === escape) {
            word += s[++i] ?? '';
            started = quoted = true;
        }
        else if (c === '<' || c === '>' || (c === '&' && s[i + 1] === '>')) {
            // A file descriptor number in front (2>&1) and the target after are no words of the command.
            if (!quoted && /^\d+$/.test(word))
                started = false;
            endWord();
            while (/[<>&|]/.test(s[i + 1] ?? ''))
                i++;
            redirect = true;
        }
        else if (c === '\n' || ';&|()'.includes(c) || (c === '`' && !powershell)) {
            // A substitution that opens inside a command leaves its backtick as a word of its own after the word it joins, which stays
            // as typed, so that a check sees the shell fill in an argument (git push origin HEAD:`printf main`).
            if (c === '`' && !backticks && (started || words.length)) {
                endWord();
                word = c;
                started = bare = true;
            }
            // A command before a single | or & runs in a subshell: a pipeline part or a background job.
            endCommand('|&'.includes(c) && s[i + 1] !== c);
            // The next command reads this one's output: a single | or |& (not ||), also across the empty command before a (, & or line break.
            if (c === '|' && s[i + 1] !== '|' && s[i - 1] !== '|')
                piped = true;
            if (c === '(')
                depth++;
            else if (c === ')' && depth)
                depth--;
            else if (c === '`')
                backticks = !backticks;
        }
        else if (powershell && '{}'.includes(c)) {
            // The braces of a script block may stand next to its first and last word: {gh pr merge 1}.
            const block = c === '{' ? !'$@/^'.includes(s[i - 1] ?? ' ') : blocks.pop() ?? true;
            if (c === '{')
                blocks.push(block);
            if (!block)
                endWord();
            else {
                endCommand();
                if (c === '{')
                    depth++;
                else if (depth)
                    depth--;
            }
        }
        else if (/\s/.test(c))
            endWord();
        else {
            word += c;
            started = true;
            bare ||= (powershell ? '$@' : '${}[]*?').includes(c);
        }
    }
    endCommand();
    return out;
}
// Programs whose arguments are text they search for, never commands they run (GNU sed is not one: its e command runs one).
const READERS = new Set(['grep', 'egrep', 'fgrep', 'rg']);
// Programs that run text as commands: their arguments (eval, sh -c, xargs) or their input (a pipe into a shell, source).
const RUNNERS = new Set(['eval', 'xargs', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'source', '.']);
// The line runs text as commands that the guard may not read as such, what a reading program prints among it: a backtick or
// $( substitution, or a runner.
const runsText = (parsed, source, powershell) => source.includes('$(') || (!powershell && source.includes('`')) || parsed.some(({ words }) => words.some((w, j) => RUNNERS.has(program(w)) && runs(words, j, powershell)));
// The commands of a command text in each reading a shell may give it: PowerShell's, or those of current bash, bash 3.2 and zsh,
// which differ only in ANSI-C quoting and a NUL; every check runs on each. A reading program's quoted arguments are left out
// only in one line (a comment or a here-document on another line could end its quote) that runs no text as commands.
const programOf = ({ words }, powershell) => {
    const at = programIndex(words, powershell);
    return at < 0 ? undefined : program(words[at]);
};
// The readers and the filters, programs that print what they read and run none of it, each with its long options that name
// no program and read no config, written out in full: rg --pre,
// sort --compress-program and an abbreviation such as sort --co are left out, so they make the command no plain one.
const GREP_LONG = ['line-number', 'count', 'files-with-matches', 'files-without-match', 'ignore-case', 'no-filename', 'with-filename', 'fixed-strings', 'word-regexp', 'line-regexp', 'invert-match', 'only-matching', 'recursive', 'include', 'exclude', 'exclude-dir', 'label', 'color', 'null', 'text', 'regexp', 'extended-regexp', 'perl-regexp', 'max-count', 'context', 'after-context', 'before-context', 'quiet', 'silent'];
const HEAD_LONG = ['lines', 'bytes', 'quiet', 'silent', 'verbose'];
const SAFE_LONG = new Map(Object.entries({
    grep: GREP_LONG,
    egrep: GREP_LONG,
    fgrep: GREP_LONG,
    rg: ['line-number', 'count', 'files-with-matches', 'files-without-match', 'ignore-case', 'smart-case', 'no-heading', 'heading', 'no-filename', 'with-filename', 'fixed-strings', 'word-regexp', 'line-regexp', 'invert-match', 'only-matching', 'replace', 'glob', 'type', 'type-not', 'hidden', 'no-ignore', 'sort', 'sortr', 'max-count', 'context', 'after-context', 'before-context', 'color', 'null', 'json', 'column', 'text', 'regexp', 'max-depth', 'multiline'],
    head: HEAD_LONG,
    tail: HEAD_LONG,
    wc: ['lines', 'words', 'bytes', 'chars'],
    sort: ['numeric-sort', 'reverse', 'unique', 'key', 'field-separator', 'stable', 'version-sort', 'human-numeric-sort', 'ignore-case'],
    uniq: ['count', 'repeated', 'unique', 'skip-fields', 'skip-chars', 'ignore-case'],
    cut: ['delimiter', 'fields', 'characters', 'bytes'],
}).map(([name, options]) => [name, new Set(options)]));
// A reader or filter after nothing but wrapper names and durations, so no wrapper option or env assignment (env -S can set
// RIPGREP_CONFIG_PATH, which can name a config with --pre), and with only its safe long options.
const plain = ({ words }, powershell) => {
    const at = programIndex(words, powershell);
    const safe = at < 0 ? undefined : SAFE_LONG.get(program(words[at]));
    if (!safe || words.slice(0, at).some((w) => !WRAPPERS.has(program(w)) && !/^\d+(\.\d+)?[smhd]?$/.test(w)))
        return false;
    return words.slice(at + 1).every((w) => !w.startsWith('--') || w === '--' || safe.has(w.slice(2).split('=')[0]));
};
// Some command of the line may run what a reader prints: one that is no plain reader or filter (an unknown program fails closed), or a redirect.
const opaque = (parsed, powershell) => parsed.some((c) => !c.data && (c.targets.length || (c.words.length && !plain(c, powershell))));
// The project bot's git may be filled in or run by a program the guard does not read: git behind a program or in a quoted word
// of one that is neither git nor a reader (caffeinate xargs git, fish -c 'git ...'), or a pipe into anything but a plain reader or filter.
const hidesGit = (parsed, powershell) => parsed.some((c) => {
    const own = c.owner ?? programOf(c, powershell);
    if (c.words.some((w) => program(w) === 'git') && own !== 'git' && !READERS.has(own))
        return true;
    return c.piped && c.owner === undefined && !plain(c, powershell);
});
// A text option's value is dropped only where nothing else of the line could run it: every other command is gh or git, a folder
// change or a plain reader or filter (so no interpreter, find -exec, script or runner), the line re-expands no value (${x@P}, zsh's
// ${(e)x}, ${!x}, an arithmetic $((x)) or $[x]), and no comment or here-document (#, <<, PowerShell's @' and @") on another line could end its quote.
const TEXT_LINE = new Set([...TEXT_OWNERS, ...CHANGE_DIR]);
const dropsText = (parsed, source, powershell) => !(source.includes('\n') && /#|<<|@['"]/.test(source)) && !/\$\(\(|\$\[|\$\{[^}]*[@(!]/.test(source)
    && parsed.every((c) => c.text || c.data || !(c.words.length || c.targets.length) || plain(c, powershell) || TEXT_LINE.has(programOf(c, powershell) ?? ''));
function readings(source, powershell) {
    const all = powershell ? [commands(source, true)] : shellReadings(source, false);
    return all.map((every) => {
        const parsed = dropsText(every, source, powershell) ? every.filter((c) => !c.text) : every;
        return source.includes('\n') || runsText(parsed, source, powershell) || opaque(parsed, powershell) ? parsed : parsed.filter((c) => !c.data);
    });
}
// A command substitution or a parameter expansion starts at s[i] (outside single quotes).
const expansion = (s, i) => s[i] === '`' || (s[i] === '$' && /[({\w@*]/.test(s[i + 1] ?? ''));
// The index of the last character of the expansion that starts at s[i].
function expansionEnd(s, i) {
    if (s[i] === '`') {
        let j = i + 1;
        for (; j < s.length && s[j] !== '`'; j++)
            if (s[j] === '\\')
                j++;
        return j;
    }
    const open = s[i + 1];
    if (open !== '(' && open !== '{')
        return i + (/[@*]/.test(open) ? 1 : /^\w+/.exec(s.slice(i + 1))[0].length);
    const close = open === '(' ? ')' : '}';
    let depth = 0;
    for (let j = i + 1; j < s.length; j++) {
        if (s[j] === '\\')
            j++;
        else if (s[j] === open)
            depth++;
        else if (s[j] === close && --depth === 0)
            return j;
    }
    return s.length;
}
// The readings of a POSIX shell text. A quoted word read again as commands gets every reading too: the shell that runs it
// (bash -c, zsh -c, eval) may be another one than the shell around it.
function shellReadings(source, nested) {
    const bash = commands(source, false, nested);
    // The shell may fill in nothing where a substitution or expansion stands, or text that joins the words around it.
    const filled = /[`$]/.test(source) ? ['', '`'].map((fill) => commands(source, false, nested, 'bash', fill)) : [];
    if (!source.includes("$'") && !source.includes('\0'))
        return [...new Map([bash, ...filled].map((r) => [JSON.stringify(r), r])).values()];
    const zsh = commands(source, false, nested, 'zsh');
    // zsh hands a program each word up to its first NUL; a builtin reads it whole, here without the NUL.
    const each = (f) => zsh.map((c) => ({ ...c, words: c.words.map(f), targets: c.targets.map(f) }));
    const all = [bash, commands(source, false, nested, 'bash3'), each((w) => w.split('\0')[0]), each((w) => w.replaceAll('\0', '')), ...filled].map((r) => [JSON.stringify(r), r]);
    return [...new Map(all).values()];
}
// The commands of a quoted word read again: each distinct reading whole and in its order, one after the other, so that a
// switch or cd only one reading holds still comes before that reading's push. Each word is read once.
const nestedCache = new Map();
function nestedCommands(word) {
    if (!nestedCache.has(word))
        nestedCache.set(word, shellReadings(word, true).flat());
    return nestedCache.get(word);
}
const program = (word) => word.split(/[/\\]/).pop().toLowerCase().replace(/\.exe$/, '');
// A launcher also goes by its package with a version (npx @anthropic-ai/claude-code@latest) and, on Windows, by its script file (claude.cmd).
const launcher = (word) => program(word).replace(/@[^@]*$/, '').replace(/\.(cmd|ps1|bat)$/, '');
// The words the guard acts on: gh, git, a launcher and a folder change.
const acted = (word) => ['gh', 'git'].includes(program(word)) || LAUNCHERS.has(launcher(word)) || CHANGE_DIR.has(word.toLowerCase());
const GIT = gitProgram();
// Without git every query fails: no tag, no branch and no remote's default branch is known, so every push is denied.
const gitIn = (dir, args) => (GIT ? spawnSync(GIT, ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }) : { status: 1 });
const hasRef = (dir, ref) => gitIn(dir, ['show-ref', '--verify', '--quiet', ref]).status === 0;
const gitLine = (dir, args) => {
    const r = gitIn(dir, args);
    return r.status === 0 ? r.stdout.trim() : '';
};
// The branch part of origin/main.
const branchOf = (remoteRef) => remoteRef.slice(remoteRef.indexOf('/') + 1);
// A refspec side names a tag: refs/tags/, a tag of the repository, or a version name that is no local branch.
const isTag = (dir, name) => name.startsWith('refs/tags/') ||
    (!!name && !name.startsWith('refs/') && name !== 'HEAD' && name !== '@' &&
        (hasRef(dir, `refs/tags/${name}`) || (!name.includes('/') && VERSION.test(name) && !hasRef(dir, `refs/heads/${name}`))));
// The existing folder a cd, a Set-Location or `git -C` names. A variable, a missing folder, `cd -`, a bare cd, a second
// target and a tilde (the home folder, or in quotes a folder of that name) stay unresolved.
function folder(dir, args) {
    const targets = args.filter((w) => !w.startsWith('-'));
    if (targets.length !== 1 || targets[0].startsWith('~'))
        return null;
    const to = resolve(dir, targets[0]);
    return statSync(to, { throwIfNoEntry: false })?.isDirectory() ? to : null;
}
// known: dir is the folder git runs in. Otherwise dir is one of the folders it may run in, and only a named branch is read.
// switched: an earlier git command in the same command line changes the branch, which the guard reads before the line runs.
// created: the folder and names of the branches the switches since then create by name, null where a switch is unread.
// tags: the tags an earlier git tag in the same command line creates, which do not exist yet when the guard reads the repository.
function push(args, dir, known, role, { switched, created, tags }) {
    if (BOTS.has(role) && !OWN_BRANCH.has(role))
        return 'a push';
    const own = OWN_BRANCH.has(role);
    if (own && switched)
        return 'a push after a branch switch in the same command';
    const positionals = [];
    let repo;
    for (let i = 0; i < args.length; i++) {
        const w = args[i];
        if (w === '--') {
            positionals.push(...args.slice(i + 1));
            break;
        }
        if (w.startsWith('--')) {
            const name = w.slice(2).split('=')[0];
            const denied = name && PUSH_OPTIONS.find(([option]) => option.startsWith(name));
            if (denied)
                return denied[1];
            if (own && name && FORCE_OPTIONS.some((option) => option.startsWith(name)))
                return 'a force or delete push';
            // --repo, or its prefix --rep, names the remote of a push without positionals.
            if (name === 'rep' || name === 'repo')
                repo = w.includes('=') ? w.slice(w.indexOf('=') + 1) : args[i + 1];
            if (!w.includes('=') && ['--push-option', '--receive-pack', '--exec', '--repo', '--rep'].includes(w))
                i++;
        }
        else if (w.startsWith('-') && w.length > 1) {
            if (own && /^-[^o]*[fd]/.test(w))
                return 'a force or delete push';
            if (w.endsWith('o'))
                i++;
        }
        else
            positionals.push(w);
    }
    // Without a refspec, git pushes the current branch to its push target.
    const pushTarget = positionals.length > 1 ? '' : gitLine(dir, ['rev-parse', '--abbrev-ref', '@{push}']);
    // A push that names no remote goes where git sends it: the branch's pushRemote, remote.pushDefault, the branch's remote,
    // the sole remote, else origin.
    const pushRemote = () => {
        const branch = gitLine(dir, ['symbolic-ref', '--short', 'HEAD']);
        const config = (key) => gitLine(dir, ['config', '--get', key]);
        const sole = () => {
            const names = gitLine(dir, ['remote']).split('\n');
            return names.length === 1 && names[0] ? names[0] : 'origin';
        };
        return (branch && config(`branch.${branch}.pushRemote`)) || config('remote.pushDefault') || (branch && config(`branch.${branch}.remote`)) || sole();
    };
    const [remote = repo ?? pushRemote(), ...specs] = positionals;
    if (specs.includes('tag'))
        return 'a tag push';
    const remoteHead = /^[\w.-]+$/.test(remote) ? gitLine(dir, ['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`]) : '';
    const defaults = new Set([...DEFAULT_BRANCHES, remoteHead && branchOf(remoteHead)].filter(Boolean));
    const targets = specs.length ? [] : ['HEAD', branchOf(pushTarget)];
    // The local side of each refspec, which the project bot may only take from the branch checked out.
    const sources = [];
    for (const spec of specs) {
        // A brace (tru{n,}k, {a..b}) or a pattern (tr[u]nk, tru?k) expands to other branch names; HEAD@{0} and @{u} do not.
        if (/[$`?[]|\{[^}]*(,|\.\.)[^}]*\}/.test(spec))
            return FILLED_BRANCH;
        if (own && /^(\+|:)/.test(spec))
            return 'a force or delete push';
        // A glob refspec (refs/heads/*:refs/heads/*) and the matching refspec (: or +:) push many refs, the default branch and tags among them.
        if (spec.includes('*') || /^\+?:$/.test(spec))
            return 'a push of every branch';
        // git resolves tags/x and heads/x as refs/tags/x and refs/heads/x.
        const sides = spec.replace(/^\+/, '').split(':');
        const [src, dst = src] = sides.map((side) => side.replace(/^(tags|heads)\//, 'refs/$1/'));
        // A source as typed resolves to a tag of that name (heads/x) before a branch refs/heads/x that does not exist.
        if (isTag(dir, src) || isTag(dir, dst) || tags.has(sides[0]) || tags.has(dst))
            return 'a tag push';
        targets.push(dst === '@' ? 'HEAD' : dst.replace(/^refs\/heads\//, ''));
        if (src !== '@')
            sources.push(src.replace(/^refs\/heads\//, ''));
    }
    // A push of the current branch passes only where the guard can read which branch that is. After a switch in the same command
    // that is a branch the switches there created, or, where a create fails, the branch checked out before; only HEAD named as
    // the refspec pushes it to its own name, as the created branch's push target is not read.
    const current = (own || targets.includes('HEAD')) && known ? gitLine(dir, ['symbolic-ref', '--short', 'HEAD']) : '';
    const heads = !current ? [] : !switched ? [current] : specs.length && created?.dir === dir ? [current, ...created.names] : [];
    if (targets.includes('HEAD')) {
        if (!heads.length)
            return switched ? SWITCHED_PUSH : UNREAD_BRANCH;
        targets.push(...heads);
    }
    // A URL, a path or a remote never fetched names no default branch; the same command may create the repository it pushes from.
    if (!remoteHead)
        return UNREAD_DEFAULT;
    const target = targets.find((branch) => defaults.has(branch));
    if (target)
        return `a push to the default branch ${target}`;
    if (!own)
        return null;
    // Where the folder git runs in is unknown, no branch counts as checked out.
    if (!current)
        return OWN_UNREAD;
    const other = [...targets, ...sources].find((branch) => branch && branch !== 'HEAD' && branch !== current);
    return other ? `a push that names ${other}, which is not the branch checked out where git runs` : null;
}
// The short options of git tag that take a value (in the same word, or the next one where the word ends with them), and its long
// ones whose value may be the next word; git takes a prefix of each long option.
const TAG_VALUE_SHORT = 'mFu';
const TAG_VALUE_LONG = ['message', 'file', 'local-user', 'trailer', 'cleanup', 'sort', 'format'];
// The forms of git tag that list, delete, verify or filter tags and create none: -n and the filters imply --list.
const TAG_READ_SHORT = 'ldvn';
const TAG_READ_LONG = ['list', 'delete', 'verify', 'contains', 'no-contains', 'points-at', 'merged', 'no-merged'];
// The tag a git tag command creates, its first word that is no option or an option's value; null for a form that creates none.
function createdTag(args) {
    const names = [];
    for (let j = 0; j < args.length; j++) {
        const w = args[j];
        if (w === '--') {
            names.push(...args.slice(j + 1));
            break;
        }
        if (w.startsWith('--')) {
            const name = w.slice(2).split('=')[0];
            if (TAG_READ_LONG.some((option) => option.startsWith(name)))
                return null;
            if (!w.includes('=') && TAG_VALUE_LONG.some((option) => option.startsWith(name)))
                j++;
        }
        else if (w.startsWith('-') && w.length > 1) {
            const flags = w.slice(1);
            const value = [...flags].findIndex((flag) => TAG_VALUE_SHORT.includes(flag));
            if ([...(value < 0 ? flags : flags.slice(0, value))].some((flag) => TAG_READ_SHORT.includes(flag)))
                return null;
            if (value === flags.length - 1)
                j++;
        }
        else
            names.push(w);
    }
    return names[0] ?? null;
}
// The branch a git checkout or git switch creates and checks out, named as one plain word; null for any other form.
function createdBranch(sub, args) {
    const short = sub === 'checkout' ? 'bB' : sub === 'switch' ? 'cC' : '';
    const long = sub === 'checkout' ? ['orphan'] : ['create', 'force-create', 'orphan'];
    // A word the shell fills in may hold or change the name.
    if (!short || args.some((w) => /[$`]/.test(w)))
        return null;
    const names = [];
    for (let i = 0; i < args.length && args[i] !== '--'; i++) {
        const w = args[i];
        if (w.startsWith('--')) {
            // git takes a unique prefix of a long option; a negated create (--no-create) undoes an earlier one and is not read.
            const [name, joined] = w.slice(2).split(/=(.*)/);
            if (long.some((option) => option.startsWith(name)))
                names.push(joined ?? args[++i] ?? '');
            else if (name.startsWith('no-') && long.some((option) => option.startsWith(name.slice(3))))
                names.push('');
        }
        else if (/^-[^-]/.test(w) && [...w.slice(1)].some((c) => short.includes(c))) {
            // A create option grouped with others or joined to its name (-qb x, -Cmain) is not read.
            names.push(w.length === 2 ? args[++i] ?? '' : '');
        }
    }
    // git takes the last of repeated create options; the guard reads only one.
    return names.length === 1 && /^\w[\w./-]*$/.test(names[0]) ? names[0] : null;
}
// gitDir: the command text sets GIT_DIR. line.switched records a branch switch, line.created the branches the switches since
// then created by name in one known folder, and line.tags each tag a git tag creates, for the pushes after it.
function git(args, cwd, known, gitDir, role, line) {
    let i = 0;
    let dir = cwd;
    for (; i < args.length && args[i].startsWith('-'); i++) {
        if (/^(-c|--config-env)/.test(args[i]))
            return 'git -c';
        if (args[i] === '-C') {
            const to = folder(dir, [args[i + 1] ?? '']);
            if (to)
                dir = to;
            else
                known = false;
        }
        if (/^--git-dir(=|$)/.test(args[i]))
            gitDir = true;
        if (GIT_VALUE_OPTS.has(args[i]))
            i++;
    }
    const [sub, ...rest] = args.slice(i);
    // The project bot's push is read from its refspec, so the shell may not fill in the subcommand (git $p, git pu?h).
    if (OWN_BRANCH.has(role) && sub !== undefined && !/^[\w-]+$/.test(sub))
        return 'a git command whose subcommand is no plain word';
    if (sub === 'stash')
        return 'git stash';
    // git then pushes from the repository GIT_DIR or --git-dir names, whose branches and remotes the guard does not read.
    if (sub === 'push' && gitDir)
        return GIT_DIR_PUSH;
    if (sub === 'config' && !configRead(rest))
        return 'git config';
    // A rebase may switch to the branch it names, bisect checks out commits and its reset a branch, and symbolic-ref HEAD <ref>
    // moves HEAD; git takes --mo and --cop for --move and --copy.
    if (sub === 'checkout' || sub === 'switch' || sub === 'rebase' || sub === 'bisect' || (sub === 'symbolic-ref' && rest.filter((w) => !w.startsWith('-')).length > 1) || (sub === 'branch' && rest.some((w) => /^(-[^-]*[mMcC]|--(mov?e?|copy?)$)/.test(w)))) {
        const name = createdBranch(sub, rest);
        const first = !line.switched || line.created?.dir === dir;
        line.created = known && name && first ? { dir, names: [...(line.created?.names ?? []), name] } : null;
        line.switched = true;
    }
    const tag = sub === 'tag' && createdTag(rest);
    if (tag)
        line.tags.add(tag);
    return sub === 'push' ? push(rest, dir, known, role, line) : null;
}
// gh api's flags as gh reads them: grouped short flags (-iX PUT), values joined (-XPUT, --method=PUT) or in the next word.
function apiCall(args) {
    const call = { method: null, fields: [], input: null, positionals: [] };
    const take = (flag, value = '') => {
        if (flag === 'X' || flag === 'method')
            call.method = value.toUpperCase();
        if (['f', 'F', 'field', 'raw-field'].includes(flag))
            call.fields.push(value);
        if (flag === 'input')
            call.input = value;
    };
    for (let j = 0; j < args.length; j++) {
        const w = args[j];
        if (w === '--') {
            call.positionals.push(...args.slice(j + 1));
            break;
        }
        else if (w.startsWith('--')) {
            const eq = w.indexOf('=');
            const name = eq < 0 ? w.slice(2) : w.slice(2, eq);
            if (API_VALUE_FLAGS.has(name))
                take(name, eq < 0 ? args[++j] : w.slice(eq + 1));
        }
        else if (w.startsWith('-') && w.length > 1) {
            const k = [...w.slice(1)].findIndex((ch) => ch !== 'i') + 1;
            if (k > 0)
                take(w[k], w.slice(k + 1).replace(/^=/, '') || args[++j]);
        }
        else
            call.positionals.push(w);
    }
    return call;
}
// A path with each percent escape decoded, as the server may read it.
const decoded = (path) => path.replace(/%[\da-f]{2}/gi, (escape) => String.fromCharCode(parseInt(escape.slice(1), 16)));
// A REST call to /graphql or its full URL reaches the same endpoint, its fields sent as the JSON body. The request line
// carries no fragment (#x), and a host may read the path in any case and with trailing slashes.
const endpoint = (path) => decoded(path).split(/[?#]/)[0];
const graphql = (call) => /(^|\/)graphql\/*$/i.test(endpoint(call.positionals[0] ?? ''));
const writes = (call) => (call.method ? call.method !== 'GET' : call.fields.length > 0 || call.input !== null);
// A review post or submit whose event is APPROVE or unseen (a file, a value from a file), or a GraphQL text with the APPROVE event:
// merge.mjs takes an approval by the reviewer login as the review, so the project bot posts none, whatever login gh holds.
const REVIEWS = /(^|\/)pulls\/[^/]+\/reviews(\/[^/]+\/events)?\/*$/i;
const approves = (call, source) => graphql(call) ? /\bAPPROVE\b/.test(source)
    : writes(call) && call.positionals.some((p) => REVIEWS.test(endpoint(p))) && (call.input !== null || call.fields.some((f) => /^event=/i.test(f ?? '') && !/^event=(COMMENT|REQUEST_CHANGES)$/i.test(f)));
// An edit of a review's body: approve.mjs carries the reviewer login's findings forward from its reviews, so the project bot edits none.
// A person may edit their own reviews, so the mutation is not in MUTATIONS.
const REVIEW = /(^|\/)pulls\/[^/]+\/reviews\/[^/]+\/*$/i;
const editsReview = (call, source) => (graphql(call) ? /\bupdatePullRequestReview\b/.test(source) : writes(call) && call.positionals.some((p) => REVIEW.test(endpoint(p))));
// The text of a regular file a command reads, from the folder gh runs in where the guard knows it; null for stdin, a pipe or device
// (/dev/stdin, a FIFO, which gh reads differently or a read would wait on), an unknown folder or a file it cannot read.
// It opens the file once, without waiting, and checks the open descriptor, so a file swapped for a FIFO after a check cannot hang it.
function fileText(path, dir, known) {
    if (!known || !path || path === '-')
        return null;
    let fd = null;
    try {
        fd = openSync(resolve(dir, path), constants.O_RDONLY | constants.O_NONBLOCK);
        return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : null;
    }
    catch {
        return null;
    }
    finally {
        if (fd !== null)
            closeSync(fd);
    }
}
// Whether a JSON text names a key twice in one object, which parsers read differently (JSON.parse keeps the last). It looks only for
// keys: invalid JSON fails in JSON.parse.
function duplicateKey(text) {
    const objects = [];
    const colon = /\s*:/y;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '{' || c === '[')
            objects.push(c === '{' ? new Set() : null);
        else if (c === '}' || c === ']')
            objects.pop();
        else if (c === '"') {
            let j = i + 1;
            for (; j < text.length && text[j] !== '"'; j++)
                if (text[j] === '\\')
                    j++;
            const token = text.slice(i, j + 1), keys = objects.at(-1);
            i = j;
            colon.lastIndex = j + 1;
            if (!keys || !colon.test(text))
                continue;
            let key;
            try {
                key = JSON.parse(token);
            }
            catch {
                return true;
            }
            if (keys.has(key))
                return true;
            keys.add(key);
        }
    }
    return false;
}
// The --input body as the server reads it: its query and the body parsed and written back, so a JSON escape (m\u0065rgePullRequest)
// shows its letter; null for a text that is no JSON object with a string query, or that names a key twice in one object.
function inputBody(text) {
    if (text === null || duplicateKey(text))
        return null;
    try {
        const body = JSON.parse(text);
        return typeof body?.query === 'string' ? { query: body.query, text: JSON.stringify(body) } : null;
    }
    catch {
        return null;
    }
}
// Whether a GraphQL text runs a mutation that MUTATIONS does not list. A mutation takes its input as an argument, so each one it runs
// is a field called with arguments; strings, comments, operation names and directives are left out first. A field of the selection
// that takes arguments counts too, which refuses more and never less.
function unlisted(query) {
    const bare = query.replace(/"{3}[\s\S]*?"{3}|"(?:\\.|[^"\\])*"|#[^\n]*/g, '""').replace(/\b(query|mutation|subscription)\s+[_A-Za-z]\w*/g, '$1');
    if (!/\bmutation\b/.test(bare))
        return false;
    return [...bare.matchAll(/(?<![@$\w])([_A-Za-z]\w*)\s*\(/g)].some(([, field]) => !['query', 'mutation', 'subscription'].includes(field) && !MUTATIONS.has(field));
}
// source: the command text and its words with quotes resolved, where a mutation split by quotes is whole. dir and known: the folder
// gh runs in, as for git (checks). alone: gh is the line's only command, so no command before it changes a file it reads.
function api(args, source, role, dir, known, alone) {
    const call = apiCall(args);
    if (graphql(call)) {
        // A query from a file (--input, or a query field from @file) is read with the command: one the guard cannot read is denied.
        // gh sends a query field's file as the query text and the --input file as the JSON body.
        const fields = call.fields.filter((v) => /^query=/.test(v ?? '')).map((v) => v.slice('query='.length));
        // GraphQL holds no $( or backtick and starts with no $: such a query is one the shell fills in.
        if (fields.some((v) => /\$\(|`|^\$/.test(v)))
            return 'a gh api graphql query the shell fills in (a variable or a command substitution)';
        const files = fields.filter((v) => v.startsWith('@')).map((v) => (alone ? fileText(v.slice(1), dir, known) : null));
        const body = call.input === null ? null : inputBody(alone ? fileText(call.input, dir, known) : null);
        if (files.includes(null) || (call.input !== null && !body))
            return 'a gh api graphql query from a file the guard cannot read (not in a command of its own, stdin or no regular file, a folder it does not follow, a missing file, or an --input file that is no JSON object with a query or names a key twice)';
        const queries = [...fields.filter((v) => !v.startsWith('@')), ...files, ...(body ? [body.query] : [])];
        source = [source, ...files, ...(body ? [body.text] : [])].join('\n');
        if (queries.some(unlisted))
            return `a gh api graphql mutation other than ${[...MUTATIONS].join(', ')}`;
        // A role bot posts nothing: any mutation, whatever the HTTP method.
        if ((ROLE_BOTS.has(role) || role === 'planner-bot') && /\bmutation\b/i.test(source))
            return 'a gh api graphql mutation';
    }
    if (role === 'project-bot' && approves(call, source))
        return 'an approving review post, which only the reviewer bot makes';
    if (role === 'project-bot' && editsReview(call, source))
        return 'an edit of a pull request review, whose findings the reviewer bot carries forward';
    if (role === 'project-bot' && call.method === 'DELETE' && call.positionals.length === 1 && BOT_BRANCH_REF.test(call.positionals[0]))
        return null;
    // A REST path can end in graphql as well (a repository, branch or user of that name).
    const path = writes(call) && call.positionals.find((p) => API_PATHS.test(p) || API_PATHS.test(decoded(p)));
    return path ? `gh api ${path}` : null;
}
// A gh command line: its command, verb, the index of the command, whether it merges with --admin, and whether the shell fills in its
// command or verb (gh pr {merge,}, gh pr $v), which the guard cannot read.
function ghCall(args) {
    const words = [];
    let admin = false;
    for (let j = 0; j < args.length; j++) {
        // Before the verb gh takes a flag it does not know there as one with a value (gh pr --subject x merge runs pr merge); --help takes none.
        if (GH_VALUE_FLAGS.has(args[j]) || (words.length < 2 && /^(--[^=]+|-[^-])$/.test(args[j]) && args[j] !== '--help'))
            j++;
        else if (/^--admin(=|$)/.test(args[j]))
            admin = true;
        else if (!args[j].startsWith('-'))
            words.push([args[j], j]);
    }
    const [[sub, at] = [], [verb] = []] = words;
    return { sub, verb, at, admin: admin && sub === 'pr' && verb === 'merge', filled: [sub, verb].some((w) => /[$`{}[\]*?]/.test(w ?? '')) };
}
// command: gh runs as the command, not as a word in its arguments or in quoted text, where only the rules above apply. dir, known
// and alone: as for api (checks).
function gh(args, source, role, command, dir, known, alone) {
    const { sub, verb, at } = ghCall(args);
    if (GH_READS.has(sub) && !GH_READS.get(sub).includes(verb))
        return `gh ${sub} ${verb ?? ''}`.trim();
    if (GH_WRITES.get(sub)?.includes(verb))
        return `gh ${sub} ${verb}`;
    const why = sub === 'api' ? api(args.slice(at + 1), source, role, dir, known, alone)
        : role === 'project-bot' && sub === 'pr' && verb === 'review' && args.slice(at + 1).some((w) => /^--approve(=|$)/.test(w) || /^-[^-]*a/.test(w)) ? 'an approving review post, which only the reviewer bot makes'
            : null;
    if (why || !(ROLE_BOTS.has(role) || role === 'planner-bot') || !command || sub === undefined)
        return why;
    const comments = ROLE_BOTS.has(role) ? commentRead(sub, verb, args.slice(at + 1)) : null;
    if (comments)
        return comments;
    const reads = BOT_GH_READS.get(sub);
    if (sub === 'api')
        return writes(apiCall(args.slice(at + 1))) ? 'a gh api call other than GET' : null;
    if (role === 'planner-bot' && sub === 'issue')
        return plannerIssue(verb, args.slice(at + 1));
    return reads === null || reads?.includes(verb) ? null : `gh ${sub} ${verb ?? ''}`.trim();
}
// A role bot reads no comment, review or review thread of an issue or pull request: their text by trusted authors reaches it through
// thread.mjs. The planner bot reads an issue's comments by its procedure.
const COMMENTS = 'a read of issue or pull request comments, reviews or review threads, whose trusted text comes from thread.mjs';
const COMMENT_FIELDS = new Set(['comments', 'reviews', 'latestreviews']);
const COMMENT_PATH = /(^|\/)(comments|reviews|timeline)(\/|$)/i;
// The refusal of a role bot's gh issue, gh pr or gh api command that reads comments (rest: the words after the gh command), or null.
// Every gh api graphql query is refused: review threads are only there, and a query can name them under an alias.
function commentRead(sub, verb, rest) {
    if (sub === 'api') {
        const call = apiCall(rest);
        if (graphql(call))
            return 'a gh api graphql query';
        return call.positionals.some((path) => COMMENT_PATH.test(endpoint(path))) ? COMMENTS : null;
    }
    if (sub !== 'issue' && sub !== 'pr')
        return null;
    for (let k = 0; k < rest.length && rest[k] !== '--'; k++) {
        const word = rest[k];
        const json = /^--json(=|$)/.test(word) ? (word.includes('=') ? word.slice(7) : rest[++k]) : null;
        if (json?.split(',').some((field) => COMMENT_FIELDS.has(field.trim().toLowerCase())))
            return COMMENTS;
        // gh issue view and gh pr view print the comments with -c or --comments, also grouped (-wc) before a flag that takes a value.
        if (verb !== 'view' || json !== null)
            continue;
        if (/^--comments(=|$)/.test(word))
            return COMMENTS;
        if (GH_VALUE_FLAGS.has(word))
            k++;
        else if (/^-[^-]/.test(word)) {
            for (const ch of word.slice(1)) {
                if (ch === 'c')
                    return COMMENTS;
                if (GH_VALUE_FLAGS.has(`-${ch}`))
                    break;
            }
        }
    }
    return null;
}
// The planner bot's gh issue command: the refusal, or null.
function plannerIssue(verb, rest) {
    if (!PLANNER_ISSUE.includes(verb))
        return `gh issue ${verb ?? ''}`.trim();
    const flags = PLANNER_FLAGS[verb];
    if (!flags)
        return null;
    // Only the listed flags pass: a label, --recover or --template (both can carry labels), an editor, a later edit or a delete of
    // the last comment could start or unpark a card, or post or remove an Approved card line.
    for (let k = 0; k < rest.length; k++) {
        const flag = rest[k].split('=', 1)[0];
        if (rest[k].startsWith('-') && !flags.has(flag))
            return `gh issue ${verb} with ${flag}`;
        if (flags.has(rest[k]))
            k++;
    }
    if (verb !== 'comment')
        return null;
    // Only an inline comment body is read: a file could hold an Approved card line.
    return rest.some((w) => /[$`]/.test(w) || /approved\s+card/i.test(w)) ? 'a gh issue comment with an Approved card line or a body the guard cannot read' : null;
}
// Whether a planner bot command needs the owner's OK: it runs gh, read by the rules above, and plain readers and filters without
// a redirect on its own; any other program asks, so no copy, eval or interpreter run of approval.mjs or another script writes to
// GitHub without the prompt. Quoted words the parser hands back with owner gh are gh's data, which gh runs as no command.
// A substitution runs before gh starts, even in a quoted argument, so any one asks. gh passes only as the first word: an env
// assignment or a wrapper could set GH_BROWSER, BROWSER, GH_PAGER, GH_EDITOR or NODE_OPTIONS, which make gh run a program.
function plannerAsks(input, cwd) {
    const { tool_name: tool, tool_input: toolInput } = input;
    if (EDITS.has(tool))
        return outsideHome(input, cwd);
    if (typeof toolInput?.command !== 'string')
        return !(tool === 'Monitor' && toolInput?.ws);
    if (/\$[({]|`|[<>]\(/.test(toolInput.command))
        return true;
    const powershell = tool === 'PowerShell';
    const runsGh = (c) => programOf(c, powershell) === 'gh' && programIndex(c.words, powershell) === 0;
    return readings(toolInput.command, powershell).flat().some((c) => !c.data && c.owner !== 'gh' && (c.targets.length > 0 || (c.words.length > 0 && !runsGh(c) && !plain(c, powershell))));
}
// The short options of git commit that take a value: no option letter follows them in their word. -S and -u take theirs only
// in the same word; the others take the next word where their own ends with them, even a word such as -- or -n.
const COMMIT_VALUE_SHORT = /[mFcCtSu]/;
const COMMIT_NEXT_VALUE_SHORT = 'mFcCt';
// The long options of git commit whose value may be the next word; git also takes a prefix of each.
const COMMIT_VALUE_LONG = ['author', 'date', 'message', 'file', 'reuse-message', 'reedit-message', 'fixup', 'squash', 'template', 'cleanup', 'trailer', 'pathspec-from-file'];
// git commit --no-verify skips the pre-commit and commit-msg hooks. git takes it as -n, also grouped with other short options
// before one that takes a value (-an, -nm x), and as any prefix of the long option (gitcli, "Abbreviating long options"),
// anywhere before a -- or --end-of-options that is no option's value.
function skipsHooks(args) {
    let i = 0;
    for (; i < args.length && args[i].startsWith('-'); i++)
        if (GIT_VALUE_OPTS.has(args[i]) || args[i] === '-c' || args[i] === '--config-env')
            i++;
    if (args[i] !== 'commit')
        return false;
    for (let j = i + 1; j < args.length; j++) {
        const w = args[j];
        if (w === '--' || w === '--end-of-options')
            return false;
        if (w.startsWith('--')) {
            const name = w.slice(2).split('=')[0];
            if (name && 'no-verify'.startsWith(name))
                return true;
            if (name && !w.includes('=') && COMMIT_VALUE_LONG.some((option) => option.startsWith(name)))
                j++;
        }
        else if (w.startsWith('-')) {
            const flags = w.slice(1).split(COMMIT_VALUE_SHORT)[0];
            if (flags.includes('n'))
                return true;
            if (w.length === flags.length + 2 && COMMIT_NEXT_VALUE_SHORT.includes(w.at(-1)))
                j++;
        }
    }
    return false;
}
// The quoted value of a text option of gh pr merge stays one word, whatever the shell fills in ("$(cat <subject file>)"); any other
// word with an expansion, or one outside quotes, may become --admin or --auto.
const MERGE_TEXT = ['-t', '--subject', '-b', '--body'];
const filledMerge = (rest, expands) => rest.some((w, k) => expands[k] || (/[$`]/.test(w) && !MERGE_TEXT.includes(rest[k - 1] ?? '') && !/^--(subject|body)=/.test(w)));
// A command that may set, export or unset a variable whose name the shell fills in, which may be the role's, or that sets one for
// later sessions: the refusal, or null. bot: the session runs as a bot, so an env that clears the environment starts one without its role.
function setsByName(all, cmd, powershell, bot) {
    if (powershell) {
        return /SetEnvironmentVariable|env:/i.test(cmd.replace(/\$env:[A-Za-z_]\w*/gi, '')) ? 'a write of the environment through SetEnvironmentVariable or the env: drive other than $env:NAME written out' : null;
    }
    const filled = 'a command that may set, export or unset a variable whose name the shell fills in (a variable, a substitution, a brace or a pattern), which may be the role\'s';
    // zsh assigns through ${(P)name::=value} to the variable that name holds.
    if (/\$\{\([^)]*P/.test(cmd))
        return filled;
    for (const { words } of all.flat()) {
        const at = programIndex(words, false);
        for (let j = 0; j < words.length; j++) {
            const name = program(words[j]);
            // An assignment built from an expansion runs as one where a shell reads the word again (eval "$n=x", sh -c "$n=x"), and env takes one ($n=x, $(...)).
            if (j === at && /^[^=]*[$`{}[\]*?][^=]*=/.test(words[j]))
                return filled;
            if (!runs(words, j, false))
                continue;
            const rest = words.slice(j + 1, j === at || at < 0 ? undefined : at);
            if (name === 'eval' && words.slice(j + 1).some((w) => /[$`]/.test(w)))
                return filled;
            if (name === 'env') {
                if (at >= 0 && /[$`{}[\]*?]/.test(words[at]))
                    return filled;
                for (let k = 0; k < rest.length; k++) {
                    const w = rest[k];
                    const unset = w === '-u' || w === '--unset' ? rest[++k] : /^-[^-]*u./.test(w) ? w.slice(w.indexOf('u') + 1) : w.startsWith('--unset=') ? w.slice(8) : null;
                    if (unset !== null && !NAME.test(unset ?? ''))
                        return filled;
                    if ((w === '-S' || w === '--split-string' || w.startsWith('--split-string=')) && /[$`]/.test(w === '-S' || w === '--split-string' ? rest[k + 1] ?? '' : w))
                        return filled;
                    if (bot && (w === '-' || w === '--ignore-environment' || /^-[^-]*i/.test(w)))
                        return 'an env that clears the environment, which starts a session without the bot\'s role and its rules';
                }
            }
            if (j !== at)
                continue;
            const args = words.slice(j + 1);
            if (SHELLS.has(name) && args.some((w) => /^-[a-z]*c[a-z]*$/i.test(w)) && args.some((w) => /[$`]/.test(w) && !/[\s;&|()`<>]/.test(w)))
                return 'a shell -c text the shell fills in, which the guard cannot read';
            if (name === 'dbus-update-activation-environment' || SESSION_SETTERS.some(([setter, verb]) => setter === name && args.some((w) => verb.test(w))))
                return 'a command that sets a variable for later sessions (tmux or screen setenv, launchctl setenv, systemctl set-environment, dbus-update-activation-environment), which may set the role';
            if ((name === 'tmux' || name === 'screen') && args.some((w) => /[$`]/.test(w)))
                return 'a tmux or screen command with a word the shell fills in, which may set the role for a later pane or type a command into one';
            if (name === 'printf') {
                const v = args.findIndex((w) => w.startsWith('-v'));
                if (v >= 0 && !NAME.test(args[v] === '-v' ? args[v + 1] ?? '' : args[v].slice(2)))
                    return filled;
            }
            const values = NAME_SETTERS.get(name);
            const operands = [];
            for (let k = 0; k < args.length; k++) {
                const w = args[k];
                if (w === '--')
                    operands.push(...args.slice(k + 1)), (k = args.length);
                else if (values?.includes(w))
                    k++;
                // declare -n, typeset -n and local -n make a name refer to the variable another one names.
                else if (/^[-+]/.test(w)) {
                    if (['declare', 'typeset', 'local'].includes(name) && /^-[^-]*n/.test(w))
                        return filled;
                }
                else
                    operands.push(w);
            }
            if (name === 'getopts' && operands.length > 1 && !NAME.test(operands[1]))
                return filled;
            if (values && operands.some((w) => !NAME.test(w.split('=')[0].replace(/\+$/, ''))))
                return filled;
        }
    }
    return null;
}
// No role, the coordinator included, merges with --admin, which passes branch protection, or commits with --no-verify, which
// skips the commit hooks, and none but the reviewer bot runs approve.mjs, whose approval merge.mjs takes as the review: the
// refusal with its advice, or null.
function everyRole({ tool_name: tool, tool_input: toolInput }, role) {
    if (typeof toolInput?.command !== 'string')
        return null;
    const all = readings(toolInput.command, tool === 'PowerShell');
    // As for the role's name in reason: the words decoded, and the text without quotes, backslashes and backticks.
    const texts = [toolInput.command.replace(/["'\\`]/g, ''), ...all.flat().flatMap(({ words, targets }) => [...words, ...targets])];
    if (role !== 'reviewer-bot' && texts.some((text) => /(^|[^\w.-])approve\.mjs(?![\w.-])/i.test(text)))
        return 'approve.mjs posts the reviewer bot\'s review and is no step of any other role. Leave the step out and name it in your report.';
    for (const { words, expands } of all.flat()) {
        for (let j = 0; j < words.length; j++) {
            const rest = words.slice(j + 1);
            const call = program(words[j]) === 'gh' ? ghCall(rest) : null;
            if (call?.filled)
                return 'a gh command whose command or verb the shell fills in (a variable, a substitution, a brace or a pattern) is no role\'s step, as the guard cannot read it. Write the command and the verb out.';
            if (call?.admin)
                return 'a merge with --admin, which passes branch protection, is no role\'s step. Merge without --admin, or leave the pull request to the owner.';
            if (call?.sub === 'pr' && call.verb === 'merge' && filledMerge(rest, expands.slice(j + 1)))
                return 'a gh pr merge with an argument the shell fills in (a variable, a substitution, a brace or a pattern), which could be --admin or --auto, is no role\'s step. Write every argument out; only the quoted value of --subject or --body may hold a substitution.';
            if (program(words[j]) === 'git' && skipsHooks(rest))
                return 'a commit with --no-verify or -n, which skips the commit hooks, is no role\'s step. Commit without it and fix what the hooks report.';
        }
    }
    return null;
}
function reason({ tool_name: tool, tool_input: toolInput }, cwd, role) {
    const cmd = toolInput?.command;
    // A Monitor call on a WebSocket runs no command.
    if (tool === 'Monitor' && cmd === undefined && toolInput?.ws)
        return null;
    if (typeof cmd !== 'string')
        return 'a command the guard cannot read';
    const powershell = tool === 'PowerShell';
    const all = readings(cmd, powershell);
    // A guarded session must not start another one as the coordinator, so it names the role only to read it (ROLE_READS) and sets,
    // exports or unsets no variable whose name the shell fills in; Windows reads the name in any case. The words hold it decoded; the
    // text without quotes, backslashes and backticks also holds it where a backtick splits it into two words. No unset passes either:
    // a session started without the role takes the wider rules of no role.
    const printsRole = ({ words }) => words.length === 2 && program(words[0]) === 'printenv' && words[1] === ROLE;
    const texts = [cmd.replace(/["'\\`]/g, ''), ...all.flat().filter((c) => !printsRole(c)).flatMap(({ words, targets }) => [...words, ...targets])];
    if (texts.some((text) => text.replace(ROLE_READS, '').toUpperCase().includes(ROLE)))
        return `a command that names ${ROLE} other than to read it (printenv ${ROLE}, $${ROLE})`;
    const named = setsByName(all, cmd, powershell, BOTS.has(role));
    if (named)
        return named;
    // gh takes its login from these variables first, so the project bot could post under the reviewer bot's login.
    if (role === 'project-bot' && texts.some((text) => GH_LOGIN.test(text)))
        return 'a command that sets or exports GH_TOKEN, GITHUB_TOKEN, GH_ENTERPRISE_TOKEN, GITHUB_ENTERPRISE_TOKEN, GH_CONFIG_DIR or XDG_CONFIG_HOME, which set the login gh runs under (a search for one goes through the Grep tool)';
    const source = [cmd, ...all.flat().flatMap((c) => c.words)].join('\n');
    // Before the command, through env or export in bash, or $env:GIT_DIR in PowerShell.
    const gitDir = /\bGIT_DIR\s*=/i.test(source);
    // Text run as commands may hide the project bot's push or its refspec from the guard (sh -c 'git push origin `echo main`'),
    // also behind an apostrophe in a comment or a here-document, which the guard reads as a quote.
    if (OWN_BRANCH.has(role) && all.some((parsed) => parsed.some(({ words }) => words.some((w) => program(w) === 'git')) && (runsText(parsed, cmd, powershell) || hidesGit(parsed, powershell)))) {
        return 'git in a line that may run text as commands (a backtick or $( substitution, eval, a shell, source, xargs, git behind or quoted under another program, or a pipe into a program that is no reader or filter)';
    }
    for (const parsed of all) {
        const why = checks(parsed, cmd, cwd, role, powershell, source, gitDir);
        if (why)
            return why;
    }
    return null;
}
// The git, gh and bare-mode checks over the commands of one reading, in their order.
function checks(parsed, cmd, cwd, role, powershell, source, gitDir) {
    const changesDir = (w) => CHANGE_DIR.has(powershell ? w.toLowerCase() : w);
    // The folder git runs in is known in the session's folder and after a cd to an existing folder that the command starts with.
    // Any other folder change (later, conditional, nested, undone, unresolved, or in a comment or a here-document) may or may
    // not hold where git runs: from then on git is read in every folder seen, and a push has to name its branch.
    let dir = cwd, known = true, first = changesDir(/\S*/.exec(cmd.trimStart())[0]);
    const seen = [cwd];
    const line = { switched: false, created: null, tags: new Set() };
    for (const { words, nested } of parsed) {
        if (!words.length)
            continue;
        const at = words.findIndex(changesDir);
        if (at >= 0) {
            // popd and Pop-Location name no folder.
            const to = /^pop/i.test(words[at]) ? null : folder(dir, words.slice(at + 1));
            if (!to || nested || !first)
                known = false;
            if (to) {
                dir = to;
                seen.push(to);
            }
        }
        if (!nested)
            first = false;
        for (let j = 0; j < words.length; j++) {
            const name = program(words[j]);
            const rest = words.slice(j + 1);
            // gh pr checkout (gh pr co) checks out the pull request's branch, under the name -b gives.
            if (name === 'gh' && ghCall(rest).sub === 'pr' && ['checkout', 'co'].includes(ghCall(rest).verb)) {
                line.switched = true;
                line.created = null;
            }
            const why = name === 'git' ? (known ? [dir] : seen).reduce((found, d) => found ?? git(rest, d, known, gitDir, role, line), null)
                : name === 'gh' ? gh(rest, source, role, runs(words, j, powershell), dir, known, parsed.filter((c) => c.words.length || c.targets.length).length === 1)
                    : LAUNCHERS.has(launcher(words[j])) && rest.includes(BARE) ? 'a launch in bare mode, which runs no hooks'
                        : null;
            if (why)
                return why;
        }
    }
    return null;
}
const escapeRegExp = (text) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
// In command text a name ends at a character that cannot continue it: a space, a quote, ;, | or the end.
const names = (text, [parent, child]) => new RegExp(`${escapeRegExp(parent)}[\\\\/]+${escapeRegExp(child)}(?![\\w.-])`, 'i').test(text);
const ANY = 0;
const ONE = 1;
// A path segment as the shell may expand it: * stands for any characters (a leading dot included), ? and [...] for any one;
// matched in linear steps, as a regular expression of many * backtracks for long.
const matches = (segment, name) => {
    const tokens = segment.toLowerCase().split(/(\[[^\]]*\]|\*+|\?)/).flatMap((part, i) => (i % 2 ? [part[0] === '*' ? ANY : ONE] : [...part]));
    const chars = [...name.toLowerCase()];
    let t = 0, c = 0, star = -1, mark = 0;
    while (c < chars.length) {
        if (tokens[t] === ANY) {
            star = t++;
            mark = c;
        }
        else if (t < tokens.length && (tokens[t] === ONE || tokens[t] === chars[c])) {
            t++;
            c++;
        }
        else if (star >= 0) {
            t = star + 1;
            c = ++mark;
        }
        else
            return false;
    }
    while (tokens[t] === ANY)
        t++;
    return t === tokens.length;
};
const wild = (segment) => /[*?[]/.test(segment);
// A resolved path is the folder or inside it, in any case, since macOS and Windows read paths so. Two wildcard segments in a
// row (*/*) count as no match: ordinary commands use them, and by default bash and zsh expand * to no dot folder.
const inside = (path, [parent, child]) => {
    const parts = path.split(/[\\/]+/);
    return parts.some((part, i) => i + 1 < parts.length && !(wild(part) && wild(parts[i + 1])) && matches(part, parent) && matches(parts[i + 1], child));
};
// rm with a recursive option (-r, -R, also grouped as -rf, PowerShell's -Recurse or -Recurse:$true, or --recursive and any prefix of it down to --r,
// which GNU rm takes) and mv remove or move their operands.
const recursive = (word) => /^-[a-z]*r[a-z]*(:\$true)?$/i.test(word) || (word.length > 2 && '--recursive'.startsWith(word));
function removed({ words }, powershell) {
    const at = programIndex(words, powershell);
    const name = at < 0 ? '' : program(words[at]);
    const args = words.slice(at + 1);
    return name === 'mv' || (name === 'rm' && args.some(recursive)) ? args.filter((w) => !w.startsWith('-')) : [];
}
// Every path a command may reach: the session folder, the folder each cd, pushd or Set-Location names (its first word that is
// no option, read from the folder the cd before it reached), and each word and redirection target read from each of those
// folders; null past MAX_FOLDERS. moved: the paths of the operands of rm -r and mv, read the same way.
function reached(parsed, cwd, powershell) {
    const seen = [resolve(cwd)];
    const paths = [];
    const moved = [];
    // A leading ~ is the user's home, in bash, zsh and PowerShell alike.
    const local = (word) => word.replace(/\\/g, '/').replace(/^~(?=\/|$)/, () => homedir());
    for (const command of parsed) {
        const { words, targets } = command;
        for (const word of [...words, ...targets])
            for (const dir of seen)
                paths.push(resolve(dir, local(word)));
        for (const word of removed(command, powershell))
            for (const dir of seen)
                moved.push(resolve(dir, local(word)));
        const at = words.findIndex((word) => CHANGE_DIR.has(word.toLowerCase()));
        const to = at >= 0 && words.slice(at + 1).find((w) => !w.startsWith('-'));
        if (to)
            seen.push(resolve(seen.at(-1), local(to)));
        if (seen.length > MAX_FOLDERS)
            return null;
    }
    return { paths: [...seen, ...paths], moved };
}
// The names in a folder; none where the shell could list none either.
const listed = (dir) => {
    try {
        return readdirSync(dir);
    }
    catch (error) {
        if (['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code))
            return [];
        throw error;
    }
};
// Whether a path names the .cedarloom folder of an existing queue, with each pattern segment expanded against the folders that exist:
// bash and zsh expand a segment that starts with no dot to no dot name, PowerShell (Remove-Item -Force) to any.
function holdsQueue(path, powershell) {
    const dots = (segment, name) => powershell || segment.startsWith('.') || !name.startsWith('.');
    if (!dots(basename(path), QUEUE[0]) || !matches(basename(path), QUEUE[0]))
        return false;
    const { root } = parse(path);
    let found = [root];
    for (const segment of path.slice(root.length).split(/[\\/]+/).filter(Boolean)) {
        found = wild(segment) ? found.flatMap((dir) => listed(dir).filter((name) => dots(segment, name) && matches(segment, name)).map((name) => join(dir, name))) : found.map((dir) => join(dir, segment));
    }
    return found.some((dir) => basename(dir).toLowerCase() === QUEUE[0] && existsSync(join(dir, QUEUE[1])));
}
// The coordinator files a question through approval.mjs, which writes a new file; changing one, its answer included, is the owner's.
function queue({ tool_name: tool, tool_input: toolInput, agent_id: agent }, cwd) {
    // Only the ask hook writes the window files: a session that wrote one could set the answer flag or end its away span itself.
    const data = process.env['CLAUDE_PLUGIN_DATA'];
    const window = data ? [basename(resolve(data)), 'ask'] : null;
    let texts = [];
    let paths;
    let moved = [];
    if (EDITS.has(tool)) {
        const fields = EDIT_PATHS.filter((key) => toolInput?.[key] !== undefined).map((key) => toolInput[key]);
        if (!fields.length || fields.some((path) => typeof path !== 'string'))
            return 'an edit the guard cannot read';
        paths = [resolve(cwd), ...fields.map((path) => resolve(cwd, path))];
    }
    else {
        const cmd = toolInput?.command;
        if (typeof cmd !== 'string')
            return null;
        const all = readings(cmd, tool === 'PowerShell');
        const parsed = all.flat();
        texts = [cmd, ...parsed.flatMap(({ words, targets }) => [...words, ...targets])];
        const each = all.map((reading) => reached(reading, cwd, tool === 'PowerShell'));
        if (each.includes(null))
            return `a command with more than ${MAX_FOLDERS} folders to follow, which may name the local question queue (.cedarloom/questions/),`;
        paths = each.flatMap((r) => r.paths);
        moved = each.flatMap((r) => r.moved);
        if (QUESTIONS.test(texts.join('\n')) && parsed.some(({ words }) => words.some((word) => LAUNCHERS.has(launcher(word))))) {
            return 'a session started with /cl-workflow:away off, which could write into the local question queue (.cedarloom/questions/),';
        }
    }
    const hits = (folder) => texts.some((text) => names(text, folder)) || paths.some((path) => inside(path, folder));
    if (window && hits(window))
        return 'a write into the window files of /cl-workflow:away, or a command that names them,';
    // The window is the Claude Code process's: a subagent of the session that answers writes nothing there.
    if (!agent && answerFlag(windowFile()))
        return null;
    if (hits(QUEUE))
        return 'a write into the local question queue (.cedarloom/questions/), or a command that names it,';
    // An rm -r or mv of the folder above the queue takes its questions and answers with it.
    return moved.some((path) => holdsQueue(path, tool === 'PowerShell')) ? 'an rm -r or mv of a .cedarloom folder that holds the local question queue (.cedarloom/questions/),' : null;
}
const realPath = (path) => {
    try {
        return realpathSync(path);
    }
    catch (error) {
        // Only a file that is not there, not even as a link, resolves through its folder.
        if (error.code !== 'ENOENT' || lstatSync(path, { throwIfNoEntry: false }))
            throw error;
        return join(realpathSync(dirname(path)), basename(path));
    }
};
// Whether a planner bot file write leaves its home (the project folder): gh's config.yml can set the browser gh --web runs, and a
// shell profile runs in the next shell, so such a write asks. A path resolves as in outsideResults; ~ is the user's home, as the
// file tool may read it so. A missing or non-string path, no project folder or a path that does not resolve asks too.
function outsideHome({ tool_input: toolInput }, cwd) {
    const home = process.env['CLAUDE_PROJECT_DIR'];
    const fields = EDIT_PATHS.filter((key) => toolInput?.[key] !== undefined).map((key) => toolInput[key]);
    if (!home || !fields.length || fields.some((path) => typeof path !== 'string'))
        return true;
    try {
        const root = realpathSync(resolve(home));
        return fields.some((field) => {
            const rel = relative(root, realPath(resolve(cwd, field === '~' || field.startsWith('~/') ? join(homedir(), field.slice(1)) : field)));
            return !rel || rel.startsWith('..') || isAbsolute(rel);
        });
    }
    catch {
        return true;
    }
}
// The maintain bot writes with a file tool only its result file, below results/ of its home (the project folder of its run), and
// its memory, MEMORY.md of its home; its clones and knowledge base it writes from its shell. Each path resolves through links, from
// the folder that holds it where the file is new, so a link cannot lead out; a path that does not resolve (a dangling link
// included), or no project folder, refuses the write.
function outsideResults({ tool_input: toolInput }, cwd) {
    const what = 'a file write outside results/ and MEMORY.md of its home';
    const home = process.env['CLAUDE_PROJECT_DIR'];
    const fields = EDIT_PATHS.filter((key) => toolInput?.[key] !== undefined).map((key) => toolInput[key]);
    if (!home || !fields.length || fields.some((path) => typeof path !== 'string'))
        return what;
    try {
        const results = realpathSync(join(resolve(home), 'results'));
        const memory = join(realpathSync(resolve(home)), 'MEMORY.md');
        for (const field of fields) {
            const path = realPath(resolve(cwd, field));
            const rel = relative(results, path);
            if (path !== memory && (!rel || rel.startsWith('..') || isAbsolute(rel)))
                return what;
        }
    }
    catch {
        return what;
    }
    return null;
}
// Exit 2 refuses the call; onFailure "block" also refuses it when the hook cannot start.
const refuse = (what) => {
    process.stderr.write(`CedarLoom role guard: ${what}, so the call is refused.\n`);
    process.exitCode = 2;
};
const input = await text(process.stdin).then(JSON.parse).catch(() => null);
if (input === null || typeof input !== 'object' || Array.isArray(input))
    refuse('the hook input is no JSON object');
else {
    let line = null;
    const cwd = typeof input.cwd === 'string' ? input.cwd : process.cwd();
    try {
        const owners = queue(input, cwd);
        // A subagent inherits the coordinator's environment, so only the coordinator's main session passes.
        // A bot's subagents inherit its role and its rules.
        const role = process.env[ROLE];
        const coordinator = role === 'coordinator' && !input.agent_id;
        // A role set to a value the guard does not know (misspelled, empty, a bot role without -bot) would fall back to the wider rules of
        // a guarded session, so it runs and writes nothing. Only an unset role, an ordinary session, takes those rules.
        const unknown = role !== undefined && role !== 'coordinator' && !BOTS.has(role);
        const why = owners ? null
            : unknown ? `a ${EDITS.has(input.tool_name) ? 'file write' : 'command'} in the unknown role ${JSON.stringify(role)}`
                : EDITS.has(input.tool_name) ? (role === 'maintain-bot' ? outsideResults(input, cwd) : role === 'cleanup-bot' && outsideHome(input, cwd) ? 'a file write outside its home' : null)
                    : coordinator ? null
                        : reason(input, cwd, role);
        // A role's own rules refuse first; a command they pass meets the rules of every role.
        const all = owners || unknown || why || EDITS.has(input.tool_name) ? null : everyRole(input, role);
        if (owners)
            line = `CedarLoom role guard: ${owners} is the owner's step: only a session where /cl-workflow:away off set the answer flag, which the ask hook refuses in a session it reads as unattended, writes answers there. File a question with approval.mjs file and read answers with approval.mjs queue. Text that only mentions the folder goes in a file (-F, --body-file).`;
        else if (all)
            line = `CedarLoom role guard: ${all} Text that only mentions such a command goes in a file (-F, --body-file).`;
        else if (why && unknown)
            line = `CedarLoom role guard: ${why} is refused: the roles are coordinator, ${[...BOTS].join(', ')}. Report the role to the user who starts this session.`;
        // The maintain bot's knowledge base is a step of its procedure: the refusal names the shell, so the run keeps that step.
        else if (why && role === 'maintain-bot' && EDITS.has(input.tool_name))
            line = `CedarLoom role guard: ${why} is no step of the ${role} (${ROLE}=${role}). The file tool writes only the result file below results/ and MEMORY.md of the home; write the knowledge base and the clone from the shell.`;
        else if (why && BOTS.has(role))
            line = `CedarLoom role guard: ${why} is no step of the ${role} (${ROLE}=${role}).${!why.startsWith('a push') && /merge/i.test(why) ? ' Merges go only through merge.mjs.' : ''} Leave the step out and name it in your report. Text that only mentions such a command goes in a file (-F, --body-file).`;
        else if (why)
            line = `CedarLoom role guard: ${why} is the coordinator's step, and this session does not run as the coordinator (${ROLE}=coordinator in the main session, set by the user who starts it). Leave the step to the coordinator and name it in your report. Text that only mentions such a command goes in a file (-F, --body-file).`;
    }
    catch (error) {
        refuse(`the guard failed (${error})`);
    }
    if (line)
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: line } }));
    // A run nobody answers cannot approve: ask is refused where no prompt can be shown.
    else if (process.env[ROLE] === 'planner-bot' && plannerAsks(input, cwd))
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'CedarLoom role guard: the planner bot runs gh and plain readers on its own and writes files only in its home; any other program or file write runs only after the owner allows it at this prompt. approval.mjs card only reads the card; approval.mjs apply --card is the owner\'s OK on the card whose title, hash and labels it names.' } }));
}
