import Image from 'next/image';
import { Globe, Mail } from 'lucide-react';
import { PRICING } from '@gensmart/shared';
import SiteRoot from '../SiteRoot';
import SkipLink from '../SkipLink';
import SiteHeader from '../SiteHeader';
import SiteFooter from '../SiteFooter';
import SiteButton from '../SiteButton';
import SiteLink from '../SiteLink';
import FaqList from '../FaqList';
import { YEARLY_DISCOUNT_PERCENT, trialPlanNames } from '../pricing/pricingData';
import { siteT } from '@/lib/site-i18n';
import type { SiteLanguage } from '@/lib/site-routes';
import InviteAttribution from './InviteAttribution';
import InviteDemo from './InviteDemo';
import InviteForm from './InviteForm';
import InviteVideo from './InviteVideo';
import InviteCompare from './InviteCompare';
import InviteStickyBar from './InviteStickyBar';
import styles from './InvitationPage.module.css';

export interface Inviter {
  /** Código normalizado de un socio APROBADO. */
  code: string;
  /** Nombre (texto, nunca HTML): el de la ficha publicada o el de Admin › Socios. */
  name: string;
}

interface InvitationPageProps {
  lang: SiteLanguage;
  trialDays: number;
  /** null: código inexistente, inválido o de un socio no aprobado (sin bloque "Te invita"). */
  inviter: Inviter | null;
}

const T = 'site.invite';
const PROCESS = ['sales', 'support', 'booking', 'collections', 'hr', 'more'] as const;
const CHANNEL_LOGOS = [
  ['whatsapp', 'WhatsApp'],
  ['instagram', 'Instagram'],
  ['messenger', 'Messenger'],
  ['telegram', 'Telegram'],
] as const;

/**
 * web-79: página de invitación del socio (diseño de Nilson, design/web/invitacion.html). Una sola meta:
 * crear la cuenta. Secciones en el orden del diseño: hero con el chat y el formulario, video, con y sin
 * agente, procesos y canales, los días de prueba, preguntas y cierre. Sin el chat flotante del sitio.
 */
