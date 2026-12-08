'use client';

import { Gift } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { SITE_ANNOUNCEMENT, announcementCopy, promoGateScript, type SiteAnnouncement } from '@/lib/site-announcement';
import { isSiteLanguage } from '@/lib/site-routes';
import { usePromoGate } from '../../AnnounceBar/usePromoGate';
import styles from './PromoNote.module.css';

const NOTE_ID = 'gs-promo-terms';

/**
 * web-66b: condiciones de la promoción de Navidad bajo los planes, solo mientras está vigente (las mismas
 * reglas que la barra: código configurado y fecha entre `startsAt` y `endsAt`).
 */
export default function PromoNote({ announcement = SITE_ANNOUNCEMENT }: { announcement?: SiteAnnouncement }) {
  const { language } = useSiteTranslation();
  const visible = usePromoGate(announcement, NOTE_ID);
  if (!visible) return null;
  const copy = announcementCopy(announcement, isSiteLanguage(language) ? language : 'en');
  return (
    <p id={NOTE_ID} className={styles.note} suppressHydrationWarning>
      <script dangerouslySetInnerHTML={{ __html: promoGateScript(announcement, NOTE_ID) }} />
      <Gift size={16} aria-hidden="true" className={styles.icon} />
      <span>
        <b className={styles.tag}>{copy.tag}.</b> {copy.terms}
      </span>
    </p>
  );
}
