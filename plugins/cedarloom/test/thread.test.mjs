import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGENT_LINE, agentPost } from '../watcher/thread.mjs';

const posted = (text) => agentPost(text).slice(0, -`\n\n${AGENT_LINE}`.length);

test('agent text images: outside-host embeds outside code become links or text, attachment and code images stay', () => {
  const demoted = {
    'See ![chart](https://example.com/c.png?d=1).': 'See [chart](https://example.com/c.png?d=1).',
    '![a](//example.com/a.png) ![b](\\/\\/example.com/b.png) ![c](&#104;ttps://example.com/c)': '[a](//example.com/a.png) [b](\\/\\/example.com/b.png) [c](&#104;ttps://example.com/c)',
    // A definition anywhere, in a quote too, counts for every reference.
    '![x][r] ![r]\n\n> [r]: https://example.com/x.png': '[x][r] [r]\n\n> [r]: https://example.com/x.png',
    // An inline image this check cannot read is no reference, whatever the definitions say.
    '![a](https://example.com/(x))\n\n[a]: /ok.png': '[a](https://example.com/(x))\n\n[a]: /ok.png',
    '![a ![b](/u.png)](https://example.com/v)': '[a ![b](/u.png)](https://example.com/v)',
    '<img src="https://example.com/a.png"> <IMG SRC=https://example.com/b> <image src="https://example.com/c">': '&lt;img src="https://example.com/a.png"> &lt;IMG SRC=https://example.com/b> &lt;image src="https://example.com/c">',
    '<picture><source srcset="https://example.com/a.png 2x"><img src="/a.png"></picture>': '&lt;picture><source srcset="https://example.com/a.png 2x"><img src="/a.png"></picture>',
    // Raw HTML wins over a code span, and an HTML block holds no code.
    'x <a title="`"><img src="https://example.com/y"></a> `': 'x <a title="`">&lt;img src="https://example.com/y"></a> `',
    '<div>\n`<img src="https://example.com/x">`\n</div>': '<div>\n`&lt;img src="https://example.com/x">`\n</div>',
    '<pre>\n\n```\n<img src="https://example.com/p">\n```\n</pre>': '<pre>\n\n```\n&lt;img src="https://example.com/p">\n```\n</pre>',
    // An unclosed or indented fence, and a table cell, hold no code here.
    '- a\n  ```\n![x](https://example.com/l.png)': '- a\n  ```\n[x](https://example.com/l.png)',
    '| `![x](https://example.com/t)|` |': '| `[x](https://example.com/t)|` |',
    '\\`![x](https://example.com/a)\\`': '\\`[x](https://example.com/a)\\`',
  };
  for (const [text, want] of Object.entries(demoted)) assert.equal(posted(text), want);

  const kept = [
    '![shot](https://github.com/user-attachments/assets/0f1e2d3c)',
    '![shot](https://private-user-images.githubusercontent.com/1/2.png?jwt=a&b=c)',
    '![logo](docs/logo.png) ![r][logo]\n\n[logo]: /docs/logo.png',
    '<img src="https://github.com/user-attachments/assets/0f1e" width="300">',
    'Run `![x](https://example.com/a.png)` here.',
    'Intro.\n\n```md\n![x](https://example.com/a.png)\n<img src="https://example.com/b.png">\n```\nAfter.',
    'Wow! [a link](https://example.com) stays, so do vec![1, 2] and \\![x](https://example.com/y).',
  ];
  for (const text of kept) assert.equal(posted(text), text);
});
