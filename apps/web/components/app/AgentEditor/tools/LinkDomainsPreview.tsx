'use client';

/**
 * web-81b: debajo de "Enlaces permitidos", cada dominio en su forma legible (Unicode) junto a la escrita,
 * y un aviso si usa letras de otro alfabeto (posible dominio que imita a otro). Solo aparece cuando algún
 * dominio se lee distinto de como se escribió o tiene ese aviso. No cambia lo que se guarda.
 */
import { AlertTriangle } from 'lucide-react';
import { describeAllowedLinks } from '@gensmart/shared';
import styles from './LinkDomainsPreview.module.css';

interface LinkDomainsPreviewProps {
  /** El texto del campo, una entrada por línea. */
  value: string;
  tt: (key: string, values?: Record<string, string | number>) => string;
}

export default function LinkDomainsPreview({ value, tt }: LinkDomainsPreviewProps) {
  // Solo los dominios con punycode o con letras de otro alfabeto: los demás se leen igual que se escriben
  const rows = describeAllowedLinks(value.split('\n')).filter((d) => d.otherScript || d.unicodeHost !== d.host);
  if (rows.length === 0) return null;
  return (
    <div className={styles.box}>
      <span className={styles.title}>{tt('link.readableTitle')}</span>
      <ul className={styles.list}>
        {rows.map((d, i) => (
          <li key={`${d.entry}-${i}`} className={styles.row}>
            <code className={styles.written}>{d.entry}</code>
            <span aria-hidden="true">→</span>
            <span className={styles.readable} lang="und">{d.unicodeHost}</span>
            {d.wildcard && <span className={styles.note}>({tt('link.readableWildcard')})</span>}
            {d.otherScript && (
              <span className={styles.warn} role="note">
                <AlertTriangle size={14} aria-hidden="true" />
                {tt('link.otherScript')}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
