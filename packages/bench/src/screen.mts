// Read literals without executing reference code. Keep quoted text and regular expressions
// together so punctuation in a message cannot close the surrounding assertion.
const TOKEN = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|\x60(?:\\.|[^\x60\\])*\x60|\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n[])+\/[gimsuy]*|[\w$]+|[^\s]/g;
const quoted = (s: string) => /^['"\x60]/.test(s);
const value = (s: string) => s.startsWith('/') ? s.slice(1, s.lastIndexOf('/')).replaceAll('\\/', '/') : s.slice(1, -1).replace(/\\(['"\\\x60])/g, '$1');

function end(tokens: string[], open: number, comma = false) {
  let depth = 0;
  for (let i = open + 1; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (depth === 0 && comma && t === ',') return i;
    if ('([{'.includes(t)) depth++;
    if (')]}'.includes(t) && --depth < 0) return i;
  }
  return tokens.length;
}

const literalOf = (t: string) => quoted(t) ? value(t).replaceAll('\\n', '\n').trim() : value(t);

// Adds to facts what the test's assertions expect, and to given the strings it writes outside them: its fixtures' names and values.
function assertions(tokens: string[], facts: Set<string>, given: Set<string>) {
  // The end of the outermost assertion or expect call so far.
  let inside = -1;
  for (const [i, name] of tokens.entries()) {
    if (i > inside && quoted(name)) given.add(literalOf(name));
    if (tokens[i + 1] !== '(') continue;
    const node = tokens[i - 1] === '.' && tokens[i - 2] === 'assert';
    const matcher = /^to[A-Z]/.test(name) && tokens[i - 1] === '.' && tokens.lastIndexOf('expect', i) >= 0;
    if (node || matcher || name === 'assert' || name === 'expect') inside = Math.max(inside, end(tokens, i + 1));
    if (!node && !matcher && name !== 'assert') continue;
    const first = end(tokens, i + 1, true);
    const expected = node && /^(?:strictEqual|equal|deepEqual|deepStrictEqual|match|throws|rejects)$/i.test(name);
    if (expected && tokens[first] !== ',') continue;
    const args = expected ? tokens.slice(first + 1, end(tokens, first, true)) : tokens.slice(i + 2, first);
    for (const [j, t] of args.entries()) {
      // A string passed to another call (readFileSync(f, 'utf8'), toString('hex')) is no asserted fact.
      if (args[j - 1] === '(' && /^[\w$]+$/.test(args[j - 2] ?? '') && !/^(?:assert|expect)$/.test(args[j - 2]!)) continue;
      if ((quoted(t) || t.startsWith('/') && t.length > 1) && !t.includes('${')) {
        const literal = literalOf(t);
        if (literal) facts.add(literal);
      } else if (/^[1-9]\d*$/.test(t) && /\b(?:status|exitCode|exit|code)\b/i.test(tokens.slice(matcher ? tokens.lastIndexOf('expect', i) : i, first).join(' '))) facts.add(t);
    }
  }
}

export function graded(path: string, source: string, checks: string[]) {
  const relevant = checks.filter((check) => {
    if (!/\b(?:node|vitest|playwright|e2e|npm|pnpm|npx|test)\b/.test(check)) return false;
    const files = check.match(/[\w./*-]+\.(?:[cm]?[jt]sx?|py|go|rs)\b/g)?.filter((f) => /\.(?:test|spec)\.|_test\.|^test_/.test(f)) ?? [];
    return !files.length || files.some((f) => path.endsWith(f.replace(/^\.\//, '')) || f.includes('*') && path.startsWith(f.replace(/^\.\//, '').split('*')[0]!));
  });
  const patterns = relevant.map((check) => {
    const raw = /(?:--test-name-pattern|--testNamePattern|-t|-g|--grep)(?:=|\s+)(?:'([^']*)'|"([^"]*)"|(\S+))/.exec(check);
    const pattern = raw?.[1] ?? raw?.[2] ?? raw?.[3];
    // An invalid pattern selects every test, the stricter reading.
    try { return pattern ? new RegExp(pattern) : null; } catch { return null; }
  });
  const tokens = [...source.matchAll(TOKEN)].filter(([t]) => !t.startsWith('//') && !t.startsWith('/*'));
  const words = tokens.map(([t]) => t);
  const facts = new Set<string>(), tests: string[] = [];
  for (let i = 0; i < words.length; i++) {
    if (!['it', 'test'].includes(words[i]!) || words[i + 1] !== '(' || !quoted(words[i + 2] ?? '')) continue;
    const last = end(words, i + 1);
    if (patterns.some((p) => !p || p.test(value(words[i + 2]!)))) {
      tests.push(source.slice(tokens[i]!.index, (tokens[last]?.index ?? source.length) + 1));
      const expected = new Set<string>(), given = new Set<string>();
      assertions(words.slice(i, last), expected, given);
      // A solution echoes what its own test gave it, so a prompt need not state it; a flag and an exit code are its interface.
      for (const fact of expected) if (!given.has(fact) || fact.startsWith('-') || /^\d+$/.test(fact)) facts.add(fact);
    }
    i = last;
  }
  return { facts, tests };
}
