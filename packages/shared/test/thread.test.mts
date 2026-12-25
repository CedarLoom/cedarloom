import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGENT_LINE, agentPost } from '../src/thread.mts';

const posted = (text: string) => agentPost(text).slice(0, -`\n\n${AGENT_LINE}`.length);

test('agent text: a secret of a recognizable shape is posted as [redacted], and a name beside a value stays as written', () => {
  assert.equal(posted('It failed with `ghp_0123456789abcdefghijABCDEFGHIJ012345`.'), 'It failed with `[redacted]`.');
  assert.equal(posted('curl -H "Authorization: Bearer abcdefghijklmnop0123" https://user:hunter2hunter2@example.com/x'), 'curl -H "Authorization: Bearer [redacted]" https://user:[redacted]@example.com/x');
  for (const kept of ['type Login = { token: string; password: string }', 'Set `API_KEY=<your key>` and `password=changeme123` in the file.', 'The secret: rotation runs weekly.']) assert.equal(posted(kept), kept);
});

test('agent text images: outside-host embeds outside code become links or text, attachment and code images stay', () => {
  const demoted = {
    'See ![chart](https://example.com/c.png?d=1).': 'See [chart](https://example.com/c.png?d=1).',
    '![a](//example.com/a.png) ![b](\\/\\/example.com/b.png) ![c](&#104;ttps://example.com/c)': '[a](//example.com/a.png) [b](\\/\\/example.com/b.png) [c](&#104;ttps://example.com/c)',
    // A definition anywhere, in a quote, across lines or with code in its label, makes every reference a link.
    '![x][r] ![r]\n\n> [r]: https://example.com/x.png': '[x][r] [r]\n\n> [r]: https://example.com/x.png',
    '![x][r s]\n\n[r\ns]: https://example.com/l.png': '[x][r s]\n\n[r\ns]: https://example.com/l.png',
    '![x][`r`]\n\n[`r`]: https://example.com/a.png': '[x][`r`]\n\n[`r`]: https://example.com/a.png',
    '![logo](docs/logo.png) ![r][logo]\n\n[logo]: /docs/logo.png': '![logo](docs/logo.png) [r][logo]\n\n[logo]: /docs/logo.png',
    // An inline image this check cannot read is no reference, whatever the definitions say.
    '![a](https://example.com/(x))\n\n[a]: /ok.png': '[a](https://example.com/(x))\n\n[a]: /ok.png',
    '![a ![b](/u.png)](https://example.com/v)': '[a ![b](/u.png)](https://example.com/v)',
    '<img src="https://example.com/a.png"> <IMG SRC=https://example.com/b> <image src="https://example.com/c">': '&lt;img src="https://example.com/a.png"> &lt;IMG SRC=https://example.com/b> &lt;image src="https://example.com/c">',
    '<picture><source srcset="https://example.com/a.png 2x"><img src="/a.png"></picture>': '&lt;picture><source srcset="https://example.com/a.png 2x"><img src="/a.png"></picture>',
    // Raw HTML wins over a code span, and an HTML block holds no code.
    'x <a title="`"><img src="https://example.com/y"></a> `': 'x <a title="`">&lt;img src="https://example.com/y"></a> `',
    '<div>\n`<img src="https://example.com/x">`\n</div>': '<div>\n`&lt;img src="https://example.com/x">`\n</div>',
    '<pre>\n\n```\n<img src="https://example.com/p">\n```\n</pre>': '<pre>\n\n```\n&lt;img src="https://example.com/p">\n```\n</pre>',
    // An unclosed or indented fence, a fence after an indented one, a fence after a line only Unicode spaces fill, a code span across
    // lines and a table cell hold no code here.
    '- a\n  ```\n![x](https://example.com/l.png)': '- a\n  ```\n[x](https://example.com/l.png)',
    '  ```\n```\n<img src="https://example.com/f.png">\n```': '  ```\n```\n&lt;img src="https://example.com/f.png">\n```',
    '<div>\n\u00a0\n```\n<img src="https://example.com/n.png">\n```': '<div>\n\u00a0\n```\n&lt;img src="https://example.com/n.png">\n```',
    'a `b\nc` ![x](https://example.com/s.png) `d`': 'a `b\nc` [x](https://example.com/s.png) `d`',
    'a | `b\nc` ![x](https://example.com/s.png) `d` `': 'a | `b\nc` [x](https://example.com/s.png) `d` `',
    // No fence after a line that starts with `<` holds code.
    'a\n<b>\n```\nx\n\n```\n<img src="https://example.com/h.png">\n```': 'a\n<b>\n```\nx\n\n```\n&lt;img src="https://example.com/h.png">\n```',
    '<x y\n```\nx\n\n```\n<img src="https://example.com/i.png">\n```': '<x y\n```\nx\n\n```\n&lt;img src="https://example.com/i.png">\n```',
    'a\n<b>\n<!--\n\n```\n-->\n<img src="https://example.com/k.png">\n```': 'a\n<b>\n<!--\n\n```\n-->\n&lt;img src="https://example.com/k.png">\n```',
    'a\n<b>\n<pre>\n\n```\n</pre>\n<img src="https://example.com/p.png">\n```': 'a\n<b>\n<pre>\n\n```\n</pre>\n&lt;img src="https://example.com/p.png">\n```',
    // A line break U+2028 in a fence's info string, and a byte-order mark before the first fence.
    '~~~ a\u2028\nx\n~~~\n![x](https://example.com/ls.png)\n~~~': '~~~ a\u2028\nx\n~~~\n[x](https://example.com/ls.png)\n~~~',
    '\uFEFF```\nx\n```\n![x](https://example.com/bom.png)\n```': '\uFEFF```\nx\n```\n[x](https://example.com/bom.png)\n```',
    '| `![x](https://example.com/t)|` |': '| `[x](https://example.com/t)|` |',
    '\\`![x](https://example.com/a)\\`': '\\`[x](https://example.com/a)\\`',
  };
  for (const [text, want] of Object.entries(demoted)) assert.equal(posted(text), want);

  const kept = [
    '![shot](https://github.com/user-attachments/assets/0f1e2d3c)',
    '![shot](https://private-user-images.githubusercontent.com/1/2.png?jwt=a&b=c)',
    '![logo](docs/logo.png) and ![r][logo] with no definition',
    '<img src="https://github.com/user-attachments/assets/0f1e" width="300">',
    'Run `![x](https://example.com/a.png)` here.',
    'Intro.\n\n```md\n![x](https://example.com/a.png)\n<img src="https://example.com/b.png">\n```\nAfter.',
    'Wow! [a link](https://example.com) stays, so do vec![1, 2] and \\![x](https://example.com/y).',
  ];
  for (const text of kept) assert.equal(posted(text), text);
});
