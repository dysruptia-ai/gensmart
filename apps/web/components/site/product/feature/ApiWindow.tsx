'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import Container from '../../Container';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import styles from './WhatsappApi.module.css';

const K = 'site.productWhatsappApi.window';

/** La ventana de 24 horas: texto y línea de tiempo (abierta, cerrada). */
export default function ApiWindow() {
  const { t } = useSiteTranslation();
  return (
    <Section surface="alt" rhythm="l">
      <Container>
        <SectionHead title={t(`${K}.title`)} />
        <p className={styles.text}>{t(`${K}.text1`)}</p>
        <div className={styles.timeline} role="group" aria-label={t(`${K}.label`)}>
          <div className={styles.phase}>
            <p className={styles.open}>
              <b>{t(`${K}.open`)}</b>
              {t(`${K}.openText`)}
            </p>
            <p className={styles.tick}>
              <b>0 h</b> {t(`${K}.start`)}
            </p>
          </div>
          <div className={styles.phase}>
            <p className={styles.closed}>
              <b>{t(`${K}.closed`)}</b>
              {t(`${K}.closedText`)}
            </p>
            <p className={styles.tick}>
              <b>{t(`${K}.end`)}</b>
            </p>
          </div>
          <p className={styles.loop}>{t(`${K}.loop`)}</p>
        </div>
        <p className={styles.text}>{t(`${K}.text2`)}</p>
      </Container>
    </Section>
  );
}