export default function InvitationPage({ lang, trialDays, inviter }: InvitationPageProps) {
  const t = siteT(lang);
  const days = { days: trialDays };
  const minPrice = Math.min(...Object.values(PRICING).map((p) => p.monthly));
  const faq = [
    { question: t(`${T}.faq.costQ`), answer: t(`${T}.faq.costA`, { ...days, plans: trialPlanNames(t) }) },
    {
      question: t(`${T}.faq.partnerQ`),
      answer: inviter ? t(`${T}.faq.partnerA`, { name: inviter.name }) : t(`${T}.faq.partnerAGeneric`),
    },
    { question: t(`${T}.faq.planQ`), answer: t(`${T}.faq.planA`) },
    { question: t(`${T}.faq.channelsQ`), answer: t(`${T}.faq.channelsA`) },
  ];

  return (
    <SiteRoot>
      <SkipLink />
      <SiteHeader />
      <main id="main" className={styles.page}>
        {inviter && <InviteAttribution code={inviter.code} />}

        <section className={`${styles.section} ${styles.hero}`}>
          <div className={`${styles.wrap} ${styles.grid}`}>
            <div className={styles.copy}>
              {/* "Dysruptia te invita a probar GenSmart": pill justo encima del título. El nombre es texto (React lo escapa) */}
              {inviter ? (
                <p className={styles.invitePill} data-testid="invite-pill">{t(`${T}.inviteLine`, { name: inviter.name })}</p>
              ) : (
                <p className={styles.eyebrow}>{t(`${T}.eyebrowTrial`, days)}</p>
              )}
              <h1 className={styles.h1}>
                {t(`${T}.titleBefore`)} <span className={styles.accent}>{t(`${T}.titleAccent`)}</span>
              </h1>
              <p className={styles.lead}>{t(`${T}.lead`)}</p>
            </div>
            <InviteDemo />
            <div className={styles.formWrap} id="crear">
              <InviteForm lang={lang} trialDays={trialDays} inviter={inviter} />
            </div>
          </div>
        </section>

        <section className={`${styles.section} ${styles.deep}`}>
          <div className={styles.wrap}>
            <div className={styles.splitHead}>
              <h2 className={styles.h2}>{t(`${T}.video.title`)}</h2>
              <p className={styles.soft}>{t(`${T}.video.text`)}</p>
            </div>
            <InviteVideo lang={lang} />
          </div>
        </section>

        <section className={`${styles.section} ${styles.light} ${styles.large}`}>
          <div className={styles.wrap}>
            <h2 className={styles.h2}>{t(`${T}.compare.title`)}</h2>
            <p className={styles.vsLead}>{t(`${T}.compare.text`)}</p>
            <InviteCompare
              no={{ label: t(`${T}.compare.noLabel`), big: t(`${T}.compare.noBig`), text: t(`${T}.compare.noText`), from: t(`${T}.compare.noFrom`), to: t(`${T}.compare.noTo`) }}
              yes={{ label: t(`${T}.compare.yesLabel`), big: t(`${T}.compare.yesBig`), text: t(`${T}.compare.yesText`), from: t(`${T}.compare.yesFrom`), to: t(`${T}.compare.yesTo`) }}
            />
          </div>
        </section>

        <section className={styles.section}>
          <div className={styles.wrap}>
            <h2 className={styles.h2}>{t(`${T}.process.title`)}</h2>
            <ul className={styles.proc}>
              {PROCESS.map((id) => (
                <li key={id} className={id === 'more' ? styles.more : undefined}>
                  <b>{t(`${T}.process.items.${id}.title`)}</b>
                  <span>{t(`${T}.process.items.${id}.text`)}</span>
                </li>
              ))}
            </ul>
            <div className={styles.chan}>
              <div className={styles.chHead}>
                <h3 className={styles.h3}>{t(`${T}.channels.title`)}</h3>
                <p className={styles.soft}>{t(`${T}.channels.text`)}</p>
              </div>
              <ul className={styles.ch}>
                {CHANNEL_LOGOS.map(([file, name]) => (
                  <li key={file}>
                    <span className={styles.tile}>
                      <Image src={`/site/img/logos/${file}.svg`} alt="" width={32} height={32} unoptimized />
                    </span>
                    <span>{name}</span>
                  </li>
                ))}
                <li>
                  <span className={`${styles.tile} ${styles.tileIcon}`} aria-hidden="true">
                    <Mail strokeWidth={1.7} />
                  </span>
                  <span>{t(`${T}.channels.email`)}</span>
                </li>
                <li>
                  <span className={`${styles.tile} ${styles.tileIcon}`} aria-hidden="true">
                    <Globe strokeWidth={1.7} />
                  </span>
                  <span>{t(`${T}.channels.web`)}</span>
                </li>
              </ul>
              <div className={styles.price}>
                <p>
                  {t(`${T}.channels.priceBefore`)}
                  <b>{t(`${T}.channels.priceStrong`, { price: minPrice })}</b>
                  {t(`${T}.channels.priceAfter`, { percent: YEARLY_DISCOUNT_PERCENT })}
                </p>
                <SiteLink to="pricing" className={styles.priceLink}>
                  {t(`${T}.channels.priceLink`)} <span aria-hidden="true">→</span>
                </SiteLink>
              </div>
            </div>
          </div>
        </section>

        <section className={`${styles.section} ${styles.light}`}>
          <div className={`${styles.wrap} ${styles.days}`}>
            <h2 className={styles.h2}>{t(`${T}.days.title`, days)}</h2>
            <ol>
              {(['s1', 's2', 's3'] as const).map((s, i) => (
                <li key={s}>
                  <i aria-hidden="true">{String(i + 1).padStart(2, '0')}</i>
                  <h3>{t(`${T}.days.${s}.title`)}</h3>
                  <p>{t(`${T}.days.${s}.text`)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className={styles.section}>
          <div className={`${styles.wrap} ${styles.narrow}`}>
            <h2 className={`${styles.h2} ${styles.faqTitle}`}>{t(`${T}.faq.title`)}</h2>
            <FaqList items={faq} />
          </div>
        </section>

        <section className={`${styles.section} ${styles.large} ${styles.close}`} data-invite-close="">
          <div className={styles.wrap}>
            <h2 className={styles.h2}>{t(`${T}.final.title`)}</h2>
            <p className={styles.soft}>{t(`${T}.final.text`, days)}</p>
            <SiteButton anchor="#crear" size="lg">{t(`${T}.final.cta`)}</SiteButton>
          </div>
        </section>
        <InviteStickyBar label={t(`${T}.final.cta`)} />
      </main>
      <SiteFooter />
    </SiteRoot>
  );
}
