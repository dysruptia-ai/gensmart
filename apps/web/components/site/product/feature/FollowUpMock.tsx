'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import MockChat, { type MockMessage } from '../ProductSubpage/MockChat';
import MockWindow from '../ProductSubpage/MockWindow';
import styles from './Feature.module.css';

const H = 'site.productFollowUp.hero';

/** La misma conversación en dos momentos: se enfría y, unas horas después, el agente la retoma. */
const WINDOWS: ReadonlyArray<{ n: number; dirs: ReadonlyArray<MockMessage['dir']> }> = [
  { n: 1, dirs: ['in', 'out', 'in'] },
  { n: 2, dirs: ['out', 'in', 'out'] },
];

export default function FollowUpMock() {
  const { t } = useSiteTranslation();
  return (
    <figure className={styles.figure}>
      <div className={styles.windows}>
        {WINDOWS.map((w) => {
          const bar = t(`${H}.w${w.n}Bar`);
          return (
            <MockWindow key={w.n} label={bar} bar={bar}>
              <MockChat messages={w.dirs.map((dir, i) => ({ dir, text: t(`${H}.w${w.n}m${i + 1}`) }))} />
            </MockWindow>
          );
        })}
      </div>
      <figcaption className={styles.caption}>{t(`${H}.caption`)}</figcaption>
    </figure>
  );
}
