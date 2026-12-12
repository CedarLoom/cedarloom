import { Button, Kbd, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import { Moon } from 'lucide-react';
import { type ReactNode, useEffect, useEffectEvent } from 'react';
import { text } from './message.ts';

/** The dark theme on or off, also by the key t; until switched, the theme follows the system setting. */
export const ThemeSwitch = ({ className }: { className: string }): ReactNode => {
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light', { getInitialValueInEffect: false });
  // Mantine's colors follow its own attribute, the brand tokens data-theme: both take the scheme Mantine computes.
  useEffect(() => {
    document.documentElement.dataset['theme'] = scheme;
  }, [scheme]);
  const toggle = (): void => setColorScheme(scheme === 'dark' ? 'light' : 'dark');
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
      variant={scheme === 'dark' ? 'light' : 'subtle'}
      color="gray"
      justify="flex-start"
      leftSection={<Moon size={16} aria-hidden />}
      rightSection={<Kbd aria-hidden>t</Kbd>}
      aria-pressed={scheme === 'dark'}
      aria-keyshortcuts="t"
      onClick={toggle}
    >
      {text('ui.theme')}
    </Button>
  );
};
