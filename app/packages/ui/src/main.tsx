// oxlint-disable-next-line import/no-unassigned-import -- it sets zod up before the first schema
import '@cedarloom/core/zod-jitless';
// Mantine's global styles, then those of the components the UI uses and the parts they render, in the order of @mantine/core/styles.css.
import '@mantine/core/styles/baseline.css';
import '@mantine/core/styles/default-css-variables.css';
import '@mantine/core/styles/global.css';
import '@mantine/core/styles/ScrollArea.css';
import '@mantine/core/styles/UnstyledButton.css';
import '@mantine/core/styles/FloatingIndicator.css';
import '@mantine/core/styles/VisuallyHidden.css';
import '@mantine/core/styles/Paper.css';
import '@mantine/core/styles/Overlay.css';
import '@mantine/core/styles/Popover.css';
import '@mantine/core/styles/Loader.css';
import '@mantine/core/styles/ActionIcon.css';
import '@mantine/core/styles/CloseButton.css';
import '@mantine/core/styles/Group.css';
import '@mantine/core/styles/ModalBase.css';
import '@mantine/core/styles/Input.css';
import '@mantine/core/styles/Alert.css';
import '@mantine/core/styles/Text.css';
import '@mantine/core/styles/Anchor.css';
import '@mantine/core/styles/Combobox.css';
import '@mantine/core/styles/InlineInput.css';
import '@mantine/core/styles/Checkbox.css';
import '@mantine/core/styles/CheckboxIndicator.css';
import '@mantine/core/styles/Chip.css';
import '@mantine/core/styles/Burger.css';
import '@mantine/core/styles/Button.css';
import '@mantine/core/styles/Code.css';
import '@mantine/core/styles/Drawer.css';
import '@mantine/core/styles/Modal.css';
import '@mantine/core/styles/Kbd.css';
import '@mantine/core/styles/List.css';
import '@mantine/core/styles/Menu.css';
import '@mantine/core/styles/Notification.css';
import '@mantine/core/styles/Pill.css';
import '@mantine/core/styles/PillsInput.css';
import '@mantine/core/styles/PasswordInput.css';
import '@mantine/core/styles/Radio.css';
import '@mantine/core/styles/SegmentedControl.css';
import '@mantine/core/styles/SimpleGrid.css';
import '@mantine/core/styles/Skeleton.css';
import '@mantine/core/styles/Stack.css';
import '@mantine/core/styles/Switch.css';
import '@mantine/core/styles/Table.css';
import '@mantine/core/styles/Tabs.css';
import '@mantine/core/styles/ThemeIcon.css';
import '@mantine/core/styles/Title.css';
import '@mantine/core/styles/Tooltip.css';
import './brand.css';
import {
  Anchor,
  type CSSVariablesResolver,
  createTheme,
  defaultVariantColorsResolver,
  MantineProvider,
  Paper,
  parseThemeColor,
  type VariantColorsResolver,
} from '@mantine/core';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { api } from './api.ts';
import { createRoot } from 'react-dom/client';
import { language } from './message.ts';
import { restoreScope } from './repo-scope.tsx';
import { openSession } from './session.ts';
import { routerFor } from './views.tsx';

// The accent from the brand tokens, mixed toward white (0 to 5) and black (7 to 9) around shade 6, the shade that fills use.
const accent = (share: number, end: 'white' | 'black'): string =>
  `color-mix(in srgb, var(--cl-accent) ${share}%, ${end})`;
// Mantine's surface, text, link and control colors take the brand tokens in both schemes.
const tokens = {
  '--mantine-color-body': 'var(--cl-surface)',
  '--mantine-color-text': 'var(--cl-ink)',
  '--mantine-color-dimmed': 'var(--cl-ink-2)',
  '--mantine-color-error': 'var(--cl-danger-text)',
  '--mantine-color-anchor': 'var(--cl-ink)',
  '--mantine-color-default-border': 'var(--cl-control-line)',
  '--mantine-primary-color-contrast': 'var(--cl-on-accent)',
};
// Accent fills take the primary contrast token so text on the accent stays readable in both schemes.
const variantColorResolver: VariantColorsResolver = (input) => {
  const colors = defaultVariantColorsResolver(input);
  const filledAccent =
    input.variant === 'filled' && parseThemeColor({ color: input.color, theme: input.theme }).color === 'accent';
  return filledAccent ? { ...colors, color: 'var(--mantine-primary-color-contrast)' } : colors;
};
const theme = createTheme({
  colors: {
    accent: [
      accent(10, 'white'),
      accent(20, 'white'),
      accent(35, 'white'),
      accent(50, 'white'),
      accent(70, 'white'),
      accent(85, 'white'),
      'var(--cl-accent)',
      accent(85, 'black'),
      accent(70, 'black'),
      accent(55, 'black'),
    ],
  },
  primaryColor: 'accent',
  primaryShade: 6,
  respectReducedMotion: true,
  fontFamily: 'var(--cl-font-family)',
  headings: { fontFamily: 'var(--cl-font-family)', fontWeight: 'var(--cl-font-weight-strong)' },
  components: {
    Anchor: Anchor.extend({ defaultProps: { underline: 'always' } }),
    // Cards sit raised: the page's fill and the raised shadow on the surface the views sit on.
    Paper: Paper.extend({
      defaultProps: { bg: 'var(--cl-page)' },
      vars: () => ({ root: { '--paper-shadow': 'var(--cl-shadow-raised)' } }),
    }),
  },
  variantColorResolver,
});
const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {},
  light: tokens,
  dark: {
    ...tokens,
    // Mantine derives these from shade 9 with functions that read var(), hex, rgb or hsl colors, not color-mix().
    '--mantine-color-accent-light': 'color-mix(in srgb, var(--cl-accent) 15%, var(--cl-surface))',
    '--mantine-color-accent-light-hover': 'color-mix(in srgb, var(--cl-accent) 25%, var(--cl-surface))',
  },
});

// Screen readers and hyphenation take the language of the text from the page.
document.documentElement.lang = language;

// A printed link pasted into a tab that shows the page changes only the fragment, which loads no page.
addEventListener('hashchange', () => {
  if (location.hash.startsWith('#t=')) location.reload();
});

// The session takes the token out of the address before the router reads it.
const session = openSession(api(), location, history);
restoreScope(location, history, localStorage);
const router = routerFor(() => session);
// The server runs on this machine, so the browser's online state never holds or repeats a read; a failure shows at once.
const queries = new QueryClient({
  queryCache: new QueryCache({ onError: reportError }),
  defaultOptions: { queries: { retry: false, networkMode: 'always', refetchOnReconnect: false } },
});

createRoot(document.body.appendChild(document.createElement('div'))).render(
  <MantineProvider theme={theme} cssVariablesResolver={cssVariablesResolver} defaultColorScheme="auto">
    <QueryClientProvider client={queries}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </MantineProvider>,
);
