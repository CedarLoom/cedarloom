import { createContext, type RefObject, use, useEffect, useRef } from 'react';

/** The key of the setting the address names, whose row comes into view. */
export const JumpContext = createContext<string | undefined>(undefined);

/** A ref for the heading of the row of `key`: it comes into view with the focus once it shows as the one the address names. */
export const useJump = (key: string | null): RefObject<HTMLHeadingElement | null> => {
  const current = use(JumpContext) === key && key !== null;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!current) return;
    heading.current?.scrollIntoView({ block: 'center' });
    heading.current?.focus({ preventScroll: true });
  }, [current]);
  return heading;
};
