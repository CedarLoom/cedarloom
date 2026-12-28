// The one table of test files and skipped tests, by language, for the merge's weakened-test check (packages/watcher/src/merge/hold.mts)
// and the gate's red test run (skills/workflow/scripts/gate.mts --red-tests). Paths and lines are text others write: each pattern starts
// at an anchor or bounds what it repeats, so its time grows with the text's length alone.
interface TestLanguage {
  file: RegExp;
  // What skips a test in an added line. The one group is what the merge's reason shows, so it holds no free text of the line.
  skips: RegExp[];
  // A skip under one comparison with a platform, in its own line or in the `if` right above it, as gofmt writes it. It names the values
  // each language knows: a comparison with a misspelled one can skip the test everywhere.
  platform?: RegExp;
}

const quoted = (names: string) => `(?:'(?:${names})'|"(?:${names})")`;
const either = (...forms: string[]) => new RegExp(forms.map((f) => `(?:${f})`).join('|'), 'gm');
// An `if` with the condition alone, up to the statement it opens with, in a language with braces.
const braced = (condition: string) => String.raw`^[ \t]*(?:\}\s*else\s+)?if\s*\(\s*${condition}\s*\)\s*\{?\s*`;

const NODE_OS = String.raw`process\.platform\s*[!=]==?\s*${quoted('win32|linux|darwin|freebsd')}`;
const PYTHON_OS = String.raw`(?:sys\.platform\s*[!=]=\s*${quoted('win32|linux|darwin|cygwin')}|(?:not\s+)?sys\.platform\.startswith\(\s*${quoted('win|win32|linux|darwin|cygwin|freebsd')}\s*\)|platform\.system\(\)\s*[!=]=\s*${quoted('Windows|Linux|Darwin')}|os\.name\s*[!=]=\s*${quoted('nt|posix')})`;
const GO_OS = String.raw`runtime\.GOOS\s*[!=]=\s*"(?:windows|linux|darwin|freebsd|netbsd|openbsd|android|ios|js|wasip1|plan9|solaris|aix)"`;
const RUST_OS = String.raw`(?:windows|unix|target_os\s*=\s*"(?:windows|linux|macos|android|ios|freebsd)"|target_family\s*=\s*"(?:windows|unix|wasm)")`;
const RUBY_OS = String.raw`(?:Gem\.win_platform\?|RUBY_PLATFORM\s*=~\s*\/(?:darwin|linux|freebsd|(?:mswin|mingw|cygwin)(?:\|(?:mswin|mingw|cygwin))*)\/i?)`;
const CSHARP_OS = String.raw`!?(?:OperatingSystem\.Is(?:Windows|Linux|MacOS|FreeBSD)\(\)|RuntimeInformation\.IsOSPlatform\(\s*OSPlatform\.(?:Windows|Linux|OSX|FreeBSD)\s*\))`;
const PHP_OS = String.raw`(?:PHP_OS_FAMILY\s*[!=]==?\s*${quoted('Windows|Linux|Darwin|BSD')}|${quoted('Windows|Linux|Darwin|BSD')}\s*[!=]==?\s*PHP_OS_FAMILY|DIRECTORY_SEPARATOR\s*[!=]==?\s*'\\\\'|'\\\\'\s*[!=]==?\s*DIRECTORY_SEPARATOR)`;

