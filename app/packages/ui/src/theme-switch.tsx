import { Button, Kbd, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { Moon, Sun } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent } from 'react';
import { text } from './message.ts';

/** Switches to the other theme, also by the key t; until switched, the theme follows the system setting. */
export const ThemeSwitch = ({ className }: { className: string }): ReactNode => {
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light', { getInitialValueInEffect: false });
  // Mantine's colors follow its own attribute, the brand tokens data-theme: both take the scheme Mantine computes.
  useEffect(() => {
    document.documentElement.dataset['theme'] = scheme;
  }, [scheme]);
  const other = scheme === 'dark' ? 'light' : 'dark';
  const toggle = (): void => setColorScheme(other);
  // @mantine/hooks is only @mantine/core's peer, so the key t is listened for here.
  const onKeyDown = useEffectEvent((event: KeyboardEvent): void => {
    const { target } = event;
    const typing =
      target instanceof HTMLElement &&
      (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    if (typing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.key.toLowerCase() !== 't') {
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
      leftSection={other === 'dark' ? <Moon size={16} aria-hidden /> : <Sun size={16} aria-hidden />}
      rightSection={<Kbd aria-hidden>t</Kbd>}
      aria-keyshortcuts="t"
      onClick={toggle}
    >
      {text('ui.theme', { scheme: other })}
    </Button>
  );
};
