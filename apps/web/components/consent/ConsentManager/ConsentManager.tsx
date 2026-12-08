'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { usePathname } from 'next/navigation';
import { X } from 'lucide-react';
import SiteLink from '@/components/site/SiteLink';
import {
  CONSENT_ENABLED,
  acceptAll,
  dismissConsent,
  getConsentServerSnapshot,
  getConsentSnapshot,
  initConsent,
  markUrlClean,
  rejectAll,
  saveConsent,
  showConsentSettings,
  subscribeConsent,
} from '@/lib/consent-store';
import { useConsentText } from '../useConsentText';
import styles from './ConsentManager.module.css';

/**
 * web-67: aviso de cookies propio + carga de GTM (lib/consent-store.ts). Va en el layout del sitio y en
 * los de acceso, bienvenida y dashboard; no en /widget/*, /admin/* ni en las páginas de error.
 *
 * - Abajo y `position: fixed`: no mueve la página (CLS 0). No toma el foco al aparecer.
 * - Tres botones con el mismo estilo: Aceptar todo, Rechazar y Configurar.
 * - Esc (o la X) cierra sin aceptar: todo queda denegado y no se guarda nada.
 */
export default function ConsentManager() {
  const snap = useSyncExternalStore(subscribeConsent, getConsentSnapshot, getConsentServerSnapshot);
  const pathname = usePathname();

  useEffect(() => {
    initConsent();
  }, []);

  // Navegación cliente (por ejemplo, de una página con token a otra sin él): se revisa si ya se puede cargar GTM
  useEffect(() => {
    markUrlClean();
  }, [pathname]);

  // En la 404 no sale el aviso solo; la configuración sí, si la pide desde el pie
  if (!CONSENT_ENABLED || !snap.ready || snap.panel === null || (snap.suppressed > 0 && snap.panel === 'banner')) return null;
  return <ConsentPanel key={snap.panel} panel={snap.panel} initial={snap.consent} />;
}

interface ConsentPanelProps {
  panel: 'banner' | 'settings';
  initial: { analytics: boolean; ads: boolean } | null;
}

function ConsentPanel({ panel, initial }: ConsentPanelProps) {
  const text = useConsentText();
  const titleId = useId();
  const bodyId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Quién abrió la configuración (el enlace del pie o del menú): ahí vuelve el foco al cerrar
  const [opener] = useState<HTMLElement | null>(() =>
    panel === 'settings' && typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null,
  );
  const [analytics, setAnalytics] = useState(initial?.analytics ?? false);
  const [ads, setAds] = useState(initial?.ads ?? false);

  // La configuración la pidió la persona (enlace o "Configurar"): el foco va al título. El aviso inicial no lo toma.
  useEffect(() => {
    if (panel === 'settings') headingRef.current?.focus();
  }, [panel]);

  function restoreFocus() {
    if (opener?.isConnected) opener.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      dismissConsent();
      restoreFocus();
    }
  }

  function done(action: () => void) {
    action();
    restoreFocus();
  }

  const isSettings = panel === 'settings';

  return (
    <section
      className={`${styles.root} ${isSettings ? styles.settings : ''}`}
      role="region"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onKeyDown={onKeyDown}
    >
      <div className={styles.head}>
        <h2 id={titleId} ref={headingRef} tabIndex={-1} className={styles.title}>
          {isSettings ? text.settingsTitle : text.title}
        </h2>
        <button
          type="button"
          className={styles.close}
          aria-label={text.close}
          title={text.close}
          onClick={() => {
            dismissConsent();
            restoreFocus();
          }}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <p id={bodyId} className={styles.body}>
        {isSettings ? text.settingsIntro : text.body}{' '}
        <SiteLink to="legalCookies" className={styles.link}>
          {text.policy}
        </SiteLink>
      </p>

      {isSettings && (
        <ul className={styles.list}>
          <CategoryRow
            name={text.categories.necessary.name}
            desc={text.categories.necessary.desc}
            checked
            locked={text.alwaysOn}
          />
          <CategoryRow
            name={text.categories.analytics.name}
            desc={text.categories.analytics.desc}
            checked={analytics}
            onChange={setAnalytics}
          />
          <CategoryRow name={text.categories.ads.name} desc={text.categories.ads.desc} checked={ads} onChange={setAds} />
        </ul>
      )}

      <div className={styles.actions}>
        <button type="button" className={styles.btn} onClick={() => done(acceptAll)}>
          {text.acceptAll}
        </button>
        <button type="button" className={styles.btn} onClick={() => done(rejectAll)}>
          {text.reject}
        </button>
        {isSettings ? (
          <button type="button" className={styles.btn} onClick={() => done(() => saveConsent({ analytics, ads }))}>
            {text.save}
          </button>
        ) : (
          <button type="button" className={styles.btn} onClick={showConsentSettings}>
            {text.configure}
          </button>
        )}
      </div>
    </section>
  );
}

interface CategoryRowProps {
  name: string;
  desc: string;
  checked: boolean;
  /** Texto en lugar del interruptor (las necesarias, siempre encendidas). */
  locked?: string;
  onChange?: (next: boolean) => void;
}

function CategoryRow({ name, desc, checked, locked, onChange }: CategoryRowProps) {
  const nameId = useId();
  const descId = useId();
  return (
    <li className={styles.row}>
      <div className={styles.rowText}>
        <span id={nameId} className={styles.rowName}>
          {name}
        </span>
        <span id={descId} className={styles.rowDesc}>
          {desc}
        </span>
      </div>
      {locked ? (
        <span className={styles.locked}>{locked}</span>
      ) : (
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={nameId}
          aria-describedby={descId}
          className={styles.switch}
          onClick={() => onChange?.(!checked)}
        >
          <span className={styles.knob} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
