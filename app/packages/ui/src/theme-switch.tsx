import { NativeSelect, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { Moon, Sun } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useMemo, useSyncExternalStore } from 'react';
import { text } from './message.ts';
import { singleKeys, useSingleKeys } from './single-keys.ts';
import { KeyTip } from './top-chip.tsx';
import { typingIn } from './typing.ts';

// The themes of @cedarloom/brand by their scheme, Mantine's. The first of each is the brand's default for it.
const THEMES = { light: ['light', 'paper'], dark: ['dark', 'midnight', 'contrast'] } as const;
type Scheme = keyof typeof THEMES;
type Theme = (typeof THEMES)[Scheme][number];
const CHOICES = ['auto', 'light', 'dark', 'midnight', 'paper', 'contrast'] as const;
export type ThemeChoice = (typeof CHOICES)[number];

// The theme used last in each scheme, a preference of this browser; the scheme itself is Mantine's to keep.
const STORED = 'cedarloom.theme';
const changed = new Set<() => void>();
// The choices a full or blocked storage did not keep, which hold until the page reloads.
const unkept: Partial<Record<Scheme, Theme>> = {};

const lastOf = (scheme: Scheme): Theme => {
  const kept = unkept[scheme] ?? localStorage.getItem(`${STORED}.${scheme}`);
  return THEMES[scheme].find((theme) => theme === kept) ?? scheme;
};

const keep = (scheme: Scheme, theme: Theme): void => {
  try {
    localStorage.setItem(`${STORED}.${scheme}`, theme);
    delete unkept[scheme];
  } catch (error) {
    console.warn('The theme choice was not saved.', error);
    unkept[scheme] = theme;
  }
  for (const listener of changed) listener();
};

// `storage` tells of a change in another tab, `changed` of one in this tab.
const subscribe = (listener: () => void): (() => void) => {
  changed.add(listener);
  addEventListener('storage', listener);
  return () => {
    changed.delete(listener);
    removeEventListener('storage', listener);
  };
};

const useLast = (scheme: Scheme): Theme =>
  useSyncExternalStore(
    subscribe,
    () => lastOf(scheme),
    () => lastOf(scheme),
  );

/** The theme picked, `auto` as the system, and the way to pick another. */
export const useThemeChoice = (): [ThemeChoice, (choice: ThemeChoice) => void] => {
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const light = useLast('light');
  const dark = useLast('dark');
  const choice = colorScheme === 'auto' ? 'auto' : { light, dark }[colorScheme];
  const choose = (next: ThemeChoice): void => {
    if (next === 'auto') {
      setColorScheme('auto');
      return;
    }
    const scheme = THEMES.light.some((theme) => theme === next) ? 'light' : 'dark';
    keep(scheme, next);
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
  // Mantine's colors follow its own attribute, the brand tokens data-theme: both take the scheme Mantine computes.
  // A named theme stands in data-cl-theme beside them; light and dark are the scheme alone.
  useEffect(() => {
    const page = document.documentElement.dataset;
    page['theme'] = scheme;
    if (choice === 'auto' || choice === scheme) delete page['clTheme'];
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
  return (
    <NativeSelect
      aria-label={text('ui.display.theme')}
      w="fit-content"
      value={choice}
      data={CHOICES.map((theme) => ({ value: theme, label: text('ui.theme.name', { theme }) }))}
      onChange={(event) => choose(CHOICES.find((theme) => theme === event.currentTarget.value) ?? 'auto')}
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
