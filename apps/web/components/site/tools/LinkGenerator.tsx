'use client';

import { useEffect, useId, useRef, useState, type ChangeEvent } from 'react';
import { Lock, QrCode, SendHorizontal, UserRound } from 'lucide-react';
import { useSiteTranslation } from '@/hooks/useSiteTranslation';
import { track } from '@/lib/analytics';
import { SiteActionButton } from '../SiteButton';
import { L } from './toolsData';
import { MESSAGE_MAX, isValidPhone, normalizePhone, qrFileName, qrPng, whatsappLink } from './whatsappLink';
import styles from './LinkGenerator.module.css';

const G = `${L}.gen`;

/** Espera antes de redibujar el QR mientras la persona escribe. */
const QR_DELAY_MS = 150;

/** El QR ya dibujado y el link al que corresponde (`png: null` = el link no cabe). */
interface QrState {
  link: string;
  png: string | null;
}

/**
 * Generador de link de WhatsApp. El número y el mensaje no salen del navegador: sin formulario, sin `name`
 * y sin un `<a href>` con el link, porque los medidores del sitio registran los clics en enlaces externos
 * con su URL completa.
 */
export default function LinkGenerator() {
  const { t } = useSiteTranslation();
  const uid = useId().replace(/:/g, '');
  const numberRef = useRef<HTMLInputElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const [number, setNumber] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<'errEmpty' | 'errFormat' | null>(null);
  const [status, setStatus] = useState<'copied' | 'copyFailed' | null>(null);
  const [qr, setQr] = useState<QrState | null>(null);

  const digits = normalizePhone(number);
  const valid = isValidPhone(digits);
  const link = valid ? whatsappLink(digits, message) : '';
  // Mientras se redibuja, se ve el anterior; sin número válido, ninguno
  const png = link && qr ? qr.png : null;
  const qrTooLong = qr !== null && qr.link === link && qr.png === null;

  useEffect(() => {
    if (!link) return;
    let alive = true;
    const timer = window.setTimeout(() => {
      void qrPng(link).then((next) => {
        if (alive) setQr({ link, png: next });
      });
    }, QR_DELAY_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [link]);

  const onNumber = (e: ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const next = normalizePhone(raw);
    // Al pegar "+57 321 256 1820" queda en dígitos de una vez; al escribir, cuando sale del campo
    const pasted = (e.nativeEvent as InputEvent).inputType === 'insertFromPaste';
    setNumber(pasted ? next : raw);
    setStatus(null);
    if (next.length > 15) setError('errFormat');
    else if (next === '' || isValidPhone(next)) setError(null);
  };

  const onNumberBlur = () => {
    setNumber(digits);
    if (number && !valid) setError('errFormat');
  };

  /** El link listo para usar. Si falta el número o no es válido, lo dice y lleva el foco al campo. */
  const readyLink = (): string | null => {
    if (link) return link;
    setError(digits ? 'errFormat' : 'errEmpty');
    numberRef.current?.focus();
    return null;
  };

  const copy = async () => {
    const value = readyLink();
    if (!value) return;
    setStatus(null);
    let ok = false;
    try {
      await navigator.clipboard.writeText(value);
      ok = true;
    } catch {
      // Sin Clipboard API o sin permiso: se selecciona el campo y se copia con el comando del navegador
      linkRef.current?.focus();
      linkRef.current?.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
    }
    setStatus(ok ? 'copied' : 'copyFailed');
    if (ok) track('whatsapp_link_generated', { action: 'copy' });
  };

  const open = () => {
    const value = readyLink();
    if (!value) return;
    window.open(value, '_blank', 'noopener,noreferrer');
    track('whatsapp_link_generated', { action: 'open' });
  };

  const download = async () => {
    const value = readyLink();
    if (!value) return;
    const image = await qrPng(value);
    if (!image) return;
    // Fuera del documento: el clic no llega a los medidores, que leerían el nombre del archivo (lleva el número)
    const a = document.createElement('a');
    a.href = image;
    a.download = qrFileName(digits);
    a.click();
    track('whatsapp_link_generated', { action: 'qr' });
  };

  return (
    <div className={styles.grid}>
      <div className={styles.card} role="group" aria-labelledby={`${uid}-form`}>
        <h2 id={`${uid}-form`} className={styles.title}>
          {t(`${G}.formTitle`)}
        </h2>
        <noscript>
          <p className={styles.noscript}>{t(`${G}.noscript`)}</p>
        </noscript>
        <div className={styles.field}>
          <label htmlFor={`${uid}-number`}>{t(`${G}.number`)}</label>
          <input
            ref={numberRef}
            id={`${uid}-number`}
            type="tel"
            autoComplete="tel"
            placeholder={t(`${G}.numberPh`)}
            value={number}
            onChange={onNumber}
            onBlur={onNumberBlur}
            aria-invalid={error !== null}
            aria-describedby={`${uid}-number-hint ${uid}-number-error`}
          />
          <span id={`${uid}-number-hint`} className={styles.hint}>
            {t(`${G}.numberHint`)}
          </span>
          <span id={`${uid}-number-error`} className={styles.error} role="alert">
            {error ? t(`${G}.${error}`) : ''}
          </span>
        </div>
        <div className={styles.field}>
          <label htmlFor={`${uid}-message`}>{t(`${G}.message`)}</label>
          <textarea
            id={`${uid}-message`}
            rows={4}
            maxLength={MESSAGE_MAX}
            placeholder={t(`${G}.messagePh`)}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              setStatus(null);
            }}
            aria-describedby={`${uid}-message-hint`}
          />
          <span id={`${uid}-message-hint`} className={styles.hint}>
            {t(`${G}.messageHint`)}
          </span>
        </div>
        <p className={styles.privacy}>
          <Lock size={16} aria-hidden="true" />
          <span>{t(`${G}.privacy`)}</span>
        </p>
      </div>

      <div className={styles.card} role="group" aria-labelledby={`${uid}-out`}>
        <h2 id={`${uid}-out`} className={styles.title}>
          {t(`${G}.previewTitle`)}
        </h2>
        {/* Ilustración: repite lo que la persona acaba de escribir en los campos */}
        <div className={styles.phone} aria-hidden="true">
          <div className={styles.phoneHead}>
            <span className={styles.avatar}>
              <UserRound size={18} />
            </span>
            <span>
              <b>{digits ? `+${digits}` : t(`${G}.numberEmpty`)}</b>
              <small>WhatsApp</small>
            </span>
          </div>
          <div className={styles.phoneBody}>
            <span>{t(`${G}.today`)}</span>
          </div>
          <div className={styles.composer}>
            <span className={message.trim() ? styles.draft : `${styles.draft} ${styles.empty}`}>
              {message.trim() || t(`${G}.messageEmpty`)}
            </span>
            <span className={styles.send}>
              <SendHorizontal size={18} />
            </span>
          </div>
        </div>

        <div className={styles.field}>
          <label htmlFor={`${uid}-link`}>{t(`${G}.link`)}</label>
          <input ref={linkRef} id={`${uid}-link`} type="text" readOnly value={link} placeholder="https://wa.me/..." />
        </div>
        <div className={styles.actions}>
          <SiteActionButton aria-disabled={!link} onClick={() => void copy()}>
            {t(`${G}.copy`)}
          </SiteActionButton>
          <SiteActionButton variant="ghost" aria-disabled={!link} onClick={open}>
            {t(`${G}.open`)}
          </SiteActionButton>
        </div>
        <p className={status === 'copyFailed' ? `${styles.status} ${styles.failed}` : styles.status} role="status">
          {status ? t(`${G}.${status}`) : ''}
        </p>

        <div className={styles.qr}>
          <div className={styles.qrImage}>
            {png ? (
              // eslint-disable-next-line @next/next/no-img-element -- QR generado en el navegador (data URL)
              <img src={png} alt={t(`${G}.qrTitle`)} width={148} height={148} />
            ) : (
              <QrCode size={56} strokeWidth={1.2} aria-hidden="true" />
            )}
          </div>
          <div>
            <h3>{t(`${G}.qrTitle`)}</h3>
            <p>{t(`${G}.qrText`)}</p>
            <SiteActionButton variant="ghost" aria-disabled={!link || qrTooLong} onClick={() => void download()}>
              {t(`${G}.download`)}
            </SiteActionButton>
          </div>
        </div>
        <p className={styles.error} role="alert">
          {qrTooLong ? t(`${G}.errQr`) : ''}
        </p>
      </div>
    </div>
  );
}
