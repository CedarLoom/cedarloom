import { Anchor, type AnchorProps } from '@mantine/core';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';

/** A link to `href`, or only its name where no address is known. */
export const PageLink = ({
  href,
  children,
  ...props
}: AnchorProps & Omit<ComponentPropsWithoutRef<'a'>, 'href'> & { href: string | null }): ReactNode =>
  href === null ? (
    children
  ) : (
    <Anchor href={href} {...props}>
      {children}
    </Anchor>
  );
