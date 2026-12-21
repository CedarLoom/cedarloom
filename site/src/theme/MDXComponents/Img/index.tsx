import {useEffect, useRef, useState, type KeyboardEvent, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import clsx from 'clsx';
import Img from '@theme-original/MDXComponents/Img';
import type {Props} from '@theme/MDXComponents/Img';
import styles from './styles.module.css';

/** The image full size in a modal <dialog>: the browser traps focus, closes on Escape and gives focus back to the image. */
function Viewer({src, alt, onClose}: {src?: string; alt?: string; onClose: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => dialog.current?.showModal(), []);
  return createPortal(
    <dialog
      ref={dialog}
      className={styles.viewer}
      aria-label="Screenshot, full size"
      onClose={onClose}
      // The dialog fills the viewport: a click that lands on it, not on the image, is outside.
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}>
      <button type="button" className={styles.close} onClick={() => dialog.current?.close()}>
        Close
      </button>
      <img src={src} alt={alt} />
    </dialog>,
    document.body,
  );
}

/** A screenshot (its src ends in the theme fragment, see custom.css) opens full size on a click or Enter; any other image, a badge in a link for one, stays as it is. */
export default function ZoomImg(props: Props): ReactNode {
  const [open, setOpen] = useState(false);
  if (!props.src?.endsWith('-mode-only')) return <Img {...props} />;
  // Like a button: Enter on keydown, Space on keyup, so the keyup does not click the Close button the dialog focuses.
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') setOpen(true);
    if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
  };
  const onKeyUp = (event: KeyboardEvent) => event.key === ' ' && setOpen(true);
  return (
    <>
      <Img
        {...props}
        className={clsx(props.className, styles.zoom)}
        role="button"
        tabIndex={0}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
      />
      {open && <Viewer src={props.src} alt={props.alt} onClose={() => setOpen(false)} />}
    </>
  );
}
