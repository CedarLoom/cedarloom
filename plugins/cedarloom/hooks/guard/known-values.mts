// The values a tool command itself gives its variables, so the guard judges the words the shell will run (guard-core.mts): each text
// known returns is the command with every variable it knows written out, one text per combination of values. A variable stays as
// written, which the judges count as unread, unless every way the command sets it is a plain literal it can read.

// A value that no shell splits, expands or reads as syntax once it stands in the command, but at its blanks.
const PLAIN = String.raw`[\w@%+=:,./-]`;
const REFERENCE = String.raw`\$\w+|\$\{\w+(?::-${PLAIN}*)?\}`;
const LITERAL = new RegExp(String.raw`^(?:"((?:${PLAIN}| |${REFERENCE})*)"|'((?:${PLAIN}| )*)'|((?:${PLAIN}|${REFERENCE})*))(?=[\s;&|)]|$)`);
const PLAIN_VALUE = new RegExp(`^(?:${PLAIN}| )*$`);
// A program that runs or reads text as shell code may set any variable, and so does a builtin given its name in quotes or by another
// variable; IFS or a shell option changes how a value splits.
const ANY = /(?:^|[\n;&|({`'"]|\b(?:then|do|else|command|builtin|time)\s)[ \t]*(?:eval|source|setopt|emulate|shopt)\s|(?:^|[\n;&|({]|\b(?:then|do|else)\s)[ \t]*\.\s|\bIFS\b|\b(?:declare|typeset|local)\s+-|\b(?:export|readonly|declare|typeset|local)\b[^\n;&|]*[ \t]['"\\$][^\s=]*=|(?:^|[\n;&|({]|\b(?:then|do|else|while|until|command|builtin)\s)[ \t]*(?:read|mapfile|readarray|printf\s+-v)\b[^\n;&|]*(?<![<\s])[ \t]+["']?\$/;
// The commands besides an assignment that set the variables they name.
const SETS = String.raw`(?<![\w-])(?:read|mapfile|readarray|vared|getopts|unset|let|integer|float|select|coproc|printf\s+-v)\b[^\n;&|]*`;
// The most texts one command is read as, and the most characters they may hold together.
const MOST = 48;
const MOST_CHARACTERS = 100_000;

// Where a use of name starts: $name or ${name}, not after a backslash, and not with what a shell may read as part of the expansion
// or of a redirection after it (zsh's $name[1] and $name:h, a descriptor before < or >).
const use = (name: string) => new RegExp(String.raw`(?<!\\)\$(?:\{${name}\}|${name}(?![\w[]|:[A-Za-z&]))(?![<>])`, 'g');

// The values name may hold in command and whether it holds one of them at each use, or null where the command may set another.
function valuesOf(name: string, command: string, env: NodeJS.ProcessEnv, seen: string[]): { values: string[]; sure: boolean } | null {
  if (seen.includes(name)) return null;
  if (new RegExp(`${SETS}\\b${name}\\b`).test(command) || new RegExp(String.raw`\(\([^)]*\b${name}\b|\{${name}\}[<>]|\$\{${name}:?=`).test(command)) return null;
  const values = new Set<string>();
  const literal = (text: string): string[] | null => {
    // ${NAME:-word}: what the session gives NAME, or the word.
    const fallback = /^\$\{(\w+):-([^{}$]*)\}$/.exec(text);
    if (fallback) {
      const [, other = '', word = ''] = fallback;
      const both = [word, ...(env[other] ? [env[other]] : [])];
      return other !== name && !new RegExp(`\\b${other}(?:=|\\b[^:])`).test(command) && both.every((v) => PLAIN_VALUE.test(v)) ? both : null;
    }
    let out = [text];
    for (const [, braced, bare] of text.matchAll(/\$(?:\{(\w+)\}|(\w+))/g)) {
      const inner = valuesOf((braced ?? bare)!, command, env, [...seen, name]);
      if (!inner?.sure) return null;
      out = out.flatMap((t) => inner.values.map((v) => t.replaceAll(use((braced ?? bare)!), () => v)));
      if (out.length > MOST) return null;
    }
    return out.every((v) => PLAIN_VALUE.test(v)) ? out : null;
  };
  let first = -1;
  for (const m of command.matchAll(new RegExp(String.raw`(?<![\w$])${name}(\+?=|\[)|\bfor\s+${name}\b(\s+in\s+([^;\n]*)[;\n])?`, 'g'))) {
    if (m[1] === undefined) {
      const words = m[3]?.trim().split(/\s+/) ?? [];
      const read = words.map((w) => { const l = LITERAL.exec(w); return l && l[0] === w ? literal(l[1] ?? l[2] ?? l[3] ?? '') : null; });
      if (!words[0] || read.some((v) => v === null)) return null;
      for (const v of read.flat()) values.add(v!);
    } else {
      const l = m[1] === '=' ? LITERAL.exec(command.slice(m.index + m[0].length)) : null;
      const read = l && literal(l[1] ?? l[2] ?? l[3] ?? '');
      if (!read) return null;
      for (const v of read) values.add(v);
    }
    if (first < 0) first = m.index;
  }
  if (first < 0) return name === 'HOME' && env['HOME'] && PLAIN_VALUE.test(env['HOME']) ? { values: [env['HOME']], sure: true } : null;
  return { values: [...values], sure: certain(name, command, first) };
}

// Whether name is set before each use: its first assignment is a command of its own (or a for loop's) that nothing before it can
// skip or run in a shell of its own, and no use stands before it.
function certain(name: string, command: string, at: number) {
  const before = command.slice(0, at);
  if (use(name).test(before) || /[(){}`]|\b(?:if|then|else|elif|while|until|case|do|function)\b/.test(before)) return false;
  // What stands between it and the separator before it: other assignments alone. That separator is no pipe, && or ||, also at a line's end.
  const cut = Math.max(...[';', '\n', '&', '|'].map((c) => before.lastIndexOf(c)));
  if (!/^[ \t]*(?:export[ \t]+)?(?:\w+=\S*[ \t]+)*$/.test(before.slice(cut + 1)) || /(?:\||&&|\\)$/.test(before.slice(0, cut + 1).trimEnd())) return false;
  if (/^for\b/.test(command.slice(at))) return true;
  const rest = command.slice(at + name.length + 1);
  const end = LITERAL.exec(rest)?.[0].length ?? 0;
  return /^[ \t]*(?:$|;|\n|&&|\w+=)/.test(rest.slice(end));
}

// A here-document body under a quoted delimiter: a program of its own reads it, so what it sets and uses is not this shell's.
const BODY = /(<<-?[ \t]*(['"])([\w.-]+)\2[^\n]*\n)([\s\S]*?)(?=\n\t*\3(?:\n|$))/g;

// The texts of command with its known variables written out; the command alone where it knows none.
export function known(written: string, env: NodeJS.ProcessEnv): string[] {
  const bodies: string[] = [];
  const command = written.replace(BODY, (_, line: string, _quote, _delimiter, body: string) => `${line}\0${bodies.push(body) - 1}\0`);
  return texts(command, env).map((text) => text.replace(/\0(\d+)\0/g, (_, n: string) => bodies[Number(n)]!));
}
function texts(command: string, env: NodeJS.ProcessEnv): string[] {
  if (ANY.test(command)) return [command];
  let out = [command];
  for (const name of new Set([...command.matchAll(/\$\{?([A-Za-z_]\w*)/g)].map((m) => m[1]!))) {
    const found = valuesOf(name, command, env, []);
    if (!found) continue;
    // Where an assignment may not have run, the variable holds what the session gave it, or nothing.
    const other = env[name] ?? '';
    if (!found.sure && !PLAIN_VALUE.test(other)) return [command];
    out = out.flatMap((t) => [...found.values, ...(found.sure ? [] : [other])].map((v) => t.replaceAll(use(name), () => v)));
    if (out.length > MOST || out.length * command.length > MOST_CHARACTERS) return [command];
  }
  return [...new Set(out)];
}
