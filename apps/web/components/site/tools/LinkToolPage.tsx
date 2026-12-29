'use client';

import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { track } from '@/lib/analytics';
import Container from '../Container';
import FaqSection from '../FaqSection';
import PageHero from '../PageHero';
import { trialPlanNames } from '../pricing/pricingData';
import { subpageValues } from '../product/ProductSubpage/subpageData';
import LinkedText from '../product/feature/LinkedText';
import RichText from '../RichText';
import Section from '../Section';
import SectionHead from '../SectionHead';
import SiteButton from '../SiteButton';
import LinkGenerator from './LinkGenerator';
import { HOW_STEPS, L, LINK_TOOL_CRUMBS, LINK_TOOL_TEXT_LINKS, linkToolFaqItems } from './toolsData';
import styles from './LinkToolPage.module.css';

/** Herramienta "Link de WhatsApp": el generador y, debajo, cómo se usa y preguntas. */
export default function LinkToolPage() {
  const { t, language } = useSiteTranslation();
  const values = { ...subpageValues(language), plans: trialPlanNames(t) };
  return (
    <>
      <PageHero
        className={styles.hero}
        crumbs={LINK_TOOL_CRUMBS}
        title={{ before: t(`${L}.hero.titleBefore`), accent: t(`${L}.hero.titleAccent`) }}
        lead={t(`${L}.hero.lead`)}
        below={<LinkGenerator />}
      />

      <Section rhythm="m">
        <Container>
          <SectionHead title={t(`${L}.how.title`)} />
          <ol className={styles.steps}>
            {HOW_STEPS.map((n) => (
              <li key={n}>
                <span className={styles.n} aria-hidden="true">
                  {n}
                </span>
                <h3>{t(`${L}.how.s${n}`)}</h3>
                <p>{t(`${L}.how.s${n}Text`)}</p>
              </li>
            ))}
          </ol>
        </Container>
      </Section>

      <Section surface="alt" rhythm="l">
        <Container className={styles.two}>
          <div>
            <h2 className={styles.h2}>{t(`${L}.number.title`)}</h2>
            <p className={styles.lead}>{t(`${L}.number.lead`)}</p>
            <ul className={styles.rules}>
              {(['i1', 'i2', 'i3'] as const).map((k) => (
                <li key={k}>{t(`${L}.number.${k}`)}</li>
              ))}
            </ul>
            <p className={styles.example}>
              <RichText text={t(`${L}.number.example`)} />
            </p>
          </div>
          <div>
            <h2 className={styles.h2}>{t(`${L}.message.title`)}</h2>
            <p className={styles.lead}>{t(`${L}.message.lead`)}</p>
            <p className={styles.tip}>{t(`${L}.message.tip`)}</p>
          </div>
        </Container>
      </Section>

      <Section rhythm="l">
        <Container className={`${styles.two} ${styles.next}`}>
          <div>
            <h2 className={styles.h2}>{t(`${L}.next.title`)}</h2>
            <p className={styles.lead}>
              <LinkedText text={t(`${L}.next.lead`)} links={LINK_TOOL_TEXT_LINKS} />
            </p>
            <div className={styles.actions}>
              <SiteButton to="register" size="lg">
                {t(`${L}.next.primary`)}
              </SiteButton>
              <SiteButton to="productWhatsappChatbot" variant="ghost" size="lg">
                {t(`${L}.next.secondary`)}
              </SiteButton>
            </div>
            <p className={styles.note}>{t(`${L}.next.note`, values)}</p>
          </div>
          <div className={styles.card}>
            <h3>
              {t(`${L}.next.cardBefore`)} <span>{t(`${L}.next.cardAccent`)}</span>
            </h3>
            <p>{t(`${L}.next.cardText`, values)}</p>
          </div>
        </Container>
      </Section>

      <FaqSection
        headingId="faq-heading"
        kicker={t(`${L}.faq.kicker`)}
        title={{ before: t(`${L}.faq.titleBefore`), accent: t(`${L}.faq.titleAccent`) }}
        help={{ before: t(`${L}.faq.helpBefore`), accent: t(`${L}.faq.helpAccent`), after: '' }}
        action={
          <SiteButton to="whatsapp" variant="ghost" onClick={() => track('whatsapp_click', { location: 'faq' })}>
            {t(`${L}.faq.cta`)}
          </SiteButton>
        }
        items={linkToolFaqItems(t, language)}
      />
    </>
  );
}
