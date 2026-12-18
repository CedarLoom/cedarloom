import { expect, it } from 'vitest';
import { artifactType } from './artifact-type.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

it('artifact image checked: a PNG or WebP shows only when its first bytes match its type, and an SVG never does', () => {
  expect([
    artifactType('shot.png', PNG),
    artifactType('shot.webp', WEBP),
    artifactType('shot.png', SVG),
    artifactType('shot.webp', PNG),
    artifactType('shot.png', Buffer.from('PNG')),
    artifactType('shot.svg', SVG),
    artifactType('SHOT.SVG', SVG),
    artifactType('result.json', Buffer.from('{"ok": true}\n')),
    artifactType('notes.md', SVG),
    artifactType('trace.bin', Buffer.from([0x00, 0xff, 0xfe])),
    artifactType('page.txt', Buffer.from([0xc3, 0x28])),
  ]).toEqual([
    'png',
    'webp',
    'download',
    'download',
    'download',
    'download',
    'download',
    'text',
    'text',
    'download',
    'download',
  ]);
});
