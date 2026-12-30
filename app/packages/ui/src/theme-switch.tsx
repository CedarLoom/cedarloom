import { Button, Kbd, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { Moon, Sun } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useMemo } from 'react';
import { text } from './message.ts';
import { singleKeys, useSingleKeys } from './single-keys.ts';
import { KeyTip } from './top-chip.tsx';
import { typingIn } from './typing.ts';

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
  // Mantine's colors follow its own attribute, the brand tokens data-theme: both take the scheme Mantine computes.
  useEffect(() => {
    document.documentElement.dataset['theme'] = scheme;
  }, [scheme]);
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

/** Switches to the other theme; until switched, the theme follows the system setting. */
export const ThemeSwitch = (): ReactNode => {
  const { other, icon, toggle } = useThemeToggle();
  return (
    <Button
      variant="default"
      w="fit-content"
      leftSection={icon}
      rightSection={<Kbd aria-hidden>t</Kbd>}
      aria-keyshortcuts="t"
      onClick={toggle}
    >
      {text('ui.theme', { scheme: other })}
    </Button>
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
