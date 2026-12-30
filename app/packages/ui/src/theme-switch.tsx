import { type ExtensionList, extensionThemes, themeShown } from '@cedarloom/core';
import { NativeSelect, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { Moon, Sun } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useMemo } from 'react';
import { browserChoice } from './browser-choice.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';
import { singleKeys, useSingleKeys } from './single-keys.ts';
import { hardToRead } from './theme-contrast.ts';
import { KeyTip } from './top-chip.tsx';
import { typingIn } from './typing.ts';

// The themes of @cedarloom/brand by their scheme, Mantine's. The first of each is the brand's default for it.
const THEMES = { light: ['light', 'paper'], dark: ['dark', 'midnight', 'contrast'] } as const;
type Scheme = keyof typeof THEMES;
// A theme of the brand, or one of an extension as `<extension>/<theme>`.
type Theme = (typeof THEMES)[Scheme][number] | `${string}/${string}`;
const CHOICES = ['auto', 'light', 'dark', 'midnight', 'paper', 'contrast'] as const;

const ofExtension = (kept: string): kept is Theme => kept.includes('/');
const isTheme = (value: string): value is Theme =>
  ofExtension(value) || [...THEMES.light, ...THEMES.dark].some((theme) => theme === value);

// The theme used last in each scheme, a preference of this browser; the scheme itself is Mantine's to keep.
const last = {
  light: browserChoice<Theme>('cedarloom.theme.light', THEMES.light, ofExtension),
  dark: browserChoice<Theme>('cedarloom.theme.dark', THEMES.dark, ofExtension),
};

// The themes of the approved extensions, from the list the shell asks for; none until it arrives.
// shortcut: a reload shows Light or Dark until then; keep the picked colors in localStorage if that flash disturbs.
const useExtensionThemes = () => extensionThemes(dataOf(useAnswer<ExtensionList>(['extensions'], null).answered) ?? []);

/**
 * The theme picked, `auto` as the system, and the way to pick another. The pick of a theme of an extension that is off
 * stays kept, so it holds again once the extension is back.
 */
export const useThemeChoice = (): [string, (choice: string) => void] => {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const themes = useExtensionThemes();
  const light = last.light.use();
  const dark = last.dark.use();
  const choice = colorScheme === 'auto' ? 'auto' : themeShown({ light, dark }[colorScheme], themes, colorScheme);
  const choose = (next: string): void => {
    if (next === 'auto') {
      setColorScheme('auto');
      return;
    }
    if (!isTheme(next)) return;
    const scheme =
      themes.find(({ id }) => id === next)?.scheme ?? (THEMES.light.some((theme) => theme === next) ? 'light' : 'dark');
    last[scheme].choose(next);
    setColorScheme(scheme);
  };
  return [choice, choose];
};

/** The theme shown, the other one with its icon, and the switch to it, for Settings and the command palette. */
export const useThemeToggle = (): {
  scheme: 'light' | 'dark';
  other: 'light' | 'dark';
  icon: ReactNode;
  toggle: () => void;
} => {
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light', { getInitialValueInEffect: false });
  return useMemo(() => {
    const other = scheme === 'dark' ? 'light' : 'dark';
    return {
      scheme,
      other,
      icon: other === 'dark' ? <Moon size={16} aria-hidden /> : <Sun size={16} aria-hidden />,
      toggle: () => setColorScheme(other),
    };
  }, [scheme, setColorScheme]);
};

/** Shows the theme on every view and switches to the other one by the key t. */
export const useTheme = (): void => {
  const { scheme, toggle } = useThemeToggle();
  const [choice] = useThemeChoice();
  const colors = useExtensionThemes().find(({ id }) => id === choice)?.colors;
  // A theme of an extension is the scheme with its colors over the brand's tokens.
  useEffect(() => {
    const { style } = document.documentElement;
    const changed = Object.entries(colors ?? {});
    for (const [token, color] of changed) style.setProperty(`--cl-${token}`, color);
    return () => {
      for (const [token] of changed) style.removeProperty(`--cl-${token}`);
    };
  }, [colors]);
  // Mantine's colors follow its own attribute, the brand tokens data-theme: both take the scheme Mantine computes.
  // A named theme stands in data-cl-theme beside them; light and dark are the scheme alone.
  useEffect(() => {
    const page = document.documentElement.dataset;
    page['theme'] = scheme;
    if (choice === 'auto' || choice === scheme || ofExtension(choice)) delete page['clTheme'];
    else page['clTheme'] = choice;
  }, [scheme, choice]);
  // @mantine/hooks is only @mantine/core's peer, so the key t is listened for here.
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (
      typingIn(event.target) ||
      !singleKeys() ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.key.toLowerCase() !== 't'
    ) {
      return;
    }
    event.preventDefault();
    toggle();
  });
  useEffect(() => {
    document.documentElement.addEventListener('keydown', onKeyDown);
    return () => document.documentElement.removeEventListener('keydown', onKeyDown);
  }, []);
};

/** The list of themes, for Settings. */
export const ThemeSelect = (): ReactNode => {
  const [choice, choose] = useThemeChoice();
  const offered = Object.groupBy(useExtensionThemes(), ({ extension }) => extension);
  return (
    <NativeSelect
      aria-label={text('ui.display.theme')}
      w="fit-content"
      value={choice}
      data={[
        ...CHOICES.map((theme) => ({ value: theme, label: text('ui.theme.name', { theme }) })),
        ...Object.entries(offered).map(([extension, themes = []]) => ({
          group: extension,
          items: themes.map((theme) => ({
            value: theme.id,
            label: hardToRead(theme) ? text('ui.theme.hard', { name: theme.title }) : theme.title,
          })),
        })),
      ]}
      onChange={(event) => choose(event.currentTarget.value)}
    />
  );
};

/** The same switch as an icon, for the top bar. */
export const ThemeButton = (): ReactNode => {
  const { other, icon, toggle } = useThemeToggle();
  const keys = useSingleKeys();
  const name = text('ui.theme', { scheme: other });
  return (
    <KeyTip name={name} keys={keys ? 't' : null}>
      <button
        type="button"
        className="top-theme"
        aria-label={name}
        aria-keyshortcuts={keys ? 't' : undefined}
        onClick={toggle}
      >
        {icon}
      </button>
    </KeyTip>
  );
};
