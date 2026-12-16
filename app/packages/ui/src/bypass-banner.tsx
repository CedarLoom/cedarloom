import './badge.css';
import { Link } from '@tanstack/react-router';
import { TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Api } from './api.ts';
import { dataOf, useAnswer } from './load.tsx';
import { text } from './message.ts';

// The config may change while the app is open; a minute keeps the badge current.
const REFRESH_MS = 60_000;

/** While ownerAsk is bypass, a compact header badge naming the level and linking to the choices made for the owner. */
export const BypassBanner = ({ client }: { client: Api }): ReactNode =>
  dataOf(useAnswer(['bypass'], () => client.GET('/api/bypass'), REFRESH_MS).answered)?.bypass === true ? (
    <Link
      to="/kaizen"
      search={{ tab: 'choices' }}
      className="badge bypass-badge"
      data-tone="warn"
      title={text('ui.bypass.detail')}
    >
      <TriangleAlert size={12} strokeWidth={2.25} aria-hidden />
      <span className="top-label">{text('ui.bypass')}</span>
    </Link>
  ) : null;
