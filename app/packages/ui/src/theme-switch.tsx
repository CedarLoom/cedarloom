import { Button, Kbd, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { Moon, Sun } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent, useMemo } from 'react';
import { text } from './message.ts';
import { typingIn } from './typing.ts';

/** The theme shown, the other one with its icon, and the switch to it, for the sidebar and the command palette. */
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

/** Switches to the other theme, also by the key t; until switched, the theme follows the system setting. */
export const ThemeSwitch = ({ className }: { className: string }): ReactNode => {
  const { scheme, other, icon, toggle } = useThemeToggle();
  // Mantine's colors follow its own attribute, the brand tokens data-theme: both take the scheme Mantine computes.
  useEffect(() => {
    document.documentElement.dataset['theme'] = scheme;
  }, [scheme]);
  // @mantine/hooks is only @mantine/core's peer, so the key t is listened for here.
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    if (
      typingIn(event.target) ||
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
  return (
    <Button
      className={className}
      variant="subtle"
      color="gray"
      justify="flex-start"
      leftSection={icon}
      rightSection={
        <Kbd size="xs" aria-hidden>
          t
        </Kbd>
      }
      aria-keyshortcuts="t"
      onClick={toggle}
    >
      {text('ui.theme', { scheme: other })}
    </Button>
  );
};
