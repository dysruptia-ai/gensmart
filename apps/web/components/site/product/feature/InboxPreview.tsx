'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import MockChat, { type MockMessage } from '../ProductSubpage/MockChat';
import styles from './InboxPreview.module.css';

const K = 'site.productInboxMock';
const DIRS: ReadonlyArray<MockMessage['dir']> = ['in', 'out', 'in', 'out'];

/** Conversación de ejemplo en la Bandeja. Es una ilustración: "Tomar conversación" no es un botón. */
export default function InboxPreview() {
  const { t } = useSiteTranslation();
  return (
    <figure className={styles.figure}>
      <div className={styles.head}>
        <span className={styles.avatar} aria-hidden="true">
          {t(`${K}.initials`)}
        </span>
        <div>
          <b>{t(`${K}.name`)}</b>
          <small>{t(`${K}.meta`)}</small>
        </div>
        <span className={styles.take}>{t(`${K}.take`)}</span>
      </div>
      <div className={styles.summary}>
        <span>{t(`${K}.summaryLabel`)}</span>
        <p>{t(`${K}.summary`)}</p>
        <em>{t(`${K}.score`)}</em>
      </div>
      <MockChat
        messages={DIRS.map((dir, i) => ({
          dir,
          text:
            dir === 'out' ? (
              <>
                <small className={styles.agent}>{t(`${K}.agent`)}</small>
                {t(`${K}.m${i + 1}`)}
              </>
            ) : (
              t(`${K}.m${i + 1}`)
            ),
        }))}
      />
      <p className={styles.bar}>{t(`${K}.bar`)}</p>
      <figcaption className={styles.caption}>{t(`${K}.caption`)}</figcaption>
    </figure>
  );
}
