import { Fragment } from 'react';
import type { SiteLinkKey } from '@/lib/site-links';
import SiteLink from '../../SiteLink';
import styles from './Feature.module.css';

interface LinkedTextProps {
  /** Texto de i18n con enlaces `[[clave|texto]]`. */
  text: string;
  /** Destino de cada clave. Una clave sin destino se muestra como texto. */
  links: Record<string, SiteLinkKey>;
}

/** Texto con enlaces del registro: arma nodos React, nunca HTML crudo. */
export default function LinkedText({ text, links }: LinkedTextProps) {
  return text.split(/(\[\[[^\]]+\]\])/).map((part, i) => {
    const match = /^\[\[(\w+)\|([^\]]+)\]\]$/.exec(part);
    if (!match) return <Fragment key={i}>{part}</Fragment>;
    const to = links[match[1] ?? ''];
    return to ? (
      <SiteLink key={i} to={to} className={styles.inlineLink}>
        {match[2]}
      </SiteLink>
    ) : (
      <Fragment key={i}>{match[2]}</Fragment>
    );
  });
}
