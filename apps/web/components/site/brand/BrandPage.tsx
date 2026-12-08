'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import SiteLink from '../SiteLink';
import BrandImg from './BrandImg';
import {
  B,
  BADGE_STYLES,
  BRAND_KIT,
  INITIAL_BADGE,
  ISOS,
  ISO_SIZE,
  LOGOS_MONO,
  LOGOS_TOP,
  LOGO_SIZE,
  SECTION_IDS,
  SWATCHES,
  badgeCards,
  badgeSize,
  badgeVersions,
  isLightVersion,
  isWideVersion,
  isoFile,
  logoFile,
  selectBadge,
  type BadgeSelection,
  type BrandAsset,
  type BrandSurface,
} from './brandData';
import styles from './BrandPage.module.css';

const SURFACE: Record<BrandSurface, string | undefined> = {
  white: styles.wht,
  ink: styles.ink,
  green: styles.grn,
};

const cx = (...names: Array<string | false | undefined>) => names.filter(Boolean).join(' ');

/** Clase de cada muestra de color (preview: `sw a` … `sw e`). */
const SWATCH_CLASS = [styles.swA, styles.swB, styles.swC, styles.swD, styles.swE];

const USAGE_DO: ReadonlyArray<{ surface: BrandSurface; iso?: true }> = [
  { surface: 'white' },
  { surface: 'ink' },
  { surface: 'green' },
  { surface: 'ink', iso: true },
];
const USAGE_DO_FILE = ['color-fondo-claro', 'color-fondo-oscuro', 'fondo-verde'];

/** Ejemplos de "No" (preview: transformaciones sobre el logo a color). */
const USAGE_DONT: ReadonlyArray<{ surface: BrandSurface; effect?: string; text?: true }> = [
  { surface: 'white', effect: styles.stretch },
  { surface: 'white', effect: styles.hue },
  { surface: 'white', effect: styles.rotate },
  { surface: 'green' },
  { surface: 'white', text: true },
  { surface: 'white', effect: styles.shadow },
  { surface: 'white', effect: styles.tiny },
];

const KIT_ITEMS = 4;

/**
 * Entrada al hacer scroll de los elementos con `data-rv` (preview: `.rv`, retraso `(i % 4) * 70 ms`).
 * El estado oculto se pone por DOM después de montar: sin JS, sin IntersectionObserver o con
 * reduced-motion, el contenido se ve desde el HTML del servidor.
 */
function useBrandReveal(root: React.RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const items = Array.from(el.querySelectorAll<HTMLElement>('[data-rv]'));
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          (entry.target as HTMLElement).dataset['rv'] = 'in';
          io.unobserve(entry.target);
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }
    );
    items.forEach((item, i) => {
      item.style.transitionDelay = `${(i % 4) * 70}ms`;
      item.dataset['rv'] = 'out';
      io.observe(item);
    });
    return () => io.disconnect();
  }, [root]);
}