const LANGUAGES: TestLanguage[] = [
  { // JavaScript and TypeScript. It finds the extension first and reads back from it once.
    file: /\.(?:[cm]?[jt]s|[jt]sx)$(?<=(?:\.(?:test|spec)\.(?:[^/]*\.)?|(?:^|\/)(?:tests?|__tests__)\/.*\.)(?:[cm]?[jt]s|[jt]sx))/,
    skips: [/(\.(?:only|skip)\()/g, /\b((?:it|test|describe|t)\.todo\()/g, /\b(x(?:it|test|describe)\()/g],
    platform: either(String.raw`${braced(NODE_OS)}(?:return\s+)?\w+\.skip\(`, String.raw`\.skip\(\s*${NODE_OS}\s*[,)]`),
  },
  { // Python: pytest and unittest
    file: /^(?=.*\.py$).*?(?:(?:^|\/)(?:tests?\/|test_[^/]*$|tests\.py$)|_test\.py$)/,
    skips: [/\b(mark\.skip(?:if)?\b|pytest\.skip\(|unittest\.skip(?:If|Unless)?\b|skipTest\()/g, /@(skip(?:If|Unless)?)\b/g, /\braise\s+(?:\w+\.)?(SkipTest)\b/g],
    platform: either(
      String.raw`^[ \t]*(?:el)?if\s+${PYTHON_OS}\s*:\s*(?:pytest\.skip\(|self\.skipTest\(|raise\s+(?:\w+\.)?SkipTest\b)`,
      String.raw`\b(?:mark\.skipif|(?:unittest\.)?skip(?:If|Unless))\(\s*${PYTHON_OS}\s*[,)]`,
    ),
  },
  { // Go
    file: /_test\.go$/,
    skips: [/(\.Skip(?:f|Now)?\()/g],
    platform: either(String.raw`^[ \t]*(?:\}\s*else\s+)?if\s+${GO_OS}\s*\{\s*\w+(?:\.T\(\))?\.Skip(?:f|Now)?\(`),
  },
  { // Rust
    file: /^(?=.*\.rs$).*?(?:(?:^|\/)tests?\/|(?:^|[/_])tests?\.rs$)/,
    skips: [/(#\[ ?ignore)\b/g, /\bcfg_attr\(.{0,300}?,\s*(ignore)\b/g],
    platform: either(String.raw`\bcfg_attr\(\s*(?:${RUST_OS}|not\(\s*${RUST_OS}\s*\))\s*,\s*ignore\b`),
  },
  { // Ruby: RSpec and Minitest
    file: /^(?=.*\.rb$).*?(?:(?:^|\/)(?:tests?\/|spec\/|test_[^/]*$)|_(?:spec|test)\.rb$)/,
    skips: [
      /(?:^|[{;]|\b(?:do|then|and|or|return)\b)\s*(skip|pending|x(?:it|describe|context|specify|example|feature|scenario))\b(?!\s*[=.:,?])/g,
      /^\s*(?:RSpec\.)?(?:it|specify|example|describe|context|feature|scenario|test)\b.*?,\s*(:(?:skip|pending)\b|(?:skip|pending):(?!\s*(?:false|nil)\b))/g,
    ],
    platform: either(
      String.raw`^[ \t]*(?:els)?(?:if|unless)\s+${RUBY_OS}\s+(?:then\s+)?skip\b`,
      String.raw`^[ \t]*skip(?:\s*\(?\s*(?:"[^"]*"|'[^']*')\s*\)?)?\s+(?:if|unless)\s+${RUBY_OS}\s*$`,
    ),
  },
  { // Java and Kotlin: JUnit, TestNG, kotlin.test and Kotest. @DisabledOnOs and @EnabledOnOs name a platform, so no pattern holds them.
    file: /^(?=.*\.(?:java|kt)$).*?(?:(?:^|\/)(?:tests?\/|src\/\w*Test\/|Test[A-Z][^/]*$)|(?:Tests?|TestCase|[a-z\d]IT)\.(?:java|kt)$)/,
    skips: [/@(?:[\w.]{1,80}\.)?(Disabled|Ignore)\b/g, /(?:@Test|\.config)\([^)]{0,200}\b(enabled ?= ?false)\b/g, /\b(x(?:test|it|describe|context|should|given|feature|scenario)\()/g],
  },
  { // C#: xUnit, NUnit and MSTest
    file: /^(?=.*\.cs$).*?(?:(?:^|\/)(?:tests?|[^/]*Tests?)\/|Tests?\.cs$)/,
    skips: [/[[,(]\s*(Ignore)\s*[\](=]/g, /\b(?:Fact|Theory|Data)(?:Attribute)?\([^\]]{0,300}\b(Skip) ?=/g, /\b(Assert\.(?:Ignore|Inconclusive|Skip(?:When|Unless)?)\(|Skip\.If(?:Not)?\()/g],
    platform: either(String.raw`${braced(CSHARP_OS)}Assert\.(?:Ignore|Inconclusive|Skip)\(`, String.raw`\b(?:Assert\.Skip(?:When|Unless)|Skip\.If(?:Not)?)\(\s*${CSHARP_OS}\s*[,)]`),
  },
  { // PHP: PHPUnit and Pest. A number after ->skip( is a collection's.
    file: /^(?=.*\.php$).*?(?:(?:^|\/)[Tt]ests?\/|Test\.php$)/,
    skips: [/\b(markTest(?:Skipped|Incomplete)\()/g, /->(skip\((?!\s*\d)|todo\()/g],
    platform: either(String.raw`${braced(PHP_OS)}(?:\$this->|self::|static::)markTestSkipped\(`, String.raw`->skip\(\s*${PHP_OS}\s*[,)]`),
  },
];

const languageOf = (path: string) => LANGUAGES.find(({ file }) => file.test(path));
export const isTestFile = (path: string) => languageOf(path) !== undefined;

// How the added lines of a test file's patch skip tests, or run only some, but for a skip on one platform.
export function addedSkips(path: string, patch: string): string[] {
  const language = languageOf(path);
  if (!language) return [];
  const hits = new Set<string>();
  // The line above in the changed file, past a lone brace.
  let above = '';
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@')) above = '';
    if (!/^[+ ]/.test(line)) continue;
    const text = line.slice(1);
    if (line.startsWith('+')) {
      const both = `${above}\n${text}`;
      const rest = language.platform ? both.replace(language.platform, (hit) => (hit.includes('\n') ? '\n' : '')) : both;
      const own = rest.slice(rest.lastIndexOf('\n') + 1);
      for (const skip of language.skips) for (const [, how] of own.matchAll(skip)) hits.add(how!);
    }
    if (text.trim() !== '{') above = text;
  }
  return [...hits];
}
