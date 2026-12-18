import { isUtf8 } from 'node:buffer';

/**
 * How the app serves an artifact a worker wrote: `png` or `webp` as an image, `text` as plain text, `download` as bytes to
 * save. An image name shows as an image only when its first bytes match its type; an SVG can hold a script, so it is
 * only ever a download, as are bytes that are not UTF-8 text.
 */
export type ArtifactType = 'png' | 'webp' | 'text' | 'download';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const RIFF = Buffer.from('RIFF');
const WEBP = Buffer.from('WEBP');

// Whether `bytes` are UTF-8 text without a NUL byte.
const isText = (bytes: Buffer): boolean => !bytes.includes(0) && isUtf8(bytes);

/** The type of artifact `name` with `bytes`, by its name's extension and its first bytes. */
export const artifactType = (name: string, bytes: Buffer): ArtifactType => {
  const extension = name.toLowerCase().split('.').at(-1);
  if (extension === 'png') return bytes.subarray(0, 8).equals(PNG) ? 'png' : 'download';
  if (extension === 'webp')
    return bytes.subarray(0, 4).equals(RIFF) && bytes.subarray(8, 12).equals(WEBP) ? 'webp' : 'download';
  if (extension === 'svg') return 'download';
  return isText(bytes) ? 'text' : 'download';
};
