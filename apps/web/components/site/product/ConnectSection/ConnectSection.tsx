'use client';

import { ArrowRight } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import ChannelsStrip from '../../ChannelsStrip';
import Container from '../../Container';
import LogoTile, { BRAND_LOGOS } from '../../LogoTile';
import Section from '../../Section';
import SectionHead from '../../SectionHead';
import SiteButton from '../../SiteButton';
import SiteLink from '../../SiteLink';
import { productValues } from '../productData';
import styles from './ConnectSection.module.css';

const C = 'site.product.connect';

/** web-107: páginas de los canales. */
const CHANNEL_PAGES = ['productChannels', 'productCoexistence', 'productFollowUp'] as const;

const TOOLS = ['Shopify', 'Tiendanube', 'WooCommerce', 'HubSpot', 'Google Calendar', 'Stripe'];

export default function ConnectSection() {
  const { t, language } = useSiteTranslation();
  const values = productValues(t, language);
  return (
    <Section id="conexion" rhythm="m">
      <Container>
        <SectionHead title={t(`${C}.title`)} />
        <div className={styles.duo}>
          <div className={styles.col}>
            <h3 className={styles.h3}>{t(`${C}.channelsTitle`, values)}</h3>
            <p className={styles.text}>{t(`${C}.channelsText`)}</p>
            <ChannelsStrip label={t(`${C}.channelsLabel`)} align="start" />
            <ul className={styles.pages}>
              {CHANNEL_PAGES.map((id) => (
                <li key={id}>
                  <SiteLink to={id} className={styles.pageLink}>
                    {t(`site.crumbs.${id}`)}
                    <ArrowRight size={18} aria-hidden="true" />
                  </SiteLink>
                </li>
              ))}
            </ul>
          </div>
          <div className={styles.col}>
            <h3 className={styles.h3}>{t(`${C}.toolsTitle`, values)}</h3>
            <p className={styles.text}>{t(`${C}.toolsText`)}</p>
            <ul className={styles.logos} aria-label={t(`${C}.toolsLabel`)}>
              {TOOLS.map((name) => {
                const logo = BRAND_LOGOS[name];
                return logo ? (
                  <li key={name}>
                    <LogoTile logo={logo} size="md" />
                  </li>
                ) : null;
              })}
            </ul>
            <div>
              <SiteButton to="integrations" variant="ghost">
                {t(`${C}.toolsCta`)}
              </SiteButton>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
}
