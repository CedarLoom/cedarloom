import tokens from '@cedarloom/brand/tokens.json' with { type: 'json' };

// Each text color with the grounds the brand rates it on (the descriptions of tokens.json), and ink on the fills of a question.
const PAIRS = (
  [
    ['ink', ['page', 'surface', 'raised', 'accent-soft', 'warn-fill', 'danger-fill']],
    ['ink-2', ['page', 'surface', 'raised', 'accent-soft']],
    ['accent', ['page', 'surface', 'raised', 'accent-soft']],
    ['accent-hover', ['page', 'surface', 'raised', 'accent-soft']],
    ['on-accent', ['accent', 'accent-hover']],
    ['danger-text', ['page', 'surface', 'danger-fill']],
    ['warn-text', ['page', 'warn-fill']],
    ['success', ['page', 'surface', 'raised']],
  ] as const
).flatMap(([ink, grounds]) => grounds.map((ground) => [ink, ground] as const));
type Token = (typeof PAIRS)[number][number];

const brandColor = (scheme: 'light' | 'dark', token: Token): string => {
  const value = tokens.color[scheme][token].$value;
  return 'hex' in value ? value.hex : `${value.colorSpace}(${value.components.join(' ')})`;
};

// The WCAG 2.2 relative luminance of what the browser paints when it lays the colors over each other.
const luminance = (context: CanvasRenderingContext2D, layers: readonly string[]): number => {
  for (const layer of layers) {
    context.fillStyle = layer;
    context.fillRect(0, 0, 1, 1);
  }
  const [red = 0, green = 0, blue = 0] = [...context.getImageData(0, 0, 1, 1).data].map((byte) => {
    const share = byte / 255;
    return share <= 0.040_45 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

/** Whether some text of a theme stands under 4.5:1 on its ground, a color it leaves out being the brand's. */
export const hardToRead = ({
  scheme,
  colors,
}: {
  scheme: 'light' | 'dark';
  colors: Readonly<Record<string, string>>;
}): boolean => {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (context === null) return false;
  const color = (token: Token): string => colors[token] ?? brandColor(scheme, token);
  // The body is painted in `surface` and a card on it in `page`; every other ground lies on either.
  const body = [scheme === 'light' ? '#fff' : '#000', color('surface')];
  const card = [...body, color('page')];
  const stacks = (ground: Token): string[][] => {
    if (ground === 'page') return [card];
    return [ground === 'surface' ? body : [...body, color(ground)], [...card, color(ground)]];
  };
  return PAIRS.some(([ink, ground]) =>
    stacks(ground).some((under) => {
      const [a, b] = [luminance(context, under), luminance(context, [...under, color(ink)])];
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5;
    }),
  );
};