/** Guías de marca y logotipo (design/web/brand: la página del diseñador, sin shadow DOM). */
export default function BrandPage() {
  const { t } = useSiteTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  useBrandReveal(rootRef);

  const [badge, setBadge] = useState<BadgeSelection>(INITIAL_BADGE);
  const { style, version } = badge;
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const copy = (value: string) => {
    const done = () => {
      setToast(t(`${B}.color.copied`, { value }));
      window.clearTimeout(toastTimer.current);
      toastTimer.current = window.setTimeout(() => setToast(null), 1600);
    };
    // Como el preview: el aviso sale aunque el portapapeles no esté disponible
    (navigator.clipboard ? navigator.clipboard.writeText(value) : Promise.reject(new Error('no clipboard')))
      .catch(() => undefined)
      .finally(done);
  };

  const assetCard = (asset: BrandAsset, kind: 'logo' | 'iso') => {
    const file = kind === 'logo' ? logoFile : isoFile;
    const size = kind === 'logo' ? LOGO_SIZE : ISO_SIZE;
    return (
      <div key={asset.key} className={cx(styles.field, SURFACE[asset.surface])} data-rv="">
        <BrandImg
          className={cx(styles.logo, kind === 'iso' ? styles.isoLogo : asset.narrow && styles.narrow)}
          src={file(asset.file, 'svg')}
          alt={t(`${B}.${kind}.versions.${asset.key}.alt`)}
          {...size}
        />
        <div className={styles.cap}>
          <span>{t(`${B}.${kind}.versions.${asset.key}.label`)}</span>
          <span>
            <a className={styles.link} href={file(asset.file, 'svg')} download>
              SVG
            </a>
            <a className={styles.link} href={file(asset.file, 'png')} download>
              PNG
            </a>
          </span>
        </div>
      </div>
    );
  };

  const wide = isWideVersion(version);
  const light = isLightVersion(version);

  return (
    <div ref={rootRef} className={styles.bp}>
      <section className={cx(styles.hero, styles.ink, styles.wrap)}>
        <h1 data-rv="">{t(`${B}.hero.title`)}</h1>
        <div className={styles.row} data-rv="">
          <p className={styles.lead}>{t(`${B}.hero.lead`)}</p>
          <div className={styles.acts}>
            <a className={styles.btn} href={BRAND_KIT} download>
              {t(`${B}.hero.download`)}
            </a>
            <a className={styles.link} href={`#${SECTION_IDS.logo}`}>
              {t(`${B}.hero.seeLogo`)}
            </a>
          </div>
        </div>
        <nav className={styles.toc} aria-label={t(`${B}.hero.tocLabel`)} data-rv="">
          <a href={`#${SECTION_IDS.logo}`}>{t(`${B}.toc.logo`)}</a>
          <a href={`#${SECTION_IDS.color}`}>{t(`${B}.toc.color`)}</a>
          <a href={`#${SECTION_IDS.type}`}>{t(`${B}.toc.type`)}</a>
          <a href={`#${SECTION_IDS.badges}`}>{t(`${B}.toc.badges`)}</a>
          <a href={`#${SECTION_IDS.usage}`}>{t(`${B}.toc.usage`)}</a>
        </nav>
        <BrandImg
          className={styles.big}
          src={logoFile('color-fondo-oscuro', 'svg')}
          alt={t(`${B}.hero.logoAlt`)}
          loading="eager"
          fetchPriority="high"
          data-rv=""
          {...LOGO_SIZE}
        />
      </section>

      <section id={SECTION_IDS.logo} className={cx(styles.pap, styles.wrap)}>
        <div className={styles.head}>
          <h2 data-rv="">{t(`${B}.logo.title`)}</h2>
          <p className={cx(styles.lead, styles.headLead)} data-rv="">
            {t(`${B}.logo.lead`)}
          </p>
        </div>
        <div className={styles.three}>{LOGOS_TOP.map((l) => assetCard(l, 'logo'))}</div>
        <div className={styles.two}>{LOGOS_MONO.map((l) => assetCard(l, 'logo'))}</div>
        <div className={styles.two}>
          <div className={cx(styles.field, styles.wht)} data-rv="">
            <div className={styles.cs}>
              <i className={styles.csT} aria-hidden="true">
                x
              </i>
              <i className={styles.csB} aria-hidden="true">
                x
              </i>
              <i className={styles.csL} aria-hidden="true">
                x
              </i>
              <i className={styles.csR} aria-hidden="true">
                x
              </i>
              <div className={styles.csIn}>
                <BrandImg src={logoFile('color-fondo-claro', 'svg')} alt="" {...LOGO_SIZE} />
              </div>
            </div>
            <div className={styles.rule}>
              <h3>{t(`${B}.logo.clear.title`)}</h3>
              <p>{t(`${B}.logo.clear.text`)}</p>
            </div>
          </div>
          <div className={cx(styles.field, styles.wht)} data-rv="">
            <div className={styles.minrow}>
              {[96, 160].map((w) => (
                <figure key={w}>
                  <BrandImg
                    src={logoFile('color-fondo-claro', 'svg')}
                    alt=""
                    width={w}
                    height={Math.round((w * LOGO_SIZE.height) / LOGO_SIZE.width)}
                  />
                  <figcaption>{w} px</figcaption>
                </figure>
              ))}
            </div>
            <div className={styles.rule}>
              <h3>{t(`${B}.logo.min.title`)}</h3>
              <p>{t(`${B}.logo.min.text`)}</p>
            </div>
          </div>
        </div>

        <div className={cx(styles.head, styles.headIso)}>
          <h3 className={styles.isoTitle} data-rv="">
            {t(`${B}.iso.title`)}
          </h3>
          <p className={styles.isoLead} data-rv="">
            {t(`${B}.iso.lead`)}
          </p>
        </div>
        <div className={styles.isos}>
          {ISOS.map((i) => assetCard(i, 'iso'))}
          <div className={cx(styles.field, styles.wht)} data-rv="">
            <div className={styles.apps}>
              <BrandImg
                className={styles.appIcon}
                src={isoFile('tinta-redondeado', 'svg')}
                alt={t(`${B}.iso.apps.appAlt`)}
                {...ISO_SIZE}
              />
              <BrandImg
                className={styles.avatarIcon}
                src={isoFile('verde-circulo', 'svg')}
                alt={t(`${B}.iso.apps.avatarAlt`)}
                {...ISO_SIZE}
              />
              <BrandImg
                className={styles.faviconIcon}
                src={isoFile('tinta', 'svg')}
                alt={t(`${B}.iso.apps.faviconAlt`)}
                {...ISO_SIZE}
              />
            </div>
            <div className={styles.cap}>
              <span>{t(`${B}.iso.apps.label`)}</span>
              <span>
                <a className={styles.link} href={isoFile('tinta-redondeado', 'png')} download>
                  {t(`${B}.iso.apps.app`)}
                </a>
                <a className={styles.link} href={isoFile('verde-circulo', 'png')} download>
                  {t(`${B}.iso.apps.avatar`)}
                </a>
              </span>
            </div>
          </div>
        </div>
      </section>

      <section id={SECTION_IDS.color} className={cx(styles.wht, styles.wrap)}>
        <div className={styles.head}>
          <h2 data-rv="">{t(`${B}.color.title`)}</h2>
          <p className={cx(styles.lead, styles.headLead)} data-rv="">
            {t(`${B}.color.lead`)}
          </p>
        </div>
        <div className={styles.swatches}>
          {SWATCHES.map((s, i) => {
            const name = t(`${B}.color.swatches.${s.key}.name`);
            const detail = t(`${B}.color.swatches.${s.key}.detail`);
            return (
              <button
                key={s.key}
                type="button"
                className={cx(styles.sw, SWATCH_CLASS[i])}
                aria-label={t(`${B}.color.copyLabel`, { name, value: s.hex })}
                onClick={() => copy(s.hex)}
                data-rv=""
              >
                <b>{name}</b>
                <small>
                  {s.hex}
                  {detail && (
                    <>
                      <br />
                      {detail}
                    </>
                  )}
                </small>
              </button>
            );
          })}
        </div>
        <p className={styles.note} data-rv="">
          {t(`${B}.color.note`)}
        </p>
      </section>

      <section id={SECTION_IDS.type} className={cx(styles.ink, styles.wrap)}>
        <div className={styles.head}>
          <h2 data-rv="">{t(`${B}.type.title`)}</h2>
          <p className={cx(styles.lead, styles.headLead)} data-rv="">
            {t(`${B}.type.lead`)}
          </p>
        </div>
        <div className={styles.type}>
          <div className={styles.aa} aria-hidden="true" data-rv="">
            Aa
          </div>
          <div className={styles.specs}>
            <div data-rv="">
              <h3>{t(`${B}.type.headings.title`)}</h3>
              <p className={styles.s1}>{t(`${B}.type.headings.sample`)}</p>
              <p className={styles.s2}>{t(`${B}.type.headings.spec`)}</p>
            </div>
            <div data-rv="">
              <h3>{t(`${B}.type.body.title`)}</h3>
              <p className={cx(styles.s2, styles.s2White)}>{t(`${B}.type.body.spec`)}</p>
            </div>
            <div className={styles.pixelnote} data-rv="">
              <BrandImg src={logoFile('color-fondo-oscuro', 'svg')} alt={t(`${B}.type.pixelAlt`)} {...LOGO_SIZE} />
              <p className={cx(styles.s2, styles.s2Small)}>{t(`${B}.type.pixel`)}</p>
            </div>
          </div>
        </div>
      </section>

      <section id={SECTION_IDS.badges} className={cx(styles.pap, styles.wrap)}>
        <div className={styles.head}>
          <h2 data-rv="">{t(`${B}.badges.title`)}</h2>
          <p className={cx(styles.lead, styles.headLead)} data-rv="">
            {t(`${B}.badges.lead`)}
          </p>
        </div>
        <div className={styles.tiers} role="group" aria-label={t(`${B}.badges.styleLabel`)} data-rv="">
          {BADGE_STYLES.map((s) => (
            <button
              key={s}
              type="button"
              className={styles.tier}
              aria-pressed={s === style}
              onClick={() => setBadge((b) => selectBadge(b, { style: s }))}
            >
              {t(`${B}.badges.styles.${s}`)}
            </button>
          ))}
        </div>
        <div className={cx(styles.tiers, styles.vsel)} role="group" aria-label={t(`${B}.badges.versionLabel`)} data-rv="">
          {badgeVersions(style).map((v) => (
            <button
              key={v}
              type="button"
              className={styles.tier}
              aria-pressed={v === version}
              onClick={() => setBadge((b) => selectBadge(b, { version: v }))}
            >
              {t(`${B}.badges.versions.${v}`)}
            </button>
          ))}
        </div>
        <div className={cx(styles.fam, wide && styles.wide)} data-style={style} data-version={version}>
          {badgeCards(badge).map(({ tier, name, src }) => {
            return (
              <figure key={tier} className={cx(styles.bdg, light && styles.lt)} data-tier={tier}>
                <BrandImg src={src} alt={t(`${B}.badges.alt`, { tier: name })} {...badgeSize(style, tier, version)} />
                <figcaption>
                  <b>{name}</b>
                  <span>
                    <a className={styles.link} href={src} download>
                      {t(`${B}.badges.download`)}
                    </a>
                  </span>
                </figcaption>
              </figure>
            );
          })}
        </div>
      </section>

      <section id={SECTION_IDS.usage} className={cx(styles.wht, styles.wrap)}>
        <div className={styles.head}>
          <h2 data-rv="">{t(`${B}.usage.title`)}</h2>
          <p className={cx(styles.lead, styles.headLead)} data-rv="">
            {t(`${B}.usage.lead`)}
          </p>
        </div>
        <h3 className={cx(styles.tag, styles.tagYes, styles.sub)} data-rv="">
          {t(`${B}.usage.yes`)}
        </h3>
        <div className={styles.uso}>
          {USAGE_DO.map((u, i) => (
            <div key={i} className={styles.cell} data-rv="">
              <div className={cx(styles.demo, SURFACE[u.surface], u.surface === 'white' && styles.demoOutline)}>
                {u.iso ? (
                  <BrandImg className={styles.demoIso} src={isoFile('tinta', 'svg')} alt="" {...ISO_SIZE} />
                ) : (
                  <BrandImg src={logoFile(USAGE_DO_FILE[i] ?? 'color-fondo-claro', 'svg')} alt="" {...LOGO_SIZE} />
                )}
              </div>
              <p>{t(`${B}.usage.do.${i}`)}</p>
            </div>
          ))}
        </div>
        <h3 className={cx(styles.tag, styles.tagNo, styles.sub)} data-rv="">
          {t(`${B}.usage.no`)}
        </h3>
        <div className={styles.uso}>
          {USAGE_DONT.map((u, i) => (
            <div key={i} className={styles.cell} data-rv="">
              <div className={cx(styles.demo, SURFACE[u.surface], u.surface === 'white' && styles.demoOutline)}>
                {u.text ? (
                  <span className={styles.demoText}>GenSmart</span>
                ) : (
                  <BrandImg className={u.effect} src={logoFile('color-fondo-claro', 'svg')} alt="" {...LOGO_SIZE} />
                )}
              </div>
              <p>{t(`${B}.usage.dont.${i}`)}</p>
            </div>
          ))}
        </div>
      </section>

      <section id={SECTION_IDS.kit} className={cx(styles.grn, styles.dlsec, styles.wrap)}>
        <h2 data-rv="">{t(`${B}.kit.title`)}</h2>
        <div className={styles.row} data-rv="">
          <ul>
            {Array.from({ length: KIT_ITEMS }, (_, i) => (
              <li key={i}>{t(`${B}.kit.items.${i}`)}</li>
            ))}
          </ul>
          <div className={styles.kitActs}>
            <a className={cx(styles.btn, styles.btnDark)} href={BRAND_KIT} download>
              {t(`${B}.kit.download`)}
            </a>
            {/* El preview enlaza a https://www.gensmart.co: aquí es el inicio del sitio en el idioma de la página */}
            <SiteLink to="home" className={styles.link}>
              {t(`${B}.kit.site`)}
            </SiteLink>
          </div>
        </div>
      </section>

      <div className={cx(styles.toast, toast !== null && styles.toastOn)} role="status" aria-live="polite">
        {toast ?? ''}
      </div>
    </div>
  );
}
