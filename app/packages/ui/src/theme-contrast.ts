import tokens from '@cedarloom/brand/tokens.json' with { type: 'json' };

// Each text color with the grounds it stands on, by their tokens.
const PAIRS = [
  ['ink', 'page'],
  ['ink', 'surface'],
  ['ink', 'raised'],
  ['ink-2', 'page'],
  ['ink-2', 'surface'],
  ['ink-2', 'raised'],
  ['on-accent', 'accent'],
] as const;

const brandColor = (scheme: 'light' | 'dark', token: (typeof PAIRS)[number][number]): string => {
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
  const color = (token: (typeof PAIRS)[number][number]): string => colors[token] ?? brandColor(scheme, token);
  return PAIRS.some(([ink, ground]) => {
    const under = [scheme === 'light' ? '#fff' : '#000', color('page'), color(ground)];
    const [a, b] = [luminance(context, under), luminance(context, [...under, color(ink)])];
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5;
  });
};
