'use client';

import Image from 'next/image';
import { Globe, Mail } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import SiteLink from '../SiteLink';
import type { SiteLinkKey } from '@/lib/site-links';
import styles from './ChannelsStrip.module.css';

interface LogoChannel {
  name: string;
  logo: string;
  to: SiteLinkKey;
}

/** Canales con logo de marca; correo y sitio web van con icono y texto traducido. */
const LOGO_CHANNELS: LogoChannel[] = [
  { name: 'WhatsApp', logo: '/site/img/logos/whatsapp.svg', to: 'productWhatsappChatbot' },
  { name: 'Instagram', logo: '/site/img/logos/instagram.svg', to: 'productInstagram' },
  { name: 'Messenger', logo: '/site/img/logos/messenger.svg', to: 'productMessenger' },
  { name: 'Telegram', logo: '/site/img/logos/telegram.svg', to: 'productTelegram' },
];

interface ChannelsStripProps {
  /** Nombre accesible de la lista. */
  label: string;
  align?: 'center' | 'start';
  className?: string;
}

/** Fila de los seis canales (hero del home, Producto y subpáginas). Cada uno enlaza a su página (web-108). */
export default function ChannelsStrip({ label, align = 'center', className }: ChannelsStripProps) {
  const { t } = useSiteTranslation();
  const classes = [styles.channels, align === 'start' ? styles.start : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <ul className={classes} aria-label={label}>
      {LOGO_CHANNELS.map((c) => (
        <li key={c.name}>
          <SiteLink to={c.to} className={styles.channel}>
            <Image src={c.logo} alt="" width={19} height={19} unoptimized className={styles.logo} />
            {c.name}
          </SiteLink>
        </li>
      ))}
      <li>
        <SiteLink to="productEmail" className={styles.channel}>
          <Mail size={21} aria-hidden="true" className={styles.icon} />
          {t('site.channels.email')}
        </SiteLink>
      </li>
      <li>
        <SiteLink to="productWebChat" className={styles.channel}>
          <Globe size={21} aria-hidden="true" className={styles.icon} />
          {t('site.channels.website')}
        </SiteLink>
      </li>
    </ul>
  );
}
