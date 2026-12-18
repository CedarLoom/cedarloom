import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGENT_LINE, agentPost } from '../watcher/thread.mjs';

const posted = (text) => agentPost(text).slice(0, -`\n\n${AGENT_LINE}`.length);

test('agent text images: outside-host embeds outside code become links or text, attachment and code images stay', () => {
  assert.equal(posted('See ![chart](https://example.com/c.png?d=1).'), 'See [chart](https://example.com/c.png?d=1).');
  assert.equal(posted('![a](//example.com/a.png) ![b](\\/\\/example.com/b.png) ![c](&#104;ttps://example.com/c)'), '[a](//example.com/a.png) [b](\\/\\/example.com/b.png) [c](&#104;ttps://example.com/c)');
  assert.equal(posted('![x][r] ![r]\n\n[r]: https://example.com/x.png'), '[x][r] [r]\n\n[r]: https://example.com/x.png');
  // The outer image of a nested one has an outside URL too.
  assert.equal(posted('![a ![b](/u.png)](https://example.com/v)'), '[a ![b](/u.png)](https://example.com/v)');
  assert.equal(posted('<img src="https://example.com/a.png"> <IMG SRC=https://example.com/b>'), '&lt;img src="https://example.com/a.png"> &lt;IMG SRC=https://example.com/b>');
  assert.equal(posted('<picture><source srcset="https://example.com/a.png 2x"><img src="/a.png"></picture>'), '&lt;picture><source srcset="https://example.com/a.png 2x"><img src="/a.png"></picture>');
  // An escaped backtick opens no code span.
  assert.equal(posted('\\`![x](https://example.com/a)\\`'), '\\`[x](https://example.com/a)\\`');

  const kept = [
    '![shot](https://github.com/user-attachments/assets/0f1e2d3c)',
    '![shot](https://private-user-images.githubusercontent.com/1/2.png?jwt=a&b=c)',
    '![logo](docs/logo.png) ![r][logo]\n\n[logo]: /docs/logo.png',
    '<img src="https://github.com/user-attachments/assets/0f1e" width="300">',
    'Run `![x](https://example.com/a.png)` here.',
    '```md\n![x](https://example.com/a.png)\n<img src="https://example.com/b.png">\n```',
    'Wow! [a link](https://example.com) stays.',
  ];
  for (const text of kept) assert.equal(posted(text), text);
});
