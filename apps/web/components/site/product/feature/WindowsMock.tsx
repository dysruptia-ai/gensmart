'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import MockChat, { type MockMessage } from '../ProductSubpage/MockChat';
import MockWindow from '../ProductSubpage/MockWindow';
import type { FeaturePageId } from './featureData';
import styles from './Feature.module.css';

interface WindowsMockProps {
  id: FeaturePageId;
  /** Quién habla en cada mensaje, por ventana (textos en `hero.w<n>m<i>`). */
  windows: ReadonlyArray<ReadonlyArray<MockMessage['dir']>>;
}

/** Dos ventanas de conversación lado a lado, con su leyenda, debajo del texto del hero. */
export default function WindowsMock({ id, windows }: WindowsMockProps) {
  const { t } = useSiteTranslation();
  const h = `site.${id}.hero`;
  return (
    <figure className={styles.figure}>
      <div className={styles.windows}>
        {windows.map((dirs, w) => {
          const bar = t(`${h}.w${w + 1}Bar`);
          return (
            <MockWindow key={w} label={bar} bar={bar}>
              <MockChat messages={dirs.map((dir, i) => ({ dir, text: t(`${h}.w${w + 1}m${i + 1}`) }))} />
            </MockWindow>
          );
        })}
      </div>
      <figcaption className={styles.caption}>{t(`${h}.caption`)}</figcaption>
    </figure>
  );
}
